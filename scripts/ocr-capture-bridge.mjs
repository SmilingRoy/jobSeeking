#!/usr/bin/env node
import http from "node:http";
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { readdir, readFile } from "node:fs/promises";
import {
  DEFAULT_RUNS_DIR,
  atomicWriteJson,
  favoriteSeenUrlsFromManifests,
  safeRunId,
  upsertFavoriteJob,
  createRun,
  decodeImageData,
  loadRun,
  screenshotName,
  upsertJob,
} from "./lib/ocr-capture.mjs";

const port = Number(process.env.OCR_BRIDGE_PORT || 4318);
const runsRoot = resolve(process.env.OCR_RUNS_DIR || DEFAULT_RUNS_DIR);
const favoriteRoot = resolve(process.env.FAVORITE_RUNS_DIR || "outputs/favorite-runs");
const control = { pending: null, active: false, run_id: null, target: 0, count: 0, phase: "idle", message: "" };
const favoriteControl = { active: false, run_id: null, target: 0, count: 0, favorited: 0, already: 0, failed: 0, phase: "idle", message: "" };

const SCORE_SCRIPT = join(resolve("."), "scripts", "score-job-json.py");
const PYTHON = join(resolve("."), ".venv", "bin", "python");

function scoreJob(job) {
  return new Promise((resolvePromise, reject) => {
    const python = existsSync(PYTHON) ? PYTHON : "python3";
    const child = execFile(python, [SCORE_SCRIPT], { maxBuffer: 4 * 1024 * 1024, timeout: 30000 }, (error, stdout, stderr) => {
      if (error) return reject(new Error(stderr?.trim() || error.message));
      try {
        resolvePromise(JSON.parse(stdout));
      } catch {
        reject(new Error(`score output not JSON: ${stdout.slice(0, 200)}`));
      }
    });
    child.stdin.write(JSON.stringify(job));
    child.stdin.end();
  });
}

async function createFavoriteRun(root, requestedRunId) {
  const runId = requestedRunId ? safeRunId(requestedRunId) : `favorite-${Date.now()}`;
  const runDir = join(root, runId);
  await import("node:fs/promises").then(({ mkdir }) => mkdir(runDir, { recursive: true }));
  if (requestedRunId) {
    try {
      const manifest = JSON.parse(await readFile(join(runDir, "manifest.json"), "utf8"));
      return { runId, runDir, manifest };
    } catch (error) {
      if (error?.code !== "ENOENT") throw error;
    }
  }
  const manifest = { run_id: runId, source: "boss_chrome_favorite", created_at: new Date().toISOString(), jobs: [] };
  await atomicWriteJson(join(runDir, "manifest.json"), manifest);
  return { runId, runDir, manifest };
}

async function loadFavoriteRun(root, runId) {
  const safeId = safeRunId(runId);
  const runDir = join(root, safeId);
  const manifest = JSON.parse(await readFile(join(runDir, "manifest.json"), "utf8"));
  return { runId: safeId, runDir, manifest };
}


async function favoriteSeenUrls(root) {
  const manifests = [];
  try {
    for (const entry of await readdir(root, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      try {
        manifests.push(JSON.parse(await readFile(join(root, entry.name, "manifest.json"), "utf8")));
      } catch { /* ignore incomplete run directories */ }
    }
  } catch { /* favorite runs directory may not exist yet */ }
  return favoriteSeenUrlsFromManifests(manifests);
}

function send(response, status, payload) {
  response.writeHead(status, { "content-type": "application/json; charset=utf-8", "access-control-allow-origin": "*" });
  response.end(JSON.stringify(payload));
}

async function body(request) {
  let value = "";
  for await (const chunk of request) {
    value += chunk;
    if (value.length > 40 * 1024 * 1024) throw new Error("request too large");
  }
  return JSON.parse(value || "{}");
}

const server = http.createServer(async (request, response) => {
  if (request.method === "OPTIONS") {
    response.writeHead(204, { "access-control-allow-origin": "*", "access-control-allow-headers": "content-type" });
    return response.end();
  }
  try {
    const url = new URL(request.url, `http://127.0.0.1:${port}`);
    if (request.method === "GET" && url.pathname === "/health") return send(response, 200, { ok: true, port, runs_root: runsRoot });
    if (request.method === "POST" && url.pathname === "/commands/start") {
      const input = await body(request);
      const target = Number(input.limit || 0);
      if (!Number.isInteger(target) || target < 0 || target > 10000) throw new Error("limit 必须是 0 到 10000 的整数，0 表示持续采集");
      const favorite = input.action === "favorite_start";
      const threshold = Number(input.threshold);
      const command = {
        id: `command-${Date.now()}`,
        action: favorite ? "favorite_start" : "start",
        limit: target,
        ...(Number.isFinite(threshold) ? { threshold } : {}),
        created_at: new Date().toISOString(),
      };
      control.pending = command;
      control.active = false;
      control.phase = "queued";
      control.target = target;
      control.message = favorite
        ? (target ? `等待自动收藏 ${target} 个岗位` : "等待开始持续自动收藏")
        : (target ? `等待采集 ${target} 个岗位` : "等待开始持续采集");
      return send(response, 202, command);
    }
    if (request.method === "POST" && url.pathname === "/commands/stop") {
      control.pending = { id: `command-${Date.now()}`, action: "stop", created_at: new Date().toISOString() };
      control.message = "等待扩展安全停止";
      return send(response, 202, control.pending);
    }
    if (request.method === "GET" && url.pathname === "/commands/claim") {
      const command = control.pending;
      control.pending = null;
      return send(response, 200, command || { action: "none" });
    }
    if (request.method === "GET" && url.pathname === "/commands/status") return send(response, 200, control);
    if (request.method === "POST" && url.pathname === "/commands/status") {
      const input = await body(request);
      Object.assign(control, input, { pending: control.pending });
      return send(response, 200, control);
    }
    if (request.method === "POST" && url.pathname === "/favorite-runs") {
      const input = await body(request);
      const run = await createFavoriteRun(favoriteRoot, input.run_id);
      return send(response, 201, { run_id: run.runId, manifest: run.manifest });
    }
    if (request.method === "GET" && url.pathname === "/favorite-runs/seen") {
      return send(response, 200, { urls: [...await favoriteSeenUrls(favoriteRoot)] });
    }
    if (request.method === "POST" && url.pathname === "/favorite/score") {
      const input = await body(request);
      const result = await scoreJob(input.job || input);
      return send(response, 200, result);
    }
    if (request.method === "GET" && url.pathname === "/favorite/status") return send(response, 200, favoriteControl);
    if (request.method === "POST" && url.pathname === "/favorite/status") {
      const input = await body(request);
      Object.assign(favoriteControl, input);
      return send(response, 200, favoriteControl);
    }
    const favoriteMatch = url.pathname.match(/^\/favorite-runs\/([^/]+)\/(job|finalize)$/);
    if (favoriteMatch) {
      const run = await loadFavoriteRun(favoriteRoot, decodeURIComponent(favoriteMatch[1]));
      if (request.method !== "POST") return send(response, 405, { error: "method_not_allowed" });
      if (favoriteMatch[2] === "finalize") {
        run.manifest.finalized_at = new Date().toISOString();
        await atomicWriteJson(join(run.runDir, "manifest.json"), run.manifest);
        return send(response, 200, { run_id: run.runId, job_count: run.manifest.jobs.length, manifest: run.manifest });
      }
      const input = await body(request);
      const incoming = { ...(input.job || input), result: input.result || (input.job?.result) || { state: "unknown" } };
      const job = upsertFavoriteJob(run.manifest, incoming);
      await atomicWriteJson(join(run.runDir, "manifest.json"), run.manifest);
      return send(response, 201, { run_id: run.runId, job });
    }
    if (request.method === "POST" && url.pathname === "/runs") {
      const input = await body(request);
      const run = await createRun(runsRoot, input.run_id);
      return send(response, 201, { run_id: run.runId, manifest: run.manifest });
    }
    if (request.method === "POST" && url.pathname === "/runs/seen") {
      const urls = new Set();
      for (const entry of await readdir(runsRoot, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        try {
          const manifest = JSON.parse(await readFile(join(runsRoot, entry.name, "manifest.json"), "utf8"));
          for (const job of manifest.jobs || []) if (job.url) urls.add(job.url);
        } catch { /* ignore incomplete run directories */ }
      }
      return send(response, 200, { urls: [...urls] });
    }
    const match = url.pathname.match(/^\/runs\/([^/]+)\/(job|finalize)$/);
    if (!match) return send(response, 404, { error: "not_found" });
    const run = await loadRun(runsRoot, decodeURIComponent(match[1]));
    if (request.method !== "POST") return send(response, 405, { error: "method_not_allowed" });
    if (match[2] === "finalize") {
      run.manifest.finalized_at = new Date().toISOString();
      await atomicWriteJson(join(run.runDir, "manifest.json"), run.manifest);
      return send(response, 200, { run_id: run.runId, job_count: run.manifest.jobs.length, manifest: run.manifest });
    }
    const input = await body(request);
    const job = upsertJob(run.manifest, input.job || input);
    if (input.card_image) {
      const image = decodeImageData(input.card_image);
      const filename = screenshotName(job.sequence, "card").replace(/\.png$/, `.${image.extension}`);
      await import("node:fs/promises").then(({ writeFile }) => writeFile(join(run.screenshotsDir, filename), image.bytes));
      job.card_screenshot = `screenshots/${filename}`;
    }
    if (Array.isArray(input.detail_images)) {
      job.detail_screenshots = [];
      for (const [index, value] of input.detail_images.entries()) {
        const image = decodeImageData(value);
        const filename = screenshotName(job.sequence, "detail", index + 1).replace(/\.png$/, `.${image.extension}`);
        await import("node:fs/promises").then(({ writeFile }) => writeFile(join(run.screenshotsDir, filename), image.bytes));
        job.detail_screenshots.push(`screenshots/${filename}`);
      }
    }
    await atomicWriteJson(join(run.runDir, "manifest.json"), run.manifest);
    return send(response, 201, { run_id: run.runId, job });
  } catch (error) {
    return send(response, 400, { error: error instanceof Error ? error.message : String(error) });
  }
});

server.listen(port, "127.0.0.1", () => {
  console.log(`OCR capture bridge listening on http://127.0.0.1:${port}`);
});

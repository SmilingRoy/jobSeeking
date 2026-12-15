import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import test from "node:test";

async function startBridge(port, dir) {
  const child = spawn(process.execPath, ["scripts/ocr-capture-bridge.mjs"], {
    env: {
      ...process.env,
      OCR_BRIDGE_PORT: String(port),
      FAVORITE_RUNS_DIR: join(dir, "favorite-runs"),
      OCR_RUNS_DIR: join(dir, "ocr-runs"),
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 60; i += 1) {
    try {
      const response = await fetch(`${base}/health`);
      if (response.ok) break;
    } catch { /* not listening yet */ }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return { child, base };
}

test("favorite runs, seen urls, status and control command work over the bridge", async () => {
  const port = 4466;
  const dir = await mkdtemp(join(tmpdir(), "favorite-bridge-"));
  const { child, base } = await startBridge(port, dir);
  try {
    const post = (path, body) => fetch(base + path, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }).then((response) => response.json());

    const run = await post("/favorite-runs", {});
    assert.match(run.run_id, /^favorite-/);

    const recorded = await post(`/favorite-runs/${run.run_id}/job`, {
      job: { url: "https://www.zhipin.com/job_detail/a.html", title_hint: "产品经理" },
      result: { state: "favorited" },
    });
    assert.equal(recorded.job.result.state, "favorited");

    const finalized = await post(`/favorite-runs/${run.run_id}/finalize`, {});
    assert.equal(finalized.job_count, 1);

    const seen = await fetch(`${base}/favorite-runs/seen`).then((response) => response.json());
    assert.deepEqual(seen.urls, ["https://www.zhipin.com/job_detail/a.html"]);

    const command = await post("/commands/start", { limit: 5, action: "favorite_start" });
    assert.equal(command.action, "favorite_start");
    const claimed = await fetch(`${base}/commands/claim`).then((response) => response.json());
    assert.equal(claimed.action, "favorite_start");

    await post("/favorite/status", { active: true, phase: "collecting", count: 3, favorited: 2, message: "ok" });
    const status = await fetch(`${base}/favorite/status`).then((response) => response.json());
    assert.equal(status.favorited, 2);
  } finally {
    child.kill();
    await rm(dir, { recursive: true, force: true });
  }
});

import { mkdir, writeFile, rename } from "node:fs/promises";
import { resolve } from "node:path";

export function canonicalizeBossUrl(value) {
  try {
    const url = new URL(String(value));
    if (!/^(www\.|m\.)?zhipin\.com$/i.test(url.hostname)) return null;
    if (!/^\/job_detail\/[^/]+\.html$/i.test(url.pathname)) return null;
    return `https://www.zhipin.com${url.pathname}`;
  } catch {
    return null;
  }
}

export function safeRunId(value) {
  const normalized = String(value || "").replace(/[^a-zA-Z0-9_-]/g, "-").replace(/-+/g, "-");
  return normalized.slice(0, 80) || `favorite-${Date.now()}`;
}

export async function atomicWriteJson(path, value) {
  await mkdir(resolve(path, ".."), { recursive: true });
  const temporary = `${path}.${process.pid}.${Date.now()}.tmp`;
  await writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, "utf8");
  await rename(temporary, path);
}

/** Upsert a favorite-run job record, keyed by canonical BOSS URL. */
export function upsertFavoriteJob(manifest, incoming) {
  const url = canonicalizeBossUrl(incoming.url);
  if (!url) throw new Error("仅支持具体 BOSS job_detail URL");
  const existing = manifest.jobs.find((job) => job.url === url);
  const state = incoming.result?.state || existing?.result?.state || "unknown";
  const job = {
    sequence: existing?.sequence ?? incoming.sequence ?? manifest.jobs.length + 1,
    url,
    title_hint: String(incoming.title_hint || existing?.title_hint || "").slice(0, 200),
    result: incoming.result || existing?.result || { state: "unknown" },
    favorited_at: state === "favorited" ? (existing?.favorited_at || new Date().toISOString()) : (existing?.favorited_at || null),
  };
  if (existing) Object.assign(existing, job);
  else manifest.jobs.push(job);
  manifest.jobs.sort((a, b) => a.sequence - b.sequence);
  return job;
}

/** URLs already confirmed as favorited across all favorite runs. */
export function favoriteSeenUrlsFromManifests(manifests) {
  const urls = new Set();
  for (const manifest of manifests) {
    for (const job of manifest.jobs || []) {
      if (job.result?.state === "favorited" || job.result?.state === "already") urls.add(job.url);
    }
  }
  return urls;
}

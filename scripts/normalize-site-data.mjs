#!/usr/bin/env node
/**
 * Idempotently normalize the persisted site dataset through the site contract.
 *
 * Fixes contract drift where records were written by a pipeline entry point that
 * bypassed normalizeSiteJobRecord: every job receives the full contract shape,
 * unknown `job_status` stays "unknown" (never guessed as "open"), and
 * `last_verified_at` is derived from the strongest evidence timestamp only.
 *
 * Usage:
 *   node scripts/normalize-site-data.mjs [path] [--dry-run]
 */
import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { normalizeSiteJobRecord, assertValidSiteJobs, isUnknown } from "./lib/site-job-contract.mjs";

const VERIFIED_EVIDENCE_TYPES = new Set(["ocr_jd", "closure", "public_index", "legacy"]);

const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const pathArg = args.find((arg) => !arg.startsWith("--"));
const path = pathArg ? resolve(pathArg) : new URL("../data/jobs.json", import.meta.url);
const payload = JSON.parse(await readFile(path, "utf8"));
const jobs = Array.isArray(payload.jobs) ? payload.jobs : [];

/** Pick the most recent observed_at across evidence entries, ignoring unknown timestamps. */
function lastVerifiedAt(job) {
  const stamps = (Array.isArray(job.evidence_source) ? job.evidence_source : [])
    .filter((entry) => VERIFIED_EVIDENCE_TYPES.has(entry?.type) && !isUnknown(entry?.observed_at))
    .map((entry) => entry.observed_at)
    .filter((value) => !Number.isNaN(Date.parse(value)));
  if (!stamps.length) return "unknown";
  return stamps.sort((a, b) => Date.parse(b) - Date.parse(a))[0];
}

const normalized = jobs.map((job) => {
  const record = normalizeSiteJobRecord(job, job.pipeline);
  // job_status: preserve real statuses, otherwise explicitly unknown (never "open" by default).
  const status = isUnknown(record.job_status) ? "unknown" : String(record.job_status);
  return {
    ...record,
    job_status: status,
    last_verified_at: record.last_verified_at ?? lastVerifiedAt(record),
  };
});

// Fail closed: never write a dataset that violates the contract.
assertValidSiteJobs(normalized);

const changed = normalized.filter((job, index) => JSON.stringify(job) !== JSON.stringify(jobs[index])).length;
const withStatus = normalized.filter((job) => job.job_status !== "unknown").length;

if (!dryRun) {
  payload.metadata = { ...(payload.metadata ?? {}), job_count: normalized.length, normalized_at: new Date().toISOString() };
  payload.jobs = normalized;
  await writeFile(path, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
}

console.log(JSON.stringify({
  path: String(path),
  mode: dryRun ? "dry-run" : "write",
  jobs: normalized.length,
  changed_records: changed,
  known_job_status: withStatus,
  unknown_job_status: normalized.length - withStatus,
}, null, 2));

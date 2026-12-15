import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import assert from "node:assert/strict";
import test from "node:test";

const PYTHON = join(process.cwd(), ".venv", "bin", "python");
const SCRIPT = join(process.cwd(), "scripts", "score-job-json.py");

function score(job) {
  const output = execFileSync(PYTHON, [SCRIPT], { input: JSON.stringify(job), encoding: "utf8" });
  return JSON.parse(output);
}

test("score-job-json reproduces stored scores from list-page fields", () => {
  const stored = JSON.parse(readFileSync(join(process.cwd(), "data", "jobs.json"), "utf8")).jobs[0];
  const minimal = {
    title: stored.title,
    job_description_raw: stored.job_description_raw,
    workExperience: stored.workExperience,
    education: stored.education,
    salary: stored.salary,
    city: stored.city,
    district: stored.district,
    company: stored.company,
    verification_status: stored.verification_status,
  };
  const result = score(minimal);
  assert.equal(result.score, stored.score);
  assert.equal(result.recommendation, stored.recommendation);
});

test("score-job-json returns null score for incomplete information", () => {
  const result = score({ title: "产品经理", job_description_raw: "", responsibilities: "unknown", requirements: "unknown", city: "上海" });
  assert.equal(result.score, null);
  assert.equal(result.recommendation, "信息不足");
});

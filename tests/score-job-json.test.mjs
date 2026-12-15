import { execFileSync } from "node:child_process";
import { join } from "node:path";
import assert from "node:assert/strict";
import test from "node:test";

const PYTHON = join(process.cwd(), ".venv", "bin", "python");
const SCRIPT = join(process.cwd(), "scripts", "score-job-json.py");

function score(job) {
  const output = execFileSync(PYTHON, [SCRIPT], { input: JSON.stringify(job), encoding: "utf8" });
  return JSON.parse(output);
}

test("score-job-json scores list-page fields with the resume profile", () => {
  const minimal = {
    title: "交易产品经理",
    job_description_raw: "职位描述\n需求分析、方案设计、版本迭代、增长转化、交易订单履约、指标体系数据分析、A/B实验、上线迭代验证。\n任职要求\n3-5年经验，本科。",
    workExperience: "3-5年",
    education: "本科",
    salary: "30-50K",
    city: "上海",
    district: "浦东新区",
    company: "示例公司",
    verification_status: "captured_jd",
  };
  const result = score(minimal);
  assert.equal(typeof result.score, "number");
  assert.ok(result.score >= 0 && result.score <= 100);
  // 简历版模型不设推荐结论标签
  assert.equal(result.recommendation, null);
});

test("score-job-json returns null score for incomplete information", () => {
  const result = score({ title: "产品经理", job_description_raw: "", responsibilities: "unknown", requirements: "unknown", city: "上海" });
  assert.equal(result.score, null);
  assert.equal(result.recommendation, "信息不足");
});

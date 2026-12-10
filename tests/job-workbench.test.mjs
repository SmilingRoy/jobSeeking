import assert from "node:assert/strict";
import test from "node:test";
import { DATASET_STORAGE_KEY, datasetFingerprint, loadPersisted, loadUserStates, persistDataset, updateUserState, USER_STATE_STORAGE_KEY, validateAndNormalizePayload } from "../app/job-workbench.mjs";

class MemoryStorage {
  values = new Map();
  getItem(key) { return this.values.get(key) ?? null; }
  setItem(key, value) { this.values.set(key, value); }
}

function job(overrides = {}) {
  return {
    id: "workbench-1",
    url: "https://www.zhipin.com/job_detail/workbench-1.html",
    title: "增长产品经理",
    company: "示例公司",
    city: "上海",
    description: "公开索引摘要（待验证）",
    job_description_raw: "公开索引摘要（待验证）",
    responsibilities: "unknown",
    recommendation: "信息不足",
    score: null,
    pipeline: "public_index",
    verification_status: "unverified_index_snapshot",
    evidence_source: [{ type: "public_index", observed_at: "2026-08-04T00:00:00Z" }],
    missing_information: ["完整JD"],
    review_reasons: [],
    ...overrides,
  };
}

test("strict import validates and really replaces the persisted dataset", () => {
  const storage = new MemoryStorage();
  const result = persistDataset(storage, { metadata: { version: 1 }, jobs: [job()] });
  assert.equal(result.jobs.length, 1);
  assert.equal(loadPersisted(storage, { jobs: [] }).jobs[0].id, "workbench-1");
  assert.ok(storage.getItem(DATASET_STORAGE_KEY));
});

test("new bundled revisions replace stale legacy storage without touching user state", () => {
  const storage = new MemoryStorage();
  storage.setItem(DATASET_STORAGE_KEY, JSON.stringify({
    metadata: { direction_taxonomy_version: "product-directions-v1.0.0", updated_at: "2026-09-20T00:00:00Z", job_count: 1 },
    jobs: [job()],
  }));
  const bundled = {
    metadata: { direction_taxonomy_version: "product-directions-v2.0.0", updated_at: "2026-09-21T00:00:00Z", job_count: 1 },
    jobs: [job({ id: "bundled-1", url: "https://www.zhipin.com/job_detail/bundled-1.html", directions: ["AI应用"] })],
  };
  updateUserState(storage, {}, "workbench-1", "已查看");
  assert.equal(loadPersisted(storage, bundled).jobs[0].id, "bundled-1");
  assert.equal(loadUserStates(storage)["workbench-1"], "已查看");
});

test("identical job counts and timestamps cannot mask swapped bundled jobs", () => {
  const storage = new MemoryStorage();
  const meta = { direction_taxonomy_version: "product-directions-v2.0.0", updated_at: "2026-09-20T00:00:00Z", job_count: 1 };
  storage.setItem(DATASET_STORAGE_KEY, JSON.stringify({ metadata: meta, jobs: [job()] }));
  const bundled = {
    metadata: { ...meta },
    jobs: [job({ id: "fresh-1", url: "https://www.zhipin.com/job_detail/fresh-1.html" })],
  };
  assert.equal(loadPersisted(storage, bundled).jobs[0].id, "fresh-1");
});

test("dataset fingerprint is stable across ordering and changes with content", () => {
  const a = job({ id: "a", url: "https://www.zhipin.com/job_detail/a.html" });
  const b = job({ id: "b", url: "https://www.zhipin.com/job_detail/b.html" });
  assert.equal(datasetFingerprint([a, b]), datasetFingerprint([b, a]));
  assert.notEqual(datasetFingerprint([a, b]), datasetFingerprint([a]));
  assert.notEqual(datasetFingerprint([a]), datasetFingerprint([job({ id: "a", url: "https://www.zhipin.com/job_detail/a.html", recommendation: "不推荐" })]));
});

test("explicit imports stay authoritative across later bundled revisions", () => {
  const storage = new MemoryStorage();
  persistDataset(storage, { metadata: { direction_taxonomy_version: "custom" }, jobs: [job()] });
  const bundled = { metadata: { direction_taxonomy_version: "product-directions-v2.0.0" }, jobs: [] };
  assert.equal(loadPersisted(storage, bundled).jobs[0].id, "workbench-1");
});

test("invalid import cannot replace the previous dataset", () => {
  const storage = new MemoryStorage();
  persistDataset(storage, { jobs: [job()] });
  const before = storage.getItem(DATASET_STORAGE_KEY);
  assert.throws(() => persistDataset(storage, { jobs: [job({ score: 88, recommendation: "优先推荐" })] }), /公开索引/);
  assert.equal(storage.getItem(DATASET_STORAGE_KEY), before);
});

test("user state persists separately and survives index to OCR upgrade", () => {
  const storage = new MemoryStorage();
  let states = updateUserState(storage, {}, "workbench-1", "候选");
  const upgraded = job({
    pipeline: "ocr_jd",
    verification_status: "captured_jd",
    capture_status: "captured",
    job_description_raw: "职位描述：负责增长产品规划、推动上线与数据验证。",
    responsibilities: "负责增长产品规划、推动上线与数据验证。",
    recommendation: "可以考虑",
    score: 78,
    evidence_source: [{ type: "ocr_jd", observed_at: "2026-08-05T00:00:00Z" }],
  });
  persistDataset(storage, { jobs: [upgraded] });
  states = loadUserStates(storage);
  assert.equal(states["workbench-1"], "候选");
  assert.equal(validateAndNormalizePayload({ jobs: [upgraded] }).jobs[0].verification_status, "captured_jd");
});

test("only known user statuses are loaded", () => {
  const storage = new MemoryStorage();
  storage.setItem(USER_STATE_STORAGE_KEY, JSON.stringify({ good: "已投递", bad: "删除" }));
  assert.deepEqual(loadUserStates(storage), { good: "已投递" });
});

test("strict import rejects type coercion and missing contract arrays", () => {
  assert.throws(() => validateAndNormalizePayload({ jobs: [job({ id: 123 })] }), /id 必须是非空字符串/);
  assert.throws(() => validateAndNormalizePayload({ jobs: [job({ company: { name: "错误类型" } })] }), /company 必须是字符串/);
  const missingReviewReasons = job();
  delete missingReviewReasons.review_reasons;
  assert.throws(() => validateAndNormalizePayload({ jobs: [missingReviewReasons] }), /review_reasons 必须是字符串数组/);
});

test("strict import validates evidence entries and confidence", () => {
  assert.throws(() => validateAndNormalizePayload({ jobs: [job({ evidence_source: ["public_index"] })] }), /evidence_source/);
  assert.throws(() => validateAndNormalizePayload({ jobs: [job({ evidence_confidence: 1.2 })] }), /evidence_confidence/);
});

test("captured JD and closed state require supporting evidence", () => {
  assert.throws(() => validateAndNormalizePayload({ jobs: [job({
    pipeline: "ocr_jd",
    verification_status: "captured_jd",
    recommendation: "信息不足",
  })] }), /captured_jd/);
  assert.throws(() => validateAndNormalizePayload({ jobs: [job({ job_status: "closed" })] }), /closed/);
});

test("user state requires a stable non-empty job ID", () => {
  const storage = new MemoryStorage();
  assert.throws(() => updateUserState(storage, {}, "", "候选"), /岗位 ID/);
  assert.equal(storage.getItem(USER_STATE_STORAGE_KEY), null);
});

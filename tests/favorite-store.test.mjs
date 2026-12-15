import assert from "node:assert/strict";
import test from "node:test";
import { canonicalizeBossUrl, favoriteSeenUrlsFromManifests, safeRunId, upsertFavoriteJob } from "../scripts/lib/favorite-store.mjs";

test("canonicalizes BOSS detail URLs and rejects list pages", () => {
  assert.equal(canonicalizeBossUrl("https://m.zhipin.com/job_detail/a.html?from=search"), "https://www.zhipin.com/job_detail/a.html");
  assert.equal(canonicalizeBossUrl("https://www.zhipin.com/job_detail/a.html"), "https://www.zhipin.com/job_detail/a.html");
  assert.equal(canonicalizeBossUrl("https://www.zhipin.com/job duizhi"), null);
  assert.equal(canonicalizeBossUrl("https://example.com/job_detail/a.html"), null);
  assert.equal(safeRunId("2026/09/14 test"), "2026-09-14-test");
});

test("upsertFavoriteJob records state and keeps favorite timestamp once confirmed", () => {
  const manifest = { jobs: [] };
  upsertFavoriteJob(manifest, { url: "https://www.zhipin.com/job_detail/a.html", title_hint: "产品经理", result: { state: "favorited" } });
  assert.equal(manifest.jobs.length, 1);
  assert.equal(manifest.jobs[0].result.state, "favorited");
  const firstAt = manifest.jobs[0].favorited_at;
  assert.ok(firstAt);
  upsertFavoriteJob(manifest, { url: "https://m.zhipin.com/job_detail/a.html?x=1", result: { state: "already" } });
  assert.equal(manifest.jobs.length, 1);
  assert.equal(manifest.jobs[0].favorited_at, firstAt);
});

test("favoriteSeenUrlsFromManifests only counts confirmed favorites", () => {
  const seen = favoriteSeenUrlsFromManifests([
    { jobs: [
      { url: "https://www.zhipin.com/job_detail/a.html", result: { state: "favorited" } },
      { url: "https://www.zhipin.com/job_detail/b.html", result: { state: "already" } },
      { url: "https://www.zhipin.com/job_detail/c.html", result: { state: "favorite_unconfirmed" } },
      { url: "https://www.zhipin.com/job_detail/d.html" },
    ] },
  ]);
  assert.deepEqual([...seen].sort(), [
    "https://www.zhipin.com/job_detail/a.html",
    "https://www.zhipin.com/job_detail/b.html",
  ]);
});

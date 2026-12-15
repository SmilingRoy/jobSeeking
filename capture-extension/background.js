const BRIDGE = "http://127.0.0.1:4318";


async function post(path, payload) {
  const response = await fetch(`${BRIDGE}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || `bridge HTTP ${response.status}`);
  return data;
}


function delay(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }
function randomDelay(min, max) {
  return delay(Math.floor(min + Math.random() * (max - min + 1)));
}


async function sendTab(tabId, message) {
  try {
    return await chrome.tabs.sendMessage(tabId, message);
  } catch (error) {
    if (!String(error?.message || error).includes("Receiving end does not exist")) throw error;
    await chrome.scripting.executeScript({ target: { tabId }, files: ["content.js"] });
    return chrome.tabs.sendMessage(tabId, message);
  }
}


function pageKey(jobs) {
  return jobs.map((job) => job.url).join("|");
}

async function collectPage(tabId, previousKey = "") {
  let result = await sendTab(tabId, { type: "collect_jobs" });
  const started = Date.now();
  while (pageKey(result.jobs) === previousKey && Date.now() - started < 9000) {
    await delay(500);
    result = await sendTab(tabId, { type: "collect_jobs" });
  }
  return result;
}



// ---------- 自动收藏 ----------
// 收藏只作用于 BOSS 岗位列表页的详情面板，不发送任何沟通消息。
// 每个岗位之间随机停顿，避免操作过于规律。
const FAVORITE_SEEN_KEY = "favorite_seen_urls";
const FAVORITE_CHECKPOINT_KEY = "favorite_checkpoint";
const FAVORITE_SETTLE_MIN = 5000;
const FAVORITE_SETTLE_MAX = 12000;

let favoriteRunning = false;
let favoriteRunId = null;
const FAVORITE_THRESHOLD_KEY = "favorite_score_threshold";
const DEFAULT_FAVORITE_THRESHOLD = 80;

async function loadFavoriteThreshold() {
  const value = await chrome.storage.local.get(FAVORITE_THRESHOLD_KEY);
  const threshold = Number(value[FAVORITE_THRESHOLD_KEY]);
  return Number.isFinite(threshold) && threshold >= 0 && threshold <= 100 ? threshold : DEFAULT_FAVORITE_THRESHOLD;
}

async function scoreJob(job) {
  return post("/favorite/score", { job });
}

async function saveFavoriteSeen(seen) {
  await chrome.storage.local.set({ [FAVORITE_SEEN_KEY]: [...seen].slice(-10000) });
}

async function loadFavoriteCheckpoint() {
  const value = await chrome.storage.local.get(FAVORITE_CHECKPOINT_KEY);
  return value[FAVORITE_CHECKPOINT_KEY] || null;
}

async function saveFavoriteCheckpoint(value) {
  await chrome.storage.local.set({ [FAVORITE_CHECKPOINT_KEY]: value });
}

async function clearFavoriteCheckpoint() {
  await chrome.storage.local.remove(FAVORITE_CHECKPOINT_KEY);
}

async function reportFavorite(status) {
  try {
    await post("/favorite/status", { ...status, active: status.active ?? favoriteRunning, run_id: favoriteRunId });
  } catch { /* bridge may be restarting */ }
}

async function favorite(tab, limit, threshold, resume = null) {
  const run = await post("/favorite-runs", resume?.run_id ? { run_id: resume.run_id } : {});
  favoriteRunId = run.run_id;
  const persistedSeen = resume ? [] : await post("/favorite-runs/seen", {}).catch(() => ({ urls: [] }));
  const seen = new Set([
    ...(Array.isArray(persistedSeen) ? persistedSeen : persistedSeen.urls || []),
    ...(Array.isArray(resume?.seen) ? resume.seen : []),
  ]);
  let sequence = Number(resume?.sequence) || 0;
  let favoritedCount = Number(resume?.favorited) || 0;
  let alreadyCount = Number(resume?.already) || 0;
  let failedCount = Number(resume?.failed) || 0;
  let skippedCount = Number(resume?.skipped) || 0;
  await reportFavorite({ phase: "collecting", target: limit, count: sequence, message: resume ? `已从断点恢复，继续收藏（已完成 ${sequence} 个）` : "已开始自动收藏" });
  await saveFavoriteCheckpoint({
    version: 1,
    phase: "collecting",
    run_id: run.run_id,
    target: limit,
    tab_id: tab.id,
    window_id: tab.windowId,
    sequence,
    favorited: favoritedCount,
    already: alreadyCount,
    skipped: skippedCount,
    failed: failedCount,
    seen: [...seen],
    updated_at: new Date().toISOString(),
  });
  let hasNext = true;
  let previousPageKey = "";
  let previousStartHandled = false;
  while (favoriteRunning && hasNext && (!limit || sequence < limit)) {
    const result = await collectPage(tab.id, previousPageKey);
    const currentPageKey = pageKey(result.jobs);
    if (currentPageKey && currentPageKey === previousPageKey) break;
    previousPageKey = currentPageKey;
    let jobs = result.jobs.filter((item) => !seen.has(item.url));
    // 首次进入列表时，从右侧详情面板当前显示的岗位开始，而不是总从第一个开始。
    if (!resume && !previousStartHandled) {
      previousStartHandled = true;
      try {
        const selected = await sendTab(tab.id, { type: "current_selected" });
        const startIndex = selected?.url ? jobs.findIndex((job) => job.url === selected.url) : -1;
        if (startIndex > 0) jobs = [...jobs.slice(startIndex), ...jobs.slice(0, startIndex)];
      } catch { /* 选不中就从第一个开始 */ }
    }
    for (const item of jobs) {
      if (!favoriteRunning || (limit && sequence >= limit)) break;
      seen.add(item.url);
      await saveFavoriteSeen(seen);
      sequence += 1;
      const job = { ...item, sequence };
      try {
        const shown = await sendTab(tab.id, { type: "show_job", url: item.url });
        let outcome;
        if (!shown.ok) {
          outcome = { state: "detail_not_loaded" };
          failedCount += 1;
        } else {
          const detail = await sendTab(tab.id, { type: "read_detail", title_hint: item.title_hint || "" });
          const score = await scoreJob({
            ...detail.fields,
            job_description_raw: detail.detail_text || "",
            city: "上海",
            verification_status: "captured_jd",
          });
          const numeric = typeof score.score === "number" ? score.score : null;
          const thresholdValue = Number(threshold);
          await sendTab(tab.id, {
            type: "set_score_badge",
            url: item.url,
            score: numeric,
            threshold: thresholdValue,
            state: numeric === null || numeric < threshold ? "below_threshold" : "pass",
          }).catch(() => {});
          if (numeric === null || numeric < threshold) {
            outcome = { state: "below_threshold", score: numeric, threshold: thresholdValue, recommendation: score.recommendation, reason: numeric === null ? "no_score" : "below_threshold" };
            skippedCount += 1;
          } else {
            const favoriteResult = await sendTab(tab.id, { type: "favorite_job" });
            outcome = { ...favoriteResult, score: numeric, threshold: thresholdValue, recommendation: score.recommendation };
            if (outcome.state === "favorited") favoritedCount += 1;
            else if (outcome.state === "already") alreadyCount += 1;
            else failedCount += 1;
          }
        }
        await post(`/favorite-runs/${encodeURIComponent(run.run_id)}/job`, { job, result: outcome });
      } catch (error) {
        failedCount += 1;
        await post(`/favorite-runs/${encodeURIComponent(run.run_id)}/job`, { job, result: { state: "error", error: error.message } });
      }
      await saveFavoriteCheckpoint({
        version: 1,
        phase: "collecting",
        run_id: run.run_id,
        target: limit,
        tab_id: tab.id,
        window_id: tab.windowId,
        sequence,
        favorited: favoritedCount,
        already: alreadyCount,
        failed: failedCount,
        seen: [...seen],
        updated_at: new Date().toISOString(),
      });
      await reportFavorite({
        phase: "collecting",
        target: limit,
        count: sequence,
        favorited: favoritedCount,
        already: alreadyCount,
        skipped: skippedCount,
        failed: failedCount,
        message: `已处理 ${sequence} 个岗位（新收藏 ${favoritedCount}，已收藏 ${alreadyCount}，跳过 ${skippedCount}，失败 ${failedCount}）`,
      });
      if (favoriteRunning && (!limit || sequence < limit)) {
        await randomDelay(FAVORITE_SETTLE_MIN, FAVORITE_SETTLE_MAX);
      }
    }
    if (!favoriteRunning || (limit && sequence >= limit)) break;
    const next = await sendTab(tab.id, { type: "next_page" });
    if (!next.ok) { hasNext = false; break; }
    await delay(1600);
  }
  await post(`/favorite-runs/${encodeURIComponent(run.run_id)}/finalize`, {});
  await clearFavoriteCheckpoint();
  favoriteRunning = false;
  await reportFavorite({ active: false, phase: "completed", target: limit, count: sequence, favorited: favoritedCount, already: alreadyCount, skipped: skippedCount, failed: failedCount, message: `收藏完成，共处理 ${sequence} 个岗位（新收藏 ${favoritedCount}，已收藏 ${alreadyCount}，跳过 ${skippedCount}，失败 ${failedCount}）` });
  favoriteRunId = null;
  return run;
}

async function pollControl() {
  try {
    if (!favoriteRunning) {
      const favoriteCheckpoint = await loadFavoriteCheckpoint();
      if (favoriteCheckpoint?.phase === "collecting" && favoriteCheckpoint.tab_id) {
        const tab = await chrome.tabs.get(favoriteCheckpoint.tab_id);
        if (tab?.url?.includes("zhipin.com")) {
          favoriteRunning = true;
          loadFavoriteThreshold().then((threshold) => favorite(tab, Number(favoriteCheckpoint.target) || 0, threshold, favoriteCheckpoint)).catch(async (error) => {
            favoriteRunning = false;
            await reportFavorite({ active: false, phase: "error", message: `收藏断点恢复失败：${error.message}` });
          });
          return;
        }
      }
    }
    const response = await fetch(`${BRIDGE}/commands/claim`);
    const command = await response.json();
    if (command.action === "stop") {
      favoriteRunning = false;
      await reportFavorite({ phase: "stopping", message: "收到停止指令，当前岗位完成后停止" });
    } else if (command.action === "favorite_start" && !favoriteRunning) {
      favoriteRunning = true;
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!tab?.url?.includes("zhipin.com")) throw new Error("当前活动页不是 BOSS 岗位列表");
      const commandThreshold = Number.isFinite(Number(command.threshold)) ? Number(command.threshold) : null;
      (commandThreshold !== null ? Promise.resolve(commandThreshold) : loadFavoriteThreshold()).then((threshold) => favorite(tab, Number(command.limit) || 0, threshold)).catch(async (error) => {
        favoriteRunning = false;
        await reportFavorite({ active: false, phase: "error", message: error.message });
      });
    }
  } catch {
    /* bridge may be restarting */
  }
}

// 清理旧版（OCR 采集时期）遗留的存储键与定时器，避免重置后的配置互相干扰。
async function clearLegacyState() {
  try {
    await chrome.storage.local.remove([
      "ocr_favorite_score_threshold",
      "ocr_favorite_seen_urls",
      "ocr_favorite_checkpoint",
      "ocr_capture_checkpoint",
      "ocr_capture_seen_urls",
    ]);
    await chrome.alarms.clear("ocr-control");
  } catch { /* ignore */ }
}

chrome.runtime.onInstalled.addListener(() => {
  clearLegacyState();
  chrome.alarms.create("favorite-control", { periodInMinutes: 0.5 });
});
chrome.runtime.onStartup.addListener(() => {
  clearLegacyState();
  chrome.alarms.create("favorite-control", { periodInMinutes: 0.5 });
});
chrome.alarms.create("favorite-control", { periodInMinutes: 0.5 });
chrome.alarms.onAlarm.addListener((alarm) => { if (alarm.name === "favorite-control") pollControl(); });
pollControl();

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message.type === "favorite_start") {
    if (favoriteRunning) {
      sendResponse({ ok: false, error: "自动收藏已经在运行" });
      return false;
    }
    favoriteRunning = true;
    chrome.tabs.query({ active: true, currentWindow: true }).then(([tab]) => {
      if (!tab?.url?.includes("zhipin.com")) throw new Error("当前活动页不是 BOSS 岗位列表");
      loadFavoriteThreshold().then((threshold) => favorite(tab, Number(message.limit) || 0, threshold)).catch(async (error) => {
        favoriteRunning = false;
        await reportFavorite({ active: false, phase: "error", message: error.message });
      });
    }).catch(async (error) => {
      favoriteRunning = false;
      await reportFavorite({ active: false, phase: "error", message: error.message });
    });
    sendResponse({ ok: true, started: true });
    return false;
  }
  if (message.type === "favorite_stop") { favoriteRunning = false; sendResponse({ ok: true }); }
  if (message.type === "favorite_status") {
    fetch(`${BRIDGE}/favorite/status`).then((response) => response.json()).then((value) => sendResponse(value)).catch((error) => sendResponse({ active: false, phase: "error", message: error.message }));
    return true;
  }
});

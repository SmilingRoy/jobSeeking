const favoriteStatus = document.querySelector("#favoriteStatus");
const favoriteThreshold = document.querySelector("#favoriteThreshold");
const THRESHOLD_KEY = "ocr_favorite_score_threshold";
let timer; // 轮询状态的定时器句柄；保留以便页面卸载时可 clearInterval

function renderFavorite(value) {
  if (!value) return;
  const count = Number(value.count || 0);
  const target = Number(value.target || 0);
  const targetText = target ? `/${target}` : "（持续到列表结束）";
  const detail = value.favorited !== undefined
    ? ` · 新收藏 ${Number(value.favorited || 0)} · 已收藏 ${Number(value.already || 0)} · 跳过 ${Number(value.skipped || 0)} · 失败 ${Number(value.failed || 0)}`
    : "";
  favoriteStatus.textContent = `${value.active ? "收藏中" : value.phase === "completed" ? "已完成" : "已暂停"} · ${count}${targetText}${detail}\n${value.message || ""}`;
}

async function loadThreshold() {
  const stored = await chrome.storage.local.get(THRESHOLD_KEY);
  const value = Number(stored[THRESHOLD_KEY]);
  if (Number.isFinite(value) && value >= 0 && value <= 100) favoriteThreshold.value = String(value);
}

async function saveThreshold() {
  const value = Number(favoriteThreshold.value);
  const normalized = Number.isFinite(value) ? Math.min(100, Math.max(0, value)) : 80;
  favoriteThreshold.value = String(normalized);
  await chrome.storage.local.set({ [THRESHOLD_KEY]: normalized });
}

async function refresh() {
  try {
    const favoriteValue = await chrome.runtime.sendMessage({ type: "favorite_status" });
    renderFavorite(favoriteValue);
  } catch {
    /* 后台服务尚未就绪时忽略，下次轮询重试 */
  }
}

document.querySelector("#favoriteStart").addEventListener("click", async () => {
  try {
    await saveThreshold();
    const response = await chrome.runtime.sendMessage({ type: "favorite_start", limit: document.querySelector("#favoriteLimit").value });
    favoriteStatus.textContent = response?.ok ? "已启动，正在收藏…" : `启动失败：${response?.error || "后台未响应"}`;
  } catch (error) {
    favoriteStatus.textContent = `启动失败：${error?.message || error}`;
  }
  await refresh();
});
document.querySelector("#favoriteStop").addEventListener("click", async () => {
  try {
    await chrome.runtime.sendMessage({ type: "favorite_stop" });
    favoriteStatus.textContent = "已请求停止，当前岗位完成后暂停";
  } catch (error) {
    favoriteStatus.textContent = `停止失败：${error?.message || error}`;
  }
  await refresh();
});
favoriteThreshold.addEventListener("change", saveThreshold);

loadThreshold();
refresh();
timer = setInterval(refresh, 2000);
// 弹窗关闭后停止轮询，避免后台继续无谓的定时请求。
window.addEventListener("unload", () => clearInterval(timer));

const status = document.querySelector("#status");
const favoriteStatus = document.querySelector("#favoriteStatus");
let timer; // 轮询状态的定时器句柄；保留以便页面卸载时可 clearInterval

function render(value) {
  if (!value) return;
  const count = Number(value.count || 0);
  const target = Number(value.target || 0);
  const targetText = target ? `/${target}` : "（持续到列表结束）";
  status.textContent = `${value.active ? "采集中" : value.phase === "completed" ? "已完成" : "已暂停"} · ${count}${targetText}\n${value.message || ""}`;
}

function renderFavorite(value) {
  if (!value) return;
  const count = Number(value.count || 0);
  const target = Number(value.target || 0);
  const targetText = target ? `/${target}` : "（持续到列表结束）";
  const detail = value.favorited !== undefined
    ? ` · 新收藏 ${Number(value.favorited || 0)} · 已收藏 ${Number(value.already || 0)} · 失败 ${Number(value.failed || 0)}`
    : "";
  favoriteStatus.textContent = `${value.active ? "收藏中" : value.phase === "completed" ? "已完成" : "已暂停"} · ${count}${targetText}${detail}\n${value.message || ""}`;
}

async function refresh() {
  const value = await chrome.runtime.sendMessage({ type: "status" });
  render(value);
  const favoriteValue = await chrome.runtime.sendMessage({ type: "favorite_status" });
  renderFavorite(favoriteValue);
}

document.querySelector("#start").addEventListener("click", async () => {
  const response = await chrome.runtime.sendMessage({ type: "start", limit: document.querySelector("#limit").value });
  status.textContent = response.ok ? "已启动，正在采集…" : `启动失败：${response.error}`;
  await refresh();
});
document.querySelector("#stop").addEventListener("click", async () => {
  await chrome.runtime.sendMessage({ type: "stop" });
  status.textContent = "已请求停止，当前岗位完成后暂停";
  await refresh();
});
document.querySelector("#favoriteStart").addEventListener("click", async () => {
  const response = await chrome.runtime.sendMessage({ type: "favorite_start", limit: document.querySelector("#favoriteLimit").value });
  favoriteStatus.textContent = response.ok ? "已启动，正在收藏…" : `启动失败：${response.error}`;
  await refresh();
});
document.querySelector("#favoriteStop").addEventListener("click", async () => {
  await chrome.runtime.sendMessage({ type: "favorite_stop" });
  favoriteStatus.textContent = "已请求停止，当前岗位完成后暂停";
  await refresh();
});

refresh();
timer = setInterval(refresh, 2000);
// 弹窗关闭后停止轮询，避免后台继续无谓的定时请求。
window.addEventListener("unload", () => clearInterval(timer));

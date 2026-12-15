function canonical(url) {
  try {
    const value = new URL(url, location.href);
    if (!/^(www\.|m\.)?zhipin\.com$/i.test(value.hostname)) return null;
    if (!/^\/job_detail\/[^/]+\.html$/i.test(value.pathname)) return null;
    return `https://www.zhipin.com${value.pathname}`;
  } catch {
    return null;
  }
}

function collectJobs() {
  const seen = new Set();
  return [...document.querySelectorAll('a[href*="/job_detail/"]')].flatMap((link) => {
    const url = canonical(link.href);
    if (!url || seen.has(url)) return [];
    seen.add(url);
    const card = link.closest("li, article, .job-card, .job-list-item, .job-card-wrapper") || link;
    return [{ url, title_hint: (card.innerText || link.innerText || "").replace(/\s+/g, " ").trim().slice(0, 200) }];
  });
}

// 读取当前右侧详情面板的完整 JD 文本（需要在滚动前调用，长 JD 由 background 逐页累积）。
function detailPanelText() {
  const scope = favoriteScope();
  if (!scope) return "";
  // 优先取 JD 正文（竞品 Boss-Plus 使用 .job-sec-text），避免把 HR 信息、公司信息
  // 等整面板噪音喂给评分；取不到时退回整个详情面板文本。
  const sections = [...scope.querySelectorAll(".job-sec-text")];
  if (sections.length) {
    const text = sections.map((node) => (node.innerText || "").trim()).filter(Boolean).join("\n").trim();
    if (text) return text;
  }
  return (scope.innerText || "").replace(/\r/g, "").trim();
}

// 从卡片/详情面板文本里提取基础字段，供评分脚本使用。
function parseJobFields(fullText, titleHint) {
  const text = String(fullText || "").replace(/\s+/g, " ");
  const pick = (pattern) => {
    const match = text.match(pattern);
    return match ? match[1].trim() : "unknown";
  };
  const title = titleHint
    ? String(titleHint).split(/\s/)[0] || "unknown"
    : pick(/([^ ]*产品经理[^ ]*)/);
  return {
    title: title || "unknown",
    company: pick(/([^\s]{2,30}(?:公司|集团|科技|网络|信息|有限))/),
    salary: pick(/(\d+(?:\.\d+)?-\d+(?:\.\d+)?K(?:\s*·\s*\d+薪)?)/),
    workExperience: pick(/(经验不限|在校生|应届生|1年以内|1-3年|3-5年|5-10年|10年以上)/),
    education: pick(/(学历不限|初中及以下|中专\/中技|高中|大专|本科|硕士|博士)/),
    district: pick(/(浦东新区|徐汇区|静安区|杨浦区|闵行区|虹口区|长宁区|普陀区|松江区|嘉定区|宝山区|青浦区|奉贤区|黄浦区|金山区|崇明区)/),
  };
}

function pageState() {
  const text = (document.body?.innerText || "").slice(0, 10000);
  if (/验证码|安全验证|访问验证|请完成验证|security check/i.test(text)) return "blocked_by_security_page";
  if (/职位描述|岗位职责|任职要求|职位要求/.test(text)) return "detail_loaded";
  return "unknown";
}

function detailScroller() {
  const rightPoint = document.elementFromPoint(window.innerWidth * 0.72, window.innerHeight * 0.5);
  let ancestor = rightPoint;
  while (ancestor && ancestor !== document.body) {
    const rect = ancestor.getBoundingClientRect();
    if (rect.left > window.innerWidth * 0.38
      && rect.width > 240
      && rect.height > 240
      && ancestor.scrollHeight > ancestor.clientHeight + 40) {
      return ancestor;
    }
    ancestor = ancestor.parentElement;
  }
  const candidates = [...document.querySelectorAll("*")].filter((element) => {
    const rect = element.getBoundingClientRect();
    return rect.left > window.innerWidth * 0.42
      && rect.width > 240
      && rect.height > 240
      && element.scrollHeight > element.clientHeight + 40
      && rect.right > window.innerWidth * 0.72;
  });
  return candidates.sort((left, right) => {
    const rightDelta = (right.scrollHeight - right.clientHeight) + right.clientHeight * 0.05;
    const leftDelta = (left.scrollHeight - left.clientHeight) + left.clientHeight * 0.05;
    return rightDelta - leftDelta;
  })[0] || null;
}

// ---------- 岗位分数角标 ----------
// 在每个岗位卡片右上角显示评分（过不过阈值都显示，方便对比）。
const BADGE_CLASS = "jl-score-badge";

function ensureBadgeStyle() {
  if (document.getElementById("jl-score-badge-style")) return;
  const style = document.createElement("style");
  style.id = "jl-score-badge-style";
  style.textContent = `
    .${BADGE_CLASS} {
      position: absolute; top: 6px; right: 6px; z-index: 20;
      display: inline-flex; align-items: center; justify-content: center;
      min-width: 34px; padding: 2px 7px; border-radius: 10px;
      font: 600 12px/1.4 -apple-system, "PingFang SC", sans-serif;
      color: #fff; background: #6b7280; box-shadow: 0 1px 4px rgba(0,0,0,.25);
      pointer-events: none; letter-spacing: .02em; white-space: nowrap;
    }
    .${BADGE_CLASS}.jl-pass { background: #16a34a; }
    .${BADGE_CLASS}.jl-fail { background: #dc2626; }
    .${BADGE_CLASS}.jl-none { background: #6b7280; }
  `;
  document.documentElement.appendChild(style);
}

function findCardByUrl(url) {
  const target = canonical(url);
  if (!target) return null;
  const link = [...document.querySelectorAll('a[href*="/job_detail/"]')].find((item) => canonical(item.href) === target);
  if (!link) return null;
  return jobCardElement(link);
}

function applyScoreBadge({ url, score, threshold, state }) {
  const card = findCardByUrl(url);
  if (!card) return false;
  ensureBadgeStyle();
  const position = getComputedStyle(card).position;
  if (position === "static") card.style.position = "relative";
  let badge = card.querySelector(`.${BADGE_CLASS}`);
  if (!badge) {
    badge = document.createElement("span");
    badge.className = BADGE_CLASS;
    card.appendChild(badge);
  }
  const numeric = typeof score === "number" ? score : null;
  let cls = "jl-none";
  let text = "无分";
  if (numeric !== null) {
    const passed = typeof threshold === "number" ? numeric >= threshold : state === "favorited" || state === "already";
    cls = passed ? "jl-pass" : "jl-fail";
    text = `${numeric}${passed ? " ✓" : ""}`;
  }
  badge.className = `${BADGE_CLASS} ${cls}`;
  badge.textContent = text;
  return true;
}

function jobCardElement(link) {
  return link.closest("li, article, .job-card, .job-list-item, .job-card-wrapper") || link;
}

// 让岗位卡片在左侧列表中精确居中显示。
// 先用 scrollIntoView 兜底，再按列表容器手动计算偏移，避免嵌套滚动容器下“居中”不生效。
function centerCardInList(link) {
  const card = jobCardElement(link);
  card.scrollIntoView({ block: "center", behavior: "instant" });
  const scroller = listScroller();
  if (!scroller) return;
  const cardRect = card.getBoundingClientRect();
  const scrollerRect = scroller === document.scrollingElement
    ? { top: 0, height: window.innerHeight }
    : scroller.getBoundingClientRect();
  const viewportCenter = scrollerRect.top + scrollerRect.height / 2;
  const cardCenter = cardRect.top + cardRect.height / 2;
  const delta = cardCenter - viewportCenter;
  if (Math.abs(delta) > 2) {
    if (scroller === document.scrollingElement) window.scrollBy({ top: delta, behavior: "instant" });
    else scroller.scrollTop += delta;
  }
}

function clickJob(link) {
  centerCardInList(link);
  link.click();
  // 点击后页面可能重渲染列表或重置滚动位置，稍后再校正一次让卡片保持居中。
  setTimeout(() => {
    try { centerCardInList(link); } catch { /* 卡片可能已被重新渲染 */ }
  }, 350);
}

// 收藏按钮与 JD 文本位于右侧岗位详情面板内。BOSS 各版本容器类名不同，
// 这里采用竞品 Boss-Plus 验证过的候选集合（按从具体到宽泛的顺序匹配）。
const DETAIL_SCOPE_SELECTORS = [
  ".job-detail-section",
  ".job-detail-box",
  ".job-detail-card",
  ".job-detail-container",
  ".job-detail",
];

function favoriteScope() {
  for (const selector of DETAIL_SCOPE_SELECTORS) {
    const scope = document.querySelector(selector);
    if (scope) return scope;
  }
  return null;
}

function findFavoriteButton() {
  const scope = favoriteScope() || document;
  // 只使用精确的收藏按钮选择器，避免 [class*="btn-like"] 这类宽泛匹配命中
  // 页面里其它带 javascript: 链接的元素（点击会触发 CSP 拦截）。
  return scope.querySelector(".op-btn-like")
    || scope.querySelector(".btn-like");
}

// 与 Boss-Plus 的经验一致：active 类、aria-pressed、或文案里出现“已收藏/已感兴趣/取消收藏”都算已收藏。
function isFavorited(button) {
  if (!button) return false;
  const text = (button.textContent || "").replace(/\s+/g, "");
  return button.classList.contains("active")
    || button.getAttribute("aria-pressed") === "true"
    || /已收藏|已感兴趣|取消收藏/.test(text);
}

function detailReady() {
  return Boolean(favoriteScope() && findFavoriteButton());
}

function waitFor(condition, timeoutMs, intervalMs = 150) {
  return new Promise((resolve) => {
    const started = Date.now();
    const check = () => {
      if (condition()) return resolve(true);
      if (Date.now() - started >= timeoutMs) return resolve(false);
      setTimeout(check, intervalMs);
    };
    check();
  });
}

// 判断右侧详情面板是否显示目标岗位（标题出现在面板文本里即可）。
function detailPanelHasJob(link) {
  const scope = favoriteScope();
  if (!scope) return false;
  const hint = (link.closest("li, article, .job-card, .job-list-item, .job-card-wrapper") || link).innerText || "";
  const title = String(hint).replace(/\s+/g, " ").trim().split(" ")[0];
  if (!title) return false;
  return (scope.innerText || "").includes(title);
}

// 判断当前右侧详情面板显示的是哪个岗位（列表中的链接）。
// BOSS 列表页没有可靠的“选中”类名，改为用详情面板标题与列表卡片标题匹配。
function currentDetailJobUrl() {
  const scope = favoriteScope();
  if (!scope) return null;
  const panelText = (scope.innerText || "").replace(/\s+/g, " ");
  if (!panelText) return null;
  for (const link of document.querySelectorAll('a[href*="/job_detail/"]')) {
    const url = canonical(link.href);
    if (!url) continue;
    const card = link.closest("li, article, .job-card, .job-list-item, .job-card-wrapper") || link;
    const title = String((card.innerText || "").replace(/\s+/g, " ").trim().split(" ")[0] || "");
    if (title && title.length >= 2 && panelText.includes(title)) return url;
  }
  return null;
}

function describeElement(element) {
  if (!element) return "";
  const className = typeof element.className === "string" ? element.className : (element.getAttribute?.("class") || "");
  return `<${element.tagName?.toLowerCase()}> class="${className}" href="${element.getAttribute?.("href") || ""}" text="${(element.textContent || "").replace(/\s+/g, "").slice(0, 40)}"`;
}

// 用安全的点击方式：优先 MouseEvent 派发，避免 <a href="javascript:..."> 这类元素
// 的 .click() 触发 JS URL 导航而被页面 CSP 拦截。
function safeClick(element) {
  const events = ["mouseover", "mouseenter", "mousedown", "mouseup"];
  let view = element.ownerDocument?.defaultView || window;
  let MouseEventCtor = view.MouseEvent || MouseEvent;
  for (const type of events) {
    try {
      element.dispatchEvent(new MouseEventCtor(type, { bubbles: true, cancelable: true, view }));
    } catch {
      element.dispatchEvent(new MouseEventCtor(type, { bubbles: true, cancelable: true }));
    }
  }
  element.click();
}

async function favoriteCurrentJob() {
  const button = await waitFor(() => Boolean(findFavoriteButton()), 5000) && findFavoriteButton();
  if (!button) return { ok: false, state: "no_favorite_button" };
  if (isFavorited(button)) return { ok: true, state: "already", element: describeElement(button) };
  button.scrollIntoView({ block: "center", behavior: "instant" });
  safeClick(button);
  // 点击后轮询确认变为已收藏态；未确认不重复点击，避免把已收藏点成取消收藏。
  const confirmed = await waitFor(() => isFavorited(findFavoriteButton()), 3000);
  return confirmed
    ? { ok: true, state: "favorited", element: describeElement(button) }
    : { ok: false, state: "favorite_unconfirmed", element: describeElement(button) };
}


function listScroller() {
  const candidates = [...document.querySelectorAll("*")].filter((element) => {
    const rect = element.getBoundingClientRect();
    return rect.left < window.innerWidth * 0.62
      && rect.width > 260
      && rect.height > 260
      && element.scrollHeight > element.clientHeight + 100
      && element.querySelectorAll('a[href*="/job_detail/"]').length >= 3;
  });
  return candidates.sort((left, right) => {
    const leftLinks = left.querySelectorAll('a[href*="/job_detail/"]').length;
    const rightLinks = right.querySelectorAll('a[href*="/job_detail/"]').length;
    return rightLinks - leftLinks || (right.scrollHeight - right.clientHeight) - (left.scrollHeight - left.clientHeight);
  })[0] || (location.pathname === "/web/geek/jobs" ? document.scrollingElement : null);
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function advanceList() {
  const candidates = [...document.querySelectorAll("a,button")];
  const next = candidates.find((item) => /下一页|下一頁|next/i.test((item.innerText || item.getAttribute("aria-label") || "").trim()) && !item.disabled);
  if (next) {
    next.click();
    return { ok: true, mode: "button" };
  }

  const before = new Set(collectJobs().map((job) => job.url));
  const scroller = listScroller();
  if (!scroller) return { ok: false, reason: "list_scroller_not_found" };
  let moved = false;
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const beforeTop = scroller === document.scrollingElement ? window.scrollY : scroller.scrollTop;
    const step = Math.max((scroller.clientHeight || window.innerHeight) * 0.78, 420);
    if (scroller === document.scrollingElement) window.scrollBy({ top: step, behavior: "instant" });
    else scroller.scrollTop = Math.min(beforeTop + step, scroller.scrollHeight - scroller.clientHeight);
    await wait(1100 + attempt * 250);
    const afterTop = scroller === document.scrollingElement ? window.scrollY : scroller.scrollTop;
    moved = moved || afterTop > beforeTop + 4;
    const added = collectJobs().some((job) => !before.has(job.url));
    if (added) return { ok: true, mode: "list_scroll", moved: true, added: true, attempt: attempt + 1 };
    if (afterTop <= beforeTop + 4) break;
  }
  return moved ? { ok: true, mode: "list_scroll", moved: true, added: false } : { ok: false, reason: "list_end" };
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message.type === "collect_jobs") sendResponse({ jobs: collectJobs(), page_url: location.href });
  else if (message.type === "page_state") sendResponse({ state: pageState(), title: document.title });
  else if (message.type === "show_job") {
    const target = canonical(message.url);
    const link = [...document.querySelectorAll('a[href*="/job_detail/"]')].find((item) => canonical(item.href) === target);
    if (!link) sendResponse({ ok: false });
    else {
      const maxAttempts = 2;
      let attempt = 0;
      const tryClick = () => {
        attempt += 1;
        // 右侧面板可能已经显示着该岗位（例如列表默认选中第一项，或用户刚看过），
        // 此时点击后整页文本不变，不应判为加载失败。
        const before = document.body?.innerText || "";
        const alreadyShown = detailReady() && detailPanelHasJob(link);
        clickJob(link);
        const started = Date.now();
        let loadedAt = 0;
        const check = () => {
          const text = document.body?.innerText || "";
          const detailNow = detailPanelText();
          const loaded = /职位描述|岗位职责|任职要求|职位要求|工作职责/.test(text)
            && (text !== before || (alreadyShown && detailNow.length > 0));
          if (loaded && !loadedAt) loadedAt = Date.now();
          const stable = loadedAt && Date.now() - loadedAt >= 700;
          if (stable) {
            const scroller = detailScroller();
            // 只重置右侧详情面板的滚动，不能把左侧岗位列表滚回顶部。
            const list = listScroller();
            if (scroller && scroller !== list) scroller.scrollTop = 0;
            // 详情加载稳定后，确保目标卡片仍在列表视口中居中。
            try { centerCardInList(link); } catch { /* 卡片可能已被替换 */ }
            sendResponse({ ok: true, state: "list_detail_loaded", scrollable: Boolean(detailScroller()), attempts: attempt });
          } else if (Date.now() - started > 8000) {
            if (attempt < maxAttempts) setTimeout(tryClick, 900);
            else sendResponse({ ok: false, state: "detail_unchanged", attempts: attempt });
          } else setTimeout(check, 150);
        };
        check();
      };
      tryClick();
    }
  }
  else if (message.type === "detail_state") {
    sendResponse({ ready: detailReady(), favorited: isFavorited(findFavoriteButton()) });
  }
  else if (message.type === "set_score_badge") {
    sendResponse({ ok: applyScoreBadge(message) });
  }
  else if (message.type === "current_selected") {
    sendResponse({ url: currentDetailJobUrl() });
  }
  else if (message.type === "read_detail") {
    const text = detailPanelText();
    // 字段解析用整个面板文本（薪资/公司/经验等不在 JD 正文里），JD 正文只取 .job-sec-text。
    const panel = favoriteScope()?.innerText || text;
    const fields = parseJobFields(panel, message.title_hint);
    sendResponse({ ok: Boolean(text), detail_text: text, fields });
  }
  else if (message.type === "favorite_job") {
    favoriteCurrentJob().then(sendResponse);
    return true;
  }
  else if (message.type === "scroll_detail_page") {
    const scroller = detailScroller();
    if (!scroller) sendResponse({ moved: false, done: true });
    else {
      const before = scroller.scrollTop;
      const step = Math.max(scroller.clientHeight * 0.78, 240);
      scroller.scrollTop = Math.min(before + step, scroller.scrollHeight - scroller.clientHeight);
      const after = scroller.scrollTop;
      const moved = after > before + 4;
      sendResponse({ moved, done: after >= scroller.scrollHeight - scroller.clientHeight - 4, top: after, height: scroller.scrollHeight, viewport: scroller.clientHeight });
    }
  }
  else if (message.type === "reset_detail_scroll") {
    const scroller = detailScroller();
    const list = listScroller();
    if (scroller && scroller !== list) scroller.scrollTop = 0;
    sendResponse({ ok: true });
  }
  else if (message.type === "next_page") advanceList().then(sendResponse);
  else if (message.type === "navigate") { location.href = message.url; sendResponse({ ok: true }); }
  return true;
});

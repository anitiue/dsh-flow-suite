import { createHostUi } from "/api/flow-board/assets/host-shim.js";

const $ = (id) => document.getElementById(id);
const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
})[char]);
const dateValue = (value) => value ? new Date(value).getTime() : 0;
const formatTime = (value) => {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? String(value)
    : date.toLocaleString("zh-CN", {
      month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
    });
};
const flows = new Map();
let orders = [];
let registeredProjects = [];
let projectsError = "";
let snapshotErrors = [];
let snapshotWarnings = [];
let summaryState = {};
let projectSection = "";
let projectSearch = "";
let filter = "all";
let sortMode = "status";
let openId = null;
let flowId = "";
let hana;
let themePreference = "follow";
const statusText = { waiting: "等签字", acceptance: "待验收", signed_waiting: "已签待推进", paused: "已挂起", completed: "已完成", archived: "已完成" };
const eventText = { signed: "签字", started: "开始", corrected: "修正", paused: "暂停", completed: "完成" };
const chevron = '<svg class="project-row__chev" viewBox="0 0 16 16" fill="none" stroke="currentColor" '
  + 'stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M6 3.5 10.5 8 6 12.5"/></svg>';
const flowOf = (id) => flows.get(id);
const statusOf = (order) => {
  if (order.status === "completed" || order.status === "archived") return "completed";
  const signed = (order.signedSteps || []).includes(order.currentStepId);
  const step = flowOf(order.flowId)?.steps.find((item) => item.id === order.currentStepId);
  if (order.status === "paused") return step?.isFinal && !signed ? "acceptance" : "paused";
  if (signed) return "signed_waiting";
  return step?.isFinal ? "acceptance" : "waiting";
};
const statusPriority = { acceptance: 1, waiting: 2, paused: 3, signed_waiting: 4, completed: 5 };
const compareOrders = (a, b) => {
  if (sortMode === "status") {
    const priority = statusPriority[statusOf(a)] - statusPriority[statusOf(b)];
    if (priority) return priority;
  }
  return dateValue(b.updatedAt) - dateValue(a.updatedAt);
};
const badge = (order) => `<span class="status-badge" data-status="${statusOf(order)}">`
  + `${statusText[statusOf(order)]}</span>`
  + (order.status === "archived" ? '<span class="archive-inline">已归档</span>' : "");
function setStatus(message, kind = "") {
  const node = $("data-status");
  node.textContent = message;
  node.dataset.kind = kind;
}
function showFatalError(message) {
  let node = $("fatal-error");
  if (!node) {
    node = document.createElement("div");
    node.id = "fatal-error";
    node.setAttribute("role", "alert");
    node.style.cssText = "position:fixed;inset:0;z-index:10000;display:grid;place-content:center;gap:16px;padding:24px;background:var(--fb-bg,#fff);color:var(--fb-t1,#222);text-align:center;font:16px/1.5 sans-serif";
    const text = document.createElement("div");
    text.dataset.fatalMessage = "";
    const retry = document.createElement("button");
    retry.type = "button";
    retry.dataset.fatalRetry = "";
    retry.textContent = "重试";
    retry.addEventListener("click", () => {
      clearFatalError();
      void loadSnapshot();
    });
    node.append(text, retry);
    document.body.append(node);
  }
  node.querySelector("[data-fatal-message]").textContent = message;
}
function clearFatalError() { $("fatal-error")?.remove(); }
function renderNotices() {
  const node = $("overview-notice");
  node.textContent = [
    ...snapshotErrors.map((x) => `错误：${x}`),
    ...snapshotWarnings.map((x) => `警告：${x}`),
  ].join("\n");
  node.hidden = !node.textContent;
  $("projects-error").textContent = projectsError ? `项目数据不可用：${projectsError}` : "";
  $("projects-error").hidden = !projectsError;
}
function renderSummary() {
  const counts = { waiting: 0, acceptance: 0, paused: 0, signed_waiting: 0, completed: 0 };
  for (const order of orders) counts[statusOf(order)]++;
  const tiles = [
    ["waiting", "等签字", counts.waiting, "var(--st-waiting)"],
    ["acceptance", "待验收", counts.acceptance, "var(--st-acceptance)"],
    ["paused", "已挂起", counts.paused, "var(--st-paused)"],
    ["signed_waiting", "已签待推进", counts.signed_waiting, "var(--st-paused)"],
    ["completed", "已完成", counts.completed, "var(--st-done)"],
  ];
  $("overview-summary").innerHTML = tiles.map(([key, label, count, color]) =>
    `<button class="summary-tile" data-filter="${key}" aria-pressed="${filter === key}" style="--c:${color}">`
      + `<span class="summary-tile__label">${label}</span><span class="summary-tile__n">${count}</span></button>`
  ).join("");
}
function renderDetail(order) {
  const flow = flowOf(order.flowId);
  if (!flow) return `<div class="muted">找不到流程定义：${esc(order.flowId)}</div>`;
  const signed = new Set(order.signedSteps || []);
  const steps = flow.steps.map((step) => {
    const done = statusOf(order) === "completed" || signed.has(step.id);
    const active = !done && step.id === order.currentStepId;
    const cls = done ? "is-signed" : active ? "is-current" : "is-todo";
    const label = done ? "已签" : active ? (order.status === "paused" ? "暂停中" : "当前") : "未到";
    const stepStatus = statusOf(order) === "paused" ? "paused" : statusOf(order) === "completed" ? "done" : "running";
    return `<li class="progress-step ${cls}" style="--c:var(--st-${stepStatus})">`
      + `<span class="progress-step__mark"></span>`
      + `<span>${esc(step.name)} <span class="progress-step__who">· ${esc(step.agent || "—")}`
      + `${step.isFinal ? " · 终审" : ""}</span></span>`
      + `<span class="progress-step__state">${label}</span></li>`;
  }).join("");
  const events = (order.events || []).map((event) => `<li class="event-item">`
    + `<time>${esc(formatTime(event.at))}</time>`
    + `<div><span class="event-item__type">${esc(eventText[event.type] || event.type)}</span>`
    + `${esc(event.agent)}${event.step ? ` · ${esc(event.step)}` : ""} · `
    + `<span class="event-item__desc">${esc(event.note)}</span></div></li>`).join("");
  const pause = order.status === "paused"
    ? `<div class="paused-note">已挂起${order.pauseAgent ? ` · ${esc(order.pauseAgent)}` : ""}${order.pauseReason ? ` · ${esc(order.pauseReason)}` : ""}</div>`
    : "";
  return `<div class="detail-block">`
    + `<div class="detail-kv"><span>订单 <b>${esc(order.orderId)}</b></span>`
    + `<span>创建 <b>${esc(formatTime(order.createdAt))}</b></span>`
    + `<span>目录 <b>${esc(order.projectPath || "—")}</b></span>`
    + `<span>已签环节 <b>${signed.size}/${flow.steps.length}</b></span></div>`
    + `${pause}<h4>环节进度</h4><ol class="progress-list">${steps}</ol></div>`
    + `<div class="detail-block"><h4>最近事件</h4><ul class="event-list">`
    + `${events || '<li class="muted">暂无事件</li>'}</ul></div>`;
}
function renderProjects() {
renderSummary();
const sortButton = document.querySelector(".project-list__sort");
if (sortButton) {
sortButton.setAttribute("aria-pressed", String(sortMode === "status"));
sortButton.title = sortMode === "status" ? "当前按状态排序，点击切换为按时间" : "当前按时间排序，点击切换为按状态";
const mark = sortButton.querySelector(".project-list__sort-mark");
if (mark) mark.textContent = sortMode === "status" ? "1→5" : "时↓";
}
const rows = orders.filter((order) => filter === "all" || statusOf(order) === filter).sort(compareOrders);
$("project-list").innerHTML = rows.length ? rows.map((order) => {
const flow = flowOf(order.flowId);
if (!flow) return `<div class="project-row"><div class="project-row__main">`
  + `<div class="project-row__title"><b>${esc(order.title)}</b><span>${esc(order.orderId)}</span></div>`
  + `<span>缺少流程定义 ${esc(order.flowId)}</span></div></div>`;
const index = flow.steps.findIndex((step) => step.id === order.currentStepId);
const current = flow.steps[index];
const done = statusOf(order) === "completed";
const opened = openId === order.orderId;
const meter = flow.steps.map((step) => `<i class="${done || (order.signedSteps || []).includes(step.id) ? "done" : step.id === order.currentStepId ? "now" : ""}"></i>`).join("");
const owner = done ? "—" : order.currentOwner || "—";
const stepColor = done ? "done" : "running";
const pauseText = order.status === "paused" ? (order.pauseReason || "已挂起") : "";
const pauseSummary = pauseText.length > 40 ? `${pauseText.slice(0, 40)}…` : pauseText;
const pauseContext = [current?.name || order.currentStepId, owner !== "—" ? owner : ""]
    .filter(Boolean).join(" · ");
const pauseMeta = [order.pauseAgent, pauseSummary].filter(Boolean).join(" · ");
const pauseMark = order.status === "paused"
    ? `<span class="pause-inline" title="${esc([pauseContext, pauseMeta].filter(Boolean).join(" · "))}">`
      + `<span class="pause-inline__label">已挂起</span>`
      + `${pauseContext ? `<span class="pause-inline__context">环节：${esc(pauseContext)}</span>` : ""}`
      + `${pauseMeta ? `<span class="pause-inline__meta">暂停：${esc(pauseMeta)}</span>` : ""}</span>`
    : "";
return `<div class="project-row" data-open="${opened}">`
  + `<button class="project-row__main" data-order="${esc(order.orderId)}" aria-expanded="${opened}">`
  + `${chevron}<div class="project-row__title"><b title="${esc(order.title)}">${esc(order.title)}</b>`
  + `<span>${esc(order.orderId)}</span></div><div class="project-row__cell">${esc(flow.name)}</div>`
  + `<div class="project-row__step" style="--c:var(--st-${stepColor})">`
  + `<span class="project-row__cell">${esc(done ? "全部完成" : current?.name || order.currentStepId || "—")}</span>`
  + `<div class="step-meter">${meter}</div>`
  + `<small>${done ? flow.steps.length : Math.max(index + 1, 0)}/${flow.steps.length}</small></div>`
  + `<div class="project-row__cell project-row__owner">${esc(owner)}</div>`
  + `<div class="status-slot">${badge(order)}${pauseMark}</div>`
  + `<div class="project-row__time">${esc(formatTime(order.updatedAt))}</div></button>`
  + `<div class="project-row__detail" ${opened ? "" : "hidden"}>${opened ? renderDetail(order) : ""}</div></div>`;
}
).join("") : '<div class="muted" style="padding:24px;text-align:center">当前没有订单</div>';
}
function renderFlow() {
  const list = [...flows.values()];
  if (!list.length) {
    $("flow-picker").innerHTML = "";
    $("flow-panel").innerHTML = '<div class="muted" style="padding:24px">当前没有流程定义</div>';
    return;
  }
  if (!flows.has(flowId)) flowId = list[0].id;
  $("flow-picker").innerHTML = list.map((flow) => `<button data-flow="${esc(flow.id)}" aria-pressed="${flow.id === flowId}">${esc(flow.name)}</button>`).join("");
  const flow = flowOf(flowId);
  const finals = flow.steps.filter((step) => step.isFinal).length;
  const chips = flow.steps.map((step, index) =>
    `<span class="gate-chip ${step.isFinal ? "is-final" : ""}">`
      + `<i>${String(index + 1).padStart(2, "0")}</i>${esc(step.agent || "—")}${step.provider && step.model ? `（${esc(step.provider)} / ${esc(step.model)}）` : step.model ? `（${esc(step.model)}）` : ""}</span>`
  ).join('<span class="gate-sep">→</span>');
  const steps = flow.steps.map((step, index) => `<li class="flow-step ${step.isFinal ? "is-final" : ""}">`
    + `<div class="flow-step__rail"><span class="flow-step__no">${String(index + 1).padStart(2, "0")}</span></div>`
    + `<div class="flow-step__cell"><div class="flow-step__label">环节</div>`
    + `<div class="flow-step__name">${esc(step.name)}${step.isFinal ? '<span class="final-tag">终审</span>' : ""}${step.signRequired === false ? '<span class="final-tag">免签</span>' : ""}</div></div>`
    + `<div class="flow-step__cell"><div class="flow-step__label">负责人</div>`
    + `<div class="flow-step__agent"><span class="agent-dot">${esc((step.agent || "—").slice(0, 1))}</span>`
    + `${esc(step.agent || "—")}${step.provider && step.model ? `（${esc(step.provider)} / ${esc(step.model)}）` : step.model ? `（${esc(step.model)}）` : ""}</div><div class="flow-step__label" style="margin-top:8px">交付物</div>`
    + `<div class="flow-step__deliverable">${esc(step.deliverable)}</div></div>`
    + `<div class="flow-step__cell"><div class="flow-step__label">验收条目 · `
    + `<span class="num">${step.acceptance.length}</span></div><ul class="acceptance-list">`
    + `${step.acceptance.map((item) => `<li>${esc(item)}</li>`).join("")}</ul></div></li>`).join("");
  const meta = `<span>版本 <b>v${esc(flow.version)}</b></span>`
    + `<span>环节 <b>${flow.steps.length}</b></span><span>终审 <b>${finals}</b></span>`
    + `<span>ID <b>${esc(flow.id)}</b></span>`;
  $("flow-panel").innerHTML = `<div class="flow-head"><span class="flow-head__name">${esc(flow.name)}</span>`
    + `<span class="flow-head__meta">${meta}</span></div>`
    + `<div class="flow-gates"><div class="flow-gates__label">共 ${flow.steps.length} 道关 · 负责人</div>`
    + `<div class="flow-gates__line">${chips}</div></div><ol class="flow-steps">${steps}</ol>`;
}
const formatNumberedText = (value) => String(value || "未登记").replace(/[①-⑳]/g, (marker, offset, text) => offset === 0 || text[offset - 1] === "\n" ? marker : `\n${marker}`);
function renderRegisteredProjects() {
$("registered-count").textContent = `登记项目总数：${registeredProjects.length}`;
const summaryCount = registeredProjects.filter((project) => project.summary).length;
const notices = [];
if (summaryState.summariesStale === true) notices.push(`Flow Engine 项目登记表登记内容已更新，摘要可能已过期（${summaryCount} 项）。可更新可选摘要文件。指纹：${String(summaryState.summariesCurrentHash || "").replace(/^sha256:/, "").slice(0, 12)}`);
if (summaryState.summariesError) notices.push("摘要未读到，已回落到原文登记。");
if (summaryState.summariesMissing > 0) notices.push(`另有 ${summaryState.summariesMissing} 个项目尚无摘要`);
$("summaries-notice").textContent = notices.join(" ");
$("summaries-notice").hidden = notices.length === 0;
const sections = [...new Set(registeredProjects.map((project) => project.section))];
$("registered-section").innerHTML = '<option value="">全部分区</option>' + sections.map((section) => `<option value="${esc(section)}">${esc(section)}</option>`).join("");
$("registered-section").value = projectSection;
if (projectsError) {
$("registered-list").innerHTML = `<p role="status" class="registry-message">${esc(projectsError)}</p>`;
return;
}
const visible = registeredProjects.filter((project) =>
  (!projectSection || project.section === projectSection)
  && project.name.toLowerCase().includes(projectSearch.toLowerCase()));
const field = (label, value, key) => `<div class="registry-field" data-field="${key}">`
  + `<dt>${label}</dt><dd>${esc(["currentDevelopment", "remainingDevelopment"].includes(key)
    ? formatNumberedText(value) : value || "未登记")}</dd></div>`;
$("registered-list").innerHTML = visible.map((project) => {
const issues = Array.isArray(project.knownIssues) ? project.knownIssues : [];
const issueDetails = issues.length
    ? issues.map((issue) => `<div><span class="registry-tag">来源：「${esc(issue.sourceColumn)}」列</span> ${esc(issue.text)}</div>`).join("")
    : "未登记";
  const issueField = `<div class="registry-field" data-field="knownBugs">`
    + `<dt>已知问题（自动抽取，仅供参考）</dt><dd>${issueDetails}</dd></div>`;
const clue = project.flowClue;
const line = clue
    ? `流程单：${clue.count} 张 · 最近一单 ${formatTime(clue.latestAt)} · `
      + `记录结果：${clue.latestResult}${clue.latestOrderId ? ` · ${clue.latestOrderId}` : ""}`
    : "未关联流程单";
const originalFields = `<div class="registry-field" data-field="functionality"><dt>是什么 / 有什么用</dt>`
    + `<dd><div class="registry-function">${esc(formatNumberedText(project.functionality))}</div>`
    + `<button class="registry-expand" data-expand-function aria-expanded="false">展开全文</button></dd></div>`
    + `${field("后续开发路径", project.currentDevelopment, "currentDevelopment")}`
    + `${field("待优化 / 开发事项", project.remainingDevelopment, "remainingDevelopment")}`
    + `${field("文档位置", project.documentation, "documentation")}`;
const summary = project.summary;
const summaryFields = summary
    ? `<dl class="registry-summary">${[["功能", "function"], ["现在", "now"], ["还剩", "left"]]
      .map(([label, key]) => `<div class="registry-field" data-summary="${key}">`
        + `<dt>${label}</dt><dd>${esc(formatNumberedText(summary[key]))}</dd></div>`).join("")}</dl>`
    : `<dl class="registry-fallback">${originalFields}</dl>`;
const original = `<details class="registry-original"><summary>查看原文登记</summary><dl>`
    + `${field("版本", project.version, "originalVersion")}${originalFields}${issueField}</dl></details>`;
const summaryMark = !summary
    ? '<span class="registry-tag">无摘要</span>'
    : summaryState.summariesStale === true
      ? '<span class="registry-tag registry-stale">摘要待刷新</span>'
      : "";
return `<article class="registry-card"><header><h2>${esc(project.name)}</h2>`
    + `<span class="registry-tag" data-field="version">${esc(project.version || "未登记")}</span>`
    + `<span class="registry-tag">${esc(project.section)}</span>${summaryMark}</header>`
    + `${summaryFields}<dl class="registry-issues">${issueField}</dl>${original}`
    + `<p class="registry-clue"><span class="registry-clue__label">流程单</span>`
    + `<span>${esc(line)}</span></p></article>`;
}
).join("") || '<p class="registry-message">没有匹配的登记项目</p>';
}
$("registered-section").addEventListener("change", (event) => {
  projectSection = event.target.value;
  renderRegisteredProjects();
});
$("registered-search").addEventListener("input", (event) => {
  projectSearch = event.target.value.trim();
  renderRegisteredProjects();
});
function render() {
  renderNotices();
  renderProjects();
  renderFlow();
  renderRegisteredProjects();
}
document.addEventListener("click", (event) => {
  const button = event.target?.closest?.("button");
  if (!button) return;
  if (button.dataset.view) {
    document.querySelectorAll(".view-switch [role=tab]").forEach((tab) =>
      tab.setAttribute("aria-selected", String(tab === button)));
    $("view-overview").hidden = button.dataset.view !== "overview";
    $("view-flow").hidden = button.dataset.view !== "flow";
    $("view-projects").hidden = button.dataset.view !== "projects";
  } else if (button.dataset.refresh) {
    void loadSnapshot();
  } else if (button.hasAttribute("data-expand-function")) {
    const expanded = button.getAttribute("aria-expanded") !== "true";
    button.setAttribute("aria-expanded", String(expanded));
    button.previousElementSibling.classList.toggle("is-expanded", expanded);
    button.textContent = expanded ? "收起" : "展开全文";
  } else if (button.dataset.filter) {
    filter = filter === button.dataset.filter ? "all" : button.dataset.filter;
    renderProjects();
  } else if (button.dataset.sort) {
    sortMode = sortMode === "status" ? "time" : "status";
    renderProjects();
  } else if (button.dataset.order) {
    openId = openId === button.dataset.order ? null : button.dataset.order;
    renderProjects();
  } else if (button.dataset.flow) {
    flowId = button.dataset.flow;
    renderFlow();
  }
});
function applyTheme(snapshot) {
  document.documentElement.dataset.theme = snapshot?.theme === "dark" ? "dark" : "light";
  document.documentElement.dataset.themePreference = snapshot?.preference || themePreference;
}
async function readPreferences() {
  try {
    const response = await hana.api.fetch("/prefs");
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const prefs = await response.json();
    if (["follow", "light", "dark"].includes(prefs.themePreference)) themePreference = prefs.themePreference;
  } catch (error) {
    console.warn("Theme preference could not be read", error);
  }
  $("theme-preference").value = themePreference;
  hana.theme.setPreference(themePreference);
}
$("theme-preference").addEventListener("change", async (event) => {
  themePreference = event.target.value;
  hana.theme.setPreference(themePreference);
  applyTheme(hana.theme.getSnapshot());
  try {
    const response = await hana.api.fetch("/prefs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ themePreference }),
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
  } catch (error) {
    setStatus(`主题偏好保存失败：${error?.message || error}`, "error");
  }
});
async function loadSnapshot() {
  clearFatalError();
  setStatus("正在读取数据");
  try {
    const response = await hana.api.fetch("/snapshot");
    const data = await response.json().catch(() => ({}));
    if (!response.ok || data.ok === false && !data.snapshotFailure) {
      throw new Error(`HTTP ${response.status}: ${data.error || data.code || JSON.stringify(data)}`);
    }
    flows.clear();
    for (const flow of data.flows || []) flows.set(flow.id, flow);
    registeredProjects = Array.isArray(data.projects) ? data.projects : [];
    snapshotErrors = Array.isArray(data.errors) ? data.errors : [];
    if (data.snapshotFailure) {
      snapshotErrors.unshift(`snapshot 生成失败（${formatTime(data.snapshotFailure.at)}）：${data.snapshotFailure.reason}`);
    }
    snapshotWarnings = Array.isArray(data.warnings) ? data.warnings : [];
    summaryState = {
      summariesStale: data.summariesStale,
      summariesCurrentHash: data.summariesCurrentHash,
      summariesMissing: data.summariesMissing,
      summariesError: data.summariesError,
    };
    projectsError = data.projectsError || (!Array.isArray(data.projects) ? "缺少 projects 字段" : "");
    orders = (data.orders || []).slice().sort(compareOrders);
    openId = orders[0]?.orderId || null;
    flowId = [...flows.keys()][0] || "";
    render();
    const ageMs = Math.max(0, Date.now() - dateValue(data.generatedAt));
    const age = ageMs < 60000
      ? "刚刚"
      : ageMs < 3600000
        ? `${Math.floor(ageMs / 60000)} 分钟前`
        : `${Math.floor(ageMs / 3600000)} 小时前`;
    const old = ageMs > 5 * 60000;
    setStatus(
      `数据来源：快照 · 生成于 ${formatTime(data.generatedAt)}（${age}） · `
        + `${flows.size} 个流程 / ${orders.length} 个订单${old ? " · 快照较旧" : ""}`,
      old ? "stale" : "ok",
    );
    if (!orders.length) setStatus(`数据来源：快照 · ${age} · 当前没有订单`, "empty");
  } catch (error) {
    const reason = String(error?.message || error);
    snapshotErrors = [`看板数据生成失败：${reason}`];
    setStatus(`看板数据生成失败：${reason}`, "error");
    showFatalError(`看板数据生成失败：${reason}`);
    registeredProjects = [];
    projectsError = "snapshot 暂不可用";
    renderNotices();
    $("project-list").innerHTML = '<div class="muted" style="padding:24px;text-align:center">数据读取失败，请检查快照路由与数据权限。</div>';
    $("flow-picker").innerHTML = "";
    $("flow-panel").innerHTML = '<div class="muted" style="padding:24px">流程数据不可用</div>';
    renderRegisteredProjects();
  }
}
async function init() {
  try {
    hana = createHostUi();
    hana.ready?.();
    window.parent.postMessage({ type: "flow-board-ready" }, window.location.origin);
    await readPreferences();
    applyTheme(hana.theme.getSnapshot());
    hana.theme.subscribe((next) => {
      if (themePreference === "follow") applyTheme(next);
    });
    await loadSnapshot();
  } catch (error) {
    setStatus(`页面初始化失败：${error?.message || error}`, "error");
  }
}
init();

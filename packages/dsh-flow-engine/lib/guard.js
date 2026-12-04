import path from 'node:path';
import * as core from './core.js';

function agentProject(agent, workingDirectory) {
  let value;
  try { value = workingDirectory?.get?.(agent?.session); } catch { value = null; }
  value ||= agent?.session?.header?.cwd;
  return value ? core.normalizedProject(value) : null;
}
function parentSessionId(agent) {
  const parent = agent?.session?.header?.parentSession;
  if (!parent) return null;
  if (typeof parent === 'string') return parent;
  return core.sessionIdOf(parent?.session ? parent : { session: parent });
}
function viewFor(agent, options) {
  const paths = core.ensureStore(options.dataDir, options.seedDir);
  const project = agentProject(agent, options.workingDirectory);
  return { paths, project, ...core.sessionView(paths, core.sessionIdOf(agent), project) };
}
function inheritedOrder(view, agent) {
  const parentId = parentSessionId(agent);
  if (!parentId || !view.project) return null;
  const parentSelectedId = core.loadSessions(view.paths)[parentId]?.current_order_id;
  if (!parentSelectedId) return null;
  return view.running.find((order) => order.manifest.order_id === parentSelectedId
    && order.manifest.owner_session === parentId
    && core.projectMatch(core.normalizedProject(order.manifest.project_path), view.project)
    && core.projectMatch(view.project, core.normalizedProject(order.manifest.project_path))) || null;
}
/**
 * 本会话当前单：先看 cwd 是否命中（view.current），否则按会话选择兜底。
 *
 * 兜底只从已加载的运行中单里取，绝不重新 loadOrder：完成/归档后 sessions.json
 * 仍保留选择记录（SPEC：完成、作废或归档的选择记录不再作为当前运行单），
 * 重新读盘会抛「订单不存在」，把派发和写入整体拦死。
 *
 * 会话切到与订单项目无关的目录时不跟随，保持项目级单据隔离。
 */
function currentOrder(view, sessionId, agent) {
  if (view.current) return view.current;
  const inherited = inheritedOrder(view, agent);
  if (inherited) return inherited;
  if (!sessionId) return null;
  const selectedId = core.loadSessions(view.paths)[sessionId]?.current_order_id;
  if (!selectedId) return null;
  const order = view.running.find((item) => item.manifest.order_id === selectedId && item.manifest.owner_session === sessionId);
  if (!order) return null;
  if (view.project) {
    const projectRoot = core.normalizedProject(order.manifest.project_path);
    if (!core.projectMatch(projectRoot, view.project) && !core.projectMatch(view.project, projectRoot)) return null;
  }
  return order;
}
function label(order) {
  const summary = core.orderSummary(order);
  return `${summary.order_id} — ${summary.flow_id} ${summary.flow_version} — ${summary.current_step?.name || summary.current_step_id}`;
}
function projectOrders(view) {
  return view.project ? view.running.filter((order) => core.projectMatch(core.normalizedProject(order.manifest.project_path), view.project)).sort((a, b) => b.manifest.project_path.length - a.manifest.project_path.length) : [];
}
export function stateTextFor(agent, options) {
  try {
    const view = viewFor(agent, options);
    const order = currentOrder(view, core.sessionIdOf(agent), agent);
    if (order) {
      const gate = core.checkGate(order);
      const step = gate.state.steps.find((s) => s.id === gate.state.currentStepId);
      const prerequisite = gate.code === 0 ? '已签' : `未通过（${gate.reason}）`;
      const others = view.orders.filter((item) => item.manifest.order_id !== order.manifest.order_id);
      const route = step?.provider && step?.model ? ` ｜ 本环节模型：${step.provider} / ${step.model}（派发时带 subagent 的 model 参数 { provider, model }；旧会话会报 child model selection is disabled，改用 workflow 的 agent(prompt, { provider, model })）` : '';
      const hint = step?.dispatch_hint ? `\n本环节派发要求：${step.dispatch_hint}` : '';
      return `【流程】当前单：${order.manifest.order_id} ｜ 流程：${order.definition.flow_id} ${order.definition.version} ｜ 当前环节：${step?.name || gate.state.currentStepId}（${step?.agent || '?'}）${route}｜ 前置：${prerequisite} ｜ 签章：以 flow_sign / flow_check 返回为准${others.length ? `\n本会话其它运行中单：${others.map(label).join('；')}` : ''}${hint}\n订单目录交付物用 flow_artifact（name + content）写入，不要用 write 直写插件数据目录（会触发宿主沙箱提权）。`;
    }
    if (view.orders.length) return `【流程】本会话有 ${view.orders.length} 张运行中单可接：${view.orders.map(label).join('；')}；先调用 flow_use 选择一张再开始工作`;
    const nearby = projectOrders(view);
    if (nearby.length) return `【流程】你当前目录属于项目 ${nearby[0].manifest.project_path}，该项目有运行中单 ${nearby.map((order) => `${order.manifest.order_id}（当前环节 ${core.orderSummary(order).current_step?.name || '?'}）`).join('、')}，凡涉及代码（含只读排查根因）先用 flow_use 接单或确认是否为新任务`;
    return '【流程】开工前先判这一条：是否走 Flow Engine，看「这次任务是否涉及代码」，不看「要不要写文件」，也不看「是不是项目交付物」。'
      + '任一命中即属代码工作：改源码/配置/构建/依赖；读源码定位根因、比对补丁或哈希、追调用链、复现运行行为；改游戏 mod、一次性脚本、私人小工具。'
      + '只读不改、用户很急、不是项目交付物，都不是豁免理由。'
      + '角色边界：根因定位、方案选择与写码只归 CA；PE 只写现象、影响范围、验收标准与约束。'
      + '不确定时默认按代码工作处理：先 flow_use 接单，或先问需求方。确认与代码无关才不调用 Flow Engine；相关任务按流程定义选择并执行，采用简化流程前先取得用户同意。';
  } catch (error) { return `【流程】无法确认订单状态：${error.message}`; }
}
export function childFactsTextFor(agent, options) {
  try {
    const view = viewFor(agent, options);
    const parent = agent?.session?.header?.parentSession;
    const parentId = typeof parent === 'string' ? parent : core.sessionIdOf(parent?.session ? parent : { session: parent });
    const inherited = parentId ? inheritedOrder(view, agent) : null;
    const order = inherited || (parentId ? null : projectOrders(view)[0]);
    if (!order) return '';
    const state = core.deriveState(order.manifest, order.definition, order.events);
    const step = state.steps.find((s) => s.id === state.currentStepId);
    if (!step) return '';
    const prior = state.steps.slice(0, state.currentIndex).every((s) => Boolean(s.signed));
    return [
      '--- 流程硬事实（Flow Engine 自动附加，请勿改写） ---',
      `流程：${order.definition.flow_id} ${order.definition.version} | 订单：${order.manifest.order_id}`,
      `当前环节：${step.id} / ${step.name}，执行者：${step.agent}`,
      `前置签名：${prior ? '已通过' : '未通过'}`,
      `本环节验收条目：\n${step.acceptance.map((item, i) => `${i + 1}. ${item}`).join('\n')}`,
      `交付格式：${step.deliverable}`,
      ...(step.provider && step.model ? [
        `本环节要求模型：${step.provider} / ${step.model}`,
        '模型自查：若你的实际执行模型与该要求不符（例如被以主会话默认模型派出），立即停止，不要产出交付物，并把“实际模型与本环节要求不符”报告父会话。',
      ] : []),
      '完成后提交：完成声明、交付位置、每条验收条目的逐项结论。',
      '签章纪律：签署状态只能引用 flow_sign / flow_check 的真实返回；未拿到 signed 证据前，禁止声称“已签署”。',
      ...(parentId ? ['本child继承父会话当前订单；无需且不得调用 flow_use，child无权使用 flow_use。'] : []),
      '--- 流程硬事实结束 ---',
    ].join('\n');
  } catch { return ''; }
}
export function decideDispatch({ toolName, agent, options }) {
  if (!options.dispatchTools.includes(toolName) || !agent) return undefined;
  try {
    const view = viewFor(agent, options);
    const order = currentOrder(view, core.sessionIdOf(agent), agent);
    if (!order) return undefined;
    const gate = core.checkGate(order);
    if (gate.code !== 0) return `流程派发被门禁拦截（${gate.code}）：当前环节 ${gate.step?.name || gate.state.currentStepId}（${gate.step?.agent || '?'} 负责）；${gate.reason}`;
    return undefined;
  } catch (error) { return `流程保障层无法确认订单状态，已拦截派发：${error.message}`; }
}
export function decideWrite({ toolName, args = {}, agent, options }) {
  if (!options.writeTools.includes(toolName) || !agent) return undefined;
  try {
    const view = viewFor(agent, options);
    const sessionId = core.sessionIdOf(agent);
    const order = currentOrder(view, sessionId, agent);
    const targetValue = [args.file_path, args.path, args.workdir, args.cwd].find((item) => typeof item === 'string' && item.trim());
    const probeTarget = core.normalizedProject(targetValue ? path.resolve(view.project || process.cwd(), targetValue) : view.project || process.cwd());
    const projectOrdersForTarget = view.project ? view.running.filter((item) => {
      const root = core.normalizedProject(item.manifest.project_path);
      return core.projectMatch(root, probeTarget);
    }) : [];
    if (!order) {
      if (parentSessionId(agent) && projectOrdersForTarget.length) return '流程拦截：child 未能继承该项目订单（父会话无效或项目不匹配），拒绝写入';
      return undefined;
    }
    const state = core.deriveState(order.manifest, order.definition, order.events);
    const step = state.steps.find((item) => item.id === state.currentStepId);
    if (!step) throw new Error('订单没有当前环节。');
    const projectRoot = core.normalizedProject(order.manifest.project_path);
    // 相对路径以会话 cwd 为基准解析，和宿主工具的解析口径一致（SPEC：相对路径基于会话 cwd）。
    const baseDir = view.project || projectRoot;
    const value = [args.file_path, args.path, args.workdir, args.cwd].find((item) => typeof item === 'string' && item.trim());
    // 未带路径参数时（如 pwsh 不带 workdir），按当前 cwd 判定；只有连 cwd 都拿不到才拒绝。
    if (!value && !view.project) return `流程保障层无法判定写入目标路径，已拒绝写入；订单项目为 ${projectRoot}`;
    const target = core.normalizedProject(value ? path.resolve(baseDir, value) : baseDir);
    // 订单资料和项目以外的文件不属于写入门禁的范围。
    if (core.projectMatch(core.normalizedProject(view.paths.root), target) || !core.projectMatch(projectRoot, target)) return undefined;
    const child = Boolean(parentSessionId(agent));
    if (core.rolesMatch(step.agent, 'PE')) {
      if (child) return `流程拦截：${step.name} 环节归 PE；当前写入主体不能执行 PE 环节`;
      return undefined;
    }
    if (!child && order.manifest.owner_session === sessionId) return `流程拦截：${step.name} 环节归 ${step.agent}；你在本单是 PE，请派子代理来做这个环节`;
    return undefined;
  } catch (error) { return `流程保障层无法确认订单状态，已拦截写入：${error.message}`; }
}
export function createGuardOptions(config = {}, workingDirectory) {
  return { dataDir: core.resolveDataDir(config), seedDir: config.seedDir || path.resolve('flows'), workingDirectory, dispatchTools: Array.isArray(config.dispatchTools) ? config.dispatchTools : ['subagent', 'subagent_fork'], writeTools: Array.isArray(config.writeTools) ? config.writeTools : ['write', 'edit', 'str_replace_editor', 'pwsh', 'bash'] };
}

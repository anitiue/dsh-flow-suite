import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/;
const DAY = 86400000;
const HERE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const ROLE_ALIASES = Object.freeze({ captain: 'PE', implementer: 'CA', reviewer: 'DC' });
const CANONICAL_ROLES = new Set(Object.values(ROLE_ALIASES));
export function normalizeRole(role) {
  const value = String(role ?? '');
  const lower = value.toLowerCase();
  const alias = ROLE_ALIASES[lower];
  if (alias) return alias;
  const canonical = value.toUpperCase();
  return CANONICAL_ROLES.has(canonical) ? canonical : value;
}
export function rolesMatch(left, right) { return normalizeRole(left) === normalizeRole(right); }

export function assertId(value, label = 'id') {
  if (typeof value !== 'string' || !SAFE_ID.test(value)) throw new Error(`${label} 必须是 1-80 位安全标识符。`);
  return value;
}
export function assertText(value, label = '值') {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`${label}不能为空。`);
  return value.trim();
}
export function normalizedProject(value) {
  const text = assertText(value, 'project_path');
  if (text.includes('\0')) throw new Error('project_path 包含无效字符。');
  const resolved = path.resolve(text).replace(/[\\/]+$/, '') || path.parse(path.resolve(text)).root;
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}
export function pathsFor(dataDir) {
  const root = path.resolve(dataDir);
  return { root, projects: path.join(root, 'projects.md'), flows: path.join(root, 'flows'), orders: path.join(root, 'orders'), archive: path.join(root, 'archive'), bindings: path.join(root, 'bindings.json'), sessions: path.join(root, 'sessions.json'), decisions: path.join(root, 'decisions.json') };
}
export function writeJsonAtomic(file, value) {
  const temp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
  fs.renameSync(temp, file);
}
export function readJson(file) { return JSON.parse(fs.readFileSync(file, 'utf8')); }
function cleanupArchive(dir) {
  const cutoff = Date.now() - 180 * DAY;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) if (entry.isDirectory()) {
    const folder = path.join(dir, entry.name);
    try { const manifest = readJson(path.join(folder, 'manifest.json')); const date = Date.parse(manifest.archived_at || ''); if (Number.isFinite(date) && date < cutoff) fs.rmSync(folder, { recursive: true, force: true }); } catch { /* 数据不完整时保留，避免误删 */ }
  }
}
export function ensureProjectsFile(file) {
  const template = '# Flow Engine 项目登记表\n\n<!-- 每个项目一行；在分隔线下填写六列。 -->\n| 项目 | 版本 | 是什么（功能简介） | 后续开发路径 | 待优化/已知问题 | 文档位置 |\n| --- | --- | --- | --- | --- | --- |\n';
  try { fs.writeFileSync(file, template, { encoding: 'utf8', flag: 'wx' }); }
  catch (error) { if (error.code !== 'EEXIST') throw error; }
}
export function ensureStore(dataDir, seedDir = path.join(HERE, 'flows')) {
  const paths = pathsFor(dataDir);
  for (const dir of [paths.root, paths.flows, paths.orders, paths.archive]) fs.mkdirSync(dir, { recursive: true });
  ensureProjectsFile(paths.projects);
  if (!fs.existsSync(paths.bindings)) writeJsonAtomic(paths.bindings, {});
  if (!fs.existsSync(paths.sessions)) writeJsonAtomic(paths.sessions, {});
  if (!fs.existsSync(paths.decisions)) writeJsonAtomic(paths.decisions, {});
  if (fs.existsSync(seedDir)) {
    const seededNames = new Set(fs.readdirSync(seedDir).filter((item) => item.endsWith('.yaml')));
    for (const name of seededNames) {
      const target = path.join(paths.flows, name);
      if (!fs.existsSync(target)) fs.copyFileSync(path.join(seedDir, name), target);
    }
  }
  cleanupArchive(paths.archive);
  return paths;
}
export function validateDefinition(definition) {
  if (!definition || typeof definition !== 'object' || Array.isArray(definition)) throw new Error('流程定义必须是对象。');
  assertId(definition.flow_id, 'flow_id');
  for (const key of ['version', 'name', 'purpose', 'correction_policy', 'completion_criteria']) assertText(definition[key], key);
  if (!definition.report || typeof definition.report !== 'object' || Array.isArray(definition.report)) throw new Error('report 必须是对象。');
  for (const key of ['to', 'content', 'format']) assertText(definition.report[key], `report.${key}`);
  if (!Array.isArray(definition.steps) || !definition.steps.length) throw new Error('steps 至少包含一个环节。');
  const ids = new Set(); let finals = 0;
  for (const step of definition.steps) {
    if (!step || typeof step !== 'object' || Array.isArray(step)) throw new Error('每个环节必须是对象。');
    assertId(step.id, 'step.id'); if (ids.has(step.id)) throw new Error(`环节标识重复：${step.id}`); ids.add(step.id);
    for (const key of ['name', 'agent', 'deliverable']) assertText(step[key], `step.${key}`);
    if (!Array.isArray(step.acceptance) || !step.acceptance.length || step.acceptance.some((x) => typeof x !== 'string' || !x.trim())) throw new Error(`环节 ${step.id} 至少需要一条验收内容。`);
    if (step.is_final === true) finals++;
    if (step.sign_required === false && step.is_final !== true) throw new Error(`免签环节 ${step.id} 必须是最终环节。`);
    if (step.completion_artifact !== undefined) {
      assertText(step.completion_artifact, `step.${step.id}.completion_artifact`);
      if (!/^[A-Za-z0-9._-]+$/.test(step.completion_artifact) || step.completion_artifact === '.' || step.completion_artifact === '..' || path.basename(step.completion_artifact) !== step.completion_artifact) throw new Error(`环节 ${step.id} 的 completion_artifact 必须是订单目录内的文件名。`);
    }
  }
  if (finals > 1) throw new Error('最多只能有一个最终环节。');
  return definition;
}
export function readDefinitionFile(file) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { throw new Error(`流程定义文件格式无效：${path.basename(file)}；仅支持 JSON 格式的 YAML。`); } }
export function flowFile(paths, id) { assertId(id, 'flow_id'); return path.join(paths.flows, `${id}.yaml`); }
export function loadFlow(paths, id) {
  const file = flowFile(paths, id); if (!fs.existsSync(file)) throw new Error(`找不到流程：${id}`);
  const flow = validateDefinition(readDefinitionFile(file)); if (flow.flow_id !== id) throw new Error('流程文件中的 flow_id 与文件名不一致。'); return flow;
}
export function loadBindings(paths) {
  const value = readJson(paths.bindings); if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('bindings.json 格式无效。'); return value;
}
export function appendEvent(dir, type, payload, agent) {
  const event = { timestamp: new Date().toISOString(), agent, type, ...payload };
  fs.appendFileSync(path.join(dir, 'events.jsonl'), `${JSON.stringify(event)}\n`, 'utf8'); return event;
}
export function readEvents(dir) {
  const file = path.join(dir, 'events.jsonl'); if (!fs.existsSync(file)) throw new Error('订单事件文件缺失。');
  return fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line));
}
export function loadOrder(paths, id, includeArchive = false) {
  assertId(id, 'order_id'); const directory = path.join(paths.orders, id);
  const actual = fs.existsSync(directory) ? directory : includeArchive ? path.join(paths.archive, id) : directory;
  if (!fs.existsSync(actual)) throw new Error(`订单不存在：${id}`);
  const manifest = readJson(path.join(actual, 'manifest.json')); const definition = validateDefinition(readDefinitionFile(path.join(actual, 'definition.yaml')));
  if (manifest.order_id !== id) throw new Error('订单清单标识与目录不一致。');
  return { directory: actual, manifest, definition, events: readEvents(actual) };
}
export function deriveState(manifest, definition, events) {
  const steps = definition.steps.map((step) => ({ ...step, signed: null }));
  let status = manifest.status || 'running'; let currentStepId = manifest.current_step_id || steps[0]?.id || null;
  for (const event of events) {
    if (event.type === 'signed') { const step = steps.find((item) => item.id === event.step_id); if (step) step.signed = event; }
    else if (event.type === 'corrected') { const index = steps.findIndex((item) => item.id === event.affected_step_id); if (index >= 0) for (const step of steps.slice(index)) step.signed = null; }
    else if (['paused', 'resumed', 'completed', 'closed', 'archived'].includes(event.type)) status = ({ paused: 'paused', resumed: 'running', completed: 'completed', closed: 'closed', archived: 'archived' })[event.type];
  }
  return { status, currentStepId, currentIndex: steps.findIndex((item) => item.id === currentStepId), steps };
}
export function checkGate({ definition, manifest, events, role }) {
  const state = deriveState(manifest, definition, events);
  if (state.status !== 'running') return { code: 12, reason: `订单状态为 ${state.status}。`, state };
  const step = state.steps.find((item) => item.id === state.currentStepId);
  if (!step) return { code: 13, reason: '订单没有当前环节。', state };
  if (step.signed) return { code: 14, reason: `当前环节 ${step.id} 已签名。`, step, state };
  if (role !== undefined && !rolesMatch(step.agent, role)) return { code: 11, reason: `当前环节 ${step.id} 负责人为 ${step.agent}。`, step, state };
  const missing = state.steps.slice(0, state.currentIndex).find((item) => !item.signed);
  if (missing) return { code: 10, reason: `前置环节 ${missing.id}（${missing.name}）尚未签名。`, step, state, missing };
  return { code: 0, reason: '门禁通过。', step, state };
}
export function projectMatch(bound, candidate) {
  const relative = path.relative(bound, candidate);
  return relative === '' || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative));
}
export function findBinding(paths, candidate) {
  const bindings = loadBindings(paths); const project = normalizedProject(candidate);
  const matches = Object.keys(bindings).filter((key) => projectMatch(normalizedProject(key), project)).sort((a, b) => b.length - a.length);
  const key = matches[0]; return { project, binding: key ? bindings[key] : null, bindingProject: key || null, bindings };
}
export function listOrders(paths) {
  const found = [];
  for (const entry of fs.readdirSync(paths.orders, { withFileTypes: true })) if (entry.isDirectory()) {
    try { found.push(loadOrder(paths, entry.name)); }
    catch (error) { throw new Error(`无法读取订单 ${entry.name}，需人工修复或移除损坏订单：${error.message}`, { cause: error }); }
  }
  return found;
}
export function sessionIdOf(agent) {
  const id = agent?.session?.id || agent?.session?.header?.id || agent?.session?.header?.sessionId || agent?.id;
  return id == null ? null : String(id);
}
export function loadSessions(paths) {
  if (!fs.existsSync(paths.sessions)) writeJsonAtomic(paths.sessions, {});
  const value = readJson(paths.sessions);
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.values(value).some((entry) => !entry || typeof entry !== 'object' || Array.isArray(entry) || typeof entry.current_order_id !== 'string' || typeof entry.updated_at !== 'string')) throw new Error('sessions.json 格式无效。');
  return value;
}
export function setCurrentOrder(paths, sessionId, id) {
  assertText(sessionId, 'session id');
  const sessions = loadSessions(paths);
  Object.defineProperty(sessions, sessionId, { value: { current_order_id: id, updated_at: new Date().toISOString() }, enumerable: true, configurable: true, writable: true });
  writeJsonAtomic(paths.sessions, sessions);
}
export function sessionView(paths, sessionId, project) {
  const sessions = loadSessions(paths);
  const orders = listOrders(paths);
  const running = orders.filter((order) => deriveState(order.manifest, order.definition, order.events).status === 'running');
  const owned = running.filter(({ manifest }) => project && projectMatch(normalizedProject(manifest.project_path), normalizedProject(project)) && (manifest.owner_session != null ? sessionId != null && manifest.owner_session === sessionId : true));
  const id = sessionId ? sessions[sessionId]?.current_order_id : null;
  const selected = id ? orders.find((order) => order.manifest.order_id === id) : null;
  // 完成/归档后保留选择记录，但不再作为当前运行单；损坏或越权引用须报错。
  if (id && !selected && !fs.existsSync(path.join(paths.archive, id))) throw new Error(`当前订单不存在：${id}`);
  if (selected?.manifest.owner_session != null && selected.manifest.owner_session !== sessionId) throw new Error(`当前订单 ${id} 不属于本会话。`);
  const current = selected && running.includes(selected) && project && projectMatch(normalizedProject(selected.manifest.project_path), normalizedProject(project)) ? selected : null;
  return { current, orders: owned, running };
}
export function orderSummary(order) {
  const state = deriveState(order.manifest, order.definition, order.events);
  const step = state.steps.find((item) => item.id === state.currentStepId);
  return { order_id: order.manifest.order_id, flow_id: order.definition.flow_id, flow_version: order.definition.version, title: order.manifest.title, status: state.status, current_step_id: state.currentStepId, current_step: step ? { id: step.id, name: step.name, agent: step.agent } : null, steps: state.steps.map((s) => ({ id: s.id, name: s.name, signed: Boolean(s.signed) })) };
}
export function sessionSummary(paths, agent, project) {
  const view = sessionView(paths, sessionIdOf(agent), project);
  return { session_id: sessionIdOf(agent), current_order_id: view.current?.manifest.order_id || null, running_orders: view.orders.map(orderSummary) };
}
function scanOrders(paths, project, status) {
  return listOrders(paths).filter((order) => normalizedProject(order.manifest.project_path) === normalizedProject(project) && deriveState(order.manifest, order.definition, order.events).status === status);
}
export function findPausedOrdersForProject(paths, project) { return scanOrders(paths, project, 'paused').map((order) => ({ order_id: order.manifest.order_id, title: order.manifest.title, current_step_id: deriveState(order.manifest, order.definition, order.events).currentStepId })); }
export function clearOrderBindings(paths, id) {
  const bindings = loadBindings(paths); let changed = false;
  for (const [key, value] of Object.entries(bindings)) if (value?.order_id === id) { delete bindings[key]; changed = true; }
  if (changed) writeJsonAtomic(paths.bindings, bindings);
}
export function resolveDataDir(config = {}) { return path.resolve(config.dataDir || path.join(process.env.DSH_HOME || path.join(os.homedir(), '.dsh'), 'plugin-data', 'flow-engine')); }
export function actorId(exec) { const id = exec?.agent?.id || exec?.agent?.session?.header?.agentId || 'unknown'; return String(id); }
export function jsonResult(value) { return JSON.stringify(value, null, 2); }

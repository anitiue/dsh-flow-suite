import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

/**
 * 模型路由覆盖层。
 *
 * 设计意图：流程定义（flows/*.yaml 与运行时副本）是手写文件，里面除了模型还有大量
 * 中文说明。程序化回写会丢注释、重排格式，让 diff 全是噪音。所以设置页不碰定义文件，
 * 只维护一张扁平的覆盖表；`flow_start` 冻结定义时把覆盖套上去。
 *
 * 由此得到三个性质：
 *   1. 定义文件永不被程序改写；
 *   2. 「只对新单生效」天然成立（覆盖应用在冻结那一刻）；
 *   3. 清掉覆盖表即回退到定义原值。
 */

export const OVERRIDES_FILE = 'model-overrides.json';
export const PREVIOUS_FILE = 'model-overrides.prev.json';
const MAX_PART_LENGTH = 120;
const PART = /^[A-Za-z0-9][A-Za-z0-9._:@+-]*$/;

export function overridesFile(paths) { return path.join(paths.root, OVERRIDES_FILE); }
export function previousFile(paths) { return path.join(paths.root, PREVIOUS_FILE); }
export function routeKey(flowId, stepId) { return `${flowId}/${stepId}`; }

export function splitRouteKey(key) {
  const text = String(key ?? '');
  const at = text.indexOf('/');
  if (at <= 0 || at === text.length - 1) throw new Error(`覆盖项标识无效：${text || '(空)'}`);
  return { flowId: text.slice(0, at), stepId: text.slice(at + 1) };
}

export function assertRoutePart(value, label) {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`${label} 不能为空。`);
  const text = value.trim();
  if (text.length > MAX_PART_LENGTH) throw new Error(`${label} 过长（上限 ${MAX_PART_LENGTH} 字符）。`);
  if (!PART.test(text)) throw new Error(`${label} 含不允许的字符：${text}`);
  return text;
}

export function emptyStore() { return { version: 1, routes: {} }; }

function normalizeEntry(value) {
  return {
    provider: assertRoutePart(value?.provider, 'provider'),
    model: assertRoutePart(value?.model, 'model'),
    updatedAt: typeof value?.updatedAt === 'string' ? value.updatedAt : null,
    note: typeof value?.note === 'string' ? value.note.slice(0, 200) : '',
  };
}

/** 读取覆盖表。文件缺失/损坏都退化为空表，绝不因为这里出问题让流程不可用。 */
export function readStore(paths) {
  const file = overridesFile(paths);
  if (!fs.existsSync(file)) return emptyStore();
  let raw;
  try { raw = JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch { return { ...emptyStore(), error: `${OVERRIDES_FILE} 不是合法 JSON，已按空表处理（流程按定义原值运行）。` }; }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ...emptyStore(), error: `${OVERRIDES_FILE} 结构无效，已按空表处理。` };
  const routes = {};
  const skipped = [];
  for (const [key, value] of Object.entries(raw.routes && typeof raw.routes === 'object' ? raw.routes : {})) {
    try {
      splitRouteKey(key);
      routes[key] = normalizeEntry(value);
    } catch { skipped.push(key); }
  }
  return skipped.length ? { version: 1, routes, error: `已忽略 ${skipped.length} 条格式无效的覆盖项：${skipped.slice(0, 5).join('、')}` } : { version: 1, routes };
}

/** 原子写；写前把上一版留成 prev，改错了能翻回来。 */
export function writeStore(paths, store) {
  const file = overridesFile(paths);
  if (fs.existsSync(file)) {
    try { fs.copyFileSync(file, previousFile(paths)); } catch { /* 备份失败不阻断主写入 */ }
  }
  const temp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify({ version: 1, routes: store.routes }, null, 2)}\n`, 'utf8');
  fs.renameSync(temp, file);
}

/**
 * 写一条覆盖。`model` 传 null / 空串表示清除该条、回到定义原值。
 * 返回写入后的整张表。
 */
export function setRoute(paths, { flowId, stepId, provider, model, note }) {
  const key = routeKey(assertRoutePart(flowId, 'flow_id'), assertRoutePart(stepId, 'step_id'));
  const store = readStore(paths);
  const clearing = model === null || model === undefined || String(model).trim() === '';
  if (clearing) delete store.routes[key];
  else store.routes[key] = { provider: assertRoutePart(provider, 'provider'), model: assertRoutePart(model, 'model'), updatedAt: new Date().toISOString(), note: typeof note === 'string' ? note.slice(0, 200) : '' };
  writeStore(paths, store);
  return store;
}

const QUOTES = ["'", '"'];

/**
 * dispatch_hint 里重复写了一份 `{ provider: 'x', model: 'y' }` 示例。
 * 只改步骤字段不改正文，PE 读到的派发说明仍是旧模型——所以这里同步替换。
 * 一处都没替换到（正文写法变了）时，前置一行显式声明兜底，保证说明与字段不再矛盾。
 */
export function rewriteHint(hint, previous, override) {
  if (typeof hint !== 'string' || !hint.trim()) return hint;
  let next = hint;
  for (const quote of QUOTES) {
    if (previous.provider) next = next.split(`provider: ${quote}${previous.provider}${quote}`).join(`provider: ${quote}${override.provider}${quote}`);
    if (previous.model) next = next.split(`model: ${quote}${previous.model}${quote}`).join(`model: ${quote}${override.model}${quote}`);
  }
  if (next !== hint) return next;
  if (hint.includes(override.provider) && hint.includes(override.model)) return hint;
  return `【生效模型已由设置页覆盖为 ${override.provider} / ${override.model}，下文示例以此为准】${hint}`;
}

/**
 * 把覆盖套到定义上。覆盖可派发环节，即使定义未指定模型。
 * 返回新对象，不修改入参。
 */
export function isDispatchableStep(step) {
  const role = String(step?.agent ?? '').trim().toUpperCase();
  return role !== 'PE' && role !== 'CAPTAIN' && (step?.dispatchable === true || Boolean(role && step?.dispatchable !== false));
}

export function applyToDefinition(flow, routes) {
  if (!flow || typeof flow !== 'object' || !routes || typeof routes !== 'object') return flow;
  let applied = 0;
  const steps = (Array.isArray(flow.steps) ? flow.steps : []).map((step) => {
    if (!step || typeof step !== 'object') return step;
    const override = routes[routeKey(flow.flow_id, step.id)];
    if (!override) return step;
    if (!isDispatchableStep(step)) return step;
    applied += 1;
    return { ...step, provider: override.provider, model: override.model, dispatch_hint: rewriteHint(step.dispatch_hint, { provider: step.provider, model: step.model }, override) };
  });
  if (!applied) return flow;
  return { ...flow, steps, overrides_applied: applied };
}

/**
 * 子代理「允许清单」是宿主另一处配置，只拦 subagent 工具的派发路径；
 * workflow 的 agent() 不受它约束。这里做尽力而为的读取，仅用于在设置页提示，
 * 读不到就返回 null（页面不显示该提示）。
 */
export function readAllowedModels(dshHome = process.env.DSH_HOME || path.join(os.homedir(), '.dsh')) {
  const root = path.join(dshHome, 'profiles');
  let profiles;
  try { profiles = fs.readdirSync(root, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name); }
  catch { return null; }
  const merged = new Map();
  let found = false;
  for (const profile of profiles) {
    let text;
    try { text = fs.readFileSync(path.join(root, profile, 'cordis.patch.yml'), 'utf8'); } catch { continue; }
    const lines = text.split(/\r?\n/);
    const start = lines.findIndex((line) => /^\s*-\s*id:\s*['"]?subagent-model-selection-settings['"]?\s*$/.test(line));
    if (start < 0) continue;
    found = true;
    const baseIndent = (lines[start].match(/^\s*/) || [''])[0].length;
    let provider = null;
    for (let index = start + 1; index < lines.length; index += 1) {
      const line = lines[index];
      if (!line.trim()) continue;
      const indent = (line.match(/^\s*/) || [''])[0].length;
      if (indent <= baseIndent && /^-\s/.test(line.trim())) break;
      const providerMatch = line.match(/^\s*(?:-\s*)?provider:\s*['"]?([^'"#\s]+)['"]?\s*$/);
      if (providerMatch) { provider = providerMatch[1]; continue; }
      const modelMatch = line.match(/^\s*(?:-\s*)?model:\s*['"]?([^'"#\s]+)['"]?\s*$/);
      if (modelMatch && provider) { merged.set(`${provider}/${modelMatch[1]}`, { provider, model: modelMatch[1] }); provider = null; }
    }
  }
  return found ? [...merged.values()] : null;
}

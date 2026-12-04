import fs from 'node:fs';
import path from 'node:path';
import { listOrders, deriveState, pathsFor, validateDefinition, readDefinitionFile } from './core.js';
import { isDispatchableStep, readStore, setRoute, readAllowedModels, overridesFile } from './model-routes.js';

/**
 * 设置页的后端：只做三件事——列出各流程环节的模型、读覆盖表、写覆盖表。
 * 写的是覆盖表，不是流程定义文件；定义文件全程只读。
 */

export const API = '/api/flow-engine/model';
const MAX_BODY = 65536;

export function stepRoute(step) {
  return { provider: typeof step?.provider === 'string' ? step.provider : null, model: typeof step?.model === 'string' ? step.model : null };
}

/** 设置页与订单快照共用派发资格判断。 */
export const isEditableStep = isDispatchableStep;

export function readFlows(paths) {
  const flows = [];
  const errors = [];
  let names = [];
  try { names = fs.readdirSync(paths.flows).filter((name) => name.endsWith('.yaml')); }
  catch (error) { return { flows, errors: [`流程目录不可读：${error.message}`] }; }
  for (const name of names.sort()) {
    const flowId = name.replace(/\.yaml$/, '');
    try {
      const flow = validateDefinition(readDefinitionFile(path.join(paths.flows, name)));
      if (flow.flow_id !== flowId) throw new Error('flow_id 与文件名不一致');
      flows.push({
        flow_id: flow.flow_id,
        version: flow.version,
        name: flow.name,
        steps: flow.steps.map((step) => ({
          id: step.id,
          name: step.name,
          agent: step.agent,
          ...stepRoute(step),
          editable: isEditableStep(step),
        })),
      });
    } catch (error) { errors.push(`${name}：${error.message}`); }
  }
  return { flows, errors };
}

export function countRunning(paths) {
  const counts = {};
  let orders = [];
  try { orders = listOrders(paths); } catch { return counts; }
  for (const order of orders) {
    try {
      if (deriveState(order.manifest, order.definition, order.events).status !== 'running') continue;
      const flowId = order.definition.flow_id;
      counts[flowId] = (counts[flowId] || 0) + 1;
    } catch { /* 单条损坏不影响整体统计 */ }
  }
  return counts;
}

function withTimeout(promise, ms, label) {
  let timer = null;
  const timeout = new Promise((resolve) => { timer = setTimeout(() => resolve({ __timeout: label }), ms); });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

function modelKeys(source) {
  if (source instanceof Map) return [...source.keys()];
  if (Array.isArray(source)) return source.map((item) => (typeof item === 'string' ? item : item?.id)).filter((item) => typeof item === 'string' && item);
  if (source && typeof source === 'object') return Object.keys(source);
  return [];
}

/**
 * 模型清单来自宿主运行时（也就是用户在 DSH 里录入的那些 API 与模型），不在这里硬编码。
 * 枚举失败时返回空清单 + 原因，页面降级为只显示当前值，不影响保存。
 */
export async function buildCatalog(llm) {
  if (!llm || typeof llm.listProviders !== 'function') return { catalog: [], catalogError: '宿主没有暴露模型目录接口，暂时读不到已录入的模型清单。' };
  try {
    const providers = await withTimeout(Promise.resolve().then(() => llm.listProviders()), 3000, 'listProviders');
    if (providers?.__timeout) return { catalog: [], catalogError: '读取模型清单超时，请稍后重试。' };
    if (!Array.isArray(providers)) return { catalog: [], catalogError: '宿主返回的模型清单格式无法识别。' };
    const catalog = [];
    for (const provider of providers) {
      const id = provider?.id;
      if (typeof id !== 'string' || !id) continue;
      let keys = modelKeys(provider?.models);
      if (!keys.length && typeof llm.listModels === 'function') {
        try {
          const result = await withTimeout(Promise.resolve().then(() => llm.listModels(id)), 2000, `listModels:${id}`);
          if (!result?.__timeout) keys = modelKeys(result);
        } catch { /* 单个通道失败不影响其它通道 */ }
      }
      catalog.push({ provider: id, label: String(provider?.name || provider?.label || id), models: keys.sort() });
    }
    catalog.sort((left, right) => left.provider.localeCompare(right.provider));
    return { catalog, catalogError: catalog.length ? null : '宿主列出的通道里没有读到任何模型。' };
  } catch (error) {
    return { catalog: [], catalogError: `读取模型清单失败：${error?.message || error}` };
  }
}

export async function buildState({ paths, llm, allowedModels }) {
  const { flows, errors } = readFlows(paths);
  const store = readStore(paths);
  if (store.error) errors.push(store.error);
  const { catalog, catalogError } = await buildCatalog(llm);
  const allowlist = allowedModels === undefined ? readAllowedModels() : allowedModels;
  return {
    ok: true,
    generatedAt: new Date().toISOString(),
    overridesFile: overridesFile(paths),
    flows,
    overrides: store.routes,
    catalog,
    catalogError,
    allowlist,
    running: countRunning(paths),
    errors,
  };
}

function isLoopback(hostname) { return hostname === 'localhost' || hostname === '::1' || hostname === '[::1]' || /^127(?:\.\d{1,3}){3}$/.test(hostname); }
function parseAuthority(value) { try { return typeof value === 'string' && value ? new URL(`http://${value}`) : null; } catch { return null; } }
export function isSameOriginRequest(request) {
  const host = parseAuthority(request.headers?.host);
  if (!host || request.headers?.['sec-fetch-site'] === 'cross-site') return false;
  const origin = request.headers?.origin;
  if (origin !== undefined) { try { if (new URL(origin).host !== host.host) return false; } catch { return false; } }
  if (isLoopback(host.hostname)) return true;
  const remote = request.socket?.remoteAddress || '';
  return isLoopback(remote.replace(/^::ffff:/, ''));
}
function sendJson(res, status, value) { res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(JSON.stringify(value)); }
async function readBody(request) {
  const chunks = []; let size = 0;
  for await (const chunk of request) { size += chunk.length; if (size > MAX_BODY) throw Object.assign(new Error('请求体过大'), { status: 413 }); chunks.push(chunk); }
  return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
}

/** 校验请求里指定的环节确实存在且可改，避免覆盖表里塞进无意义的键。 */
export function findStep(flows, flowId, stepId) {
  const flow = flows.find((item) => item.flow_id === flowId);
  if (!flow) throw Object.assign(new Error(`找不到流程：${flowId}`), { status: 404 });
  const step = flow.steps.find((item) => item.id === stepId);
  if (!step) throw Object.assign(new Error(`流程 ${flowId} 里找不到环节：${stepId}`), { status: 404 });
  if (!step.editable) throw Object.assign(new Error(`环节 ${stepId} 没有模型路由，不能设置。`), { status: 400 });
  return { flow, step };
}

export function registerSettingsApi(ctx, { dataDir }) {
  const paths = pathsFor(dataDir);
  ctx.inject(['webServer'], (webCtx) => {
    const server = webCtx.get?.('webServer') ?? webCtx.webServer;
    const llm = () => { try { return ctx.get?.('llm') ?? webCtx.get?.('llm'); } catch { return undefined; } };
    const route = (routePath, handler) => ({
      kind: 'exact',
      path: routePath,
      handler: async (request, res) => {
        if (!isSameOriginRequest(request)) return sendJson(res, 403, { ok: false, error: 'forbidden' });
        try { await handler(request, res); }
        catch (error) { sendJson(res, error.status || 500, { ok: false, error: String(error?.message || error) }); }
      },
    });
    const routes = [
      route(API, async (request, res) => {
        if (request.method === 'GET') return sendJson(res, 200, await buildState({ paths, llm: llm() }));
        if (request.method !== 'PUT') return sendJson(res, 405, { ok: false, error: 'method not allowed' });
        const body = await readBody(request);
        const { flows } = readFlows(paths);
        const { flow, step } = findStep(flows, body.flowId, body.stepId);
        if (body.model !== null && body.model !== undefined && String(body.model).trim() !== '') {
          const provider = String(body.provider ?? '').trim();
          const model = String(body.model ?? '').trim();
          const route = (await buildCatalog(llm())).catalog.find((item) => item.provider === provider);
          if (route && route.models.length && !route.models.includes(model)) {
            return sendJson(res, 400, { ok: false, error: `通道 ${provider} 下没有模型 ${model}，请从清单里选。` });
          }
        }
        setRoute(paths, { flowId: flow.flow_id, stepId: step.id, provider: body.provider, model: body.model, note: body.note });
        sendJson(res, 200, await buildState({ paths, llm: llm() }));
      }),
    ];
    for (const item of routes) {
      const label = `flow-engine: ${item.path}`;
      try {
        webCtx.effect(() => {
          let disposer;
          try { disposer = server.register(item); }
          catch (error) { webCtx.logger?.warn?.(`${label} 注册失败，已跳过该路由：${String(error?.message || error)}`); return null; }
          return typeof disposer === 'function' ? disposer : null;
        }, label);
      } catch (error) {
        webCtx.logger?.warn?.(`${label} 注册失败，已跳过该路由：${String(error?.message || error)}`);
      }
    }
  });
}

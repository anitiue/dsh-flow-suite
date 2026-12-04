import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { registerTools } from './tools.js';
import { registerSettingsApi } from './settings-api.js';
import { createGuardOptions, decideDispatch, decideWrite, stateTextFor, childFactsTextFor } from './guard.js';
import { resolveDataDir } from './core.js';
import { sessionIdOf as core_sessionId } from './core.js';

export const name = 'flow-engine';
export const inject = ['tools', 'systemPrompt', 'workingDirectory'];
const PLUGIN_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export function resolveProject(agent, explicit, ctx) {
  if (explicit) return path.resolve(explicit);
  try {
    const current = ctx?.workingDirectory?.get?.(agent?.session);
    if (current) return path.resolve(current);
  } catch { /* 非宿主测试上下文退化到会话头 */ }
  const fallback = agent?.session?.header?.cwd;
  if (fallback) return path.resolve(fallback);
  return process.cwd();
}

/**
 * 宿主无关的插件装配。defineTool 必须由入口传入宿主的真实实现，
 * 否则工具参数会以 DSL 原样发给模型，被 API 拒绝。
 */
export function applyWith(ctx, config = {}, defineTool) {
  if (typeof defineTool !== 'function') throw new TypeError('flow-engine: 需要宿主 defineTool 来编译工具参数 schema');
  const dataDir = resolveDataDir(config);
  const options = createGuardOptions({ ...config, dataDir, seedDir: path.join(PLUGIN_DIR, 'flows') }, ctx.workingDirectory);
  registerTools(ctx, config, (agent, explicit) => resolveProject(agent, explicit, ctx), defineTool, ctx);
  // 设置页后端：只写覆盖表（model-overrides.json），从不改流程定义文件。
  // webServer 通过 ctx.inject 延迟注册，宿主没有 Web 服务时工具面照常工作。
  try { registerSettingsApi(ctx, { dataDir }); }
  catch (error) { ctx.logger?.warn?.(`Flow Engine 设置页后端注册失败（不影响流程工具）：${error?.message || error}`); }
  ctx.systemPrompt.context({ name: 'flow-engine:state', order: 130, required: false, interpolate: false, text: (context) => [stateTextFor(context?.agent, options), `使用、模型配置或自定义流程教学：请先读 ${path.join(PLUGIN_DIR, 'docs', 'AGENT-GUIDE.md')}。`].filter(Boolean).join('\n') });
  ctx.tools.guard((exec) => {
    try {
      const input = { toolName: exec?.name, args: exec?.arguments, agent: exec?.agent, options };
      const reason = decideDispatch(input) || decideWrite(input);
      if (process.env.FLOW_ENGINE_GUARD_DEBUG) {
        const sid = core_sessionId(exec?.agent);
        process.stderr.write(`[flow-engine guard] tool=${exec?.name} agent=${sid} reason=${reason ? String(reason).slice(0, 60) : 'allow'}\n`);
      }
      return reason;
    }
    catch (error) { return `流程保障层无法确认订单状态，已拦截派发：${error.message}`; }
  });
  const seen = new WeakSet();
  ctx.on('agent/created', (payload) => {
    const agent = payload?.agent;
    if (!agent || typeof agent !== 'object' || seen.has(agent) || !agent.session?.header?.parentSession) return;
    seen.add(agent);
    try { agent.ctx.systemPrompt.context({ name: 'flow-engine:child-facts', order: 130, required: false, interpolate: false, text: () => childFactsTextFor(agent, options) }); }
    catch (error) { ctx.logger?.warn?.(`Flow Engine 子 agent 上下文注册失败：${error.message}`); }
  });
}

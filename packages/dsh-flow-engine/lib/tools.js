import { createToolSpecs } from './tool-specs.js';

/**
 * 把工具规格注册进宿主。defineTool 由入口传入宿主的真实实现；
 * 这里不再自行解析宿主包，避免回退成未编译的参数 DSL。
 */
export function registerTools(ctx, config, resolveProject, defineTool, pluginCtx = ctx) {
  if (typeof defineTool !== 'function') throw new TypeError('flow-engine: registerTools 需要宿主 defineTool');
  for (const spec of createToolSpecs(config, resolveProject, pluginCtx)) ctx.tools.register(defineTool(spec));
}

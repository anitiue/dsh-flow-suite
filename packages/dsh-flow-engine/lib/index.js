import { defineTool } from '@deepseek-ai/dsh-tools';
import { applyWith, inject, name, resolveProject } from './apply.js';

export { inject, name, resolveProject };

/**
 * DSH 插件入口。defineTool 必须静态导入：宿主在加载插件前安装了
 * ESM 运行时解析；用 CommonJS require 或 try/catch 回退会让工具参数
 * 保持 DSL 形态，模型 API 会以 INVALID_REQUEST 拒绝整个请求。
 */
export function apply(ctx, config = {}) {
  return applyWith(ctx, config, defineTool);
}

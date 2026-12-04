import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as core from './core.js';
import { applyToDefinition, readStore } from './model-routes.js';

const PLUGIN_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const param = (type, required = false, description = '') => ({ type, ...(required ? { required: true } : {}), ...(description ? { description } : {}) });
const objectResult = { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: value }] };
const jsonObject = () => ({ type: 'object', additionalProperties: false });
function schema(properties = {}) { return { ...properties }; }
function store(config) { return core.ensureStore(core.resolveDataDir(config), path.join(PLUGIN_DIR, 'flows')); }
function stringify(value) { return core.jsonResult(value); }
function project(args, exec, resolveProject) { return core.normalizedProject(resolveProject(exec?.agent, args.project_path)); }
function who(exec) { return core.actorId(exec); }
function orderAt(paths, id) { return core.loadOrder(paths, id); }
function gateView(order, gate) {
  const state = gate.state;
  return { order_id: order.manifest.order_id, code: gate.code, reason: gate.reason,
    current_step: gate.step ? { id: gate.step.id, name: gate.step.name, agent: gate.step.agent } : null,
    prerequisites: state.steps.map((step) => ({ id: step.id, name: step.name, signed: Boolean(step.signed), signed_by: step.signed?.agent || null, signed_at: step.signed?.timestamp || null })),
    acceptance: gate.step?.acceptance || [], deliverable: gate.step?.deliverable || null };
}
function moveToArchive(paths, order, eventType, payload, exec) {
  const state = core.deriveState(order.manifest, order.definition, order.events);
  core.appendEvent(order.directory, eventType, payload, who(exec));
  order.manifest.status = eventType === 'closed' ? 'closed' : 'archived';
  order.manifest[ eventType === 'closed' ? 'closed_at' : 'archived_at'] = new Date().toISOString();
  core.writeJsonAtomic(path.join(order.directory, 'manifest.json'), order.manifest);
  const destination = path.join(paths.archive, order.manifest.order_id);
  if (fs.existsSync(destination)) throw new Error('归档目录已存在。');
  fs.renameSync(order.directory, destination); core.clearOrderBindings(paths, order.manifest.order_id);
  return { order_id: order.manifest.order_id, status: order.manifest.status, previous_status: state.status };
}
function isChild(exec) { return Boolean(exec?.agent?.session?.header?.parentSession); }
function parentSessionId(exec) {
  const parent = exec?.agent?.session?.header?.parentSession;
  if (!parent) return null;
  return typeof parent === 'string' ? parent : core.sessionIdOf(parent?.session ? parent : { session: parent });
}
function childDenied(exec, toolName) { return isChild(exec) && !['flow_check', 'flow_sign', 'flow_artifact'].includes(toolName) ? stringify({ allowed: false, reason: '子代理已继承父会话当前订单，无需也不能调用此工具；请直接完成当前环节并回报主代理' }) : null; }
function definitions(config, resolveProject, pluginCtx) {
  const p = { project_path: param('string', false, '省略时使用当前项目目录') };
  return {
    flow_skip: { description: '请求需求方确认是否按小改动跳过流程询问。仅主代理可用。', parameters: schema({ reason: param('string', true, '说明为什么判断这是小改动') }), execute: async (args, exec) => { if (isChild(exec)) return stringify({ allowed: false, reason: '子代理无此权限，请停止并回报主代理' }); const userQuestions = pluginCtx?.userQuestions ?? pluginCtx?.get?.('userQuestions'); if (!userQuestions || typeof userQuestions.ask !== 'function') return stringify({ allowed: false, reason: '无法发起用户确认，未放行' }); try { const result = await userQuestions.ask({ questions: [{ id: 'flow-skip', question: `是否同意按小改动跳过流程？理由：${core.assertText(args.reason, 'reason')}`, options: [{ label: '同意跳过，直接做' }, { label: '还是要走流程' }] }], agent: exec.agent, wait: { callId: exec.callId } }); const selected = result?.answers?.find((answer) => answer.id === 'flow-skip')?.selected; return stringify(selected?.includes('同意跳过，直接做') ? { allowed: true } : { allowed: false, reason: '需求方未同意跳过流程，仍需走流程' }); } catch { return stringify({ allowed: false, reason: '无法发起用户确认，未放行' }); } } },
    flow_list: { description: '列出可用流程定义。使用、配模型或建新流程时先读包内 docs/AGENT-GUIDE.md。', parameters: schema(), execute(_args, exec) { const paths = store(config); const flows = fs.readdirSync(paths.flows).filter((name) => name.endsWith('.yaml')).map((name) => { const def = core.validateDefinition(core.readDefinitionFile(path.join(paths.flows, name))); return { flow_id: def.flow_id, version: def.version, name: def.name, purpose: def.purpose, steps: def.steps.map(({ id, name, agent }) => ({ id, name, agent })) }; }); return stringify({ flows }); } },
    flow_new: { description: '按需创建流程定义。仅在用户描述不清时针对缺失要点提问，不强制固定问卷。', parameters: schema({ definition: param('json', true, '完整流程定义对象') }), execute(args) { const paths = store(config); const def = core.validateDefinition(args.definition); const file = core.flowFile(paths, def.flow_id); if (fs.existsSync(file)) throw new Error(`流程已存在：${def.flow_id}`); fs.writeFileSync(file, `${JSON.stringify(def, null, 2)}\n`, 'utf8'); return stringify({ created: def.flow_id, version: def.version }); } },
    flow_bind: { description: '可选，仅作路径→流程的提示，不参与门禁判定。绑定项目到流程。', parameters: schema({ flow_id: param('string', true), ...p }), execute(args, exec) { const paths = store(config); const flow = core.loadFlow(paths, args.flow_id); const proj = project(args, exec, resolveProject); const bindings = core.loadBindings(paths); bindings[proj] = { flow_id: flow.flow_id, bound_at: new Date().toISOString(), order_id: null }; core.writeJsonAtomic(paths.bindings, bindings); return stringify({ project_path: proj, flow_id: flow.flow_id, bound: true }); } },
    flow_unbind: { description: '可选，仅作路径→流程的提示，不参与门禁判定。解除项目提示绑定。', parameters: schema(p), execute(args, exec) { const paths = store(config); const proj = project(args, exec, resolveProject); const bindings = core.loadBindings(paths); if (!bindings[proj]) throw new Error('项目没有流程绑定。'); delete bindings[proj]; core.writeJsonAtomic(paths.bindings, bindings); return stringify({ project_path: proj, unbound: true }); } },
    flow_start: { description: '按流程建单并冻结流程定义快照。', parameters: schema({ flow_id: param('string', true), title: param('string', true), order_id: param('string'), ...p }), execute(args, exec) { const paths = store(config); const flow = applyToDefinition(core.loadFlow(paths, args.flow_id), readStore(paths).routes); const proj = project(args, exec, resolveProject); const found = core.findBinding(paths, proj); core.sessionView(paths, core.sessionIdOf(exec?.agent), proj); const sessionId = core.assertText(core.sessionIdOf(exec?.agent), 'session id'); const slug = path.basename(proj).replace(/[^A-Za-z0-9_-]/g, '-').replace(/^[^A-Za-z0-9]+/, '').slice(0, 24) || 'project'; const id = core.assertId(args.order_id || `ord_${slug}_${Date.now()}`, 'order_id'); const dir = path.join(paths.orders, id); if (fs.existsSync(dir) || fs.existsSync(path.join(paths.archive, id))) throw new Error('订单标识已存在。'); const title = core.assertText(args.title, 'title'); fs.mkdirSync(dir); fs.writeFileSync(path.join(dir, 'definition.yaml'), `${JSON.stringify(flow, null, 2)}\n`, 'utf8'); const manifest = { order_id: id, flow_id: flow.flow_id, flow_version: flow.version, title, project_path: proj, status: 'running', current_step_id: flow.steps[0].id, created_at: new Date().toISOString(), created_by: who(exec), owner_session: sessionId }; core.writeJsonAtomic(path.join(dir, 'manifest.json'), manifest); core.appendEvent(dir, 'started', { flow_id: flow.flow_id, flow_version: flow.version, title, project_path: proj, ...(flow.overrides_applied ? { model_overrides_applied: flow.overrides_applied } : {}) }, who(exec)); if (found.binding) { found.bindings[found.bindingProject] = { ...found.binding, order_id: id }; core.writeJsonAtomic(paths.bindings, found.bindings); } core.setCurrentOrder(paths, sessionId, id); return stringify({ order_id: id, status: 'running', current_order_id: id, owner_session: sessionId, current_step_id: manifest.current_step_id, definition_frozen: true }); } },
    flow_use: { description: '选择本会话当前运行单；未归属的老订单可认领。', parameters: schema({ order_id: param('string', true) }), execute(args, exec) { const paths = store(config); const sessionId = core.assertText(core.sessionIdOf(exec?.agent), 'session id'); core.loadSessions(paths); const order = orderAt(paths, args.order_id); if (core.deriveState(order.manifest, order.definition, order.events).status !== 'running') throw new Error('仅运行中订单可以设为当前单。'); if (order.manifest.owner_session != null && order.manifest.owner_session !== sessionId) throw new Error('订单不属于当前会话，不能接单。'); if (order.manifest.owner_session == null) { order.manifest.owner_session = sessionId; core.writeJsonAtomic(path.join(order.directory, 'manifest.json'), order.manifest); const sessions = core.loadSessions(paths); for (const [key, value] of Object.entries(sessions)) if (key !== sessionId && value.current_order_id === args.order_id) delete sessions[key]; core.writeJsonAtomic(paths.sessions, sessions); } core.setCurrentOrder(paths, sessionId, args.order_id); return stringify({ current_order_id: args.order_id, owner_session: sessionId }); } },
    flow_artifact: { description: '把订单交付物（confirm.md / user-notes.md / maintenance-report.md 等）写入订单目录。插件内部写盘，不触发宿主沙箱提权。', parameters: schema({ name: param('string', true, '订单目录下的纯文件名，如 confirm.md'), content: param('string', true, '完整文件内容，覆盖写'), order_id: param('string', false, '省略时使用本会话当前单；子代理用父会话当前单') }), execute(args, exec) {
      const paths = store(config);
      const sessionId = core.assertText(core.sessionIdOf(exec?.agent), 'session id');
      const ownerId = isChild(exec) ? parentSessionId(exec) : sessionId;
      if (!ownerId) throw new Error('无法确定订单归属会话。');
      const orderId = args.order_id || core.loadSessions(paths)[ownerId]?.current_order_id;
      if (!orderId) throw new Error('没有当前单，无法写入交付物；请先 flow_use 接单。');
      const order = orderAt(paths, orderId);
      if (order.manifest.owner_session != null && order.manifest.owner_session !== ownerId) throw new Error('订单不属于当前会话，不能写入交付物。');
      if (core.deriveState(order.manifest, order.definition, order.events).status !== 'running') throw new Error('仅运行中订单可以写入交付物。');
      const name = core.assertText(args.name, 'name');
      if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/.test(name)) throw new Error('name 只能是订单目录下的纯文件名（字母、数字、点、下划线、连字符，不含路径分隔符）。');
      const content = typeof args.content === 'string' ? args.content : '';
      if (!content.trim()) throw new Error('content 不能为空。');
      const bytes = Buffer.byteLength(content, 'utf8');
      if (bytes > 512 * 1024) throw new Error('交付物超过 512 KB，请拆成多个文件。');
      fs.writeFileSync(path.join(order.directory, name), content.endsWith('\n') ? content : `${content}\n`, 'utf8');
      core.appendEvent(order.directory, 'artifact', { name, bytes }, who(exec));
      return stringify({ order_id: orderId, name, bytes, written: true });
    } },
    flow_check: { description: '查询订单当前环节门禁及所有前置签名。', parameters: schema({ order_id: param('string', true), actor_role: param('string') }), execute(args, exec) { const paths = store(config); try { const order = orderAt(paths, args.order_id); return stringify({ ...gateView(order, core.checkGate({ ...order, role: args.actor_role })), ...core.sessionSummary(paths, exec?.agent, project({}, exec, resolveProject)) }); } catch (error) { return stringify({ order_id: args.order_id || null, code: 13, reason: error.message, current_step: null, prerequisites: [], acceptance: [], deliverable: null }); } } },
    flow_sign: { description: '为当前环节提交签名及逐项验收结果。', parameters: schema({ order_id: param('string', true), actor_role: param('string', true), declaration: param('string', true), delivery_location: param('string', true), acceptance_results: { type: 'array', required: true, items: { type: 'object', additionalProperties: false, properties: { item: param('string', true), passed: param('boolean', true), reason: param('string') } } } }), execute(args, exec) { const paths = store(config); const order = orderAt(paths, args.order_id); if (isChild(exec)) { const parentId = parentSessionId(exec); const projectPath = core.normalizedProject(resolveProject(exec?.agent)); const selectedId = parentId ? core.loadSessions(paths)[parentId]?.current_order_id : null; if (!parentId || selectedId !== args.order_id || order.manifest.owner_session !== parentId || !core.projectMatch(core.normalizedProject(order.manifest.project_path), projectPath) || !core.projectMatch(projectPath, core.normalizedProject(order.manifest.project_path))) throw new Error('子代理只能为父会话当前订单签名，且子代理项目路径必须与订单项目匹配。'); } const gate = core.checkGate({ ...order, role: args.actor_role }); if (gate.code) throw new Error(`不能签名：${gate.reason}`); if (gate.step.sign_required === false) throw new Error(`环节 ${gate.step.id} 明确无需签名。`); if (config.enforceDistinctRoleSigners !== false) { const signerId = who(exec); const prior = gate.state.steps.find((step) => step.signed?.agent === signerId && !core.rolesMatch(step.agent, gate.step.agent)); if (prior) throw new Error(`${gate.step.name} 环节归 ${gate.step.agent}；你在本单是 ${core.normalizeRole(prior.agent)}，请派子代理来做这个环节`); } if (args.acceptance_results.length !== gate.step.acceptance.length) throw new Error('acceptance_results 数量必须与验收条目一致。'); const checked = args.acceptance_results.map((r, i) => { if (r.item !== gate.step.acceptance[i] || typeof r.passed !== 'boolean') throw new Error(`第 ${i + 1} 项必须原文匹配并提供布尔 passed。`); if (!r.passed && !String(r.reason || '').trim()) throw new Error(`第 ${i + 1} 项未通过时必须填写 reason。`); return { item: r.item, passed: r.passed, ...(r.reason ? { reason: r.reason } : {}) }; }); if (checked.some((r) => !r.passed)) throw new Error('存在未通过的验收项，不能签名。'); if (gate.step.is_final === true && gate.step.sign_required !== false) { const file = path.join(order.directory, 'knowledge-update.md'); if (!fs.existsSync(file) || !fs.readFileSync(file, 'utf8').trim()) throw new Error('最终环节签名之前必须创建非空 knowledge-update.md。'); } if (gate.step.checklist_artifact) {const notesFile = path.join(order.directory, gate.step.checklist_artifact);if (fs.existsSync(notesFile)) {const pending = fs.readFileSync(notesFile, 'utf8').split('\n').filter((line) => /^\s*[-*]\s*\[ \]/.test(line));if (pending.length) throw new Error(`还有 ${pending.length} 条中途意见没有核销（${gate.step.checklist_artifact}）：${pending[0].trim().slice(0, 60)}。已完成的标 [x]，已转返工的从登记里删掉，再签名。`);}} const signed = core.appendEvent(order.directory, 'signed', { step_id: gate.step.id, actor_role: args.actor_role, declaration: core.assertText(args.declaration, 'declaration'), delivery_location: core.assertText(args.delivery_location, 'delivery_location'), acceptance_results: checked }, who(exec)); const state = core.deriveState(order.manifest, order.definition, [...order.events, signed]); const next = state.steps.slice(state.currentIndex + 1).find((step) => !step.signed); order.manifest.current_step_id = next?.id || gate.step.id; core.writeJsonAtomic(path.join(order.directory, 'manifest.json'), order.manifest); return stringify({ order_id: args.order_id, signed_step: gate.step.id, next_step_id: order.manifest.current_step_id }); } },
    flow_correct: { description: '打回指定环节及其后续签名，并设置当前环节。', parameters: schema({ order_id: param('string', true), affected_step_id: param('string', true), correction: param('string', true), actor_role: param('string') }), execute(args, exec) {
      const paths = store(config);
      const order = orderAt(paths, args.order_id);
      const state = core.deriveState(order.manifest, order.definition, order.events);
      if (state.status !== 'running') throw new Error('仅运行中订单可以打回。');
      const steps = order.definition.steps;
      const affectedIndex = steps.findIndex((step) => step.id === args.affected_step_id);
      if (affectedIndex < 0) throw new Error('affected_step_id 不属于该流程。');
      // 返工确认只在该打扰需求方的时候发生：订单已经推进到 PE 的验收/维护环节，
      // 说明成品已交给需求方看过，此时重开执行环节必须先回方案环节确认改动。
      // DC/FV 复查发现的问题属于内部返工，直接重排修复，不打扰需求方。
      if (config.requireReworkConfirm !== false) {
        const affected = steps[affectedIndex];
        const current = steps[state.currentIndex];
        if (current && current !== affected && state.currentIndex > affectedIndex && core.rolesMatch(current.agent, 'PE') && !core.rolesMatch(affected.agent, 'PE')) {
          const planStep = [...steps.slice(0, affectedIndex)].reverse().find((step) => core.rolesMatch(step.agent, 'PE'));
          if (planStep) throw new Error(`需求方已拿到成品并提出修改：先把这次改什么、不改什么、影响面与需要重测的部分写成方案预告并向需求方确认，再回到 ${affected.name}。请用 affected_step_id='${planStep.id}'（${planStep.name}）。`);
        }
      }
      core.appendEvent(order.directory, 'corrected', { affected_step_id: args.affected_step_id, correction: core.assertText(args.correction, 'correction'), ...(args.actor_role ? { actor_role: args.actor_role } : {}) }, who(exec));
      order.manifest.current_step_id = args.affected_step_id;
      core.writeJsonAtomic(path.join(order.directory, 'manifest.json'), order.manifest);
      return stringify({ order_id: args.order_id, current_step_id: args.affected_step_id });
    } },
    flow_status: { description: '查询本会话所有运行中单、当前单及可选路径提示绑定。', parameters: schema(p), execute(args, exec) { const paths = store(config); const proj = project(args, exec, resolveProject); const summary = core.sessionSummary(paths, exec?.agent, proj); const { binding } = core.findBinding(paths, proj); return stringify({ project_path: proj, binding, ...summary, order: summary.running_orders.find((order) => order.order_id === summary.current_order_id) || null, paused_orders: core.findPausedOrdersForProject(paths, proj) }); } },
    flow_complete: { description: '所有必签环节已签名且免签维护环节交付文件齐全后完成订单。', parameters: schema({ order_id: param('string', true), acceptance_statement: param('string', true) }), execute(args, exec) { const paths = store(config); const order = orderAt(paths, args.order_id); const state = core.deriveState(order.manifest, order.definition, order.events); if (state.status !== 'running') throw new Error(`订单状态为 ${state.status}，不能完成。`); const unsigned = state.steps.find((s) => s.sign_required !== false && !s.signed); if (unsigned) throw new Error(`环节 ${unsigned.id} 尚未签名。`); for (const step of state.steps.filter((s) => s.sign_required === false)) { const file = path.join(order.directory, step.completion_artifact || ''); if (!step.completion_artifact || !fs.existsSync(file) || !fs.statSync(file).isFile() || !fs.readFileSync(file, 'utf8').trim()) throw new Error(`免签最终环节 ${step.id} 必须创建非空 ${step.completion_artifact || 'completion_artifact'}。`); } core.appendEvent(order.directory, 'completed', { acceptance_statement: core.assertText(args.acceptance_statement, 'acceptance_statement') }, who(exec)); order.manifest.status = 'completed'; core.writeJsonAtomic(path.join(order.directory, 'manifest.json'), order.manifest); return stringify({ order_id: args.order_id, status: 'completed', report: order.definition.report }); } },
    flow_close: { description: '作废运行中订单并移入归档目录。', parameters: schema({ order_id: param('string', true), reason: param('string', true) }), execute(args, exec) { const paths = store(config); const order = orderAt(paths, args.order_id); if (core.deriveState(order.manifest, order.definition, order.events).status !== 'running') throw new Error('仅运行中订单可以作废。'); return stringify(moveToArchive(paths, order, 'closed', { reason: core.assertText(args.reason, 'reason') }, exec)); } },
    flow_archive: { description: '将已完成订单移入归档目录。', parameters: schema({ order_id: param('string', true) }), execute(args, exec) { const paths = store(config); const order = orderAt(paths, args.order_id); if (core.deriveState(order.manifest, order.definition, order.events).status !== 'completed') throw new Error('仅已完成订单可以归档。'); return stringify(moveToArchive(paths, order, 'archived', {}, exec)); } },
  };
}
export function createToolSpecs(config = {}, resolveProject = (_agent, explicit) => explicit || process.cwd(), pluginCtx) {
  const defs = definitions(config, resolveProject, pluginCtx);
  return Object.entries(defs).map(([name, def]) => ({ name, description: def.description, parameters: def.parameters, output: objectResult, execute: (args, exec) => { const denied = name === 'flow_skip' ? null : childDenied(exec, name); return denied || def.execute(args || {}, exec); } }));
}
export const toolNames = ['flow_skip', 'flow_list', 'flow_new', 'flow_bind', 'flow_unbind', 'flow_start', 'flow_use', 'flow_artifact', 'flow_check', 'flow_sign', 'flow_correct', 'flow_status', 'flow_complete', 'flow_close', 'flow_archive'];

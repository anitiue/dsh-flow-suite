import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { appendEvent, ensureStore, setCurrentOrder, writeJsonAtomic } from '../lib/core.js';
import { createToolSpecs } from '../lib/tool-specs.js';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'flow-artifact-'));
const project = path.join(root, 'project');
fs.mkdirSync(project);
const dataDir = path.join(root, 'data');
const emptySeeds = path.join(root, 'empty-seeds');
fs.mkdirSync(emptySeeds);
const paths = ensureStore(dataDir, emptySeeds);
const sessionId = 'session-artifact-owner';
const orderId = 'ord_artifact_test';
const definition = {
  flow_id: 'test-artifact', version: '1', name: 'Test', purpose: 'Test',
  report: { to: 'user', content: 'done', format: 'markdown' },
  correction_policy: 'none', completion_criteria: 'signed',
  steps: [
    { id: 'confirm', name: 'Confirm', agent: 'PE', deliverable: 'notes', acceptance: ['confirmed'] },
    { id: 'deliver', name: 'Accept', agent: 'PE', deliverable: 'deliver', acceptance: ['accepted'], checklist_artifact: 'user-notes.md' },
  ],
};
const orderDir = path.join(paths.orders, orderId);
fs.mkdirSync(orderDir);
fs.writeFileSync(path.join(orderDir, 'definition.yaml'), `${JSON.stringify(definition)}\n`);
writeJsonAtomic(path.join(orderDir, 'manifest.json'), {
  order_id: orderId, flow_id: definition.flow_id, flow_version: definition.version,
  title: 'artifact', project_path: project, status: 'running', current_step_id: 'deliver',
  created_at: new Date().toISOString(), created_by: sessionId, owner_session: sessionId,
});
fs.writeFileSync(path.join(orderDir, 'events.jsonl'), '');
appendEvent(orderDir, 'signed', { step_id: 'confirm', actor_role: 'PE', declaration: 'ok', delivery_location: 'temp', acceptance_results: [{ item: 'confirmed', passed: true }] }, sessionId);
setCurrentOrder(paths, sessionId, orderId);

const tools = createToolSpecs({ dataDir, seedDir: emptySeeds }, (agent) => agent?.session?.header?.cwd || process.cwd());
const artifact = tools.find((tool) => tool.name === 'flow_artifact');
const sign = tools.find((tool) => tool.name === 'flow_sign');
const owner = { id: sessionId, session: { id: sessionId, header: { id: sessionId, cwd: project } } };
const child = { id: 'child-artifact', session: { id: 'child-artifact', header: { id: 'child-artifact', cwd: project, parentSession: sessionId } } };
const stranger = { id: 'session-stranger', session: { id: 'session-stranger', header: { id: 'session-stranger', cwd: project } } };

try {
  // 1. 主代理直接写订单目录（不经过 write 工具，因此不需要沙箱提权）
  const written = JSON.parse(artifact.execute({ name: 'confirm.md', content: '# 需求确认\n\n- 只修孤狼团本掉落\n' }, { agent: owner }));
  assert.equal(written.order_id, orderId);
  assert.equal(written.written, true);
  const confirmFile = path.join(orderDir, 'confirm.md');
  assert.equal(fs.readFileSync(confirmFile, 'utf8'), '# 需求确认\n\n- 只修孤狼团本掉落\n');
  const bytes = fs.readFileSync(confirmFile);
  assert.notDeepEqual([...bytes.subarray(0, 3)], [0xef, 0xbb, 0xbf], '交付物不得带 BOM');
  const events = fs.readFileSync(path.join(orderDir, 'events.jsonl'), 'utf8').trim().split('\n').map((line) => JSON.parse(line));
  assert.equal(events.at(-1).type, 'artifact');
  assert.equal(events.at(-1).name, 'confirm.md');

  // 2. 缺省换行补齐；同名覆盖
  artifact.execute({ name: 'confirm.md', content: 'v2' }, { agent: owner });
  assert.equal(fs.readFileSync(confirmFile, 'utf8'), 'v2\n');

  // 3. 文件名必须落在订单目录内
  assert.throws(() => artifact.execute({ name: '../escape.md', content: 'x' }, { agent: owner }), /纯文件名/);
  assert.throws(() => artifact.execute({ name: 'sub/evil.md', content: 'x' }, { agent: owner }), /纯文件名/);
  assert.throws(() => artifact.execute({ name: 'confirm.md', content: '   ' }, { agent: owner }), /content 不能为空/);
  assert.equal(fs.existsSync(path.join(root, 'escape.md')), false);

  // 4. 子代理走父会话当前单（CA/DC 也能写自己的交付物）
  const childWritten = JSON.parse(artifact.execute({ name: 'qc-report.md', content: 'child ok' }, { agent: child }));
  assert.equal(childWritten.order_id, orderId);
  assert.equal(fs.readFileSync(path.join(orderDir, 'qc-report.md'), 'utf8'), 'child ok\n');

  // 5. 别的会话不能写本单
  assert.throws(() => artifact.execute({ name: 'steal.md', content: 'x' }, { agent: stranger }), /没有当前单|不属于当前会话/);

  // 6. 与 flow_sign 的未核销校验联动：flow_artifact 写进去的 user-notes.md 照样拦签
  artifact.execute({ name: 'user-notes.md', content: '- [ ] 21:10 增加卸载脚本\n- [x] 21:11 修掉落 → client.js\n' }, { agent: owner });
  const signArgs = { order_id: orderId, actor_role: 'PE', declaration: 'accepted', delivery_location: 'order', acceptance_results: [{ item: 'accepted', passed: true }] };
  assert.throws(() => sign.execute(signArgs, { agent: owner }), /还有 1 条中途意见没有核销/);
  artifact.execute({ name: 'user-notes.md', content: '- [x] 21:10 增加卸载脚本 → install.ps1\n- [x] 21:11 修掉落 → client.js\n' }, { agent: owner });
  const signed = JSON.parse(sign.execute(signArgs, { agent: owner }));
  assert.equal(signed.order_id, orderId);

  console.log('PASS flow_artifact writes order deliverables in-process, keeps sign checklist guard intact');

  // 7. 免签维护交付物同样可由 flow_artifact 写入，flow_complete 认这个文件
  const complete = tools.find((tool) => tool.name === 'flow_complete');
  const completeDefinition = { ...definition, steps: [...definition.steps, { id: 'maintain', name: 'Maintain', agent: 'PE', deliverable: 'report', acceptance: ['维护完成'], sign_required: false, is_final: true, completion_artifact: 'maintenance-report.md' }] };
  fs.writeFileSync(path.join(orderDir, 'definition.yaml'), `${JSON.stringify(completeDefinition)}\n`);
  artifact.execute({ name: 'maintenance-report.md', content: '# 维护\n\n已完成。\n' }, { agent: owner });
  const completed = JSON.parse(complete.execute({ order_id: orderId, acceptance_statement: 'done' }, { agent: owner }));
  assert.equal(completed.status, 'completed');
  console.log('PASS flow_complete accepts a maintenance report written by flow_artifact');
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}

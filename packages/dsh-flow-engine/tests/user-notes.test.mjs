import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { appendEvent, ensureStore, writeJsonAtomic } from '../lib/core.js';
import { createToolSpecs } from '../lib/tool-specs.js';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'flow-notes-'));
const emptySeeds = path.join(root, 'empty-seeds');
fs.mkdirSync(emptySeeds);

const definition = {
  flow_id: 'notes', version: '1', name: 'Notes', purpose: 'test',
  report: { to: 'user', content: 'done', format: 'markdown' },
  correction_policy: 'none', completion_criteria: 'signed',
  steps: [
    { id: 'confirm', name: 'Confirm', agent: 'PE', deliverable: 'notes', acceptance: ['ok'] },
    { id: 'implement', name: 'Implement', agent: 'CA', deliverable: 'code', acceptance: ['ok'] },
    { id: 'deliver', name: 'Accept', agent: 'PE', deliverable: 'done', acceptance: ['ok'], checklist_artifact: 'user-notes.md' },
    { id: 'maintain', name: 'Maintain', agent: 'PE', deliverable: 'notes', acceptance: ['ok'], is_final: true, sign_required: false },
  ],
};

function makeOrder(dataDir, id) {
  const paths = ensureStore(path.join(root, dataDir), emptySeeds);
  const dir = path.join(paths.orders, id);
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, 'definition.yaml'), `${JSON.stringify(definition)}\n`);
  writeJsonAtomic(path.join(dir, 'manifest.json'), {
    order_id: id, flow_id: definition.flow_id, flow_version: definition.version,
    title: id, project_path: root, status: 'running', current_step_id: 'deliver',
    created_at: new Date().toISOString(), created_by: 's', owner_session: 's',
  });
  fs.writeFileSync(path.join(dir, 'events.jsonl'), '');
  appendEvent(dir, 'signed', { step_id: 'confirm' }, 'a');
  appendEvent(dir, 'signed', { step_id: 'implement' }, 'a');
  return { paths, dir };
}

const agent = { id: 's', session: { id: 's', header: { cwd: root } } };
const exec = { agent };
const signArgs = (orderId) => ({
  order_id: orderId, actor_role: 'PE', declaration: '验收完成', delivery_location: '交付说明',
  acceptance_results: [{ item: 'ok', passed: true, reason: 'done' }],
});

function signTool(dataDir) {
  return createToolSpecs({ seedDir: emptySeeds, dataDir }).find((item) => item.name === 'flow_sign');
}

// 1) 登记里还有未核销条目 → 不许签收
const pending = makeOrder('data-a', 'ord-pending');
fs.writeFileSync(path.join(pending.dir, 'user-notes.md'), [
  '# 中途意见登记',
  '- [x] 21:30 按钮间距偏小 → 已在 ui.js:120 调整间距',
  '- [ ] 21:35 底部留白 → 待核对',
].join('\n'));
assert.throws(() => signTool(pending.paths.root).execute(signArgs('ord-pending'), exec), /没有核销/);

// 2) 全部核销后放行
fs.writeFileSync(path.join(pending.dir, 'user-notes.md'), [
  '# 中途意见登记',
  '- [x] 21:30 按钮间距偏小 → 已在 ui.js:120 调整间距',
  '- [x] 21:35 底部留白 → 本轮已修',
].join('\n'));
const signed = JSON.parse(signTool(pending.paths.root).execute(signArgs('ord-pending'), exec));
assert.equal(signed.signed_step, 'deliver');

// 3) 本轮没有中途意见（文件不存在）→ 正常签收
const clean = makeOrder('data-b', 'ord-clean');
assert.equal(JSON.parse(signTool(clean.paths.root).execute(signArgs('ord-clean'), exec)).signed_step, 'deliver');

// 4) 没有声明 checklist_artifact 的流程不受影响
const noChecklist = path.join(root, 'data-c');
const plain = { ...definition, steps: definition.steps.map((step) => (step.id === 'deliver' ? { ...step, checklist_artifact: undefined } : step)) };
const pathsC = ensureStore(noChecklist, emptySeeds);
const dirC = path.join(pathsC.orders, 'ord-plain');
fs.mkdirSync(dirC);
fs.writeFileSync(path.join(dirC, 'definition.yaml'), `${JSON.stringify(plain)}\n`);
writeJsonAtomic(path.join(dirC, 'manifest.json'), {
  order_id: 'ord-plain', flow_id: plain.flow_id, flow_version: plain.version, title: 'plain',
  project_path: root, status: 'running', current_step_id: 'deliver',
  created_at: new Date().toISOString(), created_by: 's', owner_session: 's',
});
fs.writeFileSync(path.join(dirC, 'events.jsonl'), '');
appendEvent(dirC, 'signed', { step_id: 'confirm' }, 'a');
appendEvent(dirC, 'signed', { step_id: 'implement' }, 'a');
fs.writeFileSync(path.join(dirC, 'user-notes.md'), '- [ ] 未核销但本流程没声明\n');
assert.equal(JSON.parse(signTool(pathsC.root).execute(signArgs('ord-plain'), exec)).signed_step, 'deliver');

console.log('PASS user-notes checklist blocks acceptance until every mid-flow note is settled');

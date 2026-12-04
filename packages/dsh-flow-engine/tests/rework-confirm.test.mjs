import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { appendEvent, ensureStore, writeJsonAtomic } from '../lib/core.js';
import { createToolSpecs } from '../lib/tool-specs.js';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'flow-rework-'));
const emptySeeds = path.join(root, 'empty-seeds');
fs.mkdirSync(emptySeeds);

const definition = {
  flow_id: 'rework', version: '1', name: 'Rework', purpose: 'test',
  report: { to: 'user', content: 'done', format: 'markdown' },
  correction_policy: 'none', completion_criteria: 'signed',
  steps: [
    { id: 'confirm', name: 'Confirm', agent: 'PE', deliverable: 'notes', acceptance: ['ok'] },
    { id: 'plan', name: 'Plan', agent: 'PE', deliverable: 'plan', acceptance: ['ok'] },
    { id: 'implement', name: 'Implement', agent: 'CA', deliverable: 'code', acceptance: ['ok'] },
    { id: 'review', name: 'Check', agent: 'DC', deliverable: 'report', acceptance: ['ok'] },
    { id: 'verify', name: 'Verify', agent: 'FV', deliverable: 'report', acceptance: ['ok'] },
    { id: 'deliver', name: 'Accept', agent: 'PE', deliverable: 'done', acceptance: ['ok'] },
    { id: 'maintain', name: 'Maintain', agent: 'PE', deliverable: 'notes', acceptance: ['ok'], is_final: true, sign_required: false },
  ],
};

function makeOrder(dataDir, id, currentStep, signed = ['confirm', 'plan', 'implement']) {
  const paths = ensureStore(path.join(root, dataDir), emptySeeds);
  const dir = path.join(paths.orders, id);
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, 'definition.yaml'), `${JSON.stringify(definition)}\n`);
  writeJsonAtomic(path.join(dir, 'manifest.json'), {
    order_id: id, flow_id: definition.flow_id, flow_version: definition.version,
    title: id, project_path: root, status: 'running', current_step_id: currentStep,
    created_at: new Date().toISOString(), created_by: 's', owner_session: 's',
  });
  fs.writeFileSync(path.join(dir, 'events.jsonl'), '');
  for (const stepId of signed) appendEvent(dir, 'signed', { step_id: stepId }, 'a');
  return { paths, dir };
}

const agent = { id: 's', session: { id: 's', header: { cwd: root } } };
const exec = { agent };

function correctTool(config) {
  return createToolSpecs({ seedDir: emptySeeds, ...config }).find((item) => item.name === 'flow_correct');
}

// 1) 需求方已拿到成品（验收环节）、提出修改 → 必须先回方案预告确认
const atAccept = makeOrder('data-a', 'ord-accept', 'deliver');
const tool = correctTool({ dataDir: atAccept.paths.root });
assert.throws(() => tool.execute({ order_id: 'ord-accept', affected_step_id: 'implement', correction: '这里改一下' }, exec), /方案预告/);

// 2) 回到方案预告重新确认 → 放行
assert.equal(JSON.parse(tool.execute({ order_id: 'ord-accept', affected_step_id: 'plan', correction: '说明改动' }, exec)).current_step_id, 'plan');

// 3) 关掉开关时保持旧行为
const off = makeOrder('data-b', 'ord-off', 'deliver');
const toolOff = correctTool({ dataDir: off.paths.root, requireReworkConfirm: false });
assert.equal(JSON.parse(toolOff.execute({ order_id: 'ord-off', affected_step_id: 'implement', correction: 'x' }, exec)).current_step_id, 'implement');

// 4) 维护环节被回头（成品已验收过）→ 也要先确认
const atMaintain = makeOrder('data-c', 'ord-maintain', 'maintain', ['confirm', 'plan', 'implement', 'review', 'verify', 'deliver']);
const toolMaintain = correctTool({ dataDir: atMaintain.paths.root });
assert.throws(() => toolMaintain.execute({ order_id: 'ord-maintain', affected_step_id: 'implement', correction: '补一处' }, exec), /方案预告/);

// 5) DC/FV 内部复查发现的问题（订单还在检查/验证环节）→ 直接重排，不打扰需求方
const internal = makeOrder('data-d', 'ord-internal', 'review');
const toolInternal = correctTool({ dataDir: internal.paths.root });
assert.equal(JSON.parse(toolInternal.execute({ order_id: 'ord-internal', affected_step_id: 'implement', correction: 'DC 发现实现问题' }, exec)).current_step_id, 'implement');
const atVerify = makeOrder('data-e', 'ord-verify', 'verify', ['confirm', 'plan', 'implement', 'review']);
const toolVerify = correctTool({ dataDir: atVerify.paths.root });
assert.equal(JSON.parse(toolVerify.execute({ order_id: 'ord-verify', affected_step_id: 'implement', correction: 'FV 复核没通过' }, exec)).current_step_id, 'implement');

// 6) 首轮开工（还没推进到验收）→ 不受影响
const firstRound = makeOrder('data-f', 'ord-first', 'implement', ['confirm', 'plan']);
assert.equal(JSON.parse(correctTool({ dataDir: firstRound.paths.root }).execute({ order_id: 'ord-first', affected_step_id: 'implement', correction: '首次调整' }, exec)).current_step_id, 'implement');

console.log('PASS rework confirmation only at acceptance/maintenance; internal review rework stays friction-free');

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ensureStore, writeJsonAtomic } from '../lib/core.js';
import { stateTextFor, decideDispatch, decideWrite, createGuardOptions } from '../lib/guard.js';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'flow-trigger-context-'));
const project = path.join(root, 'project');
fs.mkdirSync(project);
const dataDir = path.join(root, 'data');
const options = createGuardOptions({ dataDir, seedDir: path.join(root, 'empty-seeds') });
const agent = { id: 'session-trigger-test', session: { id: 'session-trigger-test', header: { cwd: project } } };

try {
  const prompt = stateTextFor(agent, options);
  // 判定标准必须以「是否涉及代码」为唯一判据，并封堵三类典型绕行理由。
  assert.match(prompt, /看「这次任务是否涉及代码」/);
  assert.match(prompt, /不看「要不要写文件」/);
  assert.match(prompt, /不看「是不是项目交付物」/);
  assert.match(prompt, /读源码定位根因/);
  assert.match(prompt, /只读不改、用户很急、不是项目交付物，都不是豁免理由/);
  assert.match(prompt, /根因定位、方案选择与写码只归 CA/);
  assert.match(prompt, /不确定时默认按代码工作处理/);
  assert.match(prompt, /采用简化流程前先取得用户同意/);
  // 旧的「动代码前」措辞正是被「只读不算动代码」绕过的入口，不得回归。
  assert.doesNotMatch(prompt, /动代码前/);

  assert.equal(decideDispatch({ toolName: 'subagent', agent, options }), undefined);
  assert.equal(decideWrite({ toolName: 'write', args: { file_path: path.join(project, 'new.js') }, agent, options }), undefined);

  // 命中项目但非本人订单：提示必须写明「含只读排查」，同样不得留「动代码前」。
  const paths = ensureStore(dataDir, path.join(root, 'empty-seeds'));
  const orderId = 'ord_nearby_trigger';
  const orderDir = path.join(paths.orders, orderId);
  fs.mkdirSync(orderDir);
  const definition = {
    flow_id: 'test-flow', version: '1', name: 'Test', purpose: 'Test',
    report: { to: 'user', content: 'done', format: 'markdown' },
    correction_policy: 'none', completion_criteria: 'signed',
    steps: [
      { id: 'confirm', name: 'Confirm', agent: 'PE', deliverable: 'notes', acceptance: ['confirmed'] },
      { id: 'implement', name: 'Implement', agent: 'CA', deliverable: 'code', acceptance: ['implemented'] },
    ],
  };
  fs.writeFileSync(path.join(orderDir, 'definition.yaml'), `${JSON.stringify(definition)}\n`);
  writeJsonAtomic(path.join(orderDir, 'manifest.json'), {
    order_id: orderId, flow_id: definition.flow_id, flow_version: definition.version,
    title: 'nearby', project_path: project, status: 'running', current_step_id: 'confirm',
    created_at: new Date().toISOString(), created_by: 'other-session', owner_session: 'other-session',
  });
  fs.writeFileSync(path.join(orderDir, 'events.jsonl'), '');
  const nearby = stateTextFor(agent, options);
  assert.match(nearby, /凡涉及代码（含只读排查根因）先用 flow_use 接单或确认是否为新任务/);
  assert.doesNotMatch(nearby, /动代码前/);

  console.log('PASS trigger context states the code-work test and blocks read-only / non-deliverable / urgent dodges');
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { appendEvent, ensureStore, setCurrentOrder, writeJsonAtomic } from '../lib/core.js';
import { createGuardOptions, decideDispatch, decideWrite, stateTextFor, childFactsTextFor } from '../lib/guard.js';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'flow-order-guard-'));
const workspace = path.join(root, 'workspace');
const project = path.join(workspace, 'project');
fs.mkdirSync(project, { recursive: true });
const dataDir = path.join(root, 'data');
const paths = ensureStore(dataDir, path.join(root, 'no-seeds'));
const sessionId = 'session-regression';
const orderId = 'ord_guard_regression';
const definition = {
  flow_id: 'test-flow', version: '1', name: 'Test', purpose: 'Test',
  report: { to: 'user', content: 'done', format: 'markdown' },
  correction_policy: 'none', completion_criteria: 'signed',
  steps: [
    { id: 'confirm', name: 'Confirm', agent: 'PE', deliverable: 'notes', acceptance: ['confirmed'] },
    { id: 'implement', name: 'Implement', agent: 'CA', deliverable: 'code', acceptance: ['implemented'] },
  ],
};
const orderDir = path.join(paths.orders, orderId);
fs.mkdirSync(orderDir);
fs.writeFileSync(path.join(orderDir, 'definition.yaml'), `${JSON.stringify(definition)}\n`);
writeJsonAtomic(path.join(orderDir, 'manifest.json'), {
  order_id: orderId, flow_id: definition.flow_id, flow_version: definition.version,
  title: 'regression', project_path: project, status: 'running', current_step_id: 'implement',
  created_at: new Date().toISOString(), created_by: sessionId, owner_session: sessionId,
});
fs.writeFileSync(path.join(orderDir, 'events.jsonl'), '');
appendEvent(orderDir, 'signed', { step_id: 'confirm', actor_role: 'PE', declaration: 'ok', delivery_location: 'temp', acceptance_results: [{ item: 'confirmed', passed: true }] }, sessionId);
setCurrentOrder(paths, sessionId, orderId);

const agent = { id: sessionId, session: { id: sessionId, header: { id: sessionId, cwd: workspace } } };
const options = createGuardOptions({ dataDir, seedDir: path.join(root, 'no-seeds') });
try {
  assert.match(stateTextFor(agent, options), /当前单：ord_guard_regression/);
  assert.equal(decideDispatch({ toolName: 'subagent', agent, options }), undefined, 'CA implementation dispatch should pass after prerequisites are signed');
  assert.match(decideWrite({ toolName: 'write', args: { file_path: path.join(project, 'code.js') }, agent, options }), /归 CA/);

  const child = { id: 'child-ca', session: { id: 'child-ca', header: { cwd: project, parentSession: sessionId } } };
  const childBefore = fs.readFileSync(paths.sessions, 'utf8');
  assert.equal(decideDispatch({ toolName: 'subagent', agent: child, options }), undefined, 'child dispatch inherits parent order gate');
  assert.equal(decideWrite({ toolName: 'write', args: { file_path: path.join(project, 'child-code.js') }, agent: child, options }), undefined, 'CA child write is allowed in inherited order');
  assert.match(stateTextFor(child, options), /当前单：ord_guard_regression/);
  assert.match(childFactsTextFor(child, options), /继承父会话当前订单；无需且不得调用 flow_use/);
  assert.equal(fs.readFileSync(paths.sessions, 'utf8'), childBefore, 'child inheritance must not call flow_use or change session ownership');

  const childTools = (await import('../lib/tool-specs.js')).createToolSpecs(
    { dataDir, seedDir: path.join(root, 'no-seeds') },
    (agent) => agent?.session?.header?.cwd || process.cwd(),
  );
  const childUse = childTools.find((tool) => tool.name === 'flow_use');
  const childSign = childTools.find((tool) => tool.name === 'flow_sign');
  assert.match(childUse.execute({ order_id: orderId }, { agent: child }), /无需也不能调用此工具/);
  const signArgs = { order_id: orderId, actor_role: 'CA', declaration: 'implemented', delivery_location: 'temp', acceptance_results: [{ item: 'implemented', passed: true }] };
  const signed = JSON.parse(childSign.execute(signArgs, { agent: child }));
  assert.equal(signed.order_id, orderId, 'authorized child flow_sign checks the current role');
  assert.throws(() => childSign.execute({ ...signArgs, order_id: 'other-order' }, { agent: child }));

  const wrongParent = { id: 'child-wrong', session: { id: 'child-wrong', header: { cwd: project, parentSession: 'session-not-owner' } } };
  assert.equal(decideDispatch({ toolName: 'subagent', agent: wrongParent, options }), undefined, 'wrong parent does not inherit an order');
  assert.match(decideWrite({ toolName: 'write', args: { file_path: path.join(project, 'wrong.js') }, agent: wrongParent, options }), /未能继承/);
  const otherProject = path.join(workspace, 'other-project');
  fs.mkdirSync(otherProject);
  const wrongProject = { id: 'child-other-project', session: { id: 'child-other-project', header: { cwd: otherProject, parentSession: sessionId } } };
  assert.equal(decideDispatch({ toolName: 'subagent', agent: wrongProject, options }), undefined, 'parent order does not cross project boundaries');
  assert.equal(decideWrite({ toolName: 'write', args: { file_path: path.join(otherProject, 'other.js') }, agent: wrongProject, options }), undefined, 'other project is outside the parent order and remains unbound');

  const manifestPath = path.join(orderDir, 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  manifest.current_step_id = 'confirm';
  writeJsonAtomic(manifestPath, manifest);
  appendEvent(orderDir, 'corrected', { affected_step_id: 'confirm', correction: 'test PE guard' }, sessionId);
  const peChild = { id: 'child-pe', session: { id: 'child-pe', header: { cwd: project, parentSession: sessionId } } };
  assert.match(decideWrite({ toolName: 'write', args: { file_path: path.join(project, 'pe-child.js') }, agent: peChild, options }), /归 PE/);
  assert.equal(decideWrite({ toolName: 'write', args: { file_path: path.join(project, 'pe.js') }, agent, options }), undefined, 'PE owner may write during the PE maintenance step');
  fs.renameSync(orderDir, path.join(paths.archive, orderId));
  assert.equal(decideDispatch({ toolName: 'subagent', agent, options }), undefined, 'archived selected order must not lock future dispatch');
  assert.equal(decideWrite({ toolName: 'write', args: { file_path: path.join(project, 'next.js') }, agent, options }), undefined, 'archived selected order must not lock future writes');
  console.log('PASS root-cwd order visibility, CA dispatch, PE write guard, and archived-order recovery');
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}

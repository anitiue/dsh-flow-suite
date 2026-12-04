import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  OVERRIDES_FILE, PREVIOUS_FILE, overridesFile, readStore, writeStore, setRoute,
  applyToDefinition, rewriteHint, assertRoutePart, readAllowedModels, routeKey,
} from '../lib/model-routes.js';
import { pathsFor } from '../lib/core.js';
import { readFlows, countRunning, buildCatalog } from '../lib/settings-api.js';

const pluginRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const seedFlow = JSON.parse(fs.readFileSync(path.join(pluginRoot, 'flows', 'cfe.yaml'), 'utf8'));
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'flow-engine-models-'));
const paths = pathsFor(path.join(temp, 'flow-engine'));
for (const dir of [paths.root, paths.flows, paths.orders, paths.archive]) fs.mkdirSync(dir, { recursive: true });
for (const name of fs.readdirSync(path.join(pluginRoot, 'flows'))) fs.copyFileSync(path.join(pluginRoot, 'flows', name), path.join(paths.flows, name));

// ── 1. 覆盖表缺省、写入、备份 ────────────────────────────────────────────────
assert.deepEqual(readStore(paths).routes, {}, '默认应为空表');
assert.equal(fs.existsSync(overridesFile(paths)), false);

setRoute(paths, { flowId: 'cfe', stepId: 'review', provider: 'test-b', model: 'model-beta' });
const afterFirst = readStore(paths);
assert.deepEqual(Object.keys(afterFirst.routes), ['cfe/review']);
assert.equal(afterFirst.routes['cfe/review'].provider, 'test-b');
assert.equal(afterFirst.routes['cfe/review'].model, 'model-beta');
assert.match(afterFirst.routes['cfe/review'].updatedAt, /^\d{4}-\d{2}-\d{2}T/);
assert.equal(fs.existsSync(path.join(paths.root, PREVIOUS_FILE)), false, '首次写入没有上一版可备份');

setRoute(paths, { flowId: 'cfe', stepId: 'implement', provider: 'test-a', model: 'model-alpha' });
assert.equal(fs.existsSync(path.join(paths.root, PREVIOUS_FILE)), true, '第二次写入应留上一版');
assert.deepEqual(JSON.parse(fs.readFileSync(path.join(paths.root, PREVIOUS_FILE), 'utf8')).routes, { 'cfe/review': afterFirst.routes['cfe/review'] });
assert.equal(JSON.parse(fs.readFileSync(overridesFile(paths), 'utf8')).version, 1);

// ── 2. 清除即回退 ────────────────────────────────────────────────────────
let cleared = setRoute(paths, { flowId: 'cfe', stepId: 'implement', model: null, provider: null });
assert.equal(cleared.routes[routeKey('cfe', 'implement')], undefined, 'model 传 null 应删除该条');
cleared = setRoute(paths, { flowId: 'cfe', stepId: 'review', model: '' });
assert.deepEqual(cleared.routes, {}, '传空串同样表示清除');
assert.deepEqual(readStore(paths).routes, {});

// ── 3. 损坏与非法条目的容错 ────────────────────────────────────────────────
fs.writeFileSync(overridesFile(paths), '{ this is not json', 'utf8');
const broken = readStore(paths);
assert.deepEqual(broken.routes, {}, '坏 JSON 应退化为空表');
assert.match(broken.error, /不是合法 JSON/);

writeStore(paths, { routes: {} });
fs.writeFileSync(overridesFile(paths), JSON.stringify({ version: 1, routes: {
  'cfe/review': { provider: 'test-b', model: 'model-gamma' },
  'bad-key-without-step': { provider: 'x', model: 'y' },
  'cfe/implement': { provider: '', model: 'z' },
} }), 'utf8');
const mixed = readStore(paths);
assert.deepEqual(Object.keys(mixed.routes), ['cfe/review'], '只保留合法条目');
assert.match(mixed.error, /已忽略 2 条/);
fs.writeFileSync(overridesFile(paths), JSON.stringify({ version: 1, routes: {} }), 'utf8');


fs.rmSync(temp,{recursive:true,force:true}); console.log('PASS override persistence, backup, reset and malformed data');

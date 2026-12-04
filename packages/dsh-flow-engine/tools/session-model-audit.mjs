#!/usr/bin/env node
/**
 * 核对子代理「实际使用的模型」是否为环节指定的模型。
 *
 * 依据：宿主为每个子代理落盘一份会话记录
 *   ~/.dsh/sessions/<工作区>/<agent-id>/session.v4.jsonl.zstd
 * 其中 `subagent/descriptor` 事件里的 `agentProvider` / `agentModel` 是解析后的真实派发模型，
 * `request/header` 事件里的 `header.config` 是每次请求实际带上的 provider/model。
 *
 * 用法：
 *   node tools/session-model-audit.mjs                       # 列出全部子代理记录
 *   node tools/session-model-audit.mjs --since 2026-11-08    # 只看该日期之后的
 *   node tools/session-model-audit.mjs --expect sample/model-a
 *   node tools/session-model-audit.mjs --expect sample/model-b --strict
 *
 * --expect 时逐个标记 MATCH / MISMATCH；--strict 时存在 MISMATCH 退出码为 1。
 * 记录是 zstd 多帧流（每次追加一帧），这里按帧魔数切分后逐帧解压。
 */
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, basename } from 'node:path';
import { zstdDecompressSync } from 'node:zlib';

const MAGIC = 0xfd2fb528; // 文件里是 28 B5 2F FD，按小端读作 uint32

function decompressFrames(raw) {
  const marks = [];
  for (let i = 0; i + 4 <= raw.length; i++) if (raw.readUInt32LE(i) === MAGIC) marks.push(i);
  const parts = [];
  let pos = 0;
  while (pos < raw.length) {
    let done = false;
    for (const mark of marks) {
      if (mark <= pos) continue;
      try {
        parts.push(zstdDecompressSync(raw.subarray(pos, mark)).toString('utf8'));
        pos = mark;
        done = true;
        break;
      } catch { /* 不是帧边界，试下一个 */ }
    }
    if (!done) {
      try { parts.push(zstdDecompressSync(raw.subarray(pos)).toString('utf8')); } catch { /* 尾部损坏，忽略 */ }
      break;
    }
  }
  return parts.join('');
}

function parseArgs(argv) {
  const args = { expect: '', since: '', strict: false, root: '' };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--expect') args.expect = argv[++i] || '';
    else if (a === '--since') args.since = argv[++i] || '';
    else if (a === '--strict') args.strict = true;
    else if (a === '--root') args.root = argv[++i] || '';
    else if (!args.root) args.root = a;
  }
  return args;
}

const args = parseArgs(process.argv.slice(2));
const root = args.root || join(homedir(), '.dsh', 'sessions');
if (!existsSync(root)) {
  console.error(`找不到会话目录：${root}`);
  process.exit(2);
}
const sinceMs = args.since ? Date.parse(`${args.since}T00:00:00`) : 0;

const rows = [];
for (const workspaceDir of readdirSync(root)) {
  const dir = join(root, workspaceDir);
  let children = [];
  try { children = readdirSync(dir); } catch { continue; }
  for (const name of children) {
    const file = join(dir, name, 'session.v4.jsonl.zstd');
    if (!existsSync(file)) continue;
    let text;
    try { text = decompressFrames(readFileSync(file)); } catch { continue; }
    let head = null;
    let desc = null;
    let requestModel = '';
    let replies = 0;
    let calls = 0;
    for (const line of text.split('\n')) {
      if (!line) continue;
      let evt;
      try { evt = JSON.parse(line); } catch { continue; }
      if (evt.type === 'session') head = evt;
      else if (evt.type === 'subagent/descriptor') desc = evt.data;
      else if (evt.type === 'request/header') {
        const config = evt.data?.header?.config;
        if (config) requestModel = `${config.provider}/${config.model}`;
      } else if (evt.type === 'assistant/message') replies++;
      else if (evt.type === 'tool/call') calls++;
    }
    if (!desc && !requestModel) continue;
    if ((head?.createdAt ?? 0) < sinceMs) continue;
    const actual = desc ? `${desc.agentProvider}/${desc.agentModel}` : requestModel;
    rows.push({
      at: new Date(head?.createdAt ?? 0).toISOString().slice(0, 16).replace('T', ' '),
      agent: name,
      label: desc?.label || '',
      actual,
      requestModel,
      replies,
      calls,
      verdict: args.expect ? (actual === args.expect ? 'MATCH' : 'MISMATCH') : '',
    });
  }
}

rows.sort((a, b) => a.at.localeCompare(b.at));
const pad = (s, n) => String(s ?? '').padEnd(n).slice(0, n);
if (args.expect) console.log(`期望模型：${args.expect}`);
console.log(`${pad('时间(UTC)', 17)} ${pad('agent', 10)} ${pad('实际模型', 34)} ${pad('请求头', 34)} rep/call  ${args.expect ? '判定    ' : ''}label`);
for (const row of rows) {
  console.log(`${pad(row.at, 17)} ${pad(row.agent.slice(0, 8), 10)} ${pad(row.actual, 34)} ${pad(row.requestModel || '-', 34)} ${String(row.replies).padStart(3)}/${String(row.calls).padStart(3)}  ${args.expect ? `${pad(row.verdict, 8)}` : ''}${row.label}`);
}

const mismatches = rows.filter((row) => row.verdict === 'MISMATCH');
if (args.expect) {
  console.log(`\n共 ${rows.length} 条记录，MATCH ${rows.length - mismatches.length}，MISMATCH ${mismatches.length}`);
  if (mismatches.length) console.log('action: 终止任务并上报需求方；不得按已核对处理');
}
if (args.strict && mismatches.length) process.exit(1);

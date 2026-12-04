import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * 测试总入口：依次执行同目录下的 tests/*.test.mjs，任一失败即非零退出。
 *
 * 背景：早期这里是一个单体测试文件；拆分出多个 *.test.mjs 后被遗留成 0 字节空文件，
 * `node tests/run.mjs` 会静默 exit 0，看起来「全过」其实一项没跑（假绿灯）。
 * 这里改成真实调度器，保持原有 `node tests/run.mjs` 用法不变。
 */
const here = path.dirname(fileURLToPath(import.meta.url));
const files = fs.readdirSync(here).filter((name) => name.endsWith('.test.mjs')).sort();
if (!files.length) {
  console.error('没有找到 tests/*.test.mjs');
  process.exit(1);
}

let failed = 0;
for (const file of files) {
  console.log(`\n=== ${file} ===`);
  const result = spawnSync(process.execPath, [path.join(here, file)], { stdio: 'inherit' });
  if (result.error) {
    failed += 1;
    console.error(`FAIL ${file}：${result.error.message}`);
  } else if (result.status !== 0) {
    failed += 1;
    console.error(`FAIL ${file}（exit ${result.status}）`);
  }
}

const passed = files.length - failed;
console.log(`\n${passed}/${files.length} passed`);
if (failed) process.exit(1);

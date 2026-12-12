'use strict';

/**
 * 语法检查（按需执行：npm run check）
 * - server/：CommonJS，直接用 node --check
 * - public/js/：ES 模块，通过标准输入以 module 模式检查
 */
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');

function walk(dir, filter) {
  let files = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files = files.concat(walk(full, filter));
    else if (filter(full)) files.push(full);
  }
  return files;
}

function run(args, input) {
  const result = spawnSync(process.execPath, args, { encoding: 'utf8', input });
  return result.status === 0 ? '' : result.stderr || `退出码 ${result.status}`;
}

const targets = [
  ...walk(path.join(ROOT, 'server'), (file) => file.endsWith('.js')).map((file) => ({ file, args: ['--check', file] })),
  ...walk(path.join(ROOT, 'public', 'js'), (file) => file.endsWith('.js')).map((file) => ({ file, args: ['--input-type=module', '--check'], input: fs.readFileSync(file, 'utf8') })),
  ...walk(path.join(ROOT, 'scripts'), (file) => file.endsWith('.js') && file !== __filename).map((file) => ({ file, args: ['--check', file] })),
];

let failed = 0;
for (const target of targets) {
  const error = run(target.args, target.input);
  if (error) {
    failed += 1;
    console.error(`✗ ${path.relative(ROOT, target.file)}\n${error}`);
  }
}
console.log(failed ? `检查未通过：${failed}/${targets.length} 个文件存在语法错误` : `检查通过：${targets.length} 个文件均无语法错误`);
process.exit(failed ? 1 : 0);

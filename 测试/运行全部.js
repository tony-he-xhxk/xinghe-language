// 运行全部星河语言测试文件。
// 通过显式收集文件名并调用 node --test，兼容不支持 glob 参数的 Node.js 20。
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url));

function collectTestFiles(directory) {
  const files = [];
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectTestFiles(full));
    } else if (entry.isFile() && entry.name.endsWith('.test.js')) {
      files.push(full);
    }
  }
  return files;
}

const files = collectTestFiles(TEST_DIR).sort();
if (files.length === 0) {
  process.stderr.write('没有找到任何 .test.js 测试文件。\n');
  process.exitCode = 1;
} else {
  const result = spawnSync(process.execPath, ['--test', ...files], {
    stdio: 'inherit',
    cwd: path.dirname(TEST_DIR),
  });
  process.exitCode = result.status ?? 1;
}

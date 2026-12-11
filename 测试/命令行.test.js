import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const 项目根 = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const 入口 = path.join(项目根, 'bin', 'xh.js');

function 执行(参数, 输入 = '', 工作目录 = 项目根) {
  return spawnSync(process.execPath, [入口, ...参数], {
    cwd: 工作目录,
    input: 输入,
    encoding: 'utf8',
    timeout: 20000,
  });
}

function 临时文件(内容, 后缀 = '.xh') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xh命令行-'));
  const file = path.join(dir, '程序' + 后缀);
  fs.writeFileSync(file, 内容, 'utf8');
  return { dir, file, 清理: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

test('帮助命令显示用法', () => {
  const result = 执行(['帮助']);
  assert.equal(result.status, 0);
  assert.ok(result.stdout.includes('星河语言'));
  assert.ok(result.stdout.includes('xh 检查'));
});

test('版本命令显示版本号', () => {
  const result = 执行(['版本']);
  assert.equal(result.status, 0);
  assert.ok(result.stdout.includes('0.1.0'));
});

test('直接运行示例程序', () => {
  const result = 执行(['示例/你好.xh']);
  assert.equal(result.status, 0);
  assert.ok(result.stdout.includes('你好，世界'));
  assert.ok(result.stdout.includes('星河，欢迎你。'));
  assert.equal(result.stderr, '');
});

test('运行命令与管道输入', () => {
  const temp = 临时文件('设 名字 为 输入("名字> ")\n输出("你好，", 名字)\n');
  try {
    const result = 执行(['运行', temp.file], '访客\n');
    assert.equal(result.status, 0);
    assert.ok(result.stdout.includes('名字> 你好，访客'));
  } finally {
    temp.清理();
  }
});

test('程序参数传递到命令行参数函数', () => {
  const temp = 临时文件('输出(命令行参数())\n');
  try {
    const result = 执行([temp.file, '甲', '乙']);
    assert.equal(result.status, 0);
    assert.ok(result.stdout.includes('["甲", "乙"]'));
  } finally {
    temp.清理();
  }
});

test('检查命令通过合法程序', () => {
  const result = 执行(['检查', '示例/你好.xh']);
  assert.equal(result.status, 0);
  assert.ok(result.stdout.includes('检查通过'));
});

test('检查命令拦截静态错误', () => {
  const temp = 临时文件('设 x 为 1\nx = "字符串"\n');
  try {
    const result = 执行(['检查', temp.file]);
    assert.equal(result.status, 2);
    assert.ok(result.stderr.includes('静态分析错误'));
    assert.ok(result.stderr.includes('不能赋值为'));
    assert.equal(result.stdout, '');
  } finally {
    temp.清理();
  }
});

test('语法错误以退出码 2 报告', () => {
  const temp = 临时文件('如果 真 则\n输出("缺少完毕")\n');
  try {
    const result = 执行([temp.file]);
    assert.equal(result.status, 2);
    assert.ok(result.stderr.includes('语法错误'));
    assert.ok(result.stderr.includes('完毕'));
  } finally {
    temp.清理();
  }
});

test('运行时错误以退出码 1 报告', () => {
  const temp = 临时文件('函数 f()\n    返回 1 / 0\n完毕\nf()\n');
  try {
    const result = 执行([temp.file]);
    assert.equal(result.status, 1);
    assert.ok(result.stderr.includes('运行错误'));
    assert.ok(result.stderr.includes('除零错误'));
    assert.ok(result.stderr.includes('调用栈'));
  } finally {
    temp.清理();
  }
});

test('词法命令输出词法单元', () => {
  const result = 执行(['词法', '示例/你好.xh']);
  assert.equal(result.status, 0);
  assert.ok(result.stdout.includes('KEYWORD'));
  assert.ok(result.stdout.includes('IDENT'));
  assert.ok(result.stdout.includes('词法单元'));
});

test('语法命令输出可解析的 AST JSON', () => {
  const result = 执行(['语法', '示例/你好.xh']);
  assert.equal(result.status, 0);
  const ast = JSON.parse(result.stdout);
  assert.equal(ast.kind, 'Program');
  assert.ok(Array.isArray(ast.body));
});

test('不存在的源文件返回使用错误', () => {
  const result = 执行(['不存在的文件.xh']);
  assert.equal(result.status, 2);
  assert.ok(result.stderr.includes('无法读取源文件'));
});

test('未知选项返回退出码 64', () => {
  const result = 执行(['--未知']);
  assert.equal(result.status, 64);
  assert.ok(result.stderr.includes('未知选项'));
});

test('运行命令缺少文件参数返回 64', () => {
  const result = 执行(['运行']);
  assert.equal(result.status, 64);
  assert.ok(result.stderr.includes('需要源文件路径'));
});

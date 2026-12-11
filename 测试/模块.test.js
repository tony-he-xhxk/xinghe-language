import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { 输出应为, 跑, 应报静态错误 } from './辅助.js';
import { ImportedSourceFailure } from '../src/runner.js';

function 建项目(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xh模块-'));
  for (const [relative, content] of Object.entries(files)) {
    const file = path.join(dir, relative);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content, 'utf8');
  }
  return dir;
}

function 清理(dir) {
  fs.rmSync(dir, { recursive: true, force: true });
}

const 工具模块 = `
导出 问候
函数 问候(名字: 字符串) -> 字符串
    返回 "来自工具：" + 名字
完毕
`;

test('导入标准库模块', () => {
  const dir = 建项目({});
  try {
    输出应为('导入 "数学" 作为 数\n输出(数.阶乘(5))\n', '120\n', {
      文件名: path.join(dir, '主.xh'),
    });
  } finally {
    清理(dir);
  }
});

test('省略作为时使用文件默认命名空间', () => {
  const dir = 建项目({ '工具.xh': 工具模块 });
  try {
    输出应为('导入 "工具"\n输出(工具.问候("世界"))\n', '来自工具：世界\n', {
      文件名: path.join(dir, '主.xh'),
    });
  } finally {
    清理(dir);
  }
});

test('使用作为指定命名空间别名', () => {
  const dir = 建项目({ '工具.xh': 工具模块 });
  try {
    输出应为('导入 "工具" 作为 工\n输出(工.问候("语言"))\n', '来自工具：语言\n', {
      文件名: path.join(dir, '主.xh'),
    });
  } finally {
    清理(dir);
  }
});

test('自导入指定名字', () => {
  const dir = 建项目({ '工具.xh': 工具模块 });
  try {
    输出应为('自 "工具" 导入 问候\n输出(问候("世界"))\n', '来自工具：世界\n', {
      文件名: path.join(dir, '主.xh'),
    });
  } finally {
    清理(dir);
  }
});

test('同一模块只会执行一次', () => {
  const dir = 建项目({
    '计数.xh': '输出("加载计数模块")\n导出 数值\n设 数值 为 42\n',
  });
  try {
    输出应为(
      '导入 "计数" 作为 甲\n导入 "计数" 作为 乙\n输出(甲.数值, "|", 乙.数值)\n',
      '加载计数模块\n42|42\n',
      { 文件名: path.join(dir, '主.xh') }
    );
  } finally {
    清理(dir);
  }
});

test('每个模块拥有独立全局作用域', () => {
  const dir = 建项目({
    '私有.xh': '设 x 为 1\n导出 读x\n函数 读x() -> 整数\n    返回 x\n完毕\n',
  });
  try {
    输出应为(
      '导入 "私有" 作为 模块\n设 x 为 100\n输出(模块.读x(), "|", x)\n',
      '1|100\n',
      { 文件名: path.join(dir, '主.xh') }
    );
  } finally {
    清理(dir);
  }
});

test('找不到模块时给出导入错误', () => {
  const dir = 建项目({});
  try {
    const result = 跑('导入 "不存在"\n', { 文件名: path.join(dir, '主.xh') });
    assert.ok(result.错误);
    assert.equal(result.错误.errorValue.type, '导入错误');
    assert.ok(result.错误.errorValue.message.includes('找不到模块'));
  } finally {
    清理(dir);
  }
});

test('导入不存在的导出名会报错', () => {
  const dir = 建项目({ '工具.xh': 工具模块 });
  try {
    const result = 跑('自 "工具" 导入 不存在\n', { 文件名: path.join(dir, '主.xh') });
    assert.ok(result.错误);
    assert.equal(result.错误.errorValue.type, '导入错误');
    assert.ok(result.错误.errorValue.message.includes('没有导出「不存在」'));
  } finally {
    清理(dir);
  }
});

test('循环导入被检测并显示链路', () => {
  const dir = 建项目({
    '甲.xh': '导入 "乙" 作为 乙\n导出 甲函数\n函数 甲函数() 返回 1 完毕\n',
    '乙.xh': '导入 "甲" 作为 甲\n导出 乙函数\n函数 乙函数() 返回 2 完毕\n',
  });
  try {
    const result = 跑('导入 "甲"\n', { 文件名: path.join(dir, '主.xh') });
    assert.ok(result.错误);
    assert.equal(result.错误.errorValue.type, '导入错误');
    assert.ok(result.错误.errorValue.message.includes('循环导入'));
  } finally {
    清理(dir);
  }
});

test('支持子目录模块并以末段作为默认名', () => {
  const dir = 建项目({
    '工具/几何.xh': '导出 平方\n函数 平方(n: 整数) -> 整数\n    返回 n * n\n完毕\n',
  });
  try {
    输出应为('导入 "工具/几何"\n输出(几何.平方(6))\n', '36\n', {
      文件名: path.join(dir, '主.xh'),
    });
  } finally {
    清理(dir);
  }
});

test('导出变量在模块执行结束后取值', () => {
  const dir = 建项目({
    '状态.xh': '导出 计数\n设 计数 为 1\n计数 = 计数 + 1\n',
  });
  try {
    输出应为('导入 "状态" 作为 状态\n输出(状态.计数)\n', '2\n', {
      文件名: path.join(dir, '主.xh'),
    });
  } finally {
    清理(dir);
  }
});

test('导入模块的语法错误会阻止执行', () => {
  const dir = 建项目({
    '坏模块.xh': '函数 f()\n    返回 1\n',
  });
  try {
    const result = 跑('导入 "坏模块"\n', { 文件名: path.join(dir, '主.xh') });
    assert.ok(result.错误 instanceof ImportedSourceFailure);
    assert.ok(result.错误.file.endsWith('坏模块.xh'));
  } finally {
    清理(dir);
  }
});

test('导入绑定是只读的', () => {
  应报静态错误('导入 "工具" 作为 工具\n工具 = 1\n', '不能给常量');
});

test('多级模块调用', () => {
  const dir = 建项目({
    '基础.xh': '导出 加倍\n函数 加倍(n: 整数) -> 整数\n    返回 n * 2\n完毕\n',
    '中间.xh': '导入 "基础" 作为 基础\n导出 四倍\n函数 四倍(n: 整数) -> 整数\n    返回 基础.加倍(基础.加倍(n))\n完毕\n',
  });
  try {
    输出应为('导入 "中间" 作为 中间\n输出(中间.四倍(5))\n', '20\n', {
      文件名: path.join(dir, '主.xh'),
    });
  } finally {
    清理(dir);
  }
});

test('导入模块中的运行时错误携带正确文件位置', () => {
  const dir = 建项目({
    '计算.xh': '导出 比例\n函数 比例(甲, 乙)\n    返回 甲 / 乙\n完毕\n',
  });
  try {
    const result = 跑('导入 "计算" 作为 计算\n输出(计算.比例(1, 0))\n', {
      文件名: path.join(dir, '主.xh'),
    });
    assert.ok(result.错误);
    assert.equal(result.错误.errorValue.type, '除零错误');
    assert.ok(result.错误.location.file.endsWith('计算.xh'));
  } finally {
    清理(dir);
  }
});

test('导入路径可以带 .xh 后缀', () => {
  const dir = 建项目({ '工具.xh': 工具模块 });
  try {
    输出应为('导入 "工具.xh" 作为 工\n输出(工.问候("后缀"))\n', '来自工具：后缀\n', {
      文件名: path.join(dir, '主.xh'),
    });
  } finally {
    清理(dir);
  }
});

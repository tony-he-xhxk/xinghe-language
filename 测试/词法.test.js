import test from 'node:test';
import assert from 'node:assert/strict';
import { tokenize, KEYWORDS, describeToken } from '../src/lexer.js';
import { SourceError } from '../src/errors.js';

function 有效词(源码) {
  return tokenize(源码, '<测试>').filter(
    (token) => token.type !== 'NEWLINE' && token.type !== 'EOF'
  );
}

function 应报词法错误(源码, 片段) {
  try {
    tokenize(源码, '<测试>');
  } catch (error) {
    assert.ok(error instanceof SourceError, '期望抛出 SourceError');
    assert.ok(
      error.message.includes(片段),
      `期望错误信息包含「${片段}」，实际为：${error.message}`
    );
    return error;
  }
  assert.fail('期望出现词法错误，但分析成功');
}

test('识别中文变量与关键字', () => {
  const tokens = 有效词('设 名称 为 "星河语言"');
  assert.deepEqual(
    tokens.map((token) => [token.type, token.value]),
    [
      ['KEYWORD', '设'],
      ['IDENT', '名称'],
      ['KEYWORD', '为'],
      ['STRING', '星河语言'],
    ]
  );
});

test('全部关键字都能被识别', () => {
  for (const keyword of KEYWORDS) {
    const tokens = 有效词(keyword);
    assert.equal(tokens.length, 1, `关键字「${keyword}」应产生一个词法单元`);
    assert.equal(tokens[0].type, 'KEYWORD');
    assert.equal(tokens[0].value, keyword);
  }
});

test('包含关键字片段的更长词是普通标识符', () => {
  const tokens = 有效词('设置 中午 函数体 如果真');
  assert.deepEqual(
    tokens.map((token) => token.type),
    ['IDENT', 'IDENT', 'IDENT', 'IDENT']
  );
  assert.deepEqual(
    tokens.map((token) => token.value),
    ['设置', '中午', '函数体', '如果真']
  );
});

test('识别整数、浮点数与科学计数法', () => {
  const tokens = 有效词('42 3.14 2.0 1e3 2.5E-2');
  assert.deepEqual(
    tokens.map((token) => token.value.isInteger),
    [true, false, false, false, false]
  );
  assert.deepEqual(
    tokens.map((token) => token.value.value),
    [42, 3.14, 2, 1000, 0.025]
  );
});

test('整数超出安全范围时报错', () => {
  const error = 应报词法错误('设 x 为 9007199254740992', '安全整数范围');
  assert.equal(error.line, 1);
});

test('小数点后没有数字时报错', () => {
  应报词法错误('设 x 为 1.', '小数点后必须有数字');
});

test('科学计数法缺少指数时报错', () => {
  应报词法错误('设 x 为 1e', '指数部分缺少数字');
});

test('四种字符串引号都可以使用', () => {
  const tokens = 有效词(`"甲" '乙' 「丙」 『丁』`);
  assert.deepEqual(
    tokens.map((token) => token.value),
    ['甲', '乙', '丙', '丁']
  );
});

test('字符串转义序列被正确解码', () => {
  const tokens = 有效词(`"甲\\n乙\\t丙\\\\丁\\"戊"`);
  assert.equal(tokens[0].value, '甲\n乙\t丙\\丁"戊');
});

test('Unicode 转义支持码点', () => {
  const tokens = 有效词('"\\u{661F}\\u{6CB3}"');
  assert.equal(tokens[0].value, '星河');
});

test('非法 Unicode 转义会报错', () => {
  应报词法错误('设 s 为 "\\u{GG}"', '非十六进制');
});

test('字符串不能没有结束引号', () => {
  const error = 应报词法错误('设 s 为 "星河', '字符串没有结束');
  assert.equal(error.column, 7);
});

test('字符串不能跨行', () => {
  应报词法错误('设 s 为 "星\n河"', '字符串不能跨行');
});

test('行注释被忽略', () => {
  const tokens = 有效词('设 x 为 1 # 这是注释\n输出(x)');
  assert.deepEqual(
    tokens.map((token) => (token.type === 'NUMBER' ? token.value.value : token.value)),
    ['设', 'x', '为', 1, '输出', '(', 'x', ')']
  );
});

test('块注释可以跨行并保留语句分隔', () => {
  const tokens = 有效词('设 x 为 1\n#* 第一行\n第二行 *#\n输出(x)');
  const newlines = tokenize('设 x 为 1\n#* 第一行\n第二行 *#\n输出(x)').filter(
    (token) => token.type === 'NEWLINE'
  );
  assert.ok(newlines.length >= 2);
  assert.deepEqual(
    tokens.map((token) => (token.type === 'NUMBER' ? token.value.value : token.value)),
    ['设', 'x', '为', 1, '输出', '(', 'x', ')']
  );
});

test('块注释没有结束时报错', () => {
  应报词法错误('#* 没有结束\n设 x 为 1', '块注释没有结束');
});

test('全角标点会被归一化', () => {
  const tokens = 有效词('输出（"甲"，"乙"）：设 列表 为【1】');
  assert.deepEqual(
    tokens.map((token) => (token.type === 'NUMBER' ? token.value.value : token.value)),
    ['输出', '(', '甲', ',', '乙', ')', ':', '设', '列表', '为', '[', 1, ']']
  );
});

test('全角等号与数学别名可用', () => {
  const tokens = 有效词('设 x ＝ 1\n如果 x ≤ 2 或者 x ≥ 0 或者 x ≠ 3 则\n输出(x)\n完毕');
  assert.ok(tokens.some((token) => token.value === '='));
  assert.ok(tokens.some((token) => token.value === '<='));
  assert.ok(tokens.some((token) => token.value === '>='));
  assert.ok(tokens.some((token) => token.value === '!='));
});

test('行末运算符会连接下一行', () => {
  const tokens = tokenize('设 x 为 1 +\n2\n输出(x)');
  const newlineAfterPlus = tokens.findIndex(
    (token, index) =>
      token.type === 'NEWLINE' &&
      tokens[index - 1] &&
      tokens[index - 1].value === '+'
  );
  assert.equal(newlineAfterPlus, -1);
  const numberTwoIndex = tokens.findIndex(
    (token) => token.type === 'NUMBER' && token.value.value === 2
  );
  assert.equal(tokens[numberTwoIndex + 1].type, 'NEWLINE');
});

test('括号内部的换行被忽略', () => {
  const tokens = tokenize('输出(\n1,\n2\n)\n');
  assert.equal(tokens.filter((token) => token.type === 'NEWLINE').length, 1);
});

test('分号可以作为语句分隔符', () => {
  const tokens = tokenize('设 x 为 1; 设 y 为 2');
  assert.ok(tokens.some((token) => token.type === 'SEMICOLON'));
});

test('UTF-8 BOM 会被忽略', () => {
  const tokens = 有效词('\uFEFF设 x 为 1');
  assert.equal(tokens[0].value, '设');
});

test('不支持的逻辑符号会给出中文提示', () => {
  assert.ok(应报词法错误('如果 真 && 假 则\n完毕', '并且').message.includes('并且'));
  assert.ok(应报词法错误('如果 !真 则\n完毕', '非').message.includes('非'));
});

test('中文句号和顿号给出明确提示', () => {
  应报词法错误('设 x 为 1。', '中文句号');
  应报词法错误('输出(1、2)', '顿号');
});

test('非法字符会报错', () => {
  应报词法错误('设 x 为 1 @ 2', '无法识别的字符');
});

test('词法单元包含正确的位置信息', () => {
  const tokens = 有效词('设 名字 为 \"值\"');
  assert.equal(tokens[0].line, 1);
  assert.equal(tokens[0].column, 1);
  assert.equal(tokens[1].column, 3);
  assert.equal(tokens[3].column, 8);
});

test('token 描述可用于错误信息', () => {
  const tokens = 有效词('设 x 为 1');
  assert.ok(describeToken(tokens[0]).includes('设'));
  assert.ok(describeToken(tokens[1]).includes('x'));
});

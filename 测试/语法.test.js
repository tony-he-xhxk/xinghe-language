import test from 'node:test';
import assert from 'node:assert/strict';
import { 解析语法树, 语法错误 } from './辅助.js';

function 首语句(源码) {
  return 解析语法树(源码).body[0];
}

test('解析变量声明与可选类型标注', () => {
  const 无标注 = 首语句('设 名称 为 "星河语言"');
  assert.equal(无标注.kind, 'VarDecl');
  assert.equal(无标注.name, '名称');
  assert.equal(无标注.typeAnnotation, null);
  const 有标注 = 首语句('设 数量: 整数 为 20');
  assert.equal(有标注.typeAnnotation, '整数');
});

test('解析常量声明', () => {
  const node = 首语句('常 圆周率: 浮点 为 3.14159');
  assert.equal(node.kind, 'ConstDecl');
  assert.equal(node.constant, true);
  assert.equal(node.typeAnnotation, '浮点');
});

test('解析函数定义、参数与返回类型', () => {
  const node = 首语句(`
函数 问候(名字: 字符串, 次数) -> 字符串
    返回 名字
完毕
`);
  assert.equal(node.kind, 'FuncDecl');
  assert.equal(node.name, '问候');
  assert.equal(node.params.length, 2);
  assert.equal(node.params[0].typeAnnotation, '字符串');
  assert.equal(node.params[1].typeAnnotation, null);
  assert.equal(node.returnType, '字符串');
  assert.equal(node.body.length, 1);
});

test('解析如果、否则若与否则分支', () => {
  const node = 首语句(`
如果 甲 则
    输出(1)
否则若 乙 则
    输出(2)
否则
    输出(3)
完毕
`);
  assert.equal(node.kind, 'IfStmt');
  assert.equal(node.branches.length, 2);
  assert.ok(node.elseBody);
  assert.equal(node.elseBody.length, 1);
});

test('解析当型循环与遍历循环', () => {
  const ast = 解析语法树(`
当 真 重复
    跳出
完毕
遍历 元素 于 [1, 2, 3]
    输出(元素)
完毕
`);
  assert.equal(ast.body[0].kind, 'WhileStmt');
  assert.equal(ast.body[1].kind, 'ForStmt');
  assert.equal(ast.body[1].variable, '元素');
});

test('解析尝试、捕获与最终', () => {
  const node = 首语句(`
尝试
    输出(1)
捕获 错误
    输出(2)
最终
    输出(3)
完毕
`);
  assert.equal(node.kind, 'TryStmt');
  assert.equal(node.catchVariable, '错误');
  assert.equal(node.catchBody.length, 1);
  assert.equal(node.finallyBody.length, 1);
});

test('解析导入与导出的各种形式', () => {
  const ast = 解析语法树(`
导入 "数学"
导入 "工具/几何" 作为 几何
自 "数学" 导入 阶乘, 素数判定
导出 阶乘, 素数判定
`);
  assert.equal(ast.body[0].kind, 'ImportNamespace');
  assert.equal(ast.body[0].alias, null);
  assert.equal(ast.body[1].alias, '几何');
  assert.equal(ast.body[2].kind, 'ImportFrom');
  assert.deepEqual(
    ast.body[2].names.map((item) => item.name),
    ['阶乘', '素数判定']
  );
  assert.equal(ast.body[3].kind, 'ExportStmt');
});

test('乘除优先于加减，幂优先于乘法', () => {
  const expr = 首语句('设 结果 为 1 + 2 * 3 ** 2').init;
  assert.equal(expr.kind, 'Binary');
  assert.equal(expr.operator, '+');
  assert.equal(expr.right.operator, '*');
  assert.equal(expr.right.right.operator, '**');
});

test('幂运算右结合', () => {
  const expr = 首语句('设 结果 为 2 ** 3 ** 2').init;
  assert.equal(expr.operator, '**');
  assert.equal(expr.right.operator, '**');
});

test('一元负号低于幂运算', () => {
  const expr = 首语句('设 结果 为 -2 ** 2').init;
  assert.equal(expr.kind, 'Unary');
  assert.equal(expr.operator, '-');
  assert.equal(expr.operand.kind, 'Binary');
  assert.equal(expr.operand.operator, '**');
});

test('逻辑运算符优先级为 非 > 并且 > 或者', () => {
  const expr = 首语句('设 结果 为 真 或者 假 并且 非 假').init;
  assert.equal(expr.operator, '或者');
  assert.equal(expr.right.operator, '并且');
  assert.equal(expr.right.right.kind, 'Unary');
});

test('成员判断与区间的解析', () => {
  const expr = 首语句('设 结果 为 "星" 在 "星河" 中').init;
  assert.equal(expr.kind, 'Membership');
  const range = 首语句('设 结果 为 1 到 5').init;
  assert.equal(range.kind, 'Range');
});

test('列表与字典字面量支持尾随逗号', () => {
  const list = 首语句('设 数据 为 [1, 2, 3,]').init;
  assert.equal(list.kind, 'ListLiteral');
  assert.equal(list.elements.length, 3);
  const dict = 首语句('设 数据 为 {"甲": 1, "乙": 2,}').init;
  assert.equal(dict.kind, 'DictLiteral');
  assert.equal(dict.entries.length, 2);
});

test('函数参数与调用实参支持尾随逗号', () => {
  const ast = 解析语法树(`
函数 相加(甲: 整数, 乙: 整数,) -> 整数
    返回 甲 + 乙
完毕
相加(1, 2,)
`);
  assert.equal(ast.body[0].params.length, 2);
  assert.equal(ast.body[1].kind, 'ExprStmt');
  assert.equal(ast.body[1].expression.args.length, 2);
});

test('赋值语句解析', () => {
  const node = 首语句('列表[0] += 2');
  assert.equal(node.kind, 'AssignStmt');
  assert.equal(node.op, '+=');
  assert.equal(node.target.kind, 'Index');
});

test('比较运算不能连续书写', () => {
  assert.ok(语法错误('设 x 为 1 < 2 < 3').message.includes('不能连续使用'));
  assert.ok(语法错误('设 x 为 1 == 2 == 3').message.includes('不能连续使用'));
  assert.ok(语法错误('设 x 为 1 到 3 到 5').message.includes('不能连续使用'));
});

test('成员判断不能连续书写', () => {
  const error = 语法错误('设 x 为 1 在 甲 中 在 乙 中');
  assert.ok(error.message.includes('成员判断'));
});

test('字典键必须是字符串字面量', () => {
  assert.ok(语法错误('设 d 为 {1: 2}').message.includes('字典字面量的键必须是字符串'));
});

test('缺少完毕会给出块起始位置', () => {
  const error = 语法错误('如果 真 则\n输出(1)\n');
  assert.ok(error.message.includes('缺少「完毕」'));
  assert.equal(error.line, 1);
});

test('语句之间必须有分隔符', () => {
  assert.ok(语法错误('设 x 为 1 设 y 为 2').message.includes('语句之间需要换行'));
});

test('纯表达式不能作为语句', () => {
  assert.ok(语法错误('1 + 2').message.includes('不能单独作为语句'));
  assert.ok(语法错误('变量').message.includes('不能作为语句'));
});

test('赋值目标必须是变量、成员或下标', () => {
  assert.ok(语法错误('1 = 2').message.includes('赋值目标'));
  assert.ok(语法错误('甲 + 乙 = 1').message.includes('赋值目标'));
});

test('如果缺少则时报错', () => {
  assert.ok(语法错误('如果 真\n完毕').message.includes('「则」'));
});

test('当循环缺少重复时报错', () => {
  assert.ok(语法错误('当 真\n完毕').message.includes('「重复」'));
});

test('尝试必须包含捕获或最终', () => {
  assert.ok(语法错误('尝试\n输出(1)\n完毕').message.includes('「捕获」或「最终」'));
});

test('括号不匹配会给出中文错误', () => {
  assert.ok(语法错误('输出(1').message.includes('「)」'));
  assert.ok(语法错误('设 xs 为 [1, 2').message.includes('「]」'));
});

test('冒号会被提示为不使用', () => {
  assert.ok(语法错误('如果 真 则:\n完毕').message.includes('不使用冒号'));
});

test('关键字不能作为变量名', () => {
  assert.ok(语法错误('设 如果 为 1').message.includes('不能使用关键字'));
});

test('多余的否则与完毕会被拒绝', () => {
  assert.ok(语法错误('否则\n输出(1)\n完毕').message.includes('没有匹配的「如果」'));
  assert.ok(语法错误('完毕').message.includes('多余的「完毕」'));
});

test('注释与空行不影响语法', () => {
  const ast = 解析语法树(`
# 注释
#* 块注释 *#


设 x 为 1
`);
  assert.equal(ast.body.length, 1);
});

test('语义分析关闭时仍可解析错误程序', () => {
  const ast = 解析语法树('设 x 为 1\nx = "字符串"');
  assert.equal(ast.body.length, 2);
});

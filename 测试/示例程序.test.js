import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const 项目根 = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const 入口 = path.join(项目根, 'bin', 'xh.js');

function 运行示例(文件, 输入 = '') {
  return spawnSync(process.execPath, [入口, path.join('示例', 文件)], {
    cwd: 项目根,
    input: 输入,
    encoding: 'utf8',
    timeout: 30000,
  });
}

test('示例：你好', () => {
  const result = 运行示例('你好.xh');
  assert.equal(result.status, 0);
  assert.ok(result.stdout.includes('你好，世界'));
  assert.ok(result.stdout.includes('星河，欢迎你。'));
});

test('示例：计算器能求值与处理错误', () => {
  const result = 运行示例(
    '计算器.xh',
    '1 + 2 * 3\n(1 + 2) * 3\n2 ** 10\n7 / 2\n10 / 0\n1 +\n退出\n'
  );
  assert.equal(result.status, 0);
  assert.ok(result.stdout.includes('= 7'));
  assert.ok(result.stdout.includes('= 9'));
  assert.ok(result.stdout.includes('= 1024'));
  assert.ok(result.stdout.includes('= 3.5'));
  assert.ok(result.stdout.includes('计算失败：除数不能为 0'));
  assert.ok(result.stdout.includes('表达式不完整'));
  assert.ok(result.stdout.includes('再见！'));
});

test('示例：成绩管理添加、查询、统计与排名', () => {
  const result = 运行示例(
    '成绩管理.xh',
    '1\n张三\n80\n90\n85\n2\n3\n张三\n4\n5\n0\n'
  );
  assert.equal(result.status, 0);
  assert.ok(result.stdout.includes('已添加学生：张三，总分 255，平均 85.0'));
  assert.ok(result.stdout.includes('姓名：张三'));
  assert.ok(result.stdout.includes('学生人数：4'));
  assert.ok(result.stdout.includes('最高总分：277（小红）'));
  assert.ok(result.stdout.includes('第1名：小红'));
  assert.ok(result.stdout.includes('第4名：小刚'));
});

test('示例：成绩管理对无效菜单与非数字分数给出提示', () => {
  const result = 运行示例('成绩管理.xh', '9\n1\n张三\nabc\n0\n');
  assert.equal(result.status, 0);
  assert.ok(result.stdout.includes('无效选择'));
  assert.ok(result.stdout.includes('无效分数'));
  assert.ok(result.stdout.includes('已取消添加'));
});

test('示例：三连星电脑使用极小化极大并获胜', () => {
  const result = 运行示例('三连星.xh', '1\n2\n4\n否\n');
  assert.equal(result.status, 0);
  assert.ok(result.stdout.includes('三连星'));
  assert.ok(result.stdout.includes('电脑获胜。'));
  assert.ok(result.stdout.includes('再来一局'));
  assert.ok(result.stdout.includes('再见！'));
});

test('示例：三连星拒绝越界位置并允许主动退出', () => {
  const result = 运行示例('三连星.xh', '0\n退出\n');
  assert.equal(result.status, 0);
  assert.ok(result.stdout.includes('位置必须在 1 到 9 之间。'));
  assert.ok(result.stdout.includes('下次再会！'));
});

test('示例：标准库之旅覆盖主要模块', () => {
  const result = 运行示例('标准库之旅.xh');
  assert.equal(result.status, 0);
  assert.ok(result.stdout.includes('阶乘=720'));
  assert.ok(result.stdout.includes('映射=[1, 4, 9]'));
  assert.ok(result.stdout.includes('排序=[1, 2, 3]'));
  assert.ok(result.stdout.includes('取或=杭州/未知'));
});

test('语言级测试程序全部通过', () => {
  const result = spawnSync(
    process.execPath,
    [入口, path.join('测试', '语言级', '核心测试.xh')],
    { cwd: 项目根, encoding: 'utf8', timeout: 30000 }
  );
  assert.equal(result.status, 0, result.stderr);
  assert.ok(result.stdout.includes('全部通过'));
  assert.equal(result.stderr, '');
});

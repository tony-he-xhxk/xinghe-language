// 星河语言测试辅助工具
import assert from 'node:assert/strict';
import { runSource, compileSource, StaticFailure, ImportedSourceFailure } from '../src/runner.js';
import { SourceError } from '../src/errors.js';
import { LangRuntimeError } from '../src/interpreter.js';

export function 建立输入(source) {
  if (source == null) return () => null;
  if (typeof source === 'function') return source;
  let lines;
  if (Array.isArray(source)) {
    lines = [...source];
  } else {
    lines = String(source).split(/\r?\n/);
    if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
  }
  return () => (lines.length > 0 ? lines.shift() : null);
}

export function 跑(源码, 选项 = {}) {
  const 输出 = [];
  let 错误 = null;
  const 文件名 = 选项.文件名 ?? '<测试>';
  try {
    runSource(源码, 文件名, {
      output: (text) => 输出.push(text),
      input: 建立输入(选项.输入),
      args: 选项.参数 ?? [],
      analyze: 选项.分析 !== false,
      maxCallDepth: 选项.最大调用深度,
      stdlibDir: 选项.标准库目录,
    });
  } catch (error) {
    错误 = error;
  }
  return {
    输出: 输出.join(''),
    片段: 输出,
    错误,
    源码,
    文件名,
    诊断: 错误 instanceof StaticFailure ? 错误.diagnostics : [],
  };
}

export function 跑成功(源码, 选项 = {}) {
  const result = 跑(源码, 选项);
  assert.equal(
    result.错误,
    null,
    `程序不应报错，但得到：${result.错误?.message ?? ''}\n${result.输出}`
  );
  return result;
}

export function 输出应为(源码, 期望, 选项 = {}) {
  const result = 跑成功(源码, 选项);
  assert.equal(result.输出, 期望);
  return result;
}

export function 输出应包含(源码, 片段, 选项 = {}) {
  const result = 跑成功(源码, 选项);
  assert.ok(result.输出.includes(片段), `期望输出包含「${片段}」，实际输出：\n${result.输出}`);
  return result;
}

export function 编译(源码, 选项 = {}) {
  return compileSource(源码, 选项.文件名 ?? '<测试>', {
    analyze: 选项.分析 !== false,
  });
}

export function 静态诊断(源码) {
  try {
    compileSource(源码, '<测试>', { analyze: true });
    return { 诊断: [], 错误: null };
  } catch (error) {
    if (error instanceof StaticFailure) {
      return {
        诊断: error.diagnostics.map((item) => item.message),
        原始诊断: error.diagnostics,
        错误: error,
      };
    }
    if (error instanceof SourceError) {
      return { 诊断: [error.message], 源码错误: error, 错误: error };
    }
    throw error;
  }
}

export function 应无诊断(源码) {
  const result = 静态诊断(源码);
  assert.deepEqual(result.诊断, []);
  return result;
}

export function 应报静态错误(源码, 片段) {
  const result = 静态诊断(源码);
  assert.ok(result.诊断.length > 0, '期望出现静态诊断，但程序通过了检查');
  assert.ok(
    result.诊断.some((message) => message.includes(片段)),
    `期望诊断包含「${片段}」，实际诊断：\n${result.诊断.join('\n')}`
  );
  return result;
}

export function 应报语法错误(源码, 片段) {
  const result = 静态诊断(源码);
  assert.ok(result.源码错误 instanceof SourceError, '期望是语法错误');
  assert.ok(
    result.源码错误.message.includes(片段),
    `期望语法错误包含「${片段}」，实际：${result.源码错误.message}`
  );
  return result.源码错误;
}

export function 应报运行错误(源码, 类型, 片段, 选项 = {}) {
  const result = 跑(源码, { ...选项, 分析: false });
  assert.ok(result.错误 instanceof LangRuntimeError, '期望是星河运行时错误');
  assert.equal(result.错误.errorValue.type, 类型);
  if (片段) {
    assert.ok(
      result.错误.errorValue.message.includes(片段),
      `期望错误信息包含「${片段}」，实际：${result.错误.errorValue.message}`
    );
  }
  return { result, error: result.错误 };
}

export function 解析语法树(源码) {
  try {
    return compileSource(源码, '<测试>', { analyze: false });
  } catch (error) {
    assert.fail(`解析失败：${error.message}`);
  }
}

export function 语法错误(源码) {
  try {
    compileSource(源码, '<测试>', { analyze: false });
  } catch (error) {
    if (error instanceof SourceError) return error;
    throw error;
  }
  assert.fail('期望出现语法错误，但解析成功');
}

export { assert, StaticFailure, ImportedSourceFailure, SourceError, LangRuntimeError };

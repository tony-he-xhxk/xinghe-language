// 星河语言：内建函数实现
import {
  XNum,
  XError,
  XBuiltin,
  整数,
  浮点,
  display,
  typeName,
  buildIntegerRange,
  RANGE_LIMIT,
} from './values.js';
import { BUILTIN_SPECS } from './builtin-specs.js';

function isInt(value) {
  return value instanceof XNum && value.isInteger;
}

function isNumber(value) {
  return value instanceof XNum;
}

function asInteger(ctx, name, args, index, loc) {
  const value = args[index];
  if (!isInt(value)) {
    ctx.fail(
      '类型错误',
      `内建函数「${name}」的第 ${index + 1} 个参数必须是整数，但得到「${typeName(value)}」。`,
      loc
    );
  }
  return value.value;
}

function asNumber(ctx, name, args, index, loc) {
  const value = args[index];
  if (!isNumber(value)) {
    ctx.fail(
      '类型错误',
      `内建函数「${name}」的第 ${index + 1} 个参数必须是数字，但得到「${typeName(value)}」。`,
      loc
    );
  }
  return value;
}

function asString(ctx, name, args, index, loc) {
  const value = args[index];
  if (typeof value !== 'string') {
    ctx.fail(
      '类型错误',
      `内建函数「${name}」的第 ${index + 1} 个参数必须是字符串，但得到「${typeName(value)}」。`,
      loc
    );
  }
  return value;
}

function asList(ctx, name, args, index, loc) {
  const value = args[index];
  if (!Array.isArray(value)) {
    ctx.fail(
      '类型错误',
      `内建函数「${name}」的第 ${index + 1} 个参数必须是列表，但得到「${typeName(value)}」。`,
      loc
    );
  }
  return value;
}

function asDict(ctx, name, args, index, loc) {
  const value = args[index];
  if (!(value instanceof Map)) {
    ctx.fail(
      '类型错误',
      `内建函数「${name}」的第 ${index + 1} 个参数必须是字典，但得到「${typeName(value)}」。`,
      loc
    );
  }
  return value;
}

function safeIntResult(ctx, value, loc, what = '整数运算结果') {
  if (!Number.isSafeInteger(value)) {
    ctx.fail(
      '数值错误',
      `${what}超出安全整数范围（正负 9007199254740991）。`,
      loc
    );
  }
  return 整数(value);
}

function finiteFloatResult(ctx, value, loc, what = '浮点运算结果') {
  if (!Number.isFinite(value)) {
    ctx.fail('数值错误', `${what}超出浮点数可表示范围。`, loc);
  }
  return 浮点(value);
}

function normalizeListIndex(ctx, index, length, loc) {
  const actual = index < 0 ? length + index : index;
  if (actual < 0 || actual >= length) {
    ctx.fail(
      '下标错误',
      `列表下标 ${index} 超出范围；列表长度为 ${length}。`,
      loc
    );
  }
  return actual;
}

const NORMALIZE_INTEGER = /^[+-]?\d+$/;
const NORMALIZE_FLOAT = /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d+)?$/;

let randomState = 20260611;

function nextRandom() {
  randomState = (Math.imul(randomState, 1664525) + 1013904223) >>> 0;
  return randomState / 4294967296;
}

const IMPLEMENTATIONS = {
  输出(ctx, args) {
    ctx.write(args.map((value) => display(value, true)).join('') + '\n');
    return null;
  },

  输入(ctx, args, loc) {
    let prompt = null;
    if (args.length === 1) {
      if (typeof args[0] !== 'string') {
        ctx.fail(
          '类型错误',
          `内建函数「输入」的提示文本必须是字符串，但得到「${typeName(args[0])}」。`,
          loc
        );
      }
      prompt = args[0];
    }
    const line = ctx.readLine(prompt);
    return line == null ? null : line;
  },

  类型(ctx, args) {
    return typeName(args[0]);
  },

  长度(ctx, args, loc) {
    const value = args[0];
    if (typeof value === 'string') return 整数(Array.from(value).length);
    if (Array.isArray(value)) return 整数(value.length);
    if (value instanceof Map) return 整数(value.size);
    ctx.fail(
      '类型错误',
      `内建函数「长度」需要字符串、列表或字典，但得到「${typeName(value)}」。`,
      loc
    );
  },

  转整数(ctx, args, loc) {
    const value = args[0];
    if (value instanceof XNum) {
      const number = value.isInteger ? value.value : Math.trunc(value.value);
      return safeIntResult(ctx, number, loc, '转换结果');
    }
    if (typeof value === 'string') {
      const text = value.trim();
      if (!NORMALIZE_INTEGER.test(text)) {
        ctx.fail(
          '类型错误',
          `无法把「${value}」转换为整数；请输入十进制整数文本，例如 "42"。`,
          loc
        );
      }
      return safeIntResult(ctx, Number(text), loc, '转换结果');
    }
    ctx.fail(
      '类型错误',
      `内建函数「转整数」需要数字或字符串，但得到「${typeName(value)}」。`,
      loc
    );
  },

  转浮点(ctx, args, loc) {
    const value = args[0];
    if (value instanceof XNum) return 浮点(value.value);
    if (typeof value === 'string') {
      const text = value.trim();
      if (!NORMALIZE_FLOAT.test(text)) {
        ctx.fail(
          '类型错误',
          `无法把「${value}」转换为浮点数；请输入十进制数字文本，例如 "3.14"。`,
          loc
        );
      }
      return finiteFloatResult(ctx, Number(text), loc, '转换结果');
    }
    ctx.fail(
      '类型错误',
      `内建函数「转浮点」需要数字或字符串，但得到「${typeName(value)}」。`,
      loc
    );
  },

  转数值(ctx, args, loc) {
    const text = asString(ctx, '转数值', args, 0, loc).trim();
    if (NORMALIZE_INTEGER.test(text)) {
      return safeIntResult(ctx, Number(text), loc, '转换结果');
    }
    if (NORMALIZE_FLOAT.test(text)) {
      return finiteFloatResult(ctx, Number(text), loc, '转换结果');
    }
    ctx.fail(
      '类型错误',
      `无法把「${args[0]}」转换为数字；请输入整数或小数的十进制文本。`,
      loc
    );
  },

  转字符串(ctx, args) {
    return display(args[0], true);
  },

  区间(ctx, args, loc) {
    const start = asInteger(ctx, '区间', args, 0, loc);
    const end = asInteger(ctx, '区间', args, 1, loc);
    const result = buildIntegerRange(start, end);
    if (result === null) {
      ctx.fail(
        '数值错误',
        `区间过大，最多允许 ${RANGE_LIMIT} 个元素。`,
        loc
      );
    }
    return result;
  },

  整除(ctx, args, loc) {
    const dividend = asInteger(ctx, '整除', args, 0, loc);
    const divisor = asInteger(ctx, '整除', args, 1, loc);
    if (divisor === 0) {
      ctx.fail('除零错误', '除数不能为 0。', loc);
    }
    return safeIntResult(ctx, Math.trunc(dividend / divisor), loc, '整除结果');
  },

  开平方(ctx, args, loc) {
    const value = asNumber(ctx, '开平方', args, 0, loc).value;
    if (value < 0) {
      ctx.fail('数值错误', '不能对负数开平方。', loc);
    }
    return finiteFloatResult(ctx, Math.sqrt(value), loc, '开平方结果');
  },

  向下取整(ctx, args, loc) {
    const value = asNumber(ctx, '向下取整', args, 0, loc).value;
    return safeIntResult(ctx, Math.floor(value), loc, '取整结果');
  },

  向上取整(ctx, args, loc) {
    const value = asNumber(ctx, '向上取整', args, 0, loc).value;
    return safeIntResult(ctx, Math.ceil(value), loc, '取整结果');
  },

  四舍五入(ctx, args, loc) {
    const value = asNumber(ctx, '四舍五入', args, 0, loc).value;
    return safeIntResult(ctx, Math.round(value), loc, '取整结果');
  },

  圆周率() {
    return 浮点(Math.PI);
  },

  随机整数(ctx, args, loc) {
    const low = asInteger(ctx, '随机整数', args, 0, loc);
    const high = asInteger(ctx, '随机整数', args, 1, loc);
    if (low > high) {
      ctx.fail(
        '参数错误',
        `随机整数的下界 ${low} 不能大于上界 ${high}。`,
        loc
      );
    }
    const span = high - low + 1;
    if (!Number.isSafeInteger(span) || span > 4294967296) {
      ctx.fail('参数错误', '随机整数的范围过大，请缩小范围。', loc);
    }
    return safeIntResult(
      ctx,
      low + Math.floor(nextRandom() * span),
      loc,
      '随机整数'
    );
  },

  随机种子(ctx, args, loc) {
    const seed = asInteger(ctx, '随机种子', args, 0, loc);
    randomState = seed >>> 0;
    return null;
  },

  追加(ctx, args, loc) {
    const list = asList(ctx, '追加', args, 0, loc);
    list.push(args[1]);
    return null;
  },

  删末(ctx, args, loc) {
    const list = asList(ctx, '删末', args, 0, loc);
    if (list.length === 0) {
      ctx.fail('下标错误', '不能从空列表中删除末尾元素。', loc);
    }
    return list.pop();
  },

  删除(ctx, args, loc) {
    const list = asList(ctx, '删除', args, 0, loc);
    const index = asInteger(ctx, '删除', args, 1, loc);
    const actual = normalizeListIndex(ctx, index, list.length, loc);
    return list.splice(actual, 1)[0];
  },

  键集(ctx, args, loc) {
    const dict = asDict(ctx, '键集', args, 0, loc);
    return [...dict.keys()];
  },

  值集(ctx, args, loc) {
    const dict = asDict(ctx, '值集', args, 0, loc);
    return [...dict.values()];
  },

  有键(ctx, args, loc) {
    const dict = asDict(ctx, '有键', args, 0, loc);
    const key = asString(ctx, '有键', args, 1, loc);
    return dict.has(key);
  },

  删键(ctx, args, loc) {
    const dict = asDict(ctx, '删键', args, 0, loc);
    const key = asString(ctx, '删键', args, 1, loc);
    if (!dict.has(key)) {
      ctx.fail('键错误', `字典中不存在键「${key}」。`, loc);
    }
    dict.delete(key);
    return null;
  },

  子串(ctx, args, loc) {
    const text = asString(ctx, '子串', args, 0, loc);
    const start = asInteger(ctx, '子串', args, 1, loc);
    const chars = Array.from(text);
    let from = start < 0 ? chars.length + start : start;
    if (from < 0 || from > chars.length) {
      ctx.fail(
        '下标错误',
        `子串起点 ${start} 超出范围；字符串长度为 ${chars.length}。`,
        loc
      );
    }
    let to = chars.length;
    if (args.length === 3) {
      const length = asInteger(ctx, '子串', args, 2, loc);
      if (length < 0) {
        ctx.fail('参数错误', '子串长度不能为负数。', loc);
      }
      to = Math.min(chars.length, from + length);
    }
    return chars.slice(from, to).join('');
  },

  查找(ctx, args, loc) {
    const haystackText = asString(ctx, '查找', args, 0, loc);
    const needleText = asString(ctx, '查找', args, 1, loc);
    const haystack = Array.from(haystackText);
    const needle = Array.from(needleText);
    if (needle.length === 0) return 整数(0);
    outer: for (let i = 0; i + needle.length <= haystack.length; i++) {
      for (let j = 0; j < needle.length; j++) {
        if (haystack[i + j] !== needle[j]) continue outer;
      }
      return 整数(i);
    }
    return 整数(-1);
  },

  分割(ctx, args, loc) {
    const text = asString(ctx, '分割', args, 0, loc);
    const separator = asString(ctx, '分割', args, 1, loc);
    if (separator === '') {
      ctx.fail('参数错误', '分割符不能为空字符串。', loc);
    }
    return text.split(separator);
  },

  连接(ctx, args, loc) {
    const list = asList(ctx, '连接', args, 0, loc);
    const separator = asString(ctx, '连接', args, 1, loc);
    const parts = list.map((item, index) => {
      if (typeof item !== 'string') {
        ctx.fail(
          '类型错误',
          `内建函数「连接」的列表第 ${index + 1} 个元素必须是字符串，但得到「${typeName(item)}」。`,
          loc
        );
      }
      return item;
    });
    return parts.join(separator);
  },

  替换(ctx, args, loc) {
    const text = asString(ctx, '替换', args, 0, loc);
    const oldText = asString(ctx, '替换', args, 1, loc);
    const newText = asString(ctx, '替换', args, 2, loc);
    if (oldText === '') {
      ctx.fail('参数错误', '被替换的文本不能为空字符串。', loc);
    }
    return text.split(oldText).join(newText);
  },

  去空白(ctx, args, loc) {
    return asString(ctx, '去空白', args, 0, loc).trim();
  },

  转大写(ctx, args, loc) {
    return asString(ctx, '转大写', args, 0, loc).toUpperCase();
  },

  转小写(ctx, args, loc) {
    return asString(ctx, '转小写', args, 0, loc).toLowerCase();
  },

  造错(ctx, args, loc) {
    const message = asString(ctx, '造错', args, 0, loc);
    let type = '用户错误';
    if (args.length === 2) {
      type = asString(ctx, '造错', args, 1, loc);
      if (type === '') {
        ctx.fail('参数错误', '错误类型不能是空字符串。', loc);
      }
    }
    return new XError(type, message, '');
  },

  命令行参数(ctx) {
    return [...ctx.args];
  },
};

export function createBuiltins() {
  const builtins = new Map();
  for (const [name, spec] of Object.entries(BUILTIN_SPECS)) {
    builtins.set(
      name,
      new XBuiltin({
        name,
        minArgs: spec.minArgs,
        maxArgs: spec.maxArgs,
        signature: spec.params,
        returnType: spec.returnType,
        impl: IMPLEMENTATIONS[name],
      })
    );
  }
  return builtins;
}

// 星河语言：运行时值模型与基础操作

export class XNum {
  constructor(value, isInteger) {
    this.value = value;
    this.isInteger = isInteger;
  }
}

export const 整数 = (value) => new XNum(value, true);
export const 浮点 = (value) => new XNum(value, false);

export class XFunction {
  constructor({ name, params, body, closure, file, loc, returnType = null }) {
    this.name = name;
    this.params = params;
    this.body = body;
    this.closure = closure;
    this.file = file;
    this.loc = loc;
    this.returnType = returnType;
  }
}

export class XBuiltin {
  constructor({ name, minArgs, maxArgs, signature = [], returnType = '任意', impl }) {
    this.name = name;
    this.minArgs = minArgs;
    this.maxArgs = maxArgs;
    this.signature = signature;
    this.returnType = returnType;
    this.impl = impl;
  }
}

export class XNamespace {
  constructor(name, members) {
    this.name = name;
    this.members = members;
  }
}

export class XError {
  constructor(type, message, location = '') {
    this.type = type;
    this.message = message;
    this.location = location;
  }
}

export function isNumeric(value) {
  return value instanceof XNum;
}

export function typeName(value) {
  if (value instanceof XNum) return value.isInteger ? '整数' : '浮点';
  if (typeof value === 'string') return '字符串';
  if (typeof value === 'boolean') return '布尔';
  if (value === null) return '空';
  if (Array.isArray(value)) return '列表';
  if (value instanceof Map) return '字典';
  if (value instanceof XFunction || value instanceof XBuiltin) return '函数';
  if (value instanceof XNamespace) return '模块';
  if (value instanceof XError) return '错误';
  return '未知';
}

export function displayNumber(num) {
  if (num.isInteger) return String(num.value);
  const text = String(num.value);
  if (!/[.eE]/.test(text) && Number.isFinite(num.value)) return text + '.0';
  return text;
}

export function quoteString(text) {
  return JSON.stringify(text);
}

export function display(value, topLevel = true, seen = new Set()) {
  if (value instanceof XNum) return displayNumber(value);
  if (typeof value === 'string') return topLevel ? value : quoteString(value);
  if (typeof value === 'boolean') return value ? '真' : '假';
  if (value === null) return '空';
  if (Array.isArray(value)) {
    if (seen.has(value)) return '[…]';
    seen.add(value);
    const text = '[' + value.map((item) => display(item, false, seen)).join(', ') + ']';
    seen.delete(value);
    return text;
  }
  if (value instanceof Map) {
    if (seen.has(value)) return '{…}';
    seen.add(value);
    const text =
      '{' +
      [...value.entries()]
        .map(([key, item]) => `${quoteString(key)}: ${display(item, false, seen)}`)
        .join(', ') +
      '}';
    seen.delete(value);
    return text;
  }
  if (value instanceof XFunction) return `<函数 ${value.name}>`;
  if (value instanceof XBuiltin) return `<内建函数 ${value.name}>`;
  if (value instanceof XNamespace) return `<模块 ${value.name}>`;
  if (value instanceof XError) return `错误[${value.type}]${value.message}`;
  return '<未知值>';
}

function pairSeen(seen, left, right) {
  let rights = seen.get(left);
  if (!rights) {
    rights = new Set();
    seen.set(left, rights);
  }
  if (rights.has(right)) return true;
  rights.add(right);
  return false;
}

export function equals(left, right, seen = new Map()) {
  if (left instanceof XNum && right instanceof XNum) return left.value === right.value;
  if (left instanceof XNum || right instanceof XNum) return false;
  if (left === null || right === null) return left === right;
  if (typeof left !== typeof right) return false;
  if (typeof left === 'string' || typeof left === 'boolean' || typeof left === 'number') {
    return left === right;
  }
  if (Array.isArray(left) && Array.isArray(right)) {
    if (left === right) return true;
    if (left.length !== right.length) return false;
    if (pairSeen(seen, left, right)) return true;
    for (let i = 0; i < left.length; i++) {
      if (!equals(left[i], right[i], seen)) return false;
    }
    return true;
  }
  if (left instanceof Map && right instanceof Map) {
    if (left === right) return true;
    if (left.size !== right.size) return false;
    if (pairSeen(seen, left, right)) return true;
    for (const [key, value] of left) {
      if (!right.has(key)) return false;
      if (!equals(value, right.get(key), seen)) return false;
    }
    return true;
  }
  return left === right;
}

export const VALID_TYPE_NAMES = new Set([
  '整数',
  '浮点',
  '数字',
  '字符串',
  '布尔',
  '列表',
  '字典',
  '函数',
  '空',
  '任意',
]);

export function checkType(value, expected) {
  if (expected === '任意') return { ok: true, value };
  if (expected === '数字') {
    return value instanceof XNum
      ? { ok: true, value }
      : { ok: false, actual: typeName(value) };
  }
  if (expected === '浮点') {
    if (!(value instanceof XNum)) return { ok: false, actual: typeName(value) };
    return { ok: true, value: value.isInteger ? 浮点(value.value) : value };
  }
  if (expected === '整数') {
    return value instanceof XNum && value.isInteger
      ? { ok: true, value }
      : { ok: false, actual: typeName(value) };
  }
  if (expected === '函数') {
    const ok = value instanceof XFunction || value instanceof XBuiltin;
    return ok ? { ok: true, value } : { ok: false, actual: typeName(value) };
  }
  return typeName(value) === expected
    ? { ok: true, value }
    : { ok: false, actual: typeName(value) };
}

export function inferBindingType(value) {
  if (value === null) return '任意';
  const type = typeName(value);
  if (type === '错误' || type === '模块' || type === '未知') return '任意';
  return type;
}

export const RANGE_LIMIT = 1000000;

export function buildIntegerRange(start, end) {
  if (start > end) return [];
  const count = end - start + 1;
  if (count > RANGE_LIMIT) return null;
  const result = [];
  for (let value = start; value <= end; value++) result.push(整数(value));
  return result;
}


export function isFunctionValue(value) {
  return value instanceof XFunction || value instanceof XBuiltin;
}

export function arityDescription(fn) {
  if (fn instanceof XFunction) return `${fn.params.length} 个参数`;
  if (fn instanceof XBuiltin) {
    if (fn.maxArgs == null) return `至少 ${fn.minArgs} 个参数`;
    if (fn.minArgs === fn.maxArgs) return `${fn.minArgs} 个参数`;
    return `${fn.minArgs} 到 ${fn.maxArgs} 个参数`;
  }
  return '';
}

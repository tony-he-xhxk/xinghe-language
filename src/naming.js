// 星河语言：名字与模块路径相关工具
import { KEYWORDS } from './lexer.js';

const IDENT_PATTERN = /^[\p{L}\p{Nl}_][\p{L}\p{Nl}\p{Nd}_]*$/u;

export function isValidIdentifierName(name) {
  return typeof name === 'string' && IDENT_PATTERN.test(name) && !KEYWORDS.has(name);
}

export function defaultNamespaceName(modulePath) {
  const cleaned = String(modulePath).replace(/\\/g, '/').replace(/\/+$/, '');
  const segments = cleaned.split('/').filter(Boolean);
  let name = segments[segments.length - 1] ?? '';
  if (name.toLowerCase().endsWith('.xh')) name = name.slice(0, -3);
  return name;
}

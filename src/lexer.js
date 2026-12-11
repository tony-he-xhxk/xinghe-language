// 星河语言：词法分析器
import { SourceError } from './errors.js';

export const KEYWORDS = new Set([
  '设', '常', '为',
  '函数', '返回',
  '如果', '则', '否则若', '否则', '完毕',
  '当', '重复',
  '遍历', '于',
  '跳出', '继续',
  '尝试', '捕获', '最终', '抛出',
  '导入', '自', '导出', '作为',
  '并且', '或者', '非',
  '真', '假', '空',
  '在', '中', '到',
]);

const CONTINUATION_KEYWORDS = new Set([
  '为', '则', '到', '并且', '或者', '非', '在', '于', '作为', '自', '导入', '导出',
]);

const CONTINUATION_OPS = new Set([
  '+', '-', '*', '/', '%', '**',
  '=', '==', '!=', '<', '<=', '>', '>=',
  '+=', '-=', '*=', '/=', '%=', '->',
  '(', '[', '{', ',', ':', '.',
]);

const TWO_CHAR_OPS = new Set([
  '**', '==', '!=', '<=', '>=', '+=', '-=', '*=', '/=', '%=', '->',
]);

const SINGLE_CHAR_OPS = new Set([
  '+', '-', '*', '/', '%', '=', '<', '>', '(', ')', '[', ']', '{', '}', ',', ':', '.',
]);

const FULLWIDTH_SYMBOLS = new Map([
  ['（', '('],
  ['）', ')'],
  ['【', '['],
  ['】', ']'],
  ['，', ','],
  ['：', ':'],
  ['；', ';'],
  ['＝', '='],
]);

const MATH_ALIASES = new Map([
  ['≤', '<='],
  ['≥', '>='],
  ['≠', '!='],
]);

const QUOTE_PAIRS = new Map([
  ['"', '"'],
  ["'", "'"],
  ['「', '」'],
  ['『', '』'],
]);

const ID_START = /[\p{L}\p{Nl}_]/u;
const ID_CONTINUE = /[\p{L}\p{Nl}\p{Nd}_]/u;

function isWhitespace(ch) {
  return /\s/u.test(ch) && ch !== '\n' && ch !== '\r';
}

export class Lexer {
  constructor(source, filename = '<内存>') {
    this.source = source.startsWith('\uFEFF') ? source.slice(1) : source;
    this.filename = filename;
    this.index = 0;
    this.line = 1;
    this.column = 1;
    this.depth = 0;
    this.tokens = [];
  }

  peek(offset = 0) {
    return this.source[this.index + offset] ?? '';
  }

  codePointAt(offset = 0) {
    const cp = this.source.codePointAt(this.index + offset);
    return cp === undefined ? '' : String.fromCodePoint(cp);
  }

  advanceChar() {
    const ch = this.codePointAt();
    if (!ch) return '';
    this.index += ch.length;
    this.column += 1;
    return ch;
  }

  consumeNewline() {
    if (this.peek() === '\r') {
      this.index += 1;
      if (this.peek() === '\n') this.index += 1;
    } else if (this.peek() === '\n') {
      this.index += 1;
    } else {
      return false;
    }
    this.line += 1;
    this.column = 1;
    return true;
  }

  error(message, line = this.line, column = this.column, hint = null) {
    throw new SourceError(message, { line, column, phase: '语法错误', hint });
  }

  pushToken(type, value, line, column, start) {
    const token = { type, value, line, column, start, end: this.index };
    this.tokens.push(token);
    return token;
  }

  lastToken() {
    return this.tokens[this.tokens.length - 1] ?? null;
  }

  isContinuation(token) {
    if (!token) return false;
    if (token.type === 'OP' && CONTINUATION_OPS.has(token.value)) return true;
    if (token.type === 'KEYWORD' && CONTINUATION_KEYWORDS.has(token.value)) return true;
    return false;
  }

  handleNewline(line, column) {
    if (this.depth > 0) return;
    const last = this.lastToken();
    if (!last) return;
    if (last.type === 'NEWLINE' || last.type === 'SEMICOLON') return;
    if (this.isContinuation(last)) return;
    this.pushToken('NEWLINE', '\n', line, column, this.index);
  }

  emitMultilineCommentSeparator() {
    if (this.depth > 0) return;
    const last = this.lastToken();
    if (!last || last.type === 'NEWLINE' || last.type === 'SEMICOLON') return;
    if (this.isContinuation(last)) return;
    this.pushToken('NEWLINE', '\n', this.line, this.column, this.index);
  }

  scanLineComment() {
    while (this.index < this.source.length) {
      const ch = this.peek();
      if (ch === '\n' || ch === '\r') break;
      this.advanceChar();
    }
  }

  scanBlockComment(startLine, startColumn) {
    this.index += 2;
    this.column += 2;
    let hadNewline = false;
    while (this.index < this.source.length) {
      if (this.peek() === '*' && this.peek(1) === '#') {
        this.index += 2;
        this.column += 2;
        if (hadNewline) this.emitMultilineCommentSeparator();
        return;
      }
      const ch = this.peek();
      if (ch === '\n' || ch === '\r') {
        this.consumeNewline();
        hadNewline = true;
        continue;
      }
      this.advanceChar();
    }
    this.error('块注释没有结束，缺少「*#」', startLine, startColumn);
  }

  scanString(openQuote, closeQuote, startLine, startColumn, startIndex) {
    this.advanceChar();
    let value = '';
    while (this.index < this.source.length) {
      const ch = this.codePointAt();
      if (ch === '\n' || ch === '\r') {
        this.error('字符串不能跨行；如需换行，请使用转义「\\n」', this.line, this.column);
      }
      if (ch === closeQuote) {
        this.advanceChar();
        this.pushToken('STRING', value, startLine, startColumn, startIndex);
        return;
      }
      if (ch === '\\') {
        const escapeLine = this.line;
        const escapeColumn = this.column;
        this.advanceChar();
        if (this.index >= this.source.length) {
          this.error('字符串没有结束，缺少转义内容', escapeLine, escapeColumn);
        }
        const next = this.codePointAt();
        if (next === 'n') { value += '\n'; this.advanceChar(); continue; }
        if (next === 't') { value += '\t'; this.advanceChar(); continue; }
        if (next === 'r') { value += '\r'; this.advanceChar(); continue; }
        if (next === '\\') { value += '\\'; this.advanceChar(); continue; }
        if (next === '"') { value += '"'; this.advanceChar(); continue; }
        if (next === "'") { value += "'"; this.advanceChar(); continue; }
        if (next === 'u') {
          this.advanceChar();
          if (this.peek() !== '{') {
            this.error('Unicode 转义格式应为「\\u{码点}」', escapeLine, escapeColumn);
          }
          this.advanceChar();
          let hex = '';
          while (this.index < this.source.length && this.peek() !== '}') {
            const digit = this.peek();
            if (!/[0-9a-fA-F]/.test(digit)) {
              this.error('Unicode 转义中包含非十六进制字符', this.line, this.column);
            }
            hex += digit;
            this.advanceChar();
          }
          if (this.peek() !== '}' || hex.length === 0 || hex.length > 6) {
            this.error('Unicode 转义格式应为「\\u{1 到 6 位十六进制}」', escapeLine, escapeColumn);
          }
          this.advanceChar();
          const codePoint = parseInt(hex, 16);
          if (!Number.isFinite(codePoint) || codePoint > 0x10ffff) {
            this.error('Unicode 码点超出合法范围', escapeLine, escapeColumn);
          }
          value += String.fromCodePoint(codePoint);
          continue;
        }
        value += '\\' + next;
        this.advanceChar();
        continue;
      }
      value += this.advanceChar();
    }
    this.error(
      `字符串没有结束，缺少结束引号「${closeQuote}」`,
      startLine,
      startColumn
    );
  }

  scanNumber(startLine, startColumn, startIndex) {
    while (/[0-9]/.test(this.peek())) this.advanceChar();
    let hasDot = false;
    let hasExponent = false;
    if (this.peek() === '.' && /[0-9]/.test(this.peek(1))) {
      hasDot = true;
      this.advanceChar();
      while (/[0-9]/.test(this.peek())) this.advanceChar();
    } else if (this.peek() === '.') {
      this.error('小数点后必须有数字，例如 1.0');
    }
    if (this.peek() === 'e' || this.peek() === 'E') {
      hasExponent = true;
      this.advanceChar();
      if (this.peek() === '+' || this.peek() === '-') this.advanceChar();
      if (!/[0-9]/.test(this.peek())) {
        this.error('科学计数法的指数部分缺少数字');
      }
      while (/[0-9]/.test(this.peek())) this.advanceChar();
    }
    const raw = this.source.slice(startIndex, this.index);
    const numeric = Number(raw);
    const isInteger = !hasDot && !hasExponent;
    if (!Number.isFinite(numeric)) {
      this.error(`数字「${raw}」超出浮点数可表示范围`, startLine, startColumn);
    }
    if (isInteger && !Number.isSafeInteger(numeric)) {
      this.error(
        `整数「${raw}」超出安全整数范围（正负 9007199254740991）`,
        startLine,
        startColumn,
        '请改用浮点数或缩小数值。'
      );
    }
    this.pushToken('NUMBER', { value: numeric, isInteger, raw }, startLine, startColumn, startIndex);
  }

  scanIdentifier(startLine, startColumn, startIndex) {
    let name = '';
    while (this.index < this.source.length) {
      const ch = this.codePointAt();
      if (!ID_CONTINUE.test(ch)) break;
      name += this.advanceChar();
    }
    const type = KEYWORDS.has(name) ? 'KEYWORD' : 'IDENT';
    this.pushToken(type, name, startLine, startColumn, startIndex);
  }

  updateDepth(symbol) {
    if (symbol === '(' || symbol === '[' || symbol === '{') this.depth += 1;
    if (symbol === ')' || symbol === ']' || symbol === '}') {
      this.depth = Math.max(0, this.depth - 1);
    }
  }

  pushSymbol(symbol, line, column, startIndex) {
    this.updateDepth(symbol);
    if (symbol === ';') {
      this.pushToken('SEMICOLON', ';', line, column, startIndex);
    } else {
      this.pushToken('OP', symbol, line, column, startIndex);
    }
  }

  scanOperator(line, column, startIndex) {
    const ch = this.peek();
    const alias = MATH_ALIASES.get(ch);
    if (alias) {
      this.advanceChar();
      this.pushSymbol(alias, line, column, startIndex);
      return;
    }
    const full = FULLWIDTH_SYMBOLS.get(ch);
    if (full) {
      this.advanceChar();
      this.pushSymbol(full, line, column, startIndex);
      return;
    }
    const two = this.source.slice(this.index, this.index + 2);
    if (TWO_CHAR_OPS.has(two)) {
      this.index += 2;
      this.column += 2;
      this.pushSymbol(two, line, column, startIndex);
      return;
    }
    if (SINGLE_CHAR_OPS.has(ch) || ch === ';') {
      this.advanceChar();
      this.pushSymbol(ch, line, column, startIndex);
      return;
    }
    if (ch === '!') {
      this.error('星河语言不使用「!」，逻辑非请写作「非」。', line, column);
    }
    if (ch === '&') {
      this.error('星河语言不使用「&」，逻辑与请写作「并且」。', line, column);
    }
    if (ch === '|') {
      this.error('星河语言不使用「|」，逻辑或请写作「或者」。', line, column);
    }
    if (ch === '。') {
      this.error('中文句号「。」不能结束语句，请直接换行或使用「;」。', line, column);
    }
    if (ch === '、') {
      this.error('顿号「、」不能分隔参数或元素，请使用逗号「,」。', line, column);
    }
    if (ch === '？') {
      this.error('问号「？」不是星河语言语法的一部分。', line, column);
    }
    if (ch === '“' || ch === '”') {
      this.error('中文引号「“”」不能作为字符串定界符，请使用「"」或「「」」。', line, column);
    }
    if (ch === '`') {
      this.error('星河语言不支持反引号字符串，请使用双引号或「」作为字符串定界符。', line, column);
    }
    const printable = this.codePointAt();
    this.error(`无法识别的字符「${printable}」`, line, column);
  }

  scan() {
    while (this.index < this.source.length) {
      const ch = this.peek();
      const startLine = this.line;
      const startColumn = this.column;
      const startIndex = this.index;

      if (ch === '\n' || ch === '\r') {
        this.consumeNewline();
        this.handleNewline(startLine, startColumn);
        continue;
      }
      if (isWhitespace(ch)) {
        this.advanceChar();
        continue;
      }
      if (ch === '#') {
        if (this.peek(1) === '*') {
          this.scanBlockComment(startLine, startColumn);
        } else {
          this.scanLineComment();
        }
        continue;
      }
      if (QUOTE_PAIRS.has(ch)) {
        this.scanString(ch, QUOTE_PAIRS.get(ch), startLine, startColumn, startIndex);
        continue;
      }
      if (/[0-9]/.test(ch)) {
        this.scanNumber(startLine, startColumn, startIndex);
        continue;
      }
      const codePoint = this.codePointAt();
      if (ID_START.test(codePoint)) {
        this.scanIdentifier(startLine, startColumn, startIndex);
        continue;
      }
      this.scanOperator(startLine, startColumn, startIndex);
    }

    const last = this.lastToken();
    if (!last || last.type !== 'NEWLINE') {
      this.pushToken('NEWLINE', '\n', this.line, this.column, this.index);
    }
    this.pushToken('EOF', null, this.line, this.column, this.index);
    return this.tokens;
  }
}

export function tokenize(source, filename = '<内存>') {
  return new Lexer(source, filename).scan();
}

export function describeToken(token) {
  if (!token) return '未知符号';
  switch (token.type) {
    case 'EOF':
      return '文件结尾';
    case 'NEWLINE':
      return '换行';
    case 'SEMICOLON':
      return '「;」';
    case 'NUMBER':
      return `数字「${token.value.raw}」`;
    case 'STRING': {
      const shown = token.value.length > 12 ? token.value.slice(0, 12) + '…' : token.value;
      return `字符串「${shown}」`;
    }
    case 'IDENT':
      return `名字「${token.value}」`;
    case 'KEYWORD':
      return `关键字「${token.value}」`;
    case 'OP':
      return `符号「${token.value}」`;
    default:
      return `「${token.value}」`;
  }
}

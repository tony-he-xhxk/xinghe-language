// 星河语言：错误类型、源码片段与中文诊断工具

export class SourceError extends Error {
  constructor(message, { line = 1, column = 1, phase = '语法错误', hint = null } = {}) {
    super(message);
    this.name = 'SourceError';
    this.line = line;
    this.column = column;
    this.phase = phase;
    this.hint = hint;
  }
}

export class StaticDiagnostic {
  constructor(message, { line = 1, column = 1, hint = null } = {}) {
    this.message = message;
    this.line = line;
    this.column = column;
    this.hint = hint;
  }
}

const WIDE_CHAR = /[\u1100-\u115F\u2E80-\u303E\u3041-\u33FF\u3400-\u4DBF\u4E00-\u9FFF\uA000-\uA4CF\uAC00-\uD7A3\uF900-\uFAFF\uFE10-\uFE19\uFE30-\uFE6F\uFF00-\uFF60\uFFE0-\uFFE6]/u;

export function charDisplayWidth(ch) {
  if (ch === '\t') return 4;
  return WIDE_CHAR.test(ch) ? 2 : 1;
}

export function displayWidth(text) {
  let width = 0;
  for (const ch of String(text)) width += charDisplayWidth(ch);
  return width;
}

export function splitSourceLines(source) {
  return String(source).split(/\r\n|\n|\r/);
}

export function renderCodeFrame(source, line, column, { maxWidth = 160 } = {}) {
  const lines = splitSourceLines(source);
  const raw = lines[line - 1];
  if (raw === undefined) return '';
  let text = raw.replace(/\t/g, '    ');
  const prefix = `  ${line} | `;
  let caretPadWidth = displayWidth(
    Array.from(text).slice(0, Math.max(0, column - 1)).join('')
  );
  if (text.length > maxWidth) {
    text = text.slice(0, maxWidth) + ' …';
    caretPadWidth = Math.min(caretPadWidth, displayWidth(text));
  }
  const caretLine = ' '.repeat(prefix.replace(/[^ ]/g, ' ').length) + ' '.repeat(caretPadWidth) + '^';
  return `${prefix}${text}\n${caretLine}`;
}

function formatLocation(filename, line, column) {
  return `${filename}:${line}:${column}`;
}

export function formatSourceError(error, source, filename) {
  const location = formatLocation(filename, error.line, error.column);
  const phase = error.phase || '语法错误';
  let out = `【${phase}】${location}：${error.message}\n`;
  const frame = renderCodeFrame(source, error.line, error.column);
  if (frame) out += frame + '\n';
  if (error.hint) out += `提示：${error.hint}\n`;
  return out.trimEnd();
}

export function formatStaticDiagnostics(diagnostics, source, filename) {
  if (!diagnostics.length) return '';
  const header =
    diagnostics.length === 1
      ? `【静态分析错误】${filename}：`
      : `【静态分析错误】${filename}（共 ${diagnostics.length} 处问题）：`;
  const chunks = diagnostics.map((d, index) => {
    const number = diagnostics.length === 1 ? '' : `${index + 1}) `;
    let text = `${number}${formatLocation(filename, d.line, d.column)}：${d.message}`;
    const frame = renderCodeFrame(source, d.line, d.column);
    if (frame) text += '\n' + frame;
    if (d.hint) text += `\n   提示：${d.hint}`;
    return text;
  });
  return header + '\n' + chunks.join('\n\n');
}

export function formatRuntimeFailure({
  errorType,
  message,
  file,
  line,
  column,
  frames = [],
  readSource = () => null,
  maxFrames = 20,
}) {
  let out = `【运行错误·${errorType}】${message}\n`;
  out += `位置：${file}:${line}:${column}\n`;
  const source = readSource(file);
  if (source != null) {
    const frame = renderCodeFrame(source, line, column);
    if (frame) out += frame + '\n';
  }
  if (frames.length) {
    out += '调用栈：\n';
    for (const frame of frames.slice(0, maxFrames)) {
      const kind = frame.kind === 'top' ? '模块顶层' : `函数「${frame.name}」`;
      out += `  在 ${kind}（${frame.file}:${frame.line}:${frame.column}）\n`;
    }
    if (frames.length > maxFrames) {
      out += `  ……其余 ${frames.length - maxFrames} 层已省略\n`;
    }
  }
  return out.trimEnd();
}

function editDistance(a, b) {
  const left = Array.from(a);
  const right = Array.from(b);
  const prev = new Array(right.length + 1);
  for (let j = 0; j <= right.length; j++) prev[j] = j;
  for (let i = 1; i <= left.length; i++) {
    let diagonal = prev[0];
    prev[0] = i;
    for (let j = 1; j <= right.length; j++) {
      const saved = prev[j];
      const cost = left[i - 1] === right[j - 1] ? 0 : 1;
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diagonal + cost);
      diagonal = saved;
    }
  }
  return prev[right.length];
}

export function similarNames(name, candidates, limit = 3) {
  const threshold = Array.from(name).length >= 3 ? 2 : 1;
  return [...new Set(candidates)]
    .filter((candidate) => candidate && candidate !== name)
    .map((candidate) => ({ candidate, distance: editDistance(name, candidate) }))
    .filter((item) => item.distance <= threshold)
    .sort((a, b) => a.distance - b.distance || a.candidate.localeCompare(b.candidate))
    .slice(0, limit)
    .map((item) => item.candidate);
}

export function suggestName(name, candidates) {
  const found = similarNames(name, candidates);
  if (!found.length) return null;
  if (found.length === 1) return `是否想使用「${found[0]}」？`;
  return `是否想使用以下名字之一：${found.map((n) => `「${n}」`).join('、')}？`;
}

// 星河语言：命令行入口
import fs from 'node:fs';
import path from 'node:path';
import { tokenize } from './lexer.js';
import { compileSource, runSource, formatCompileFailure, formatRuntimeError, DEFAULT_STDLIB_DIR } from './runner.js';
import { SourceError, formatSourceError } from './errors.js';
import { tryReadSource } from './modules.js';

const VERSION = '0.1.0';

const HELP_TEXT = `星河语言（xh） ${VERSION}

用法：
  xh <文件.xh> [程序参数…]      运行星河程序
  xh 运行 <文件.xh> [程序参数…] 运行星河程序
  xh 检查 <文件.xh>             进行完整的词法、语法与语义检查
  xh 语法 <文件.xh>             输出语法树（JSON，调试用）
  xh 词法 <文件.xh>             输出词法单元（调试用）
  xh 帮助                       显示本帮助
  xh 版本                       显示版本

示例：
  node bin/xh.js 示例/你好.xh
  node bin/xh.js 示例/计算器.xh
  node bin/xh.js 检查 示例/成绩管理.xh

说明：
  源文件使用 UTF-8 编码，扩展名为 .xh。
  标准库搜索路径可用环境变量 XINGHE_STDLIB 覆盖。
`;

function printHelp() {
  process.stdout.write(HELP_TEXT);
}

function usageError(message) {
  process.stderr.write(`【使用错误】${message}\n\n`);
  process.stderr.write('运行「xh 帮助」查看更多信息。\n');
  return 64;
}

function sleep(ms) {
  const shared = new Int32Array(new SharedArrayBuffer(4));
  Atomics.wait(shared, 0, 0, ms);
}

class StandardInputReader {
  constructor() {
    this.buffer = Buffer.alloc(0);
    this.eof = false;
  }

  readLine() {
    while (true) {
      const newlineIndex = this.buffer.indexOf(0x0a);
      if (newlineIndex >= 0) {
        let line = this.buffer.subarray(0, newlineIndex);
        this.buffer = this.buffer.subarray(newlineIndex + 1);
        if (line.length > 0 && line[line.length - 1] === 0x0d) {
          line = line.subarray(0, line.length - 1);
        }
        return line.toString('utf8');
      }
      if (this.eof) {
        if (this.buffer.length > 0) {
          const line = this.buffer.toString('utf8');
          this.buffer = Buffer.alloc(0);
          return line;
        }
        return null;
      }
      const chunk = Buffer.alloc(4096);
      let bytes = 0;
      try {
        bytes = fs.readSync(0, chunk, 0, chunk.length, null);
      } catch (error) {
        if (error.code === 'EAGAIN') {
          sleep(10);
          continue;
        }
        if (error.code === 'EOF' || error.code === 'EBADF') {
          this.eof = true;
          continue;
        }
        throw error;
      }
      if (bytes === 0) {
        this.eof = true;
        continue;
      }
      this.buffer = Buffer.concat([this.buffer, chunk.subarray(0, bytes)]);
    }
  }
}

function reportFailure(error, fallbackFile, fallbackSource) {
  const compileMessage = formatCompileFailure(error, fallbackFile, fallbackSource);
  if (compileMessage) {
    process.stderr.write(compileMessage + '\n');
    return 2;
  }
  const runtimeMessage = formatRuntimeError(error, tryReadSource);
  if (runtimeMessage) {
    process.stderr.write(runtimeMessage + '\n');
    return 1;
  }
  process.stderr.write(`【内部错误】星河语言遇到了意外错误：${error?.message ?? error}\n`);
  if (process.env.XINGHE_DEBUG && error?.stack) {
    process.stderr.write(error.stack + '\n');
  }
  return 70;
}

function displayTokenValue(token) {
  if (token.type === 'EOF') return '';
  if (token.type === 'NEWLINE') return '\\n';
  if (token.type === 'NUMBER') return token.value.raw;
  if (token.type === 'STRING') return JSON.stringify(token.value);
  return String(token.value);
}

export function main(argv = process.argv.slice(2)) {
  if (argv.length === 0) {
    printHelp();
    return 0;
  }
  const first = argv[0];
  if (['帮助', '--帮助', '-h', '--help', 'help'].includes(first)) {
    printHelp();
    return 0;
  }
  if (['版本', '--版本', '-v', '--version', 'version'].includes(first)) {
    process.stdout.write(`星河语言 xh ${VERSION}\n`);
    return 0;
  }

  let command = '运行';
  let fileArg;
  let programArgs = [];
  if (['运行', '检查', '词法', '语法'].includes(first)) {
    if (!argv[1]) {
      return usageError(`「${first}」命令后面需要源文件路径。`);
    }
    command = first;
    fileArg = argv[1];
    programArgs = argv.slice(2);
  } else if (first.startsWith('-')) {
    return usageError(`未知选项「${first}」。`);
  } else {
    fileArg = first;
    programArgs = argv.slice(1);
  }

  const filename = path.resolve(fileArg);
  let source;
  try {
    source = fs.readFileSync(filename, 'utf8');
  } catch (error) {
    process.stderr.write(`【使用错误】无法读取源文件「${filename}」：${error.message}\n`);
    return 2;
  }

  if (command === '词法') {
    try {
      const tokens = tokenize(source, filename);
      for (const token of tokens) {
        process.stdout.write(
          `${token.line}:${token.column}\t${token.type}\t${displayTokenValue(token)}\n`
        );
      }
      process.stdout.write(`共 ${tokens.length} 个词法单元。\n`);
      return 0;
    } catch (error) {
      if (error instanceof SourceError) {
        process.stderr.write(formatSourceError(error, source, filename) + '\n');
        return 2;
      }
      return reportFailure(error, filename, source);
    }
  }

  if (command === '语法') {
    try {
      const ast = compileSource(source, filename, { analyze: false });
      process.stdout.write(JSON.stringify(ast, null, 2) + '\n');
      return 0;
    } catch (error) {
      if (error instanceof SourceError) {
        process.stderr.write(formatSourceError(error, source, filename) + '\n');
        return 2;
      }
      return reportFailure(error, filename, source);
    }
  }

  if (command === '检查') {
    try {
      compileSource(source, filename, { analyze: true });
      process.stdout.write(`检查通过：${filename}\n`);
      return 0;
    } catch (error) {
      return reportFailure(error, filename, source);
    }
  }

  const reader = new StandardInputReader();
  try {
    runSource(source, filename, {
      input: () => reader.readLine(),
      output: (text) => process.stdout.write(text),
      args: programArgs,
      stdlibDir: process.env.XINGHE_STDLIB || DEFAULT_STDLIB_DIR,
    });
    return 0;
  } catch (error) {
    return reportFailure(error, filename, source);
  }
}

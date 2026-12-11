// 星河语言：编译流水线与运行入口
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { tokenize } from './lexer.js';
import { parse } from './parser.js';
import { analyze as analyzeAst } from './analyzer.js';
import { Interpreter, LangRuntimeError } from './interpreter.js';
import {
  SourceError,
  formatSourceError,
  formatStaticDiagnostics,
  formatRuntimeFailure,
} from './errors.js';
import {
  resolveModulePath,
  readModuleSource,
  readUserFile,
  tryReadSource,
} from './modules.js';

const MODULE_DIR = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_STDLIB_DIR = path.resolve(MODULE_DIR, '..', '标准库');

export class StaticFailure extends Error {
  constructor(file, source, diagnostics) {
    super('静态分析未通过');
    this.name = 'StaticFailure';
    this.file = file;
    this.source = source;
    this.diagnostics = diagnostics;
  }
}

export class ImportedSourceFailure extends Error {
  constructor(file, source, error) {
    super('导入模块的源码有语法错误');
    this.name = 'ImportedSourceFailure';
    this.file = file;
    this.source = source;
    this.error = error;
  }
}

export function compileSource(source, filename = '<内存>', { analyze = true } = {}) {
  const tokens = tokenize(source, filename);
  const ast = parse(tokens, filename);
  if (analyze) {
    const diagnostics = analyzeAst(ast, { filename });
    if (diagnostics.length > 0) {
      throw new StaticFailure(filename, source, diagnostics);
    }
  }
  return ast;
}

export function runSource(source, filename = '<内存>', options = {}) {
  const analyzeEnabled = options.analyze !== false;
  const ast = compileSource(source, filename, { analyze: analyzeEnabled });
  const stdlibDir =
    options.stdlibDir ?? process.env.XINGHE_STDLIB ?? DEFAULT_STDLIB_DIR;

  const interpreter = new Interpreter({
    output: options.output,
    input: options.input,
    args: options.args,
    maxCallDepth: options.maxCallDepth,
    mainFile: filename,
    resolveModulePath: (spec, importerFile) =>
      resolveModulePath(spec, importerFile, stdlibDir),
    loadModuleSource: readModuleSource,
    compileModule: (moduleSource, moduleFile) => {
      try {
        return compileSource(moduleSource, moduleFile, {
          analyze: analyzeEnabled,
        });
      } catch (error) {
        if (error instanceof SourceError) {
          throw new ImportedSourceFailure(moduleFile, moduleSource, error);
        }
        throw error;
      }
    },
  });

  interpreter.run(ast, filename);
  return interpreter;
}

export function runFile(filePath, options = {}) {
  const resolved = path.resolve(filePath);
  const source = readUserFile(resolved);
  return runSource(source, resolved, options);
}

export function formatRuntimeError(error, readSource = tryReadSource) {
  if (!(error instanceof LangRuntimeError)) return null;
  return formatRuntimeFailure({
    errorType: error.errorValue.type,
    message: error.errorValue.message,
    file: error.location.file,
    line: error.location.line,
    column: error.location.column,
    frames: error.frames,
    readSource,
  });
}

export function formatCompileFailure(
  error,
  fallbackFile = '<未知>',
  fallbackSource = ''
) {
  if (error instanceof StaticFailure) {
    return formatStaticDiagnostics(error.diagnostics, error.source, error.file);
  }
  if (error instanceof ImportedSourceFailure) {
    return formatSourceError(error.error, error.source, error.file);
  }
  if (error instanceof SourceError) {
    return formatSourceError(error, fallbackSource, fallbackFile);
  }
  return null;
}

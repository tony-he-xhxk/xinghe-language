// 星河语言：树遍历解释器
import {
  XNum,
  XFunction,
  XBuiltin,
  XNamespace,
  XError,
  整数,
  浮点,
  typeName,
  equals,
  checkType,
  inferBindingType,
  display,
  VALID_TYPE_NAMES,
  buildIntegerRange,
  RANGE_LIMIT,
} from './values.js';
import { createBuiltins } from './builtins.js';
import { defaultNamespaceName, isValidIdentifierName } from './naming.js';
import { suggestName } from './errors.js';

export class LangRuntimeError extends Error {
  constructor(errorValue, location, frames) {
    super(`${errorValue.type}: ${errorValue.message}`);
    this.name = 'LangRuntimeError';
    this.errorValue = errorValue;
    this.location = location;
    this.frames = frames;
  }
}

class ReturnSignal {
  constructor(value) {
    this.value = value;
  }
}

class BreakSignal {}
class ContinueSignal {}

class Environment {
  constructor(parent = null) {
    this.parent = parent;
    this.bindings = new Map();
  }
}

function compareStrings(left, right) {
  const a = Array.from(left);
  const b = Array.from(right);
  const length = Math.min(a.length, b.length);
  for (let i = 0; i < length; i++) {
    const ca = a[i].codePointAt(0);
    const cb = b[i].codePointAt(0);
    if (ca < cb) return -1;
    if (ca > cb) return 1;
  }
  if (a.length < b.length) return -1;
  if (a.length > b.length) return 1;
  return 0;
}

export class Interpreter {
  constructor(options = {}) {
    this.outputFn = options.output ?? ((text) => process.stdout.write(text));
    this.inputFn = options.input ?? null;
    this.programArgs = Array.isArray(options.args) ? [...options.args] : [];
    this.resolveModulePath = options.resolveModulePath ?? null;
    this.loadModuleSource = options.loadModuleSource ?? null;
    this.compileModule = options.compileModule ?? null;
    this.maxCallDepth = options.maxCallDepth ?? 500;
    this.currentFile = options.mainFile ?? '<内存>';
    this.callFrames = [];
    this.callDepth = 0;
    this.loopDepth = 0;
    this.moduleCache = new Map();
    this.loadingModules = [];
    this.builtinEnv = new Environment(null);
    for (const [name, builtin] of createBuiltins()) {
      this.builtinEnv.bindings.set(name, {
        value: builtin,
        constant: true,
        type: '函数',
        kind: 'builtin',
        loc: null,
      });
    }
    this.builtinContext = {
      fail: (type, message, loc) => this.fail(type, message, loc),
      write: (text) => this.outputFn(text),
      readLine: (prompt) => this.readLine(prompt),
      args: this.programArgs,
    };
  }

  write(text) {
    this.outputFn(text);
  }

  readLine(prompt = null) {
    if (prompt != null) this.outputFn(prompt);
    const line = this.inputFn ? this.inputFn() : null;
    if (line == null) return null;
    return typeof line === 'string' ? line : String(line);
  }

  fail(type, message, loc) {
    const line = loc?.line ?? 1;
    const column = loc?.column ?? 1;
    const file = this.currentFile;
    const value = new XError(type, message, `${file}:${line}:${column}`);
    throw new LangRuntimeError(
      value,
      { file, line, column },
      this.callFrames.slice().reverse()
    );
  }

  run(program, filename = '<内存>') {
    this.executeModule(program, filename, {
      moduleName: defaultNamespaceName(filename) || '主程序',
      imported: false,
    });
  }

  executeModule(program, filename, { moduleName, imported }) {
    const savedFile = this.currentFile;
    this.currentFile = filename;
    const env = new Environment(this.builtinEnv);
    try {
      for (const stmt of program.body) {
        if (stmt.kind === 'ImportNamespace' || stmt.kind === 'ImportFrom') {
          this.executeImport(stmt, env);
        }
      }
      this.executeStatements(program.body, env, { moduleTop: true });
      const members = new Map();
      for (const stmt of program.body) {
        if (stmt.kind !== 'ExportStmt') continue;
        for (const entry of stmt.names) {
          const binding = env.bindings.get(entry.name);
          if (!binding) {
            this.fail(
              '导入错误',
              `模块尝试导出未声明的名字「${entry.name}」。`,
              entry.loc
            );
          }
          if (binding.kind === 'import') {
            this.fail(
              '导入错误',
              `导入的名字「${entry.name}」不能再被导出。`,
              entry.loc
            );
          }
          members.set(entry.name, binding.value);
        }
      }
      return {
        env,
        namespace: new XNamespace(moduleName, members),
      };
    } finally {
      this.currentFile = savedFile;
    }
  }

  executeImport(stmt, env) {
    const namespace = this.loadModule(stmt.path, this.currentFile, stmt.loc);
    if (stmt.kind === 'ImportNamespace') {
      const alias = stmt.alias ?? defaultNamespaceName(stmt.path);
      if (!isValidIdentifierName(alias)) {
        this.fail(
          '导入错误',
          `无法把「${alias}」用作模块命名空间名；请使用「作为 名字」。`,
          stmt.loc
        );
      }
      this.defineBinding(
        env,
        alias,
        namespace,
        {
          constant: true,
          type: '任意',
          kind: 'import',
          loc: stmt.loc,
        }
      );
      return;
    }
    for (const entry of stmt.names) {
      if (!namespace.members.has(entry.name)) {
        this.fail(
          '导入错误',
          `模块「${namespace.name}」没有导出「${entry.name}」。`,
          entry.loc
        );
      }
      this.defineBinding(env, entry.name, namespace.members.get(entry.name), {
        constant: true,
        type: '任意',
        kind: 'import',
        loc: entry.loc,
      });
    }
  }

  loadModule(spec, importerFile, loc) {
    if (!this.resolveModulePath) {
      this.fail('导入错误', '当前运行环境没有配置模块解析器。', loc);
    }
    let resolved;
    try {
      resolved = this.resolveModulePath(spec, importerFile);
    } catch (error) {
      this.fail('导入错误', error.message, loc);
    }
    const cached = this.moduleCache.get(resolved);
    if (cached) return cached;
    const cycleIndex = this.loadingModules.indexOf(resolved);
    if (cycleIndex >= 0) {
      const chain = [
        ...this.loadingModules.slice(cycleIndex),
        resolved,
      ]
        .map((file) => defaultNamespaceName(file) || file)
        .join(' → ');
      this.fail('导入错误', `检测到循环导入：${chain}`, loc);
    }
    this.loadingModules.push(resolved);
    try {
      if (!this.loadModuleSource || !this.compileModule) {
        this.fail('导入错误', '当前运行环境没有配置模块加载器。', loc);
      }
      let source;
      try {
        source = this.loadModuleSource(resolved);
      } catch (error) {
        this.fail('导入错误', error.message, loc);
      }
      const ast = this.compileModule(source, resolved);
      const { namespace } = this.executeModule(ast, resolved, {
        moduleName: defaultNamespaceName(resolved) || '模块',
        imported: true,
      });
      this.moduleCache.set(resolved, namespace);
      return namespace;
    } finally {
      this.loadingModules.pop();
    }
  }

  executeStatements(statements, env, { moduleTop = false } = {}) {
    this.hoistFunctions(statements, env);
    for (const stmt of statements) {
      switch (stmt.kind) {
        case 'FuncDecl':
          continue;
        case 'ImportNamespace':
        case 'ImportFrom':
          if (!moduleTop) {
            this.fail('导入错误', '导入语句只能出现在模块顶层。', stmt.loc);
          }
          continue;
        case 'ExportStmt':
          if (!moduleTop) {
            this.fail('导出错误', '导出语句只能出现在模块顶层。', stmt.loc);
          }
          continue;
        default:
          this.execStatement(stmt, env);
      }
    }
  }

  hoistFunctions(statements, env) {
    for (const stmt of statements) {
      if (stmt.kind !== 'FuncDecl') continue;
      for (const param of stmt.params) {
        if (param.typeAnnotation) {
          this.validateAnnotation(param.typeAnnotation, param.loc);
        }
      }
      if (stmt.returnType) this.validateAnnotation(stmt.returnType, stmt.loc);
      const fn = new XFunction({
        name: stmt.name,
        params: stmt.params,
        body: stmt.body,
        closure: env,
        file: this.currentFile,
        loc: stmt.loc,
        returnType: stmt.returnType,
      });
      this.defineBinding(env, stmt.name, fn, {
        constant: true,
        type: '函数',
        kind: 'function',
        loc: stmt.nameLoc ?? stmt.loc,
      });
    }
  }

  defineBinding(env, name, value, { constant, type, kind, loc }) {
    if (env.bindings.has(name)) {
      this.fail(
        '名称错误',
        `同一作用域中重复声明了名字「${name}」。`,
        loc
      );
    }
    env.bindings.set(name, {
      value,
      constant: Boolean(constant),
      type: type ?? '任意',
      kind: kind ?? 'var',
      loc,
    });
  }

  lookupBinding(env, name, loc) {
    let scope = env;
    while (scope) {
      if (scope.bindings.has(name)) return scope.bindings.get(name);
      scope = scope.parent;
    }
    const names = [];
    scope = env;
    while (scope) {
      for (const key of scope.bindings.keys()) names.push(key);
      scope = scope.parent;
    }
    const hint = suggestName(name, names);
    this.fail(
      '名称错误',
      `使用了未声明的名字「${name}」。${hint ? ' ' + hint : ''}`,
      loc
    );
  }

  validateAnnotation(name, loc) {
    if (!VALID_TYPE_NAMES.has(name)) {
      this.fail(
        '类型错误',
        `未知的类型名「${name}」。`,
        loc
      );
    }
    return name;
  }

  execStatement(stmt, env) {
    switch (stmt.kind) {
      case 'VarDecl':
      case 'ConstDecl':
        this.execVarDecl(stmt, env);
        return;
      case 'AssignStmt':
        this.execAssign(stmt, env);
        return;
      case 'IfStmt':
        this.execIf(stmt, env);
        return;
      case 'WhileStmt':
        this.execWhile(stmt, env);
        return;
      case 'ForStmt':
        this.execFor(stmt, env);
        return;
      case 'TryStmt':
        this.execTry(stmt, env);
        return;
      case 'ReturnStmt': {
        if (this.callDepth === 0) {
          this.fail('名称错误', '「返回」只能出现在函数体内。', stmt.loc);
        }
        const value = stmt.value ? this.evalExpr(stmt.value, env) : null;
        throw new ReturnSignal(value);
      }
      case 'ThrowStmt': {
        const value = this.evalExpr(stmt.value, env);
        this.throwLanguageValue(value, stmt.loc);
        return;
      }
      case 'BreakStmt':
        if (this.loopDepth === 0) {
          this.fail('名称错误', '「跳出」只能出现在循环体内。', stmt.loc);
        }
        throw new BreakSignal();
      case 'ContinueStmt':
        if (this.loopDepth === 0) {
          this.fail('名称错误', '「继续」只能出现在循环体内。', stmt.loc);
        }
        throw new ContinueSignal();
      case 'ExprStmt':
        this.evalExpr(stmt.expression, env);
        return;
      default:
        this.fail(
          '类型错误',
          `内部错误：未知语句类型「${stmt.kind}」。`,
          stmt.loc
        );
    }
  }

  throwLanguageValue(value, loc) {
    const line = loc?.line ?? 1;
    const column = loc?.column ?? 1;
    const file = this.currentFile;
    let errorValue;
    if (value instanceof XError) {
      errorValue = value;
      if (!errorValue.location) {
        errorValue.location = `${file}:${line}:${column}`;
      }
    } else {
      errorValue = new XError(
        '用户错误',
        typeof value === 'string' ? value : display(value, true),
        `${file}:${line}:${column}`
      );
    }
    throw new LangRuntimeError(
      errorValue,
      { file, line, column },
      this.callFrames.slice().reverse()
    );
  }

  execVarDecl(stmt, env) {
    let annotation = null;
    if (stmt.typeAnnotation) {
      annotation = this.validateAnnotation(stmt.typeAnnotation, stmt.loc);
    }
    const rawValue = this.evalExpr(stmt.init, env);
    let value = rawValue;
    if (annotation !== null) {
      const checked = checkType(rawValue, annotation);
      if (!checked.ok) {
        this.fail(
          '类型错误',
          `变量「${stmt.name}」标注为「${annotation}」，但初值类型是「${checked.actual}」。`,
          stmt.loc
        );
      }
      value = checked.value;
    }
    const bindingType = annotation ?? inferBindingType(value);
    this.defineBinding(env, stmt.name, value, {
      constant: Boolean(stmt.constant),
      type: bindingType,
      kind: stmt.constant ? 'const' : 'var',
      loc: stmt.nameLoc ?? stmt.loc,
    });
  }

  execAssign(stmt, env) {
    const reference = this.resolveReference(stmt.target, env);
    if (stmt.op === '=') {
      const value = this.evalExpr(stmt.value, env);
      reference.set(value, stmt.loc);
      return;
    }
    const current = reference.get(stmt.loc);
    const right = this.evalExpr(stmt.value, env);
    const result = this.applyBinary(stmt.op[0], current, right, stmt.loc);
    reference.set(result, stmt.loc);
  }

  resolveReference(target, env) {
    switch (target.kind) {
      case 'Identifier': {
        const binding = this.lookupBinding(env, target.name, target.loc);
        if (binding.constant) {
          this.fail(
            '常量错误',
            `不能给常量「${target.name}」重新赋值。`,
            target.loc
          );
        }
        return {
          get: () => binding.value,
          set: (value, loc) => {
            binding.value = this.checkBindingValue(
              binding,
              target.name,
              value,
              loc ?? target.loc
            );
          },
        };
      }
      case 'Member': {
        const object = this.evalExpr(target.object, env);
        if (object instanceof Map) {
          return {
            get: (loc) => {
              if (!object.has(target.name)) {
                this.fail(
                  '键错误',
                  `字典中不存在键「${target.name}」。`,
                  target.loc
                );
              }
              return object.get(target.name);
            },
            set: (value) => {
              object.set(target.name, value);
            },
          };
        }
        if (object instanceof XNamespace) {
          this.fail(
            '常量错误',
            `模块命名空间「${object.name}」不可修改。`,
            target.loc
          );
        }
        if (object instanceof XError) {
          this.fail('类型错误', '错误值的字段不可修改。', target.loc);
        }
        this.fail(
          '类型错误',
          `类型「${typeName(object)}」没有可赋值的成员「${target.name}」。`,
          target.loc
        );
        break;
      }
      case 'Index': {
        const object = this.evalExpr(target.object, env);
        const index = this.evalExpr(target.index, env);
        if (Array.isArray(object)) {
          const numericIndex = this.requireIntegerIndex(index, target.index.loc);
          const actual = numericIndex < 0 ? object.length + numericIndex : numericIndex;
          if (actual < 0 || actual >= object.length) {
            this.fail(
              '下标错误',
              `列表下标 ${numericIndex} 超出范围；列表长度为 ${object.length}。`,
              target.index.loc
            );
          }
          return {
            get: () => object[actual],
            set: (value) => {
              object[actual] = value;
            },
          };
        }
        if (object instanceof Map) {
          const key = this.requireStringKey(index, target.index.loc);
          return {
            get: () => {
              if (!object.has(key)) {
                this.fail('键错误', `字典中不存在键「${key}」。`, target.index.loc);
              }
              return object.get(key);
            },
            set: (value) => {
              object.set(key, value);
            },
          };
        }
        if (typeof object === 'string') {
          this.fail('类型错误', '字符串是不可变的，不能通过下标赋值。', target.loc);
        }
        this.fail(
          '类型错误',
          `类型「${typeName(object)}」不能通过下标赋值。`,
          target.loc
        );
        break;
      }
      default:
        this.fail('类型错误', '赋值目标无效。', target.loc);
    }
    return null;
  }

  checkBindingValue(binding, name, value, loc) {
    if (!binding.type || binding.type === '任意') return value;
    this.validateAnnotation(binding.type, loc);
    const checked = checkType(value, binding.type);
    if (!checked.ok) {
      this.fail(
        '类型错误',
        `变量「${name}」的类型是「${binding.type}」，不能赋值为「${checked.actual}」。`,
        loc
      );
    }
    return checked.value;
  }

  execIf(stmt, env) {
    for (const branch of stmt.branches) {
      const condition = this.evalExpr(branch.condition, env);
      this.requireBoolean(condition, branch.condition.loc, '如果条件');
      if (condition) {
        this.executeBlock(branch.body, env);
        return;
      }
    }
    if (stmt.elseBody) this.executeBlock(stmt.elseBody, env);
  }

  executeBlock(statements, env) {
    const child = new Environment(env);
    this.executeStatements(statements, child, { moduleTop: false });
  }

  execWhile(stmt, env) {
    while (true) {
      const condition = this.evalExpr(stmt.condition, env);
      this.requireBoolean(condition, stmt.condition.loc, '当循环的条件');
      if (!condition) break;
      let shouldBreak = false;
      this.loopDepth += 1;
      try {
        this.executeBlock(stmt.body, env);
      } catch (error) {
        if (error instanceof BreakSignal) shouldBreak = true;
        else if (!(error instanceof ContinueSignal)) throw error;
      } finally {
        this.loopDepth -= 1;
      }
      if (shouldBreak) break;
    }
  }

  execFor(stmt, env) {
    const iterable = this.evalExpr(stmt.iterable, env);
    let items;
    if (Array.isArray(iterable)) {
      items = [...iterable];
    } else if (typeof iterable === 'string') {
      items = Array.from(iterable);
    } else if (iterable instanceof Map) {
      items = [...iterable.keys()];
    } else {
      this.fail(
        '类型错误',
        `遍历的对象必须是列表、字符串或字典，但得到「${typeName(iterable)}」。`,
        stmt.iterable.loc
      );
    }
    for (const item of items) {
      const iterationEnv = new Environment(env);
      this.defineBinding(iterationEnv, stmt.variable, item, {
        constant: false,
        type: '任意',
        kind: 'var',
        loc: stmt.variableLoc,
      });
      let shouldBreak = false;
      this.loopDepth += 1;
      try {
        this.executeStatements(stmt.body, iterationEnv, { moduleTop: false });
      } catch (error) {
        if (error instanceof BreakSignal) shouldBreak = true;
        else if (!(error instanceof ContinueSignal)) throw error;
      } finally {
        this.loopDepth -= 1;
      }
      if (shouldBreak) break;
    }
  }

  execTry(stmt, env) {
    let pendingError = null;
    try {
      this.executeBlock(stmt.tryBody, env);
    } catch (error) {
      if (error instanceof LangRuntimeError && stmt.catchBody !== null) {
        try {
          const catchEnv = new Environment(env);
          if (stmt.catchVariable) {
            this.defineBinding(catchEnv, stmt.catchVariable, error.errorValue, {
              constant: false,
              type: '任意',
              kind: 'var',
              loc: stmt.loc,
            });
          }
          this.executeStatements(stmt.catchBody, catchEnv, {
            moduleTop: false,
          });
        } catch (catchError) {
          pendingError = catchError;
        }
      } else if (
        error instanceof LangRuntimeError ||
        error instanceof ReturnSignal ||
        error instanceof BreakSignal ||
        error instanceof ContinueSignal
      ) {
        pendingError = error;
      } else {
        throw error;
      }
    }
    if (stmt.finallyBody !== null) {
      try {
        this.executeBlock(stmt.finallyBody, env);
      } catch (finallyError) {
        pendingError = finallyError;
      }
    }
    if (pendingError) throw pendingError;
  }

  requireBoolean(value, loc, what) {
    if (typeof value !== 'boolean') {
      this.fail(
        '类型错误',
        `${what}必须是布尔值，但得到「${typeName(value)}」。`,
        loc
      );
    }
  }

  requireIntegerIndex(value, loc) {
    if (!(value instanceof XNum) || !value.isInteger) {
      this.fail(
        '类型错误',
        `下标必须是整数，但得到「${typeName(value)}」。`,
        loc
      );
    }
    return value.value;
  }

  requireStringKey(value, loc) {
    if (typeof value !== 'string') {
      this.fail(
        '类型错误',
        `字典下标必须是字符串，但得到「${typeName(value)}」。`,
        loc
      );
    }
    return value;
  }

  evalExpr(expr, env) {
    switch (expr.kind) {
      case 'IntLiteral':
        return 整数(expr.value);
      case 'FloatLiteral':
        return 浮点(expr.value);
      case 'StringLiteral':
        return expr.value;
      case 'BoolLiteral':
        return expr.value;
      case 'NullLiteral':
        return null;
      case 'Identifier':
        return this.lookupBinding(env, expr.name, expr.loc).value;
      case 'ListLiteral':
        return expr.elements.map((element) => this.evalExpr(element, env));
      case 'DictLiteral': {
        const dict = new Map();
        for (const entry of expr.entries) {
          if (dict.has(entry.key)) {
            this.fail(
              '键错误',
              `字典字面量中存在重复键「${entry.key}」。`,
              entry.keyLoc ?? expr.loc
            );
          }
          dict.set(entry.key, this.evalExpr(entry.value, env));
        }
        return dict;
      }
      case 'Unary': {
        const value = this.evalExpr(expr.operand, env);
        if (expr.operator === '非') {
          this.requireBoolean(value, expr.operand.loc, '「非」的操作数');
          return !value;
        }
        return this.applyUnaryMinus(value, expr.loc);
      }
      case 'Binary': {
        if (expr.operator === '并且') {
          const left = this.evalExpr(expr.left, env);
          this.requireBoolean(left, expr.left.loc, '「并且」的左侧操作数');
          if (!left) return false;
          const right = this.evalExpr(expr.right, env);
          this.requireBoolean(right, expr.right.loc, '「并且」的右侧操作数');
          return right;
        }
        if (expr.operator === '或者') {
          const left = this.evalExpr(expr.left, env);
          this.requireBoolean(left, expr.left.loc, '「或者」的左侧操作数');
          if (left) return true;
          const right = this.evalExpr(expr.right, env);
          this.requireBoolean(right, expr.right.loc, '「或者」的右侧操作数');
          return right;
        }
        const left = this.evalExpr(expr.left, env);
        const right = this.evalExpr(expr.right, env);
        return this.applyBinary(expr.operator, left, right, expr.loc);
      }
      case 'Range': {
        const start = this.evalExpr(expr.start, env);
        const end = this.evalExpr(expr.end, env);
        if (!(start instanceof XNum) || !start.isInteger) {
          this.fail(
            '类型错误',
            `区间「到」的起点必须是整数，但得到「${typeName(start)}」。`,
            expr.start.loc
          );
        }
        if (!(end instanceof XNum) || !end.isInteger) {
          this.fail(
            '类型错误',
            `区间「到」的终点必须是整数，但得到「${typeName(end)}」。`,
            expr.end.loc
          );
        }
        const range = buildIntegerRange(start.value, end.value);
        if (range === null) {
          this.fail(
            '数值错误',
            `区间过大，最多允许 ${RANGE_LIMIT} 个元素。`,
            expr.loc
          );
        }
        return range;
      }
      case 'Membership': {
        const value = this.evalExpr(expr.value, env);
        const collection = this.evalExpr(expr.collection, env);
        if (Array.isArray(collection)) {
          return collection.some((item) => equals(item, value));
        }
        if (typeof collection === 'string') {
          if (typeof value !== 'string') {
            this.fail(
              '类型错误',
              `字符串成员判断要求左侧是字符串，但得到「${typeName(value)}」。`,
              expr.value.loc
            );
          }
          return collection.includes(value);
        }
        if (collection instanceof Map) {
          if (typeof value !== 'string') {
            this.fail(
              '类型错误',
              `字典成员判断要求左侧是字符串键，但得到「${typeName(value)}」。`,
              expr.value.loc
            );
          }
          return collection.has(value);
        }
        this.fail(
          '类型错误',
          `成员判断「在……中」的右侧必须是列表、字符串或字典，但得到「${typeName(collection)}」。`,
          expr.collection.loc
        );
        break;
      }
      case 'Call': {
        const callee = this.evalExpr(expr.callee, env);
        const args = expr.args.map((arg) => this.evalExpr(arg, env));
        return this.callValue(callee, args, expr.loc);
      }
      case 'Index': {
        const object = this.evalExpr(expr.object, env);
        const index = this.evalExpr(expr.index, env);
        return this.readIndex(object, index, expr);
      }
      case 'Member': {
        const object = this.evalExpr(expr.object, env);
        return this.readMember(object, expr.name, expr);
      }
      default:
        this.fail(
          '类型错误',
          `内部错误：未知表达式类型「${expr.kind}」。`,
          expr.loc
        );
    }
    return null;
  }

  readIndex(object, index, expr) {
    if (Array.isArray(object)) {
      const numericIndex = this.requireIntegerIndex(index, expr.index.loc);
      const actual = numericIndex < 0 ? object.length + numericIndex : numericIndex;
      if (actual < 0 || actual >= object.length) {
        this.fail(
          '下标错误',
          `列表下标 ${numericIndex} 超出范围；列表长度为 ${object.length}。`,
          expr.index.loc
        );
      }
      return object[actual];
    }
    if (typeof object === 'string') {
      const numericIndex = this.requireIntegerIndex(index, expr.index.loc);
      const chars = Array.from(object);
      const actual = numericIndex < 0 ? chars.length + numericIndex : numericIndex;
      if (actual < 0 || actual >= chars.length) {
        this.fail(
          '下标错误',
          `字符串下标 ${numericIndex} 超出范围；字符串长度为 ${chars.length}。`,
          expr.index.loc
        );
      }
      return chars[actual];
    }
    if (object instanceof Map) {
      const key = this.requireStringKey(index, expr.index.loc);
      if (!object.has(key)) {
        this.fail('键错误', `字典中不存在键「${key}」。`, expr.index.loc);
      }
      return object.get(key);
    }
    this.fail(
      '类型错误',
      `类型「${typeName(object)}」不能使用下标。`,
      expr.loc
    );
  }

  readMember(object, name, expr) {
    if (object instanceof Map) {
      if (!object.has(name)) {
        this.fail('键错误', `字典中不存在键「${name}」。`, expr.nameLoc ?? expr.loc);
      }
      return object.get(name);
    }
    if (object instanceof XError) {
      if (name === '类型') return object.type;
      if (name === '信息') return object.message;
      if (name === '位置') return object.location;
      this.fail('键错误', `错误值没有成员「${name}」。`, expr.nameLoc ?? expr.loc);
    }
    if (object instanceof XNamespace) {
      if (!object.members.has(name)) {
        this.fail(
          '键错误',
          `模块「${object.name}」没有导出「${name}」。`,
          expr.nameLoc ?? expr.loc
        );
      }
      return object.members.get(name);
    }
    this.fail(
      '类型错误',
      `类型「${typeName(object)}」没有成员「${name}」。`,
      expr.nameLoc ?? expr.loc
    );
  }

  checkArity(kind, name, count, minArgs, maxArgs, loc) {
    const wrong = count < minArgs || (maxArgs != null && count > maxArgs);
    if (!wrong) return;
    let expectation;
    if (maxArgs == null) expectation = `至少 ${minArgs} 个参数`;
    else if (minArgs === maxArgs) expectation = `${minArgs} 个参数`;
    else expectation = `${minArgs} 到 ${maxArgs} 个参数`;
    this.fail(
      '参数错误',
      `${kind}「${name}」需要 ${expectation}，但提供了 ${count} 个。`,
      loc
    );
  }

  callValue(callee, args, loc) {
    if (callee instanceof XBuiltin) {
      this.checkArity(
        '内建函数',
        callee.name,
        args.length,
        callee.minArgs,
        callee.maxArgs,
        loc
      );
      return callee.impl(this.builtinContext, args, loc);
    }
    if (callee instanceof XFunction) {
      return this.callUserFunction(callee, args, loc);
    }
    this.fail(
      '类型错误',
      `类型「${typeName(callee)}」的值不能被调用。`,
      loc
    );
  }

  callUserFunction(fn, args, loc) {
    if (args.length !== fn.params.length) {
      this.fail(
        '参数错误',
        `函数「${fn.name}」需要 ${fn.params.length} 个参数，但提供了 ${args.length} 个。`,
        loc
      );
    }
    if (this.callDepth >= this.maxCallDepth) {
      this.fail(
        '递归过深错误',
        `调用层级超过 ${this.maxCallDepth} 层，请检查递归终止条件。`,
        loc
      );
    }

    const callerFile = this.currentFile;
    const callEnv = new Environment(fn.closure);
    for (let i = 0; i < fn.params.length; i++) {
      const param = fn.params[i];
      let value = args[i];
      if (param.typeAnnotation) {
        this.validateAnnotation(param.typeAnnotation, param.loc);
        const checked = checkType(value, param.typeAnnotation);
        if (!checked.ok) {
          this.fail(
            '类型错误',
            `调用函数「${fn.name}」时，参数「${param.name}」需要「${param.typeAnnotation}」，但得到「${checked.actual}」。`,
            loc
          );
        }
        value = checked.value;
      }
      this.defineBinding(callEnv, param.name, value, {
        constant: false,
        type: param.typeAnnotation ?? '任意',
        kind: 'var',
        loc: param.loc,
      });
    }

    const savedLoopDepth = this.loopDepth;
    this.loopDepth = 0;
    this.callDepth += 1;
    this.currentFile = fn.file;
    this.callFrames.push({
      kind: 'function',
      name: fn.name,
      file: callerFile,
      line: loc.line,
      column: loc.column,
    });

    let result = null;
    let thrown = null;
    try {
      this.executeStatements(fn.body, callEnv, { moduleTop: false });
    } catch (error) {
      if (error instanceof ReturnSignal) {
        result = error.value;
      } else {
        thrown = error;
      }
    } finally {
      this.callFrames.pop();
      this.currentFile = callerFile;
      this.callDepth -= 1;
      this.loopDepth = savedLoopDepth;
    }
    if (thrown) throw thrown;

    if (fn.returnType) {
      this.validateAnnotation(fn.returnType, fn.loc);
      const checked = checkType(result, fn.returnType);
      if (!checked.ok) {
        this.fail(
          '类型错误',
          `函数「${fn.name}」声明返回「${fn.returnType}」，但实际返回「${checked.actual}」。`,
          loc
        );
      }
      result = checked.value;
    }
    return result;
  }

  applyUnaryMinus(value, loc) {
    if (!(value instanceof XNum)) {
      this.fail(
        '类型错误',
        `一元负号「-」只能用于数字，但得到「${typeName(value)}」。`,
        loc
      );
    }
    const result = -value.value;
    if (value.isInteger) {
      if (!Number.isSafeInteger(result)) {
        this.fail('数值错误', '取负结果超出安全整数范围。', loc);
      }
      return 整数(result);
    }
    if (!Number.isFinite(result)) {
      this.fail('数值错误', '浮点取负结果超出可表示范围。', loc);
    }
    return 浮点(result);
  }

  applyBinary(op, left, right, loc) {
    if (op === '==') return equals(left, right);
    if (op === '!=') return !equals(left, right);

    if (op === '<' || op === '<=' || op === '>' || op === '>=') {
      if (left instanceof XNum && right instanceof XNum) {
        const a = left.value;
        const b = right.value;
        if (op === '<') return a < b;
        if (op === '<=') return a <= b;
        if (op === '>') return a > b;
        return a >= b;
      }
      if (typeof left === 'string' && typeof right === 'string') {
        const comparison = compareStrings(left, right);
        if (op === '<') return comparison < 0;
        if (op === '<=') return comparison <= 0;
        if (op === '>') return comparison > 0;
        return comparison >= 0;
      }
      this.fail(
        '类型错误',
        `运算符「${op}」不能比较「${typeName(left)}」与「${typeName(right)}」。`,
        loc
      );
    }

    if (op === '+') {
      if (left instanceof XNum && right instanceof XNum) {
        const result = left.value + right.value;
        if (left.isInteger && right.isInteger) {
          if (!Number.isSafeInteger(result)) {
            this.fail('数值错误', '整数加法结果超出安全范围。', loc);
          }
          return 整数(result);
        }
        if (!Number.isFinite(result)) {
          this.fail('数值错误', '浮点加法结果超出可表示范围。', loc);
        }
        return 浮点(result);
      }
      if (typeof left === 'string' && typeof right === 'string') {
        return left + right;
      }
      if (Array.isArray(left) && Array.isArray(right)) {
        return [...left, ...right];
      }
      this.fail(
        '类型错误',
        `运算符「+」不能用于「${typeName(left)}」与「${typeName(right)}」。字符串拼接要求两边都是字符串，可使用「转字符串(...)」。`,
        loc
      );
    }

    if (op === '-' || op === '*' || op === '/' || op === '%' || op === '**') {
      return this.applyArithmetic(op, left, right, loc);
    }

    this.fail('类型错误', `内部错误：未知运算符「${op}」。`, loc);
    return null;
  }

  applyArithmetic(op, left, right, loc) {
    if (!(left instanceof XNum) || !(right instanceof XNum)) {
      this.fail(
        '类型错误',
        `运算符「${op}」只能用于数字，但得到「${typeName(left)}」与「${typeName(right)}」。`,
        loc
      );
    }
    const a = left.value;
    const b = right.value;
    const bothInt = left.isInteger && right.isInteger;

    if (op === '-') {
      const result = a - b;
      if (bothInt) {
        if (!Number.isSafeInteger(result)) {
          this.fail('数值错误', '整数减法结果超出安全范围。', loc);
        }
        return 整数(result);
      }
      if (!Number.isFinite(result)) {
        this.fail('数值错误', '浮点减法结果超出可表示范围。', loc);
      }
      return 浮点(result);
    }

    if (op === '*') {
      const result = a * b;
      if (bothInt) {
        if (!Number.isSafeInteger(result)) {
          this.fail('数值错误', '整数乘法结果超出安全范围。', loc);
        }
        return 整数(result);
      }
      if (!Number.isFinite(result)) {
        this.fail('数值错误', '浮点乘法结果超出可表示范围。', loc);
      }
      return 浮点(result);
    }

    if (op === '/') {
      if (b === 0) this.fail('除零错误', '除数不能为 0。', loc);
      const result = a / b;
      if (!Number.isFinite(result)) {
        this.fail('数值错误', '除法结果超出浮点数可表示范围。', loc);
      }
      return 浮点(result);
    }

    if (op === '%') {
      if (!bothInt) {
        this.fail('类型错误', '取余运算「%」只支持整数。', loc);
      }
      if (b === 0) this.fail('除零错误', '除数不能为 0。', loc);
      const result = a % b;
      if (!Number.isSafeInteger(result)) {
        this.fail('数值错误', '取余结果超出安全范围。', loc);
      }
      return 整数(result);
    }

    if (bothInt && b >= 0) {
      const result = Math.pow(a, b);
      if (!Number.isSafeInteger(result)) {
        this.fail('数值错误', '整数幂结果超出安全范围。', loc);
      }
      return 整数(result);
    }
    const result = Math.pow(a, b);
    if (!Number.isFinite(result)) {
      this.fail('数值错误', '幂运算结果超出浮点数可表示范围。', loc);
    }
    return 浮点(result);
  }
}

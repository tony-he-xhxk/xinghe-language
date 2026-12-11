// 星河语言：语义分析器（作用域、名字解析、渐进式类型推导与静态检查）
import { StaticDiagnostic, suggestName } from './errors.js';
import { BUILTIN_SPECS } from './builtin-specs.js';
import { VALID_TYPE_NAMES } from './values.js';
import { defaultNamespaceName, isValidIdentifierName } from './naming.js';

const NUMERIC_TYPES = new Set(['整数', '浮点', '数字']);
const COMPARABLE_TYPES = new Set(['整数', '浮点', '数字', '字符串']);
const EXPORTABLE_KINDS = new Set(['var', 'const', 'function']);

function isKnown(type) {
  return type != null && type !== '任意';
}

function isNumericType(type) {
  return NUMERIC_TYPES.has(type);
}

function promoteNumeric(left, right) {
  if (left === '浮点' || right === '浮点') return '浮点';
  if (left === '数字' || right === '数字') return '数字';
  return '整数';
}

function compatibleType(actual, expected) {
  if (actual == null || expected == null) return true;
  if (actual === '任意' || expected === '任意') return true;
  if (actual === expected) return true;
  if (expected === '数字') return isNumericType(actual);
  if (expected === '浮点') return isNumericType(actual);
  if (actual === '数字' && isNumericType(expected)) return true;
  return false;
}

function definitelyNotInteger(type) {
  return isKnown(type) && type !== '整数' && type !== '数字';
}

class Scope {
  constructor(parent = null) {
    this.parent = parent;
    this.bindings = new Map();
  }

  define(name, info) {
    if (this.bindings.has(name)) return this.bindings.get(name);
    this.bindings.set(name, info);
    return null;
  }

  getLocal(name) {
    return this.bindings.get(name) ?? null;
  }

  lookup(name) {
    let scope = this;
    while (scope) {
      if (scope.bindings.has(name)) return scope.bindings.get(name);
      scope = scope.parent;
    }
    return null;
  }

  allNames() {
    const names = new Set();
    let scope = this;
    while (scope) {
      for (const name of scope.bindings.keys()) names.add(name);
      scope = scope.parent;
    }
    return names;
  }
}

export class Analyzer {
  constructor({ filename = '<内存>' } = {}) {
    this.filename = filename;
    this.diagnostics = [];
    this.pendingFunctions = [];
    this.functionDepth = 0;
    this.loopDepth = 0;
    this.currentReturnType = null;
    this.builtinScope = new Scope(null);
    for (const [name, spec] of Object.entries(BUILTIN_SPECS)) {
      this.builtinScope.bindings.set(name, {
        name,
        kind: 'builtin',
        type: '函数',
        constant: true,
        loc: null,
        signature: spec,
      });
    }
  }

  error(message, loc, hint = null) {
    this.diagnostics.push(
      new StaticDiagnostic(message, {
        line: loc?.line ?? 1,
        column: loc?.column ?? 1,
        hint,
      })
    );
  }

  analyze(program) {
    this.diagnostics = [];
    this.pendingFunctions = [];
    this.functionDepth = 0;
    this.loopDepth = 0;
    this.currentReturnType = null;
    const moduleScope = new Scope(this.builtinScope);
    const context = { isModuleTop: true, exports: [] };
    this.analyzeBlockStatements(program.body, moduleScope, context);
    while (this.pendingFunctions.length > 0) {
      const item = this.pendingFunctions.shift();
      this.analyzeFunction(item);
    }
    this.validateExports(context.exports, moduleScope);
    return this.diagnostics;
  }

  analyzeChildBlock(statements, parentScope) {
    const scope = new Scope(parentScope);
    this.analyzeBlockStatements(statements, scope, {
      isModuleTop: false,
      exports: [],
    });
    return scope;
  }

  analyzeBlockStatements(statements, scope, context) {
    if (context.isModuleTop) {
      for (const stmt of statements) {
        if (stmt.kind === 'ImportNamespace' || stmt.kind === 'ImportFrom') {
          this.predeclareImport(stmt, scope);
        }
      }
    }
    for (const stmt of statements) {
      if (stmt.kind === 'FuncDecl') this.predeclareFunction(stmt, scope);
    }

    for (const stmt of statements) {
      switch (stmt.kind) {
        case 'ImportNamespace':
        case 'ImportFrom':
          if (!context.isModuleTop) {
            this.error('导入语句只能出现在模块顶层。', stmt.loc);
          }
          break;
        case 'ExportStmt':
          if (!context.isModuleTop) {
            this.error('导出语句只能出现在模块顶层。', stmt.loc);
          } else {
            context.exports.push(...stmt.names);
          }
          break;
        case 'FuncDecl':
          break;
        case 'VarDecl':
        case 'ConstDecl':
          this.analyzeVarDecl(stmt, scope);
          break;
        case 'AssignStmt':
          this.analyzeAssign(stmt, scope);
          break;
        case 'IfStmt':
          this.analyzeIf(stmt, scope);
          break;
        case 'WhileStmt':
          this.analyzeWhile(stmt, scope);
          break;
        case 'ForStmt':
          this.analyzeFor(stmt, scope);
          break;
        case 'TryStmt':
          this.analyzeTry(stmt, scope);
          break;
        case 'ReturnStmt':
          this.analyzeReturn(stmt, scope);
          break;
        case 'ThrowStmt':
          this.inferExpression(stmt.value, scope);
          break;
        case 'BreakStmt':
          if (this.loopDepth === 0) {
            this.error('「跳出」只能出现在循环体内。', stmt.loc);
          }
          break;
        case 'ContinueStmt':
          if (this.loopDepth === 0) {
            this.error('「继续」只能出现在循环体内。', stmt.loc);
          }
          break;
        case 'ExprStmt':
          this.inferExpression(stmt.expression, scope);
          break;
        default:
          this.error(`内部错误：未知语句类型「${stmt.kind}」。`, stmt.loc);
          break;
      }
    }
  }

  predeclareImport(stmt, scope) {
    if (typeof stmt.path !== 'string' || stmt.path.trim() === '') {
      this.error('导入路径不能是空字符串。', stmt.loc, '请提供非空的模块路径，例如 "数学"。');
      return;
    }
    if (stmt.kind === 'ImportNamespace') {
      const alias = stmt.alias ?? defaultNamespaceName(stmt.path);
      if (!alias) {
        this.error(
          `无法从导入路径「${stmt.path}」推断命名空间名。`,
          stmt.loc,
          '请使用「作为 名字」显式命名，例如：导入 "工具/几何" 作为 几何。'
        );
        return;
      }
      if (!isValidIdentifierName(alias)) {
        this.error(
          `无法把「${alias}」用作命名空间名。`,
          stmt.loc,
          '请使用「作为 名字」指定合法标识符。'
        );
        return;
      }
      this.bindImport(alias, stmt.loc, scope);
      return;
    }
    for (const entry of stmt.names) {
      this.bindImport(entry.name, entry.loc, scope);
    }
  }

  bindImport(name, loc, scope) {
    const binding = {
      kind: 'import',
      type: '任意',
      constant: true,
      loc,
    };
    const previous = scope.define(name, binding);
    if (previous) this.reportDuplicate(name, loc, previous);
  }

  predeclareFunction(fn, scope) {
    const signature = this.buildSignature(fn);
    const binding = {
      kind: 'function',
      type: '函数',
      constant: true,
      loc: fn.nameLoc ?? fn.loc,
      signature,
      node: fn,
    };
    const previous = scope.define(fn.name, binding);
    if (previous) this.reportDuplicate(fn.name, fn.nameLoc ?? fn.loc, previous);
    this.pendingFunctions.push({ fn, declarationScope: scope, signature });
  }

  buildSignature(fn) {
    const params = fn.params.map((param) => {
      if (!param.typeAnnotation) return '任意';
      return this.validateTypeName(param.typeAnnotation, param.loc);
    });
    const returnType = fn.returnType
      ? this.validateTypeName(fn.returnType, fn.loc)
      : '任意';
    return {
      minArgs: params.length,
      maxArgs: params.length,
      params,
      returnType,
      paramNames: fn.params.map((param) => param.name),
    };
  }

  validateTypeName(name, loc) {
    if (VALID_TYPE_NAMES.has(name)) return name;
    this.error(
      `未知的类型名「${name}」。`,
      loc,
      '可用的类型名：整数、浮点、数字、字符串、布尔、列表、字典、函数、空、任意。'
    );
    return '任意';
  }

  reportDuplicate(name, loc, previous) {
    this.error(
      `同一作用域中已经声明了名字「${name}」。`,
      loc,
      previous?.loc ? `首次声明在第 ${previous.loc.line} 行。` : null
    );
  }

  analyzeVarDecl(stmt, scope) {
    const initialType = this.inferExpression(stmt.init, scope);
    let bindingType;
    if (stmt.typeAnnotation) {
      const annotated = this.validateTypeName(stmt.typeAnnotation, stmt.loc);
      if (!compatibleType(initialType, annotated)) {
        this.error(
          `变量「${stmt.name}」标注为「${annotated}」，但初值类型是「${initialType}」。`,
          stmt.loc,
          '请修改初值或类型标注；也可以用「任意」标注允许后续变化。'
        );
      }
      bindingType = annotated;
    } else {
      bindingType = initialType === '空' ? '任意' : initialType;
      if (!isKnown(bindingType)) bindingType = '任意';
    }
    const binding = {
      kind: stmt.constant ? 'const' : 'var',
      type: bindingType,
      constant: Boolean(stmt.constant),
      loc: stmt.nameLoc ?? stmt.loc,
    };
    const previous = scope.define(stmt.name, binding);
    if (previous) this.reportDuplicate(stmt.name, stmt.nameLoc ?? stmt.loc, previous);
  }

  analyzeAssign(stmt, scope) {
    const target = stmt.target;
    let binding = null;
    let targetType = '任意';
    if (target.kind === 'Identifier') {
      binding = this.lookup(target.name, target.loc, scope);
      if (binding) {
        targetType = binding.type;
        if (binding.constant) {
          this.error(
            `不能给常量「${target.name}」重新赋值。`,
            target.loc,
            binding.kind === 'function'
              ? '函数名是常量绑定；可以把函数作为值使用，但不能替换。'
              : '如需可变变量，请使用「设」声明。'
          );
        }
      }
    } else {
      this.inferExpression(target, scope);
    }
    const valueType = this.inferExpression(stmt.value, scope);
    if (!binding) return;
    if (stmt.op === '=') {
      if (!compatibleType(valueType, targetType)) {
        this.error(
          `变量「${target.name}」的类型是「${targetType}」，不能赋值为「${valueType}」。`,
          stmt.loc,
          '如确需让变量更换类型，请在声明时标注「任意」。'
        );
      }
      return;
    }
    const baseOp = stmt.op[0];
    const resultType =
      baseOp === '+'
        ? this.inferPlus(targetType, valueType, stmt.loc)
        : this.inferArithmetic(baseOp, targetType, valueType, stmt.loc);
    if (!compatibleType(resultType, targetType)) {
      this.error(
        `变量「${target.name}」的类型是「${targetType}」，复合赋值「${stmt.op}」的结果类型是「${resultType}」。`,
        stmt.loc
      );
    }
  }

  analyzeIf(stmt, scope) {
    for (const branch of stmt.branches) {
      const conditionType = this.inferExpression(branch.condition, scope);
      this.requireBoolean(conditionType, branch.condition.loc, '如果条件');
      this.analyzeChildBlock(branch.body, scope);
    }
    if (stmt.elseBody) this.analyzeChildBlock(stmt.elseBody, scope);
  }

  analyzeWhile(stmt, scope) {
    const conditionType = this.inferExpression(stmt.condition, scope);
    this.requireBoolean(conditionType, stmt.condition.loc, '当循环的条件');
    this.loopDepth += 1;
    this.analyzeChildBlock(stmt.body, scope);
    this.loopDepth -= 1;
  }

  analyzeFor(stmt, scope) {
    const iterableType = this.inferExpression(stmt.iterable, scope);
    if (
      isKnown(iterableType) &&
      !['列表', '字符串', '字典'].includes(iterableType)
    ) {
      this.error(
        `遍历的对象必须是列表、字符串或字典，但得到「${iterableType}」。`,
        stmt.iterable.loc
      );
    }
    const childScope = new Scope(scope);
    childScope.define(stmt.variable, {
      kind: 'var',
      type: '任意',
      constant: false,
      loc: stmt.variableLoc,
    });
    this.loopDepth += 1;
    this.analyzeBlockStatements(stmt.body, childScope, {
      isModuleTop: false,
      exports: [],
    });
    this.loopDepth -= 1;
  }

  analyzeTry(stmt, scope) {
    this.analyzeChildBlock(stmt.tryBody, scope);
    if (stmt.catchBody !== null) {
      const catchScope = new Scope(scope);
      if (stmt.catchVariable) {
        catchScope.define(stmt.catchVariable, {
          kind: 'var',
          type: '任意',
          constant: false,
          loc: stmt.loc,
        });
      }
      this.analyzeBlockStatements(stmt.catchBody, catchScope, {
        isModuleTop: false,
        exports: [],
      });
    }
    if (stmt.finallyBody !== null) {
      this.analyzeChildBlock(stmt.finallyBody, scope);
    }
  }

  analyzeReturn(stmt, scope) {
    if (this.functionDepth === 0) {
      this.error('「返回」只能出现在函数体内。', stmt.loc);
      return;
    }
    const valueType = stmt.value
      ? this.inferExpression(stmt.value, scope)
      : '空';
    if (
      isKnown(this.currentReturnType) &&
      !compatibleType(valueType, this.currentReturnType)
    ) {
      this.error(
        `函数声明返回「${this.currentReturnType}」，但这里返回的类型是「${valueType}」。`,
        stmt.loc
      );
    }
  }

  analyzeFunction({ fn, declarationScope, signature }) {
    const scope = new Scope(declarationScope);
    const seenParams = new Set();
    fn.params.forEach((param, index) => {
      if (seenParams.has(param.name)) {
        this.error(`参数名「${param.name}」重复。`, param.loc);
        return;
      }
      seenParams.add(param.name);
      scope.define(param.name, {
        kind: 'var',
        type: signature.params[index] ?? '任意',
        constant: false,
        loc: param.loc,
      });
    });
    const savedFunctionDepth = this.functionDepth;
    const savedLoopDepth = this.loopDepth;
    const savedReturnType = this.currentReturnType;
    this.functionDepth += 1;
    this.loopDepth = 0;
    this.currentReturnType = signature.returnType;
    this.analyzeBlockStatements(fn.body, scope, {
      isModuleTop: false,
      exports: [],
    });
    this.functionDepth = savedFunctionDepth;
    this.loopDepth = savedLoopDepth;
    this.currentReturnType = savedReturnType;
  }

  validateExports(exports, moduleScope) {
    const seen = new Set();
    for (const entry of exports) {
      if (seen.has(entry.name)) {
        this.error(`名字「${entry.name}」被重复导出。`, entry.loc);
        continue;
      }
      seen.add(entry.name);
      const binding = moduleScope.getLocal(entry.name);
      if (!binding) {
        this.error(
          `导出语句中的「${entry.name}」没有在本模块顶层声明。`,
          entry.loc
        );
        continue;
      }
      if (!EXPORTABLE_KINDS.has(binding.kind)) {
        this.error(
          `「${entry.name}」不能被导出。`,
          entry.loc,
          '只能导出模块顶层的变量、常量或函数；导入进来的名字请在使用处导入。'
        );
      }
    }
  }

  lookup(name, loc, scope) {
    const binding = scope.lookup(name);
    if (!binding) {
      const suggestion = suggestName(name, [...scope.allNames()]);
      this.error(`使用了未声明的名字「${name}」。`, loc, suggestion);
      return null;
    }
    return binding;
  }

  requireBoolean(type, loc, what) {
    if (isKnown(type) && type !== '布尔') {
      this.error(
        `${what}必须是布尔值，但得到「${type}」。`,
        loc,
        '星河语言没有隐式真值；请使用比较表达式，例如「长度(xs) > 0」。'
      );
    }
  }

  inferExpression(expr, scope) {
    switch (expr.kind) {
      case 'IntLiteral':
        return '整数';
      case 'FloatLiteral':
        return '浮点';
      case 'StringLiteral':
        return '字符串';
      case 'BoolLiteral':
        return '布尔';
      case 'NullLiteral':
        return '空';
      case 'Identifier': {
        const binding = this.lookup(expr.name, expr.loc, scope);
        return binding ? binding.type : '任意';
      }
      case 'ListLiteral':
        for (const element of expr.elements) this.inferExpression(element, scope);
        return '列表';
      case 'DictLiteral':
        for (const entry of expr.entries) this.inferExpression(entry.value, scope);
        return '字典';
      case 'Unary': {
        const operandType = this.inferExpression(expr.operand, scope);
        if (expr.operator === '非') {
          this.requireBoolean(operandType, expr.loc, '「非」的操作数');
          return '布尔';
        }
        if (isKnown(operandType) && !isNumericType(operandType)) {
          this.error(
            `一元负号「-」只能用于数字，但得到「${operandType}」。`,
            expr.loc
          );
          return '任意';
        }
        return operandType;
      }
      case 'Binary': {
        const leftType = this.inferExpression(expr.left, scope);
        const rightType = this.inferExpression(expr.right, scope);
        const op = expr.operator;
        if (op === '并且' || op === '或者') {
          this.requireBoolean(leftType, expr.left.loc, `「${op}」的左侧操作数`);
          this.requireBoolean(rightType, expr.right.loc, `「${op}」的右侧操作数`);
          return '布尔';
        }
        if (op === '==') return '布尔';
        if (op === '!=') return '布尔';
        if (op === '<' || op === '<=' || op === '>' || op === '>=') {
          if (isKnown(leftType) && isKnown(rightType)) {
            const numericPair = isNumericType(leftType) && isNumericType(rightType);
            const stringPair = leftType === '字符串' && rightType === '字符串';
            if (!numericPair && !stringPair) {
              this.error(
                `运算符「${op}」不能比较「${leftType}」与「${rightType}」。`,
                expr.opLoc,
                `大小比较只支持数字之间或字符串之间。`
              );
            }
          }
          return '布尔';
        }
        if (op === '+') return this.inferPlus(leftType, rightType, expr.opLoc);
        return this.inferArithmetic(op, leftType, rightType, expr.opLoc);
      }
      case 'Range': {
        const startType = this.inferExpression(expr.start, scope);
        const endType = this.inferExpression(expr.end, scope);
        if (definitelyNotInteger(startType)) {
          this.error(
            `区间「到」的起点必须是整数，但得到「${startType}」。`,
            expr.start.loc
          );
        }
        if (definitelyNotInteger(endType)) {
          this.error(
            `区间「到」的终点必须是整数，但得到「${endType}」。`,
            expr.end.loc
          );
        }
        return '列表';
      }
      case 'Membership': {
        this.inferExpression(expr.value, scope);
        const collectionType = this.inferExpression(expr.collection, scope);
        if (
          isKnown(collectionType) &&
          !['列表', '字符串', '字典'].includes(collectionType)
        ) {
          this.error(
            `成员判断「在……中」的右侧必须是列表、字符串或字典，但得到「${collectionType}」。`,
            expr.collection.loc
          );
        }
        return '布尔';
      }
      case 'Call':
        return this.analyzeCall(expr, scope);
      case 'Index': {
        const objectType = this.inferExpression(expr.object, scope);
        const indexType = this.inferExpression(expr.index, scope);
        if (isKnown(objectType)) {
          if (objectType === '字符串' || objectType === '列表') {
            if (
              isKnown(indexType) &&
              indexType !== '整数' &&
              indexType !== '数字'
            ) {
              this.error(
                `${objectType === '字符串' ? '字符串' : '列表'}下标必须是整数，但得到「${indexType}」。`,
                expr.index.loc
              );
            }
            return objectType === '字符串' ? '字符串' : '任意';
          }
          if (objectType === '字典') {
            if (isKnown(indexType) && indexType !== '字符串') {
              this.error(
                `字典下标必须是字符串，但得到「${indexType}」。`,
                expr.index.loc
              );
            }
            return '任意';
          }
          if (objectType !== '任意') {
            this.error(
              `类型「${objectType}」不能使用下标。`,
              expr.loc
            );
          }
        }
        return '任意';
      }
      case 'Member': {
        const objectType = this.inferExpression(expr.object, scope);
        if (
          isKnown(objectType) &&
          !['字典', '错误', '模块'].includes(objectType)
        ) {
          this.error(
            `类型「${objectType}」没有成员「${expr.name}」。`,
            expr.nameLoc ?? expr.loc,
            '成员访问适用于字典、错误值或模块命名空间。'
          );
        }
        return '任意';
      }
      default:
        this.error(`内部错误：未知表达式类型「${expr.kind}」。`, expr.loc);
        return '任意';
    }
  }

  inferPlus(leftType, rightType, loc) {
    if (isNumericType(leftType) && isNumericType(rightType)) {
      return promoteNumeric(leftType, rightType);
    }
    if (leftType === '字符串' && rightType === '字符串') return '字符串';
    if (leftType === '列表' && rightType === '列表') return '列表';
    if (isKnown(leftType) && isKnown(rightType)) {
      this.error(
        `运算符「+」不能用于「${leftType}」与「${rightType}」。`,
        loc,
        '字符串拼接要求两边都是字符串；可以用「转字符串(...)」；列表拼接要求两边都是列表。'
      );
    }
    return '任意';
  }

  inferArithmetic(op, leftType, rightType, loc) {
    const leftKnown = isKnown(leftType);
    const rightKnown = isKnown(rightType);
    const knownLeftBad = leftKnown && !isNumericType(leftType);
    const knownRightBad = rightKnown && !isNumericType(rightType);

    if (knownLeftBad || knownRightBad) {
      this.error(
        `运算符「${op}」只能用于数字，但得到「${leftType}」与「${rightType}」。`,
        loc,
        op === '%' ? '取余只支持整数。' : null
      );
      return '任意';
    }

    if (op === '/') return '浮点';

    if (op === '%') {
      if ((leftKnown && leftType === '浮点') || (rightKnown && rightType === '浮点')) {
        this.error(
          '取余运算「%」只支持整数。',
          loc,
          '如需对浮点数求余，请先转换为整数，或使用其他算法。'
        );
        return '任意';
      }
      return '整数';
    }

    if (op === '**') {
      if (
        (leftKnown && leftType === '浮点') ||
        (rightKnown && rightType === '浮点')
      ) {
        return '浮点';
      }
      if (leftKnown && rightKnown) return '数字';
      if (
        (leftKnown && leftType === '数字') ||
        (rightKnown && rightType === '数字')
      ) {
        return '数字';
      }
      return '任意';
    }

    if (leftKnown && rightKnown) {
      return promoteNumeric(leftType, rightType);
    }
    return '任意';
  }

  analyzeCall(expr, scope) {
    let signature = null;
    let calleeType = '任意';
    let calleeName = null;
    if (expr.callee.kind === 'Identifier') {
      calleeName = expr.callee.name;
      const binding = this.lookup(expr.callee.name, expr.callee.loc, scope);
      if (binding) {
        calleeType = binding.type;
        if (
          (binding.kind === 'builtin' || binding.kind === 'function') &&
          binding.signature
        ) {
          signature = binding.signature;
        }
      }
    } else {
      calleeType = this.inferExpression(expr.callee, scope);
    }

    const argumentTypes = expr.args.map((arg) => this.inferExpression(arg, scope));

    if (isKnown(calleeType) && calleeType !== '函数') {
      this.error(
        `类型「${calleeType}」的值不能被调用。`,
        expr.loc,
        '只有函数值才能使用「(...)」调用。'
      );
      return '任意';
    }

    if (!signature) return '任意';

    const supplied = argumentTypes.length;
    const { minArgs, maxArgs } = signature;
    const countWrong =
      supplied < minArgs || (maxArgs != null && supplied > maxArgs);
    if (countWrong) {
      let expectation;
      if (maxArgs == null) expectation = `至少 ${minArgs} 个参数`;
      else if (minArgs === maxArgs) expectation = `${minArgs} 个参数`;
      else expectation = `${minArgs} 到 ${maxArgs} 个参数`;
      this.error(
        `函数「${calleeName}」需要 ${expectation}，但这里提供了 ${supplied} 个。`,
        expr.loc,
        '请检查实参个数。'
      );
    }

    const checkCount = Math.min(supplied, signature.params.length);
    for (let i = 0; i < checkCount; i++) {
      const expected = signature.params[i];
      const actual = argumentTypes[i];
      if (!compatibleType(actual, expected)) {
        const label = signature.paramNames?.[i]
          ? `参数「${signature.paramNames[i]}」`
          : `第 ${i + 1} 个参数`;
        this.error(
          `调用「${calleeName}」时，${label}需要类型「${expected}」，但得到「${actual}」。`,
          expr.args[i].loc
        );
      }
    }

    return signature.returnType;
  }
}

export function analyze(program, options = {}) {
  return new Analyzer(options).analyze(program);
}

export { Scope, compatibleType };

// 星河语言：递归下降语法分析器
import { SourceError } from './errors.js';
import { describeToken } from './lexer.js';

const ASSIGN_OPS = new Set(['=', '+=', '-=', '*=', '/=', '%=']);

const BLOCK_TERMINATORS = new Set(['完毕', '否则', '否则若', '捕获', '最终']);

function node(kind, loc, fields = {}) {
  return { kind, loc: { line: loc.line, column: loc.column }, ...fields };
}

function tokenLoc(token) {
  return { line: token.line, column: token.column };
}

export class Parser {
  constructor(tokens, filename = '<内存>') {
    this.tokens = tokens;
    this.filename = filename;
    this.index = 0;
  }

  current() {
    return this.tokens[this.index];
  }

  peek(offset = 1) {
    return this.tokens[this.index + offset] ?? this.tokens[this.tokens.length - 1];
  }

  advance() {
    const token = this.current();
    if (token.type !== 'EOF') this.index += 1;
    return token;
  }

  is(type, value = undefined) {
    const token = this.current();
    if (token.type !== type) return false;
    return value === undefined || token.value === value;
  }

  isKeyword(value) {
    return this.is('KEYWORD', value);
  }

  matchKeyword(value) {
    if (!this.isKeyword(value)) return null;
    return this.advance();
  }

  matchOp(value) {
    if (!this.is('OP', value)) return null;
    return this.advance();
  }

  error(token, message, hint = null) {
    throw new SourceError(message, {
      line: token.line,
      column: token.column,
      phase: '语法错误',
      hint,
    });
  }

  expectKeyword(value, hint = null) {
    const token = this.current();
    if (token.type === 'KEYWORD' && token.value === value) return this.advance();
    this.error(
      token,
      `此处期望「${value}」，却遇到${describeToken(token)}。`,
      hint
    );
  }

  expectOp(value, hint = null) {
    const token = this.current();
    if (token.type === 'OP' && token.value === value) return this.advance();
    this.error(
      token,
      `此处期望「${value}」，却遇到${describeToken(token)}。`,
      hint
    );
  }

  expectIdentifier(what = '名字') {
    const token = this.current();
    if (token.type === 'IDENT') return this.advance();
    if (token.type === 'KEYWORD') {
      this.error(
        token,
        `${what}不能使用关键字「${token.value}」。`,
        '请换一个名字；若想使用该文本作为字典键，请使用下标写法和字符串键。'
      );
    }
    this.error(token, `此处期望${what}，却遇到${describeToken(token)}。`);
  }

  parseTypeName() {
    const token = this.current();
    if (
      token.type === 'IDENT' ||
      (token.type === 'KEYWORD' && (token.value === '空' || token.value === '函数'))
    ) {
      this.advance();
      return token.value;
    }
    this.error(
      token,
      `此处期望类型名，却遇到${describeToken(token)}。`,
      '类型名可以是：整数、浮点、数字、字符串、布尔、列表、字典、函数、空、任意。'
    );
  }

  atStatementEnd() {
    const token = this.current();
    if (token.type === 'NEWLINE' || token.type === 'SEMICOLON' || token.type === 'EOF') {
      return true;
    }
    return token.type === 'KEYWORD' && BLOCK_TERMINATORS.has(token.value);
  }

  skipSeparators() {
    while (this.is('NEWLINE') || this.is('SEMICOLON')) this.advance();
  }

  parseProgram() {
    const first = this.current();
    const body = [];
    while (true) {
      this.skipSeparators();
      if (this.current().type === 'EOF') break;
      body.push(this.parseStatement());
      this.requireStatementBoundary(new Set());
    }
    return node('Program', first, { body });
  }

  requireStatementBoundary(terminators) {
    const token = this.current();
    if (token.type === 'NEWLINE' || token.type === 'SEMICOLON' || token.type === 'EOF') return;
    if (token.type === 'KEYWORD' && terminators.has(token.value)) return;
    if (token.type === 'OP' && token.value === ':') {
      this.error(
        token,
        '星河语言的代码块不使用冒号「:」，请直接换行。',
        '块结束由「完毕」标记，而不是缩进或冒号。'
      );
    }
    if (token.type === 'OP' && token.value === '{') {
      this.error(
        token,
        '星河语言的代码块不使用花括号。',
        '代码块以「完毕」结束；花括号仅用于字典字面量。'
      );
    }
    this.error(
      token,
      `语句之间需要换行或「;」，却遇到${describeToken(token)}。`
    );
  }

  parseStatement() {
    const token = this.current();
    if (token.type === 'KEYWORD') {
      switch (token.value) {
        case '设':
        case '常':
          return this.parseVarDecl();
        case '函数':
          return this.parseFunctionDecl();
        case '如果':
          return this.parseIf();
        case '当':
          return this.parseWhile();
        case '遍历':
          return this.parseFor();
        case '尝试':
          return this.parseTry();
        case '返回':
          return this.parseReturn();
        case '抛出':
          return this.parseThrow();
        case '跳出':
          this.advance();
          return node('BreakStmt', token);
        case '继续':
          this.advance();
          return node('ContinueStmt', token);
        case '导入':
          return this.parseImportNamespace();
        case '自':
          return this.parseImportFrom();
        case '导出':
          return this.parseExport();
        case '完毕':
          this.error(token, '这里出现了多余的「完毕」，前面没有对应的代码块。');
          break;
        case '否则':
        case '否则若':
          this.error(token, `这里出现了「${token.value}」，但它前面没有匹配的「如果」。`);
          break;
        case '捕获':
        case '最终':
          this.error(token, `这里出现了「${token.value}」，但它前面没有匹配的「尝试」。`);
          break;
        default:
          break;
      }
    }
    if (token.type === 'OP' && token.value === ':') {
      this.error(
        token,
        '代码块不使用冒号「:」，请直接换行。',
        '星河语言只使用「完毕」结束代码块。'
      );
    }
    if (token.type === 'OP' && token.value === '{') {
      this.error(
        token,
        '代码块不使用花括号；花括号只用于字典字面量。',
        '请使用「完毕」结束如果、循环、函数等代码块。'
      );
    }
    if (token.type === 'OP' && (token.value === '}' || token.value === ')' || token.value === ']')) {
      this.error(token, `这里出现了多余的「${token.value}」。`);
    }
    return this.parseSimpleStatement();
  }

  parseVarDecl() {
    const start = this.advance();
    const constant = start.value === '常';
    const nameToken = this.expectIdentifier('变量名');
    let typeAnnotation = null;
    if (this.matchOp(':')) typeAnnotation = this.parseTypeName();
    this.expectKeyword(
      '为',
      `变量声明需要「为」给出初值，例如「${constant ? '常' : '设'} ${nameToken.value} 为 0」。`
    );
    const init = this.parseExpression();
    return node(constant ? 'ConstDecl' : 'VarDecl', start, {
      name: nameToken.value,
      typeAnnotation,
      init,
      constant,
      nameLoc: tokenLoc(nameToken),
    });
  }

  parseFunctionDecl() {
    const start = this.advance();
    const nameToken = this.expectIdentifier('函数名');
    this.expectOp('(', '函数参数列表必须使用圆括号。');
    const params = [];
    if (!this.is('OP', ')')) {
      while (true) {
        const paramToken = this.expectIdentifier('参数名');
        let typeAnnotation = null;
        if (this.matchOp(':')) typeAnnotation = this.parseTypeName();
        params.push({
          name: paramToken.value,
          typeAnnotation,
          loc: tokenLoc(paramToken),
        });
        if (!this.matchOp(',')) break;
        if (this.is('OP', ')')) break;
      }
    }
    this.expectOp(')');
    let returnType = null;
    if (this.matchOp('->')) returnType = this.parseTypeName();
    const body = this.parseBlock(new Set(['完毕']), start);
    this.expectKeyword('完毕');
    return node('FuncDecl', start, {
      name: nameToken.value,
      params,
      returnType,
      body,
      nameLoc: tokenLoc(nameToken),
    });
  }

  parseIf() {
    const start = this.advance();
    const branches = [];
    const condition = this.parseExpression();
    this.expectKeyword('则', '「如果」的条件后面需要「则」。');
    let body = this.parseBlock(new Set(['否则若', '否则', '完毕']), start);
    branches.push({ condition, body });
    while (this.isKeyword('否则若')) {
      this.advance();
      const nextCondition = this.parseExpression();
      this.expectKeyword('则', '「否则若」的条件后面需要「则」。');
      body = this.parseBlock(new Set(['否则若', '否则', '完毕']), start);
      branches.push({ condition: nextCondition, body });
    }
    let elseBody = null;
    if (this.isKeyword('否则')) {
      this.advance();
      elseBody = this.parseBlock(new Set(['完毕']), start);
    }
    this.expectKeyword('完毕');
    return node('IfStmt', start, { branches, elseBody });
  }

  parseWhile() {
    const start = this.advance();
    const condition = this.parseExpression();
    this.expectKeyword('重复', '「当」循环的条件后面需要「重复」，例如「当 i < 10 重复」。');
    const body = this.parseBlock(new Set(['完毕']), start);
    this.expectKeyword('完毕');
    return node('WhileStmt', start, { condition, body });
  }

  parseFor() {
    const start = this.advance();
    const varToken = this.expectIdentifier('循环变量名');
    this.expectKeyword('于', '「遍历」语句写作：遍历 变量 于 集合');
    const iterable = this.parseExpression();
    const body = this.parseBlock(new Set(['完毕']), start);
    this.expectKeyword('完毕');
    return node('ForStmt', start, {
      variable: varToken.value,
      variableLoc: tokenLoc(varToken),
      iterable,
      body,
    });
  }

  parseTry() {
    const start = this.advance();
    const tryBody = this.parseBlock(new Set(['捕获', '最终', '完毕']), start);
    let catchVariable;
    let catchBody = null;
    let finallyBody = null;
    if (this.isKeyword('捕获')) {
      this.advance();
      catchVariable = null;
      if (this.is('IDENT')) {
        catchVariable = this.advance().value;
      }
      catchBody = this.parseBlock(new Set(['最终', '完毕']), start);
    }
    if (this.isKeyword('最终')) {
      this.advance();
      finallyBody = this.parseBlock(new Set(['完毕']), start);
    }
    if (catchBody === null && finallyBody === null) {
      const token = this.current();
      this.error(
        token,
        '「尝试」块后面必须至少有一个「捕获」或「最终」块。',
        '例如：尝试 … 捕获 错误 … 完毕'
      );
    }
    this.expectKeyword('完毕');
    return node('TryStmt', start, {
      tryBody,
      catchVariable,
      catchBody,
      finallyBody,
    });
  }

  parseReturn() {
    const start = this.advance();
    let value = null;
    if (!this.atStatementEnd()) value = this.parseExpression();
    return node('ReturnStmt', start, { value });
  }

  parseThrow() {
    const start = this.advance();
    if (this.atStatementEnd()) {
      this.error(
        this.current(),
        '「抛出」后面需要一个错误值或字符串。'
      );
    }
    const value = this.parseExpression();
    return node('ThrowStmt', start, { value });
  }

  parseImportNamespace() {
    const start = this.advance();
    const pathToken = this.current();
    if (pathToken.type !== 'STRING') {
      this.error(
        pathToken,
        `「导入」后面需要字符串形式的模块路径，却遇到${describeToken(pathToken)}。`,
        '例如：导入 "数学" 作为 数'
      );
    }
    this.advance();
    let alias = null;
    if (this.matchKeyword('作为')) {
      alias = this.expectIdentifier('模块命名空间名').value;
    }
    return node('ImportNamespace', start, { path: pathToken.value, alias });
  }

  parseImportFrom() {
    const start = this.advance();
    const pathToken = this.current();
    if (pathToken.type !== 'STRING') {
      this.error(
        pathToken,
        `「自」后面需要字符串形式的模块路径，却遇到${describeToken(pathToken)}。`
      );
    }
    this.advance();
    this.expectKeyword('导入', '模块导入写作：自 "模块" 导入 名字');
    const names = [];
    while (true) {
      const nameToken = this.expectIdentifier('要导入的名字');
      names.push({ name: nameToken.value, loc: tokenLoc(nameToken) });
      if (!this.matchOp(',')) break;
    }
    return node('ImportFrom', start, { path: pathToken.value, names });
  }

  parseExport() {
    const start = this.advance();
    const names = [];
    while (true) {
      const nameToken = this.expectIdentifier('要导出的名字');
      names.push({ name: nameToken.value, loc: tokenLoc(nameToken) });
      if (!this.matchOp(',')) break;
    }
    return node('ExportStmt', start, { names });
  }

  parseSimpleStatement() {
    const first = this.current();
    const expression = this.parseExpression();
    const opToken = this.current();
    if (opToken.type === 'OP' && ASSIGN_OPS.has(opToken.value)) {
      if (!['Identifier', 'Member', 'Index'].includes(expression.kind)) {
        this.error(
          opToken,
          '赋值目标必须是变量、字典成员或列表下标。',
          '例如：设 x 为 0，然后写 x = 1。'
        );
      }
      this.advance();
      const value = this.parseExpression();
      const next = this.current();
      if (next.type === 'OP' && ASSIGN_OPS.has(next.value)) {
        this.error(
          next,
          '不支持连续赋值，请拆分为多条语句。'
        );
      }
      return node('AssignStmt', first, {
        target: expression,
        op: opToken.value,
        value,
      });
    }
    if (expression.kind === 'Call') {
      return node('ExprStmt', first, { expression });
    }
    if (expression.kind === 'Identifier') {
      this.error(
        first,
        `单独的变量「${expression.name}」不能作为语句。`,
        '是否想赋值？请写「变量 = 新值」。只有函数调用可以单独成语句。'
      );
    }
    this.error(
      first,
      '该表达式不能单独作为语句，只有函数调用可以单独成语句。'
    );
  }

  parseBlock(terminators, openerToken) {
    const statements = [];
    while (true) {
      this.skipSeparators();
      const token = this.current();
      if (token.type === 'EOF') {
        this.error(
          openerToken,
          `代码块没有结束：第 ${openerToken.line} 行的「${openerToken.value}」缺少「完毕」。`,
          '每个如果、当、遍历、函数、尝试块都必须由「完毕」结束。'
        );
      }
      if (token.type === 'KEYWORD' && terminators.has(token.value)) break;
      if (token.type === 'KEYWORD' && BLOCK_TERMINATORS.has(token.value)) {
        this.error(
          token,
          `此处出现「${token.value}」，但当前代码块不能这样结束。`,
          '请检查代码块是否缺少「完毕」，或分支位置是否正确。'
        );
      }
      if (token.type === 'OP' && token.value === ':') {
        this.error(
          token,
          '代码块不使用冒号「:」，请直接换行。',
          '星河语言只使用「完毕」结束代码块。'
        );
      }
      if (token.type === 'OP' && token.value === '{') {
        this.error(
          token,
          '代码块不使用花括号；花括号只用于字典字面量。',
          '请使用「完毕」结束代码块。'
        );
      }
      statements.push(this.parseStatement());
      this.requireStatementBoundary(terminators);
    }
    return statements;
  }

  parseExpression() {
    return this.parseOr();
  }

  parseOr() {
    let left = this.parseAnd();
    while (this.isKeyword('或者')) {
      const opToken = this.advance();
      const right = this.parseAnd();
      left = node('Binary', left.loc, { operator: '或者', left, right, opLoc: tokenLoc(opToken) });
    }
    return left;
  }

  parseAnd() {
    let left = this.parseNot();
    while (this.isKeyword('并且')) {
      const opToken = this.advance();
      const right = this.parseNot();
      left = node('Binary', left.loc, { operator: '并且', left, right, opLoc: tokenLoc(opToken) });
    }
    return left;
  }

  parseNot() {
    if (this.isKeyword('非')) {
      const opToken = this.advance();
      const operand = this.parseNot();
      return node('Unary', tokenLoc(opToken), {
        operator: '非',
        operand,
        opLoc: tokenLoc(opToken),
      });
    }
    return this.parseMembership();
  }

  parseMembership() {
    const left = this.parseEquality();
    if (!this.isKeyword('在')) return left;
    const opToken = this.advance();
    const collection = this.parseRange();
    this.expectKeyword('中', '成员判断写作：值 在 集合 中');
    if (this.isKeyword('在')) {
      const token = this.current();
      this.error(
        token,
        '成员判断不能连续使用。',
        '请使用「并且」连接两个条件，例如「甲 在 xs 中 并且 乙 在 ys 中」。'
      );
    }
    return node('Membership', left.loc, {
      value: left,
      collection,
      opLoc: tokenLoc(opToken),
    });
  }

  parseEquality() {
    const left = this.parseRelational();
    if (this.is('OP', '==') || this.is('OP', '!=')) {
      const opToken = this.advance();
      const right = this.parseRelational();
      if (this.is('OP', '==') || this.is('OP', '!=')) {
        this.error(
          this.current(),
          '相等比较不能连续使用。',
          '请改写为「甲 == 乙 并且 乙 == 丙」。'
        );
      }
      return node('Binary', left.loc, {
        operator: opToken.value,
        left,
        right,
        opLoc: tokenLoc(opToken),
      });
    }
    return left;
  }

  parseRelational() {
    const left = this.parseRange();
    if (
      this.is('OP', '<') ||
      this.is('OP', '<=') ||
      this.is('OP', '>') ||
      this.is('OP', '>=')
    ) {
      const opToken = this.advance();
      const right = this.parseRange();
      if (
        this.is('OP', '<') ||
        this.is('OP', '<=') ||
        this.is('OP', '>') ||
        this.is('OP', '>=')
      ) {
        this.error(
          this.current(),
          '大小比较不能连续使用。',
          '请使用「并且」连接两个条件，例如「1 < x 并且 x < 10」。'
        );
      }
      return node('Binary', left.loc, {
        operator: opToken.value,
        left,
        right,
        opLoc: tokenLoc(opToken),
      });
    }
    return left;
  }

  parseRange() {
    const left = this.parseAddition();
    if (this.isKeyword('到')) {
      const opToken = this.advance();
      const right = this.parseAddition();
      if (this.isKeyword('到')) {
        this.error(
          this.current(),
          '区间运算「到」不能连续使用。',
          '例如「1 到 10」；需要多段请分别生成列表。'
        );
      }
      return node('Range', left.loc, {
        start: left,
        end: right,
        opLoc: tokenLoc(opToken),
      });
    }
    return left;
  }

  parseAddition() {
    let left = this.parseMultiplication();
    while (this.is('OP', '+') || this.is('OP', '-')) {
      const opToken = this.advance();
      const right = this.parseMultiplication();
      left = node('Binary', left.loc, {
        operator: opToken.value,
        left,
        right,
        opLoc: tokenLoc(opToken),
      });
    }
    return left;
  }

  parseMultiplication() {
    let left = this.parseUnary();
    while (this.is('OP', '*') || this.is('OP', '/') || this.is('OP', '%')) {
      const opToken = this.advance();
      const right = this.parseUnary();
      left = node('Binary', left.loc, {
        operator: opToken.value,
        left,
        right,
        opLoc: tokenLoc(opToken),
      });
    }
    return left;
  }

  parseUnary() {
    if (this.is('OP', '-')) {
      const opToken = this.advance();
      const operand = this.parseUnary();
      return node('Unary', tokenLoc(opToken), {
        operator: '-',
        operand,
        opLoc: tokenLoc(opToken),
      });
    }
    return this.parsePower();
  }

  parsePower() {
    const left = this.parsePostfix();
    if (this.is('OP', '**')) {
      const opToken = this.advance();
      const right = this.parseUnary();
      return node('Binary', left.loc, {
        operator: '**',
        left,
        right,
        opLoc: tokenLoc(opToken),
      });
    }
    return left;
  }

  parsePostfix() {
    let expression = this.parsePrimary();
    while (true) {
      if (this.is('OP', '(')) {
        const start = expression.loc;
        this.advance();
        const args = [];
        if (!this.is('OP', ')')) {
          while (true) {
            args.push(this.parseExpression());
            if (!this.matchOp(',')) break;
            if (this.is('OP', ')')) break;
          }
        }
        this.expectOp(')', '函数调用缺少右括号「)」。');
        expression = node('Call', start, { callee: expression, args });
        continue;
      }
      if (this.is('OP', '[')) {
        const start = expression.loc;
        this.advance();
        const index = this.parseExpression();
        this.expectOp(']', '下标访问缺少右方括号「]」。');
        expression = node('Index', start, { object: expression, index });
        continue;
      }
      if (this.is('OP', '.')) {
        const start = expression.loc;
        this.advance();
        const memberToken = this.current();
        if (memberToken.type !== 'IDENT') {
          this.error(
            memberToken,
            `成员访问「.」后面需要名字，却遇到${describeToken(memberToken)}。`,
            '如果键是关键字或特殊文本，请使用「值["键"]」写法。'
          );
        }
        this.advance();
        expression = node('Member', start, {
          object: expression,
          name: memberToken.value,
          nameLoc: tokenLoc(memberToken),
        });
        continue;
      }
      break;
    }
    return expression;
  }

  parsePrimary() {
    const token = this.current();
    if (token.type === 'NUMBER') {
      this.advance();
      return node(token.value.isInteger ? 'IntLiteral' : 'FloatLiteral', token, {
        value: token.value.value,
      });
    }
    if (token.type === 'STRING') {
      this.advance();
      return node('StringLiteral', token, { value: token.value });
    }
    if (token.type === 'KEYWORD') {
      if (token.value === '真' || token.value === '假') {
        this.advance();
        return node('BoolLiteral', token, { value: token.value === '真' });
      }
      if (token.value === '空') {
        this.advance();
        return node('NullLiteral', token);
      }
      this.error(
        token,
        `此处需要表达式，却遇到关键字「${token.value}」。`,
        '请检查是否缺少操作数，或是否把语句关键字写进了表达式。'
      );
    }
    if (token.type === 'IDENT') {
      this.advance();
      return node('Identifier', token, { name: token.value });
    }
    if (token.type === 'OP' && token.value === '(') {
      this.advance();
      const inner = this.parseExpression();
      this.expectOp(')', '括号表达式缺少右括号「)」。');
      return inner;
    }
    if (token.type === 'OP' && token.value === '[') {
      return this.parseListLiteral();
    }
    if (token.type === 'OP' && token.value === '{') {
      return this.parseDictLiteral();
    }
    if (token.type === 'EOF') {
      this.error(token, '表达式没有写完，文件却已经结束。');
    }
    if (token.type === 'NEWLINE') {
      this.error(
        token,
        '表达式没有写完，却遇到了换行。',
        '如果表达式跨行，请把运算符放在上一行末尾。'
      );
    }
    this.error(token, `此处需要表达式，却遇到${describeToken(token)}。`);
  }

  parseListLiteral() {
    const start = this.advance();
    const elements = [];
    if (!this.is('OP', ']')) {
      while (true) {
        elements.push(this.parseExpression());
        if (!this.matchOp(',')) break;
        if (this.is('OP', ']')) break;
      }
    }
    this.expectOp(']', '列表字面量缺少右方括号「]」。');
    return node('ListLiteral', start, { elements });
  }

  parseDictLiteral() {
    const start = this.advance();
    const entries = [];
    if (!this.is('OP', '}')) {
      while (true) {
        const keyToken = this.current();
        if (keyToken.type !== 'STRING') {
          this.error(
            keyToken,
            '字典字面量的键必须是字符串字面量。',
            '例如：{"姓名": "示例", "分数": 90}。如需动态键，请先创建空字典再下标赋值。'
          );
        }
        this.advance();
        this.expectOp(':', '字典字面量的键后面需要冒号「:」。');
        const value = this.parseExpression();
        entries.push({ key: keyToken.value, value, keyLoc: tokenLoc(keyToken) });
        if (!this.matchOp(',')) break;
        if (this.is('OP', '}')) break;
      }
    }
    this.expectOp('}', '字典字面量缺少右花括号「}」。');
    return node('DictLiteral', start, { entries });
  }
}

export function parse(tokens, filename = '<内存>') {
  return new Parser(tokens, filename).parseProgram();
}

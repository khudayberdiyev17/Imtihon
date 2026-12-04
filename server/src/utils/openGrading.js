const FUNCTIONS = new Set(['sqrt', 'abs', 'sin', 'cos', 'tan', 'cot', 'log', 'ln']);
const CONSTANTS = { pi: Math.PI, e: Math.E };

/**
 * Normalize Unicode math symbols and spacing into canonical ASCII form.
 */
function normalizeMathInput(raw) {
  if (raw === null || raw === undefined) return '';
  let s = String(raw).trim();
  s = s
    .replace(/[−–—]/g, '-')
    .replace(/[×·]/g, '*')
    .replace(/÷/g, '/')
    .replace(/π/gi, 'pi')
    .replace(/²/g, '^2')
    .replace(/³/g, '^3')
    .replace(/≤/g, '<=')
    .replace(/≥/g, '>=')
    .replace(/≠/g, '!=')
    .replace(/(\d),(\d)/g, '$1.$2')
    .replace(/√\s*\(/g, 'sqrt(')
    .replace(/√\s*([a-zA-Z0-9_.]+)/g, 'sqrt($1)');
  return s;
}

function normalizeComparisonString(raw) {
  return normalizeMathInput(raw)
    .toLowerCase()
    .replace(/\s+/g, '');
}

/**
 * Convert paired |expr| bars into abs(expr).
 */
function convertAbsBars(expr) {
  let out = '';
  let open = false;
  for (let i = 0; i < expr.length; i++) {
    const ch = expr[i];
    if (ch !== '|') {
      out += ch;
      continue;
    }
    const prev = out.slice(-1);
    const shouldClose = open && prev !== '' && !'+-*/^('.includes(prev);
    if (shouldClose) {
      out += ')';
      open = false;
    } else {
      out += 'abs(';
      open = true;
    }
  }
  return open ? null : out;
}

function tokenizeMath(raw) {
  const converted = convertAbsBars(normalizeMathInput(raw));
  if (converted === null) return null;

  const rawTokens = [];
  let i = 0;
  while (i < converted.length) {
    const ch = converted[i];
    if (/\s/.test(ch)) { i++; continue; }

    if (/\d/.test(ch) || (ch === '.' && /\d/.test(converted[i + 1] || ''))) {
      let num = '';
      while (i < converted.length && /[\d.]/.test(converted[i])) {
        num += converted[i++];
      }
      if ((num.match(/\./g) || []).length > 1) return null;
      rawTokens.push({ type: 'num', value: parseFloat(num) });
      continue;
    }

    if (/[a-zA-Z]/.test(ch)) {
      let id = '';
      while (i < converted.length && /[a-zA-Z]/.test(converted[i])) {
        id += converted[i++];
      }
      id = id.toLowerCase();
      if (FUNCTIONS.has(id)) rawTokens.push({ type: 'fn', value: id });
      else if (Object.prototype.hasOwnProperty.call(CONSTANTS, id)) rawTokens.push({ type: 'const', value: id });
      else rawTokens.push({ type: 'var', value: id });
      continue;
    }

    if ('+-*/^()'.includes(ch)) {
      rawTokens.push({ type: ch === '(' || ch === ')' ? ch : 'op', value: ch });
      i++;
      continue;
    }

    // Unsupported character (e.g. '=', '<', '>', units with spaces, etc.)
    return null;
  }

  // Insert implicit multiplication: e.g. 2x, 2(x+1), (x+1)(x-1), 2pi, x(y)
  const tokens = [];
  const isValueEnd = t => t && (t.type === 'num' || t.type === 'var' || t.type === 'const' || t.type === ')');
  const isValueStart = t => t && (t.type === 'num' || t.type === 'var' || t.type === 'const' || t.type === 'fn' || t.type === '(');

  for (const tok of rawTokens) {
    const prev = tokens[tokens.length - 1];
    if (isValueEnd(prev) && isValueStart(tok)) {
      tokens.push({ type: 'op', value: '*' });
    }
    tokens.push(tok);
  }
  return tokens;
}

function parseExpression(tokens) {
  if (!tokens || !tokens.length) return null;
  let pos = 0;
  const peek = () => tokens[pos];
  const consume = () => tokens[pos++];

  function parseAddSub() {
    let left = parseMulDiv();
    if (!left) return null;
    while (peek()?.type === 'op' && (peek().value === '+' || peek().value === '-')) {
      const op = consume().value;
      const right = parseMulDiv();
      if (!right) return null;
      left = { kind: 'bin', op, left, right };
    }
    return left;
  }

  function parseMulDiv() {
    let left = parseUnary();
    if (!left) return null;
    while (peek()?.type === 'op' && (peek().value === '*' || peek().value === '/')) {
      const op = consume().value;
      const right = parseUnary();
      if (!right) return null;
      left = { kind: 'bin', op, left, right };
    }
    return left;
  }

  function parseUnary() {
    if (peek()?.type === 'op' && (peek().value === '+' || peek().value === '-')) {
      const op = consume().value;
      const arg = parseUnary();
      if (!arg) return null;
      return op === '-' ? { kind: 'neg', arg } : arg;
    }
    return parsePow();
  }

  function parsePow() {
    const base = parsePrimary();
    if (!base) return null;
    if (peek()?.type === 'op' && peek().value === '^') {
      consume();
      const exp = parseUnary();
      if (!exp) return null;
      return { kind: 'bin', op: '^', left: base, right: exp };
    }
    return base;
  }

  function parsePrimary() {
    const tok = peek();
    if (!tok) return null;
    if (tok.type === 'num') { consume(); return { kind: 'num', value: tok.value }; }
    if (tok.type === 'const') { consume(); return { kind: 'num', value: CONSTANTS[tok.value] }; }
    if (tok.type === 'var') { consume(); return { kind: 'var', name: tok.value }; }
    if (tok.type === 'fn') {
      const fn = consume().value;
      if (peek()?.type !== '(') return null;
      consume();
      const arg = parseAddSub();
      if (!arg || peek()?.type !== ')') return null;
      consume();
      return { kind: 'fn', fn, arg };
    }
    if (tok.type === '(') {
      consume();
      const inner = parseAddSub();
      if (!inner || peek()?.type !== ')') return null;
      consume();
      return inner;
    }
    return null;
  }

  const ast = parseAddSub();
  return ast && pos === tokens.length ? ast : null;
}

function collectVars(ast, out = new Set()) {
  if (!ast) return out;
  if (ast.kind === 'var') out.add(ast.name);
  else if (ast.kind === 'neg' || ast.kind === 'fn') collectVars(ast.arg, out);
  else if (ast.kind === 'bin') {
    collectVars(ast.left, out);
    collectVars(ast.right, out);
  }
  return out;
}

function evalAst(ast, env = {}) {
  switch (ast.kind) {
    case 'num': return ast.value;
    case 'var': return env[ast.name];
    case 'neg': return -evalAst(ast.arg, env);
    case 'fn': {
      const v = evalAst(ast.arg, env);
      if (!Number.isFinite(v)) return NaN;
      switch (ast.fn) {
        case 'sqrt': return v < 0 ? NaN : Math.sqrt(v);
        case 'abs':  return Math.abs(v);
        case 'sin':  return Math.sin(v);
        case 'cos':  return Math.cos(v);
        case 'tan':  return Math.tan(v);
        case 'cot':  return 1 / Math.tan(v);
        case 'log':  return v <= 0 ? NaN : Math.log10(v);
        case 'ln':   return v <= 0 ? NaN : Math.log(v);
        default:     return NaN;
      }
    }
    case 'bin': {
      const l = evalAst(ast.left, env);
      const r = evalAst(ast.right, env);
      if (!Number.isFinite(l) || !Number.isFinite(r)) return NaN;
      switch (ast.op) {
        case '+': return l + r;
        case '-': return l - r;
        case '*': return l * r;
        case '/': return r === 0 ? NaN : l / r;
        case '^': return Math.pow(l, r);
        default:  return NaN;
      }
    }
    default: return NaN;
  }
}

function parseMathAst(raw) {
  const tokens = tokenizeMath(raw);
  return parseExpression(tokens);
}

function matchSingleAnswer(studentRaw, expectedRaw, tolerance = 0) {
  const sNorm = normalizeComparisonString(studentRaw);
  const eNorm = normalizeComparisonString(expectedRaw);
  if (!sNorm || !eNorm) return false;
  if (sNorm === eNorm) return true;

  const sAst = parseMathAst(studentRaw);
  const eAst = parseMathAst(expectedRaw);
  if (!sAst || !eAst) return false;

  const vars = [...new Set([...collectVars(sAst), ...collectVars(eAst)])].sort();
  const tol = Math.max(1e-6, Number(tolerance) || 0);

  if (vars.length === 0) {
    const sv = evalAst(sAst);
    const ev = evalAst(eAst);
    return Number.isFinite(sv) && Number.isFinite(ev) && Math.abs(sv - ev) <= tol;
  }

  // Algebraic equivalence check across multiple probe points
  const basePoints = [1.37, 2.19, -1.43, 3.11, 0.73];
  let matched = 0;
  for (let p = 0; p < basePoints.length; p++) {
    const env = {};
    vars.forEach((v, idx) => {
      env[v] = basePoints[(p + idx) % basePoints.length] + idx * 0.41;
    });
    const sv = evalAst(sAst, env);
    const ev = evalAst(eAst, env);
    if (!Number.isFinite(sv) || !Number.isFinite(ev)) continue;
    if (Math.abs(sv - ev) > Math.max(1e-5, tol)) return false;
    matched++;
  }
  return matched >= 3;
}

function getAcceptedAnswers(question) {
  const list = Array.isArray(question?.acceptedAnswers) && question.acceptedAnswers.length
    ? question.acceptedAnswers
    : String(question?.correctAnswer || '').split(';');
  return list.map(s => String(s || '').trim()).filter(Boolean);
}

function gradeOpenAnswer(studentAnswer, question) {
  const trimmed = String(studentAnswer ?? '').trim();
  if (!trimmed) return false;
  const accepted = getAcceptedAnswers(question);
  if (!accepted.length) return false;
  const tol = Number(question?.answerTolerance) || 0;
  return accepted.some(exp => matchSingleAnswer(trimmed, exp, tol));
}

function validateAndNormalizeQuestions(questions) {
  if (!Array.isArray(questions)) return { valid: true, questions: [] };
  const normalized = [];
  for (const q of questions) {
    if (!q || !String(q.text || '').trim()) {
      return { valid: false, error: 'Savol matni bo\'sh bo\'lmasligi kerak' };
    }
    if (q.type === 'open') {
      const correctAns = String(q.correctAnswer || '').trim();
      const accepted = Array.isArray(q.acceptedAnswers) ? q.acceptedAnswers.map(s => String(s || '').trim()).filter(Boolean) : [];
      if (!correctAns && !accepted.length) {
        return { valid: false, error: 'Yopiq test uchun to\'g\'ri javob kiritilishi shart' };
      }
      normalized.push({
        type: 'open',
        text: q.text,
        options: [],
        correctIndex: 0,
        correctAnswer: correctAns || accepted.join('; '),
        acceptedAnswers: accepted,
        answerTolerance: Math.max(0, Number(q.answerTolerance) || 0),
        timeLimit: q.timeLimit || 60,
        imageBase64: q.imageBase64 || null
      });
    } else {
      if (!Array.isArray(q.options) || q.options.length !== 4 || q.correctIndex === undefined) {
        return { valid: false, error: 'Invalid question format' };
      }
      normalized.push({
        type: 'mcq',
        text: q.text,
        options: q.options,
        correctIndex: Number(q.correctIndex),
        correctAnswer: '',
        acceptedAnswers: [],
        answerTolerance: 0,
        timeLimit: q.timeLimit || 60,
        imageBase64: q.imageBase64 || null
      });
    }
  }
  return { valid: true, questions: normalized };
}

module.exports = {
  normalizeMathInput,
  normalizeComparisonString,
  parseMathAst,
  gradeOpenAnswer,
  validateAndNormalizeQuestions
};

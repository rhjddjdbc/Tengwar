"use strict";

/* ═══════════════════════════════════════════════════════════════
   DIAGRAM DATA — table models for every diagram type (no DOM)

   Each diagram type is described as one or more tables ("sheets") plus a
   few options. For every type there is
     · sample()        example data shown when a diagram is inserted,
     · gen(model)      table → diagram source (the syntax the Rust
                       renderers in src/diagram/ understand),
     · parse(head, ls) diagram source → table, so existing diagrams can
                       be edited. Lines that have no place in the tables
                       (styles, comments, …) are kept in `extra` and
                       written back unchanged.
   Cells are plain strings; numbers and dates are read leniently so data
   pasted from Excel works (1.234,5 · 14.11.2026 · 5 Tage · 42 %).
   This file is the core: value helpers, the type registry, the public
   API and the formula engine. The types themselves are defined in
     41-diagram-types-charts.js     pie … packet (number-driven charts)
     41-diagram-types-structure.js  flowchart … block (boxes and links)
   which load right after this file, receive the helpers they use from
   `TengwarDiagramData.kit` and register each type with def().
   The editor UI lives in 42-diagram-editor.js.
   ═══════════════════════════════════════════════════════════════ */

const TengwarDiagramData = (() => {
  /* ── strings ─────────────────────────────────────────────────── */
  const S = (v) => (v == null ? '' : String(v));
  const T = (v) => S(v).trim();
  const oneLine = (v) => T(v).replace(/\s*\r?\n\s*/g, ' ');
  // Mermaid labels can't contain a double quote; a single one reads fine.
  const noDq = (v) => S(v).replace(/"/g, "'");
  const q = (v) => '"' + noDq(oneLine(v)) + '"';

  function unq(s) {
    s = T(s);
    if (s.length >= 2 && ((s[0] === '"' && s.endsWith('"')) || (s[0] === "'" && s.endsWith("'")))) return s.slice(1, -1);
    return s;
  }

  /** Splits on `sep` outside quotes and brackets. */
  function splitTop(s, sep) {
    const out = [];
    let cur = '', quote = '', depth = 0;
    for (const c of S(s)) {
      if (quote) { if (c === quote) quote = ''; cur += c; continue; }
      if (c === '"' || c === "'") { quote = c; cur += c; continue; }
      if ('[({'.includes(c)) depth++;
      else if (')]}'.includes(c)) depth = Math.max(0, depth - 1);
      if (c === sep && depth === 0) { out.push(cur); cur = ''; continue; }
      cur += c;
    }
    out.push(cur);
    return out;
  }

  // ASCII id from free text: "Prüfung läuft" → "Pruefung_laeuft".
  function slug(text, fallback) {
    const map = { ä: 'ae', ö: 'oe', ü: 'ue', Ä: 'Ae', Ö: 'Oe', Ü: 'Ue', ß: 'ss' };
    let s = T(text).replace(/[äöüÄÖÜß]/g, (c) => map[c]).normalize('NFKD').replace(/[̀-ͯ]/g, '');
    s = s.replace(/[^A-Za-z0-9_]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40);
    if (!s) s = fallback || 'n';
    if (/^\d/.test(s)) s = (fallback || 'n') + s;
    return s;
  }

  function uniqueId(base, used) {
    let id = base, k = 2;
    while (used.has(id)) id = base + '_' + k++;
    used.add(id);
    return id;
  }

  /* ── numbers ─────────────────────────────────────────────────── */
  /** Lenient number: "1.234,5", "1,234.5", "42 %", "€ 3,50", "1 000". */
  function num(v, opt) {
    let t = T(v).replace(/[\s  ']/g, '');
    if (!t) return NaN;
    let pct = false;
    if (t.endsWith('%')) { pct = true; t = t.slice(0, -1); }
    t = t.replace(/^[€$£¥]+|[€$£¥]+$/g, '').replace(/^\+/, '');
    const dot = t.lastIndexOf('.'), comma = t.lastIndexOf(',');
    if (dot >= 0 && comma >= 0) {
      t = comma > dot ? t.replace(/\./g, '').replace(',', '.') : t.replace(/,/g, '');
    } else if (comma >= 0) {
      t = /^-?\d{1,3}(,\d{3}){2,}$/.test(t) ? t.replace(/,/g, '') : t.replace(',', '.');
    } else if (/^-?\d{1,3}(\.\d{3}){2,}$/.test(t)) {
      t = t.replace(/\./g, '');
    }
    if (!/^-?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(t)) return NaN;
    const x = parseFloat(t);
    return pct && opt && opt.percent ? x / 100 : x;
  }
  const isNum = (v) => Number.isFinite(num(v));
  const fmt = (x) => (Number.isFinite(x) ? String(Math.round(x * 1e9) / 1e9) : '');

  /* ── dates ───────────────────────────────────────────────────── */
  function validDate(y, mo, d) {
    if (!(mo >= 1 && mo <= 12 && d >= 1)) return false;
    return d <= new Date(Date.UTC(y, mo, 0)).getUTCDate();
  }

  /** ISO, German (14.11.2026, 14.11.26) or US (11/14/2026) date → parts. */
  function parseDate(v) {
    const s = T(v);
    let m, p = null;
    if ((m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{2}))?$/.exec(s))) p = [+m[1], +m[2], +m[3], m[4], m[5]];
    else if ((m = /^(\d{1,2})\.(\d{1,2})\.(\d{4}|\d{2})(?:\s+(\d{1,2}):(\d{2}))?$/.exec(s))) p = [m[3].length === 2 ? 2000 + +m[3] : +m[3], +m[2], +m[1], m[4], m[5]];
    else if ((m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s))) p = [+m[3], +m[1], +m[2]];
    if (!p || !validDate(p[0], p[1], p[2])) return null;
    return { y: p[0], mo: p[1], d: p[2], h: p[3] == null ? null : +p[3], mi: p[4] == null ? null : +p[4] };
  }

  /** Formats date parts with a moment.js style pattern (YYYY, MM, DD, HH, mm …). */
  function formatDate(p, pattern) {
    const pad = (x) => String(x).padStart(2, '0');
    const tok = { YYYY: String(p.y), YY: pad(p.y % 100), MM: pad(p.mo), M: String(p.mo), DD: pad(p.d), D: String(p.d),
      HH: pad(p.h || 0), H: String(p.h || 0), mm: pad(p.mi || 0) };
    return S(pattern || 'YYYY-MM-DD').replace(/YYYY|YY|MM|M|DD|D|HH|H|mm/g, (k) => tok[k]);
  }

  // "5", "5d", "5 Tage", "2 Wochen", "3h", "1,5 w" → Mermaid duration.
  const UNITS = [
    [/^(d|t|day|days|tag|tage|tagen)$/, 'd'], [/^(w|wk|week|weeks|woche|wochen)$/, 'w'],
    [/^(h|hr|hrs|hour|hours|std|stunde|stunden)$/, 'h'], [/^(min|mins|minute|minutes|minuten)$/, 'm'],
    [/^(y|yr|year|years|j|jahr|jahre|jahren)$/, 'y'],
  ];
  function duration(v) {
    const m = /^(\d+(?:[.,]\d+)?)\s*([A-Za-zÄÖÜäöü]*)\.?$/.exec(T(v));
    if (!m) return null;
    const unit = m[2] ? (UNITS.find(([re]) => re.test(m[2].toLowerCase())) || [])[1] : 'd';
    return unit ? m[1].replace(',', '.') + unit : null;
  }

  /* ── tab-separated values (what spreadsheets put on the clipboard) ── */
  function parseTSV(text) {
    const s = S(text).replace(/\r\n?/g, '\n');
    const rows = [];
    let row = [], cell = '', i = 0, quoted = false, atStart = true;
    while (i < s.length) {
      const c = s[i];
      if (quoted) {
        if (c === '"' && s[i + 1] === '"') { cell += '"'; i += 2; continue; }
        if (c === '"') { quoted = false; i++; continue; }
        cell += c; i++; continue;
      }
      if (c === '"' && atStart) { quoted = true; atStart = false; i++; continue; }
      if (c === '\t') { row.push(cell); cell = ''; atStart = true; i++; continue; }
      if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; atStart = true; i++; continue; }
      cell += c; atStart = false; i++;
    }
    if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
    return rows;
  }

  function toTSV(rows) {
    const cell = (v) => (/[\t\n"]/.test(S(v)) ? '"' + S(v).replace(/"/g, '""') + '"' : S(v));
    return rows.map((r) => r.map(cell).join('\t')).join('\n');
  }

  /* ── CSV (sankey) ────────────────────────────────────────────── */
  function parseCSVLine(line) {
    const out = [];
    let cell = '', quoted = false;
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (quoted) {
        if (c === '"' && line[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') quoted = false; else cell += c;
      } else if (c === '"') quoted = true;
      else if (c === ',') { out.push(cell); cell = ''; } else cell += c;
    }
    out.push(cell);
    return out.map((x) => x.trim());
  }
  const csv = (v) => (/[",\n]/.test(S(v)) ? '"' + S(v).replace(/"/g, '""') + '"' : S(v));

  /* ── helpers for the type definitions ───────────────────────── */
  const IND = '    ';
  const choice = (pairs) => pairs.map(([value, label]) => ({ value, label }));
  const filled = (row) => row.some((c) => T(c) !== '');
  function problem(ctx, sheet, row, col, msg) { if (ctx) ctx.push({ sheet, row, col, msg }); }

  // "key: value" pairs (gitGraph): id: "x" tag: "v1" type: HIGHLIGHT
  function kv(s) {
    const out = {};
    const re = /(\w+)\s*:\s*("([^"]*)"|'([^']*)'|[^\s"']+)/g;
    let m;
    while ((m = re.exec(S(s)))) out[m[1].toLowerCase()] = m[3] != null ? m[3] : m[4] != null ? m[4] : m[2];
    return out;
  }

  /* ── type registry ────────────────────────────────────────── */
  const TYPES = [];
  const byId = new Map();
  const def = (t) => {
    if (byId.has(t.id)) throw new Error('diagram type defined twice: ' + t.id);
    TYPES.push(t);
    byId.set(t.id, t);
    return t;
  };
  // What the type files (41-diagram-types-*.js) may use. Their order of
  // registration is the order of the gallery.
  const kit = Object.freeze({
    def, S, T, oneLine, q, unq, splitTop, num, isNum, fmt, parseDate,
    formatDate, duration, parseCSVLine, csv, slug, uniqueId, IND, choice, filled, problem, kv,
  });

  /* ═══ API ══════════════════════════════════════════════════════ */

  function columnsFor(type, sheet, model) {
    if (!sheet.series) return sheet.columns;
    return sheet.columns.concat((model.series || []).map((s, k) => ({
      title: T(s.name) || 'Series ' + (k + 1), type: 'number', width: 100, series: k, kind: s.kind,
    })));
  }

  /* ═══ FORMULAS ═════════════════════════════════════════════════
     A cell of a number column may hold a formula, as in a spreadsheet:
       =A2*B2   =SUMME(B1:B5)   =B2:4   =√B2   =15%*B3   =RUNDEN(B2/3; 1)
     The table keeps the formula, the diagram gets the result. In the block
     formulas live on as Mermaid comments, which every renderer skips:
       %% fx data!D2 =B2-C2 → 20
     The number after the arrow is the result when the block was written. If
     the code holds another number there (edited by hand), the hand-made
     value wins and the formula is dropped instead of overwriting it.
     ═══════════════════════════════════════════════════════════════ */
  const FX_FUNCS = {
    SUM: 'SUM', SUMME: 'SUM', AVERAGE: 'AVERAGE', MITTELWERT: 'AVERAGE', AVG: 'AVERAGE', MEAN: 'AVERAGE',
    MIN: 'MIN', MAX: 'MAX', COUNT: 'COUNT', ANZAHL: 'COUNT', MEDIAN: 'MEDIAN', PRODUCT: 'PRODUCT', PRODUKT: 'PRODUCT',
    ROUND: 'ROUND', RUNDEN: 'ROUND', ROUNDUP: 'ROUNDUP', AUFRUNDEN: 'ROUNDUP', ROUNDDOWN: 'ROUNDDOWN', ABRUNDEN: 'ROUNDDOWN',
    SQRT: 'SQRT', WURZEL: 'SQRT', ABS: 'ABS', BETRAG: 'ABS', POWER: 'POWER', POTENZ: 'POWER',
    MOD: 'MOD', REST: 'MOD', INT: 'INT', GANZZAHL: 'INT', PI: 'PI',
  };
  // German names mean German number style inside their brackets ("RUNDEN(2,5)" = 2.5),
  // English names English style ("ROUND(2,5)" = round 2 to 5 places).
  const FX_GERMAN = new Set(['SUMME', 'MITTELWERT', 'ANZAHL', 'PRODUKT', 'RUNDEN', 'AUFRUNDEN', 'ABRUNDEN',
    'WURZEL', 'BETRAG', 'POTENZ', 'REST', 'GANZZAHL']);
  const FX_AGG = new Set(['SUM', 'AVERAGE', 'MIN', 'MAX', 'COUNT', 'MEDIAN', 'PRODUCT']);
  const FX_ARITY = { ROUND: [1, 2], ROUNDUP: [1, 2], ROUNDDOWN: [1, 2], SQRT: [1, 1], ABS: [1, 1], POWER: [2, 2], MOD: [2, 2], INT: [1, 1], PI: [0, 0] };
  const FX_ERRORS = ['#REF!', '#DIV/0!', '#VALUE!', '#NAME?', '#NUM!', '#ERROR!'];

  function colName(c) {
    let s = '';
    for (let k = c + 1; k > 0; k = Math.floor((k - 1) / 26)) s = String.fromCharCode(65 + ((k - 1) % 26)) + s;
    return s;
  }
  function colIndex(s) {
    let c = 0;
    for (const ch of S(s).toUpperCase()) c = c * 26 + ch.charCodeAt(0) - 64;
    return c - 1;
  }
  const isFormula = (v) => typeof v === 'string' && /^\s*=/.test(v);
  const fxErr = (err, msg) => ({ err, msg });
  const refText = (x) => (x.ac ? '$' : '') + colName(x.c) + (x.ar ? '$' : '') + (x.r + 1);
  const cellName = (r, c) => colName(c) + (r + 1);

  /** Tokens with their source span (s, e). Throws {err, msg} on a stray character. */
  function fxLex(src) {
    const out = [];
    // ';' anywhere means German style (',' is the decimal mark); "1.5" means English style
    // (',' separates arguments). Otherwise ',' between digits is a decimal mark outside of
    // functions and inside German-named ones, and a separator inside the others.
    const mode = src.includes(';') ? 'de' : /\d\.\d/.test(src) ? 'en' : 'auto';
    const parens = [];
    const REF = /^(\$?)([A-Za-z]{1,3})(\$?)(\d{1,7})(?![\w(])/;
    let i = 0;
    while (i < src.length) {
      const ch = src[i];
      if (/\s/.test(ch)) { i++; continue; }
      const rest = src.slice(i);
      let m;
      if ((m = /^#(REF!|DIV\/0!|VALUE!|NAME\?|NUM!|ERROR!)/i.exec(rest))) {
        out.push({ t: 'err', v: '#' + m[1].toUpperCase(), s: i, e: i + m[0].length });
        i += m[0].length;
        continue;
      }
      const ctx = parens[parens.length - 1];
      const commaOk = mode === 'de' || (mode === 'auto' && ctx !== 'fn');
      if ((m = (commaOk ? /^(\d+(?:[.,]\d+)?|\.\d+)(?:[eE][-+]?\d+)?/ : /^(\d+(?:\.\d+)?|\.\d+)(?:[eE][-+]?\d+)?/).exec(rest))) {
        out.push({ t: 'num', v: parseFloat(m[0].replace(',', '.')), s: i, e: i + m[0].length });
        i += m[0].length;
        continue;
      }
      if ((m = REF.exec(rest))) {
        const a = { c: colIndex(m[2]), r: parseInt(m[4], 10) - 1, ac: !!m[1], ar: !!m[3] };
        let e = i + m[0].length;
        const r2 = /^\s*:\s*/.exec(src.slice(e));
        const m2 = r2 ? REF.exec(src.slice(e + r2[0].length)) : null;
        if (m2) {
          const b = { c: colIndex(m2[2]), r: parseInt(m2[4], 10) - 1, ac: !!m2[1], ar: !!m2[3] };
          e += r2[0].length + m2[0].length;
          out.push({ t: 'range', a, b, s: i, e });
        } else out.push(Object.assign({ t: 'ref', s: i, e }, a));
        i = e;
        continue;
      }
      if ((m = /^[A-Za-zÄÖÜäöü_][A-Za-z0-9ÄÖÜäöü_.]*/.exec(rest))) {
        out.push({ t: 'name', v: m[0], s: i, e: i + m[0].length });
        i += m[0].length;
        continue;
      }
      const OPS = { '+': '+', '-': '-', '−': '-', '–': '-', '*': '*', '×': '*', '·': '*', '/': '/', '÷': '/', ':': '/',
        '^': '^', '%': '%', '²': '²', '³': '³', '√': '√', '(': '(', ')': ')', ';': ';', ',': ';' };
      if (OPS[ch]) {
        if (ch === '(') {
          const prev = out[out.length - 1];
          parens.push(prev && prev.t === 'name' && !FX_GERMAN.has(prev.v.toUpperCase()) ? 'fn' : 'grp');
        }
        if (ch === ')') parens.pop();
        out.push({ t: 'op', v: OPS[ch], s: i, e: i + 1 });
        i++;
        continue;
      }
      throw fxErr('#ERROR!', `"${ch}" can't be used in a formula`);
    }
    return out;
  }

  /** "=…" → syntax tree. Throws {err, msg}. */
  function fxParse(formula) {
    const body = S(formula).replace(/^\s*=/, '');
    const toks = fxLex(body);
    if (!toks.length) throw fxErr('#ERROR!', 'The formula is empty');
    let i = 0;
    const isOp = (v) => toks[i] && toks[i].t === 'op' && toks[i].v === v;
    const what = (tk) => (tk ? `"${body.slice(tk.s, tk.e)}"` : 'the end');
    const expr = () => {
      let a = term();
      while (isOp('+') || isOp('-')) { const op = toks[i++].v; a = { t: 'bin', op, a, b: term() }; }
      return a;
    };
    const term = () => {
      let a = unary();
      while (isOp('*') || isOp('/')) { const op = toks[i++].v; a = { t: 'bin', op, a, b: unary() }; }
      return a;
    };
    const unary = () => {
      if (isOp('-')) { i++; return { t: 'neg', a: unary() }; }
      if (isOp('+')) { i++; return unary(); }
      return power();
    };
    const power = () => {
      const a = postfix();
      if (isOp('^')) { i++; return { t: 'bin', op: '^', a, b: unary() }; }
      return a;
    };
    const postfix = () => {
      let a = prefix();
      for (;;) {
        if (isOp('%')) { i++; a = { t: 'pct', a }; }
        else if (isOp('²') || isOp('³')) { const k = toks[i++].v === '²' ? 2 : 3; a = { t: 'bin', op: '^', a, b: { t: 'num', v: k } }; }
        else return a;
      }
    };
    const prefix = () => {
      if (isOp('√')) { i++; return { t: 'fn', name: 'SQRT', args: [rooted()] }; }
      return primary();
    };
    const rooted = () => {                       // √-4, √+4
      if (isOp('-')) { i++; return { t: 'neg', a: rooted() }; }
      if (isOp('+')) { i++; return rooted(); }
      return prefix();
    };
    const primary = () => {
      const tk = toks[i++];
      if (!tk) throw fxErr('#ERROR!', 'The formula ends too early');
      if (tk.t === 'num') return { t: 'num', v: tk.v };
      if (tk.t === 'ref') return { t: 'ref', c: tk.c, r: tk.r };
      if (tk.t === 'range') return { t: 'range', a: tk.a, b: tk.b };
      if (tk.t === 'err') return { t: 'errlit', v: tk.v };
      if (tk.t === 'name') {
        const name = FX_FUNCS[tk.v.toUpperCase()];
        if (!isOp('(')) {
          if (name === 'PI') return { t: 'fn', name, args: [] };
          throw fxErr('#NAME?', `Unknown name ${tk.v}`);
        }
        i++;
        const args = [];
        if (!isOp(')')) {
          for (;;) {
            args.push(expr());
            if (isOp(';')) { i++; continue; }
            break;
          }
        }
        if (!isOp(')')) throw fxErr('#ERROR!', `Expected ")" instead of ${what(toks[i])}`);
        i++;
        if (!name) throw fxErr('#NAME?', `Unknown function ${tk.v.toUpperCase()}`);
        const ar = FX_ARITY[name];
        if (ar && (args.length < ar[0] || args.length > ar[1])) {
          throw fxErr('#ERROR!', `${tk.v.toUpperCase()} takes ${ar[0] === ar[1] ? ar[0] : ar[0] + '–' + ar[1]} value${ar[1] === 1 ? '' : 's'}`);
        }
        if (FX_AGG.has(name) && !args.length) throw fxErr('#ERROR!', `${tk.v.toUpperCase()} needs at least one value`);
        return { t: 'fn', name, args };
      }
      if (tk.t === 'op' && tk.v === '(') {
        const a = expr();
        if (!isOp(')')) throw fxErr('#ERROR!', `Expected ")" instead of ${what(toks[i])}`);
        i++;
        return a;
      }
      throw fxErr('#ERROR!', `Unexpected ${what(tk)}`);
    };
    const ast = expr();
    if (i < toks.length) throw fxErr('#ERROR!', `Unexpected ${what(toks[i])}`);
    return ast;
  }

  function roundTo(x, d, how) {
    const k = Math.pow(10, Math.trunc(d));
    const v = Math.abs(x) * k;
    // the tiny nudge undoes binary noise such as 1.005 * 100 = 100.49999…
    const y = how === 'up' ? Math.ceil(v - 1e-9) : how === 'down' ? Math.floor(v + 1e-9) : Math.round(v + 1e-9);
    return Math.sign(x) * y / k;
  }

  /** Evaluates a syntax tree; `get(c, r)` → {v} | {empty} | {text} | {err, msg}. Throws {err, msg}. */
  function fxEval(ast, get) {
    const scalar = (cell, name) => {
      if (cell.err) throw fxErr(cell.err, `${name}: ${cell.msg}`);
      if (cell.empty) return 0;
      if (cell.text != null) throw fxErr('#VALUE!', `${name} holds text ("${oneLine(cell.text).slice(0, 24)}"), not a number`);
      return cell.v;
    };
    const ev = (n) => {
      switch (n.t) {
        case 'num': return n.v;
        case 'errlit': throw fxErr(n.v, `The formula contains ${n.v}`);
        case 'ref': return scalar(get(n.c, n.r), cellName(n.r, n.c));
        case 'range': throw fxErr('#VALUE!', `${refText(n.a)}:${refText(n.b)} is a range — use it inside a function like SUM(…); to divide, write ${refText(n.a)}/${refText(n.b)}`);
        case 'neg': return -ev(n.a);
        case 'pct': return ev(n.a) / 100;
        case 'bin': {
          const a = ev(n.a), b = ev(n.b);
          if (n.op === '+') return a + b;
          if (n.op === '-') return a - b;
          if (n.op === '*') return a * b;
          if (n.op === '/') { if (b === 0) throw fxErr('#DIV/0!', 'Division by zero'); return a / b; }
          const p = Math.pow(a, b);
          if (!Number.isFinite(p)) throw fxErr('#NUM!', `${a}^${b} has no real result`);
          return p;
        }
        case 'fn': return fn(n);
        default: throw fxErr('#ERROR!', 'Unknown formula part');
      }
    };
    const values = (args) => {
      const out = [];
      for (const a of args) {
        if (a.t === 'range' || a.t === 'ref') {
          const r1 = a.t === 'ref' ? a.r : Math.min(a.a.r, a.b.r), r2 = a.t === 'ref' ? a.r : Math.max(a.a.r, a.b.r);
          const c1 = a.t === 'ref' ? a.c : Math.min(a.a.c, a.b.c), c2 = a.t === 'ref' ? a.c : Math.max(a.a.c, a.b.c);
          if ((r2 - r1 + 1) * (c2 - c1 + 1) > 100000) throw fxErr('#REF!', 'The range is too large');
          for (let r = r1; r <= r2; r++) {
            for (let c = c1; c <= c2; c++) {
              const cell = get(c, r);
              if (cell.err) throw fxErr(cell.err, `${cellName(r, c)}: ${cell.msg}`);
              if (cell.v != null) out.push(cell.v);          // empty cells and text are skipped, like SUM in a spreadsheet
            }
          }
        } else out.push(ev(a));
      }
      return out;
    };
    const fn = (n) => {
      if (FX_AGG.has(n.name)) {
        const v = values(n.args);
        switch (n.name) {
          case 'SUM': return v.reduce((s, x) => s + x, 0);
          case 'PRODUCT': return v.length ? v.reduce((s, x) => s * x, 1) : 0;
          case 'COUNT': return v.length;
          case 'MIN': return v.length ? Math.min(...v) : 0;
          case 'MAX': return v.length ? Math.max(...v) : 0;
          case 'AVERAGE':
            if (!v.length) throw fxErr('#DIV/0!', 'AVERAGE of no numbers');
            return v.reduce((s, x) => s + x, 0) / v.length;
          case 'MEDIAN': {
            if (!v.length) throw fxErr('#NUM!', 'MEDIAN of no numbers');
            const o = v.slice().sort((a, b) => a - b), h = o.length >> 1;
            return o.length % 2 ? o[h] : (o[h - 1] + o[h]) / 2;
          }
        }
      }
      const a = n.args.map(ev);
      switch (n.name) {
        case 'PI': return Math.PI;
        case 'ABS': return Math.abs(a[0]);
        case 'INT': return Math.floor(a[0]);
        case 'SQRT': if (a[0] < 0) throw fxErr('#NUM!', 'Square root of a negative number'); return Math.sqrt(a[0]);
        case 'POWER': { const p = Math.pow(a[0], a[1]); if (!Number.isFinite(p)) throw fxErr('#NUM!', 'No real result'); return p; }
        case 'MOD': if (a[1] === 0) throw fxErr('#DIV/0!', 'MOD by zero'); return a[0] - a[1] * Math.floor(a[0] / a[1]);
        case 'ROUND': return roundTo(a[0], a.length > 1 ? a[1] : 0, 'near');
        case 'ROUNDUP': return roundTo(a[0], a.length > 1 ? a[1] : 0, 'up');
        case 'ROUNDDOWN': return roundTo(a[0], a.length > 1 ? a[1] : 0, 'down');
      }
      throw fxErr('#NAME?', 'Unknown function ' + n.name);
    };
    return ev(ast);
  }

  /** Number → text for the diagram code ("0.30000000000000004" → "0.3"). */
  function fxNum(v) {
    if (Object.is(v, -0)) return '0';
    return Number.isInteger(v) ? String(v) : String(parseFloat(v.toPrecision(12)));
  }

  /** Every formula cell → {v} or {err, msg}; key "sheet:row:col". */
  function evaluate(model) {
    const out = new Map();
    const type = byId.get(model && model.type);
    if (!type) return out;
    for (const sh of type.sheets) {
      const rows = model.sheets[sh.id] || [];
      const cols = columnsFor(type, sh, model);
      const memo = new Map(), busy = new Set();
      const raw = (r, c) => (rows[r] && rows[r][c] != null ? String(rows[r][c]) : '');
      const get = (c, r) => {
        if (c < 0 || c >= cols.length || r < 0) return { err: '#REF!', msg: 'Reference outside the table' };
        const v = raw(r, c);
        if (cols[c].type === 'number' && isFormula(v)) return result(r, c);
        if (!v.trim()) return { empty: true };
        const x = num(v, { percent: true });
        return Number.isFinite(x) ? { v: x } : { text: v };
      };
      const result = (r, c) => {
        const key = r + ':' + c;
        if (memo.has(key)) return memo.get(key);
        if (busy.has(key)) return { err: '#REF!', msg: `Circular reference — ${cellName(r, c)} depends on itself` };
        busy.add(key);
        let res;
        try {
          const v = fxEval(fxParse(raw(r, c)), get);
          res = Number.isFinite(v) ? { v } : { err: '#NUM!', msg: 'The result is not a finite number' };
        } catch (x) {
          res = x && x.err ? { err: x.err, msg: x.msg } : { err: '#ERROR!', msg: String((x && x.message) || x) };
        }
        busy.delete(key);
        memo.set(key, res);
        return res;
      };
      rows.forEach((row, r) => cols.forEach((col, c) => {
        if (col.type === 'number' && isFormula(row[c])) out.set(sh.id + ':' + r + ':' + c, result(r, c));
      }));
    }
    return out;
  }

  /**
   * Rewrites the cell references of a formula. `fn(ref)` gets {c, r, ac, ar} and returns the
   * new reference or null (→ #REF!); ranges go through `range(a, b)` → [a, b] or null.
   */
  function fxRewrite(formula, one, range) {
    const body = S(formula).replace(/^\s*=/, '');
    let toks;
    try { toks = fxLex(body); } catch (e) { return formula; }
    let out = '', last = 0;
    for (const tk of toks) {
      if (tk.t !== 'ref' && tk.t !== 'range') continue;
      let rep;
      if (tk.t === 'ref') { const x = one(tk); rep = x ? refText(x) : '#REF!'; }
      else { const x = range(tk.a, tk.b); rep = x ? refText(x[0]) + ':' + refText(x[1]) : '#REF!'; }
      out += body.slice(last, tk.s) + rep;
      last = tk.e;
    }
    return '=' + out + body.slice(last);
  }

  /** Copy / fill: relative references move along, $-fixed parts stay. */
  function fxShift(formula, dr, dc) {
    const move = (x) => {
      const y = { c: x.ac ? x.c : x.c + dc, r: x.ar ? x.r : x.r + dr, ac: x.ac, ar: x.ar };
      return y.c < 0 || y.r < 0 ? null : y;
    };
    return fxRewrite(formula, move, (a, b) => { const x = move(a), y = move(b); return x && y ? [x, y] : null; });
  }

  /**
   * Rows / columns were inserted, deleted or moved: `rowMap(r)` / `colMap(c)` give the new
   * index or -1 (gone). With `ends`, a range follows its two corner cells (moving rows);
   * otherwise it grows or shrinks with the rows inside it (inserting, deleting).
   */
  function fxRemap(formula, rowMap, colMap, ends) {
    const rm = rowMap || ((r) => r), cm = colMap || ((c) => c);
    const one = (x) => {
      const r = rm(x.r), c = cm(x.c);
      return r < 0 || c < 0 ? null : { r, c, ac: x.ac, ar: x.ar };
    };
    const span = (lo, hi, map) => {
      let a = Infinity, b = -Infinity;
      for (let k = lo; k <= hi; k++) { const y = map(k); if (y >= 0) { a = Math.min(a, y); b = Math.max(b, y); } }
      return a <= b ? [a, b] : null;
    };
    const range = (p, q) => {
      if (ends) {
        const x = one(p), y = one(q);
        if (!x || !y) return null;
        return [{ r: Math.min(x.r, y.r), c: Math.min(x.c, y.c), ac: p.ac, ar: p.ar }, { r: Math.max(x.r, y.r), c: Math.max(x.c, y.c), ac: q.ac, ar: q.ar }];
      }
      const rs = span(Math.min(p.r, q.r), Math.max(p.r, q.r), rm), cs = span(Math.min(p.c, q.c), Math.max(p.c, q.c), cm);
      if (!rs || !cs) return null;
      return [{ r: rs[0], c: cs[0], ac: p.ac, ar: p.ar }, { r: rs[1], c: cs[1], ac: q.ac, ar: q.ar }];
    };
    return fxRewrite(formula, one, range);
  }

  /** The references of a formula, for highlighting while it is typed. */
  function fxRefs(formula) {
    let toks;
    try { toks = fxLex(S(formula).replace(/^\s*=/, '')); } catch (e) { return []; }
    return toks.filter((t) => t.t === 'ref' || t.t === 'range').map((t) => (t.t === 'ref'
      ? { r1: t.r, c1: t.c, r2: t.r, c2: t.c }
      : { r1: Math.min(t.a.r, t.b.r), c1: Math.min(t.a.c, t.b.c), r2: Math.max(t.a.r, t.b.r), c2: Math.max(t.a.c, t.b.c) }));
  }

  /** A copy of the model with formula results in place of the formulas. */
  function withResults(model, values, problems) {
    const m = Object.assign({}, model, { sheets: {} });
    for (const id of Object.keys(model.sheets)) m.sheets[id] = model.sheets[id].map((row) => row.slice());
    for (const [key, res] of values) {
      const [id, r, c] = key.split(':');
      m.sheets[id][+r][+c] = res.err ? res.err : fxNum(res.v);
      if (res.err) problem(problems, id, +r, +c, `${res.err} ${res.msg}`);
    }
    return m;
  }

  /** "%% fx" lines; row numbers count only the rows that end up in the code. */
  function fxLines(model, values) {
    const out = [];
    const type = byId.get(model.type);
    for (const sh of type.sheets) {
      const rows = model.sheets[sh.id] || [];
      const keep = [];
      rows.forEach((row, r) => { if (row.some((v) => T(v))) keep.push(r); });
      const newIndex = new Map(keep.map((r, k) => [r, k]));
      const rowMap = (r) => (newIndex.has(r) ? newIndex.get(r) : r >= rows.length ? keep.length + (r - rows.length) : -1);
      // A single reference to an empty row (value 0) points past the end instead of breaking.
      const refMap = (r) => { const y = rowMap(r); return y >= 0 ? y : keep.length; };
      for (const [key, res] of values) {
        const [id, r, c] = key.split(':');
        if (id !== sh.id || !newIndex.has(+r)) continue;
        const f = fxRewrite(T(rows[+r][+c]), (x) => ({ r: refMap(x.r), c: x.c, ac: x.ac, ar: x.ar }), (a, b) => {
          const rs = [];
          for (let k = Math.min(a.r, b.r); k <= Math.max(a.r, b.r); k++) { const y = rowMap(k); if (y >= 0) rs.push(y); }
          if (!rs.length) return [{ r: refMap(a.r), c: a.c, ac: a.ac, ar: a.ar }, { r: refMap(b.r), c: b.c, ac: b.ac, ar: b.ar }];
          return [{ r: Math.min(...rs), c: Math.min(a.c, b.c), ac: a.ac, ar: a.ar }, { r: Math.max(...rs), c: Math.max(a.c, b.c), ac: b.ac, ar: b.ar }];
        });
        out.push(`${IND}%% fx ${sh.id}!${cellName(newIndex.get(+r), +c)} ${oneLine(f)} → ${res.err ? res.err : fxNum(res.v)}`);
      }
    }
    return out;
  }

  const FX_LINE = /^\s*%%\s*fx\s+([A-Za-z][\w-]*)!([A-Za-z]{1,3})(\d{1,7})\s+(=.*) → (\S*)\s*$/;

  /** Puts formulas from "%% fx" lines back into their cells (see FORMULAS above). */
  function restoreFormulas(type, m, lines) {
    let dropped = 0;
    for (const l of lines) {
      const x = FX_LINE.exec(l);
      const sh = type.sheets.find((s) => s.id === x[1]);
      const rows = sh ? m.sheets[sh.id] : null;
      const c = colIndex(x[2]), r = parseInt(x[3], 10) - 1;
      const cols = sh ? columnsFor(type, sh, m) : [];
      if (!rows || !cols[c] || cols[c].type !== 'number' || !rows[r]) { dropped++; continue; }
      const cur = T(rows[r][c]), cached = x[5];
      let same;
      if (FX_ERRORS.includes(cached)) same = cur === '' || cur === cached;
      else {
        const a = num(cur), b = num(cached);
        same = Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(b));
      }
      if (same) rows[r][c] = T(x[4]);
      else dropped++;
    }
    return dropped;
  }

  function emptyModel(type) {
    const m = { type: type.id, opts: {}, sheets: {}, extra: [] };
    for (const o of type.options) m.opts[o.key] = o.type === 'check' ? false : o.type === 'choice' ? o.choices[0].value : '';
    for (const sh of type.sheets) m.sheets[sh.id] = [];
    if (type.sheets.some((s) => s.series)) m.series = [];
    return m;
  }

  function sampleModel(id) {
    const type = byId.get(id);
    if (!type) return null;
    const m = Object.assign(emptyModel(type), JSON.parse(JSON.stringify(type.sample())));
    m.type = id;
    m.extra = m.extra || [];
    return m;
  }

  /** A model with the same options but empty tables ("Clear"). */
  function blankModel(id) {
    const type = byId.get(id);
    const m = emptyModel(type);
    if (m.series) m.series = [{ name: '', kind: 'bar' }];
    return m;
  }

  /** First keyword of a diagram source (front matter and %% comments skipped). */
  function splitSource(code) {
    const lines = S(code).replace(/\r\n?/g, '\n').split('\n');
    let i = 0, front = [];
    if (T(lines[0]) === '---') {
      const end = lines.findIndex((l, k) => k > 0 && T(l) === '---');
      if (end > 0) { front = lines.slice(1, end); i = end + 1; }
    }
    const lead = [];
    while (i < lines.length && (!T(lines[i]) || T(lines[i]).startsWith('%%'))) { if (T(lines[i])) lead.push(lines[i]); i++; }
    const first = T(lines[i] || '');
    const kw = (/^[A-Za-z][\w-]*/.exec(first) || [''])[0];
    return { front, lead, kw, head: first.slice(kw.length).replace(/^\s*:?/, '').trim(), body: lines.slice(i + 1) };
  }

  function detect(code) {
    const { kw } = splitSource(code);
    if (!kw) return null;
    const t = TYPES.find((x) => x.match(kw));
    return t ? t.id : kw === 'drawing' ? 'drawing' : null;
  }

  /** Diagram source → model, or null if the type has no table editor. */
  function parse(code) {
    const src = splitSource(code);
    const type = TYPES.find((x) => x.match(src.kw));
    if (!type) return null;
    const m = emptyModel(type);
    m.extra = [];
    const fx = [];
    type.parse(src.head, src.body.filter((l) => !/^\s*%%/.test(l) || ((FX_LINE.test(l) ? fx : m.extra).push(l), false)), m, src.kw);
    // Front matter: the title goes into the title field, anything else is kept.
    const rest = [];
    for (const l of src.front) {
      const t = /^title\s*:\s*(.*)$/.exec(T(l));
      if (t && type.options.some((o) => o.key === 'title') && !T(m.opts.title)) m.opts.title = unq(t[1]);
      else rest.push(l);
    }
    if (rest.length) m.front = rest;
    if (src.lead.length) m.extra = src.lead.concat(m.extra);
    m.extra = m.extra.filter((l) => T(l) !== '');
    if (fx.length) {
      const dropped = restoreFormulas(type, m, fx);
      if (dropped) m.fxDropped = dropped;
    }
    return m;
  }

  /** Model → { code, problems, values } (values: formula results, see evaluate). */
  function generate(model) {
    const type = byId.get(model.type);
    const problems = [];
    const values = evaluate(model);
    const lines = type.gen(values.size ? withResults(model, values, problems) : model, problems);
    if (type.genExtra !== false && model.extra && model.extra.length) lines.push(...model.extra.map((l) => IND + T(l)));
    if (values.size) lines.push(...fxLines(model, values));
    const front = model.front && model.front.length ? ['---', ...model.front, '---'] : [];
    // One problem per cell: a formula error explains more than "not a number".
    const seen = new Set();
    const unique = problems.filter((p) => {
      if (p.row == null || p.col == null) return true;
      const k = p.sheet + ':' + p.row + ':' + p.col;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
    return { code: front.concat(lines).join('\n') + '\n', problems: unique, values };
  }

  return {
    types: TYPES, byId, columnsFor, sampleModel, blankModel, emptyModel, parse, generate, detect,
    num, fmt, parseDate, formatDate, duration, parseTSV, toTSV, parseCSVLine, slug, splitTop, unq,
    isFormula, evaluate, fxParse, fxShift, fxRemap, fxRefs, fxNum, colName, colIndex, cellName, FX_FUNCS,
    kit,
  };
})();

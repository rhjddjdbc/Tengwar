"use strict";

/* ═══════════════════════════════════════════════════════════════
   DRAWINGS — draw.io-like editor, stored as text in ```drawing blocks

   Part 1 (this IIFE) is the pure core: tokenizer, parser, serializer,
   geometry and SVG renderer. It mirrors src/diagram/drawing.rs line
   by line (same constants, same algorithms) so a drawing looks the
   same in the editor, the preview, the HTML export and the PDF.
   It touches no DOM and is exported as window.TengwarDrawing.

   Part 2 is the editor UI, part 3 the integration with the Markdown
   editor (finding / replacing fenced blocks, preview hooks).
   ═══════════════════════════════════════════════════════════════ */

(function (root) {
  const SHAPE_KINDS = ['rect', 'ellipse', 'diamond', 'triangle', 'hexagon', 'parallelogram',
    'cylinder', 'document', 'note', 'cloud', 'actor', 'text'];
  const HEADS = ['none', 'arrow', 'open', 'triangle', 'diamond', 'odiamond', 'circle', 'ocircle', 'cross'];

  const DEF_FILL = 'var(--d-box, #eef3ff)';
  const DEF_STROKE = 'var(--d-accent, #5f7de0)';
  const DEF_TEXT = 'var(--d-fg, #1a2029)';
  const DEF_EDGE = 'var(--d-fg, #1a2029)';
  const DEF_BG = 'var(--d-bg, #ffffff)';
  const NOTE_FILL = 'var(--d-box2, #fff4e0)';
  const NOTE_STROKE = 'var(--d-accent2, #d18616)';
  const PAD = 16;
  const ORTHO_STUB = 18;
  const TAU = Math.PI * 2;

  /* ── numbers (common.rs: n) ─────────────────────────────────── */
  function n(v) {
    if (!isFinite(v)) return '0';
    const r = (v < 0 ? -Math.round(-v * 100) : Math.round(v * 100)) / 100;
    if (r === Math.trunc(r)) return String(Math.trunc(r) || 0);
    return r.toFixed(2).replace(/0+$/, '').replace(/\.$/, '');
  }

  /* ── text metrics (common.rs: char_em / text_width) ────────── */
  const EM = {};
  for (const c of " ") EM[c] = 0.28;
  for (const c of "ilj'.,:;!|") EM[c] = 0.26;
  for (const c of "ftrI[]()-/\\`") EM[c] = 0.36;
  for (const c of 'mw') EM[c] = 0.84;
  for (const c of 'MW@%') EM[c] = 0.9;
  for (const c of '0123456789') EM[c] = 0.57;
  for (const c of '_#$&+<>=~^*"?') EM[c] = 0.58;
  function charEm(c) {
    const e = EM[c];
    if (e !== undefined) return e;
    if (c >= 'A' && c <= 'Z') return 0.68;
    if (c >= 'a' && c <= 'z') return 0.55;
    const u = c.codePointAt(0);
    const wide = (u >= 0x1100 && u <= 0x115F) || (u >= 0x2E80 && u <= 0xA4CF) ||
      (u >= 0xAC00 && u <= 0xD7A3) || (u >= 0xF900 && u <= 0xFAFF) ||
      (u >= 0xFE30 && u <= 0xFE4F) || (u >= 0xFF00 && u <= 0xFF60) ||
      (u >= 0x1F300 && u <= 0x1FAFF);
    if (wide) return 1.0;
    if (c !== c.toLowerCase() && c === c.toUpperCase()) return 0.68;
    return 0.56;
  }
  function textWidth(s, size) {
    let sum = 0;
    for (const c of s) sum += charEm(c);
    return sum * size;
  }
  function tw(s, size, bold) { return textWidth(s, size) * (bold ? 1.06 : 1.0); }

  function wrap(text, size, width, bold) {
    const lines = [];
    for (const para of text.split('\n')) {
      if (width <= 0 || tw(para, size, bold) <= width) { lines.push(para); continue; }
      let cur = '';
      for (const word of para.split(' ')) {
        const cand = cur === '' ? word : cur + ' ' + word;
        if (tw(cand, size, bold) <= width) { cur = cand; continue; }
        if (cur !== '') { lines.push(cur); cur = ''; }
        if (tw(word, size, bold) <= width) {
          cur = word;
        } else {
          for (const ch of word) {
            const probe = cur + ch;
            if (cur !== '' && tw(probe, size, bold) > width) { lines.push(cur); cur = ''; }
            cur += ch;
          }
        }
      }
      lines.push(cur);
    }
    return lines;
  }

  function esc(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  /* ── tokenizer / parser ─────────────────────────────────────── */
  function readQuoted(chars, st) {
    st.i += 1;
    let s = '';
    while (st.i < chars.length) {
      const c = chars[st.i++];
      if (c === '"') break;
      if (c === '\\' && st.i < chars.length) {
        const e = chars[st.i++];
        s += e === 'n' ? '\n' : e === 't' ? '\t' : e;
        continue;
      }
      s += c;
    }
    return s;
  }
  const isKey = (k) => /^[A-Za-z0-9_-]+$/.test(k);
  function tokenize(line) {
    const chars = Array.from(line);
    const out = [];
    const st = { i: 0 };
    while (st.i < chars.length) {
      const c = chars[st.i];
      if (/\s/.test(c)) { st.i++; continue; }
      if (c === '"') { out.push({ t: 'str', v: readQuoted(chars, st) }); continue; }
      const start = st.i;
      let kv = null;
      while (st.i < chars.length && !/\s/.test(chars[st.i])) {
        if (chars[st.i] === '=' && chars[st.i + 1] === '"') {
          const key = chars.slice(start, st.i).join('');
          st.i += 1;
          kv = { t: 'kv', k: key, v: readQuoted(chars, st) };
          break;
        }
        st.i++;
      }
      if (kv) { out.push(kv); continue; }
      const word = chars.slice(start, st.i).join('');
      const eq = word.indexOf('=');
      if (eq > 0 && isKey(word.slice(0, eq))) {
        out.push({ t: 'kv', k: word.slice(0, eq), v: word.slice(eq + 1) });
        continue;
      }
      out.push({ t: 'word', v: word });
    }
    return out;
  }

  const NUM_RE = /^\s*[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?\s*$/;
  function num(s) {
    if (!NUM_RE.test(s)) return null;
    const v = parseFloat(s);
    return isFinite(v) ? v : null;
  }
  function parsePt(s) {
    const i = s.indexOf(',');
    if (i < 0) return null;
    const x = num(s.slice(0, i)), y = num(s.slice(i + 1));
    return x === null || y === null ? null : [x, y];
  }
  function parseSize(s) {
    const i = s.indexOf('x');
    if (i < 0) return null;
    const w = num(s.slice(0, i)), h = num(s.slice(i + 1));
    if (w === null || h === null || /\s/.test(s)) return null;
    return [Math.max(1, w), Math.max(1, h)];
  }
  const isIdent = (s) => /^[A-Za-z_][A-Za-z0-9_-]*$/.test(s);
  function parseEnd(s) {
    const p = parsePt(s);
    if (p) return { x: p[0], y: p[1] };
    const dot = s.lastIndexOf('.');
    if (dot > 0) {
      const id = s.slice(0, dot), side = s.slice(dot + 1);
      if (isIdent(id) && /^[nesw]$/.test(side)) return { id, side };
    }
    if (isIdent(s)) return { id: s, side: null };
    return null;
  }

  /** Parses drawing source. Unknown lines are kept in `raw` so a
   *  round trip through the editor never loses hand-written content. */
  function parse(src) {
    const model = { canvas: {}, items: [], raw: [] };
    let auto = 0;
    const seen = new Set();
    for (const rawLine of String(src || '').split('\n')) {
      const line = rawLine.trim();
      if (line === '') continue;
      if (line.startsWith('#')) { model.raw.push(line); continue; }
      const toks = tokenize(line);
      if (!toks.length || toks[0].t !== 'word') { model.raw.push(line); continue; }
      const kind = toks[0].v.toLowerCase();
      let rest = toks.slice(1);
      const attrs = {};
      for (const t of rest) if (t.t === 'kv') attrs[t.k] = t.v;
      if (kind === 'canvas') { model.canvas = attrs; continue; }
      let id = '';
      if (rest.length && rest[0].t === 'word' && isIdent(rest[0].v) &&
          !parsePt(rest[0].v) && !parseSize(rest[0].v) && rest[0].v !== '->') {
        id = rest[0].v;
        rest = rest.slice(1);
      }
      if (id === '' || seen.has(id)) {
        for (;;) {
          auto += 1;
          const cand = '_' + kind + auto;
          if (!seen.has(cand)) { id = cand; break; }
        }
      }
      const strTok = rest.find(t => t.t === 'str');
      const text = strTok ? strTok.v : '';
      const words = rest.filter(t => t.t === 'word').map(t => t.v);
      let item = null;
      if (isShapeKind(kind)) {
        let pos = null, size = null;
        for (const w of words) { if (!pos) pos = parsePt(w); }
        for (const w of words) { if (!size) size = parseSize(w); }
        pos = pos || [0, 0];
        const sym = symbol(kind);
        size = size || (sym ? sym.size.slice() : [120, 60]);
        item = { type: 'shape', kind, id, x: pos[0], y: pos[1], w: size[0], h: size[1], text, attrs };
      } else if (kind === 'arrow' || kind === 'line') {
        const a = words.indexOf('->');
        if (a <= 0 || a + 1 >= words.length) { model.raw.push(line); continue; }
        const from = parseEnd(words[a - 1]), to = parseEnd(words[a + 1]);
        if (!from || !to) { model.raw.push(line); continue; }
        const via = attrs.via ? attrs.via.split(';').map(parsePt).filter(Boolean) : [];
        delete attrs.via;
        item = { type: 'edge', kind, id, from, to, text, via, attrs };
      } else if (kind === 'pen') {
        const pts = words.map(parsePt).filter(Boolean);
        if (!pts.length) { model.raw.push(line); continue; }
        item = { type: 'pen', id, pts, attrs };
      } else {
        model.raw.push(line);
        continue;
      }
      seen.add(id);
      model.items.push(item);
    }
    return model;
  }

  /* ── serializer ─────────────────────────────────────────────── */
  function quote(s) {
    return '"' + String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"')
      .replace(/\n/g, '\\n').replace(/\t/g, '\\t') + '"';
  }
  function attrStr(attrs) {
    let s = '';
    for (const k of Object.keys(attrs)) {
      const v = attrs[k];
      if (v === undefined || v === null || v === '') continue;
      const vs = String(v);
      s += ' ' + k + '=' + (/[\s"]/.test(vs) ? quote(vs) : vs);
    }
    return s;
  }
  function endStr(e) {
    if (e.id !== undefined) return e.side ? e.id + '.' + e.side : e.id;
    return n(e.x) + ',' + n(e.y);
  }
  function serializeItem(it) {
    if (it.type === 'shape') {
      return it.kind + ' ' + it.id + ' ' + n(it.x) + ',' + n(it.y) + ' ' + n(it.w) + 'x' + n(it.h) +
        (it.text ? ' ' + quote(it.text) : '') + attrStr(it.attrs);
    }
    if (it.type === 'edge') {
      const attrs = Object.assign({}, it.attrs);
      if (it.via && it.via.length) attrs.via = it.via.map(p => n(p[0]) + ',' + n(p[1])).join(';');
      return it.kind + ' ' + it.id + ' ' + endStr(it.from) + ' -> ' + endStr(it.to) +
        (it.text ? ' ' + quote(it.text) : '') + attrStr(attrs);
    }
    if (it.type === 'pen') {
      return 'pen ' + it.id + ' ' + it.pts.map(p => n(p[0]) + ',' + n(p[1])).join(' ') + attrStr(it.attrs);
    }
    return '';
  }
  function serialize(model) {
    const lines = [];
    const canvas = attrStr(model.canvas || {});
    if (canvas) lines.push('canvas' + canvas);
    for (const r of model.raw || []) lines.push(r);
    for (const it of model.items) lines.push(serializeItem(it));
    return lines.join('\n') + (lines.length ? '\n' : '');
  }

  /* ── attribute helpers ──────────────────────────────────────── */
  function validColor(c) {
    if (typeof c !== 'string') return false;
    if (c.startsWith('#')) return /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(c);
    return c.length > 0 && c.length <= 24 && /^[A-Za-z]+$/.test(c);
  }
  const aColor = (a, k) => (validColor(a[k]) ? a[k] : null);
  const aNum = (a, k) => { const v = a[k] === undefined ? null : num(String(a[k])); return v; };
  const aFlag = (a, k) => a[k] === '1' || a[k] === 'true' || a[k] === 'yes';
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

  /* ── symbol library (symbols.rs) ───────────────────────────────
     The data comes from 39-drawing-symbols.js, the same file the Rust
     renderer embeds; parsing and drawing below mirror symbols.rs. */
  let SYMLIB = null;
  function symbolLib() {
    if (SYMLIB) return SYMLIB;
    const src = String(root.TengwarSymbolSource || '');
    const a = src.indexOf('@@BEGIN SYMBOLS@@'), b = src.indexOf('@@END SYMBOLS@@');
    const body = a >= 0 && b > a ? src.slice(a + 17, b) : '';
    const symbols = [], categories = [], index = new Map();
    for (const raw of body.split('\n')) {
      const line = raw.trim();
      if (!line || line.startsWith('//')) continue;
      if (line.startsWith('#category ')) {
        const t = tokenize(line.slice(10));
        if (t.length >= 2 && t[0].t === 'word' && t[1].t === 'str') categories.push([t[0].v, t[1].v]);
        continue;
      }
      if (line.startsWith('#')) continue;
      if (line.startsWith('@')) { const sy = symHead(line.slice(1)); if (sy) symbols.push(sy); continue; }
      const last = symbols[symbols.length - 1];
      if (last) { const pt = symPart(line); if (pt) last.parts.push(pt); }
    }
    symbols.forEach((sy, i) => { if (!index.has(sy.name)) index.set(sy.name, i); });
    SYMLIB = { symbols, categories, index };
    return SYMLIB;
  }
  function symbol(name) {
    const L = symbolLib();
    const i = L.index.get(name);
    return i === undefined ? null : L.symbols[i];
  }
  function isShapeKind(kind) { return SHAPE_KINDS.includes(kind) || !!symbol(kind); }
  function parseWH(v) {
    const i = String(v).indexOf('x');
    if (i < 0) return null;
    const w = num(v.slice(0, i)), h = num(v.slice(i + 1));
    return w !== null && h !== null && w > 0 && h > 0 ? [w, h] : null;
  }
  function symHead(head) {
    const t = tokenize(head);
    if (!t.length || t[0].t !== 'word') return null;
    const name = t[0].v.toLowerCase();
    const str = t.find((x) => x.t === 'str');
    const words = t.slice(1).filter((x) => x.t === 'word').map((x) => x.v);
    if (words.length < 2) return null;
    const vb = parseWH(words[1]);
    if (!vb) return null;
    const kv = (k) => { const x = t.find((y) => y.t === 'kv' && y.k === k); return x ? x.v : null; };
    let text = 'inside', area = null;
    const tv = kv('text');
    if (tv === 'below') text = 'below';
    else if (tv !== null && tv !== 'inside') {
      const p = tv.split(',').map((x) => num(x)).filter((x) => x !== null);
      if (p.length === 4) { text = 'area'; area = p; }
    }
    const size = kv('size') !== null ? parseWH(kv('size')) : null;
    return {
      name, label: str ? str.v : name, category: words[0], vw: vb[0], vh: vb[1], size: size || [vb[0], vb[1]],
      text, area, ellipse: kv('outline') === 'ellipse', lineStyle: kv('style') === 'line', fixed: kv('aspect') === 'fixed',
      tags: kv('tags') || '', parts: [],
    };
  }
  function symPart(line) {
    const t = tokenize(line);
    if (!t.length || t[0].t !== 'word' || [...t[0].v].length !== 1) return null;
    const paint = t[0].v;
    const words = t.slice(1).filter((x) => x.t === 'word').map((x) => x.v);
    const nums = (from, k) => {
      const v = [];
      for (const w of words.slice(from)) { const x = num(w); if (x === null) return null; v.push(x); }
      return v.length >= k ? v : null;
    };
    if (paint === 'T') {
      const v = nums(0, 3), st = t.find((x) => x.t === 'str');
      return v && st ? ['T', { p: 'text', v, s: st.v }] : null;
    }
    if (paint !== 'F' && paint !== 'S' && paint !== 'D') return null;
    const prim = words[0];
    let v;
    switch (prim) {
      case 'rect': v = nums(1, 4); return v ? [paint, { p: 'rect', v: [v[0], v[1], v[2], v[3], v.length > 4 ? v[4] : 0] }] : null;
      case 'ellipse': v = nums(1, 4); return v ? [paint, { p: 'ellipse', v }] : null;
      case 'circle': v = nums(1, 3); return v ? [paint, { p: 'ellipse', v: [v[0], v[1], v[2], v[2]] }] : null;
      case 'line': v = nums(1, 4); return v ? [paint, { p: 'line', v }] : null;
      case 'poly': case 'pline': {
        const pts = words.slice(1).map(parsePt).filter(Boolean);
        return pts.length >= (prim === 'poly' ? 3 : 2) ? [paint, { p: prim, pts }] : null;
      }
      case 'path': {
        const segs = parsePath(words.slice(1).join(' '));
        return segs.length ? [paint, { p: 'path', segs }] : null;
      }
      default: return null;
    }
  }
  const PATH_RE = /[MmLlHhVvCcSsQqTtAaZz]|[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g;
  function parsePath(d) {
    const out = [];
    for (const m of String(d).matchAll(PATH_RE)) {
      const tk = m[0];
      if (/^[A-Za-z]$/.test(tk)) out.push([tk, []]);
      else if (out.length) out[out.length - 1][1].push(parseFloat(tk));
    }
    return out;
  }
  function symbolPathD(segs, x, y, sx, sy) {
    let out = '';
    for (const [cmd, args] of segs) {
      const rel = cmd !== cmd.toUpperCase();
      const up = cmd.toUpperCase();
      const per = 'MLT'.includes(up) ? 2 : 'HV'.includes(up) ? 1 : up === 'C' ? 6 : 'SQ'.includes(up) ? 4 : up === 'A' ? 7 : 0;
      if (out) out += ' ';
      out += cmd;
      if (!per) continue;
      const ax = (v) => (rel ? v * sx : x + v * sx), ay = (v) => (rel ? v * sy : y + v * sy);
      out += args.map((v, i) => {
        const k = i % per;
        if (up === 'H') return n(ax(v));
        if (up === 'V') return n(ay(v));
        if (up === 'A') return n(k === 0 ? v * sx : k === 1 ? v * sy : k <= 4 ? v : k === 5 ? ax(v) : ay(v));
        return n(k % 2 === 0 ? ax(v) : ay(v));
      }).join(' ');
    }
    return out;
  }
  /** The symbol stretched into x, y, w, h (strokes keep their width). */
  function symbolSVG(sym, x, y, w, h, fill, stroke, sw, dash) {
    const sx = w / sym.vw, sy = h / sym.vh, k = Math.min(sx, sy);
    const px = (v) => x + v * sx, py = (v) => y + v * sy;
    const fillStyle = 'fill:' + fill + ';stroke:' + stroke + ';stroke-width:' + n(sw) + dash + ';stroke-linejoin:round';
    const lineStyle = 'fill:none;stroke:' + stroke + ';stroke-width:' + n(sw) + dash + ';stroke-linecap:round;stroke-linejoin:round';
    const darkStyle = 'fill:' + stroke + ';stroke:none';
    let out = '';
    for (const [paint, q] of sym.parts) {
      const st = paint === 'F' ? fillStyle : paint === 'S' ? lineStyle : darkStyle;
      const v = q.v;
      switch (q.p) {
        case 'rect': {
          const ww = v[2] * sx, hh = v[3] * sy;
          const rr = Math.max(0, Math.min(v[4] * k, ww / 2, hh / 2));
          out += '<rect x="' + n(px(v[0])) + '" y="' + n(py(v[1])) + '" width="' + n(ww) + '" height="' + n(hh) + '" rx="' + n(rr) + '" style="' + st + '"/>';
          break;
        }
        case 'ellipse':
          out += '<ellipse cx="' + n(px(v[0])) + '" cy="' + n(py(v[1])) + '" rx="' + n(v[2] * sx) + '" ry="' + n(v[3] * sy) + '" style="' + st + '"/>';
          break;
        case 'line':
          out += '<path d="M' + n(px(v[0])) + ',' + n(py(v[1])) + ' L' + n(px(v[2])) + ',' + n(py(v[3])) + '" style="' + st + '"/>';
          break;
        case 'poly':
          out += '<polygon points="' + q.pts.map((p) => n(px(p[0])) + ',' + n(py(p[1]))).join(' ') + '" style="' + st + '"/>';
          break;
        case 'pline':
          out += '<path d="M' + q.pts.map((p) => n(px(p[0])) + ',' + n(py(p[1]))).join(' L') + '" style="' + st + '"/>';
          break;
        case 'path':
          out += '<path d="' + symbolPathD(q.segs, x, y, sx, sy) + '" style="' + st + '"/>';
          break;
        case 'text': {
          const fs = v[2] * k;
          out += '<text x="' + n(px(v[0])) + '" y="' + n(py(v[1]) + fs * 0.35) + '" font-size="' + n(fs) +
            '" text-anchor="middle" style="fill:' + stroke + ';font-weight:600">' + esc(q.s) + '</text>';
          break;
        }
      }
    }
    return out;
  }
  function symbolTextArea(sym, x, y, w, h) {
    if (sym.text === 'below') return [x - 40, y + h + 6, w + 80, 0];
    if (sym.text === 'area') {
      const sx = w / sym.vw, sy = h / sym.vh, a = sym.area;
      return [x + a[0] * sx, y + a[1] * sy, a[2] * sx, a[3] * sy];
    }
    return [x + 6, y + 6, w - 12, h - 12];
  }
  /** Whether the text of a shape sits under it (actor, icon symbols). */
  function labelBelow(kind) {
    if (kind === 'actor') return true;
    const m = symbol(kind);
    return !!m && m.text === 'below';
  }

  /* ── geometry (drawing.rs) ──────────────────────────────────── */
  function shapePoly(s) {
    const { x, y, w, h } = s;
    const cx = x + w / 2, cy = y + h / 2;
    const sym = symbol(s.kind);
    if (sym && sym.ellipse) {
      const pts = [];
      for (let i = 0; i < 64; i++) {
        const a = i / 64 * TAU;
        pts.push([cx + w / 2 * Math.cos(a), cy + h / 2 * Math.sin(a)]);
      }
      return pts;
    }
    switch (s.kind) {
      case 'ellipse': case 'cloud': {
        const rx = s.kind === 'cloud' ? w / 2 * 0.94 : w / 2;
        const ry = s.kind === 'cloud' ? h / 2 * 0.88 : h / 2;
        const pts = [];
        for (let i = 0; i < 64; i++) {
          const a = i / 64 * TAU;
          pts.push([cx + rx * Math.cos(a), cy + ry * Math.sin(a)]);
        }
        return pts;
      }
      case 'diamond': return [[cx, y], [x + w, cy], [cx, y + h], [x, cy]];
      case 'triangle': return [[cx, y], [x + w, y + h], [x, y + h]];
      case 'hexagon': {
        const i = Math.min(w * 0.2, h / 2);
        return [[x + i, y], [x + w - i, y], [x + w, cy], [x + w - i, y + h], [x + i, y + h], [x, cy]];
      }
      case 'parallelogram': {
        const k = Math.min(w * 0.2, h);
        return [[x + k, y], [x + w, y], [x + w - k, y + h], [x, y + h]];
      }
      default: return [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
    }
  }
  const center = (s) => [s.x + s.w / 2, s.y + s.h / 2];
  const cross = (a, b) => a[0] * b[1] - a[1] * b[0];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1];
  const dist = (a, b) => Math.sqrt((a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2);
  function rayHit(poly, c, t) {
    const d = [t[0] - c[0], t[1] - c[1]];
    if (Math.abs(d[0]) < 1e-9 && Math.abs(d[1]) < 1e-9) return c;
    let best = null;
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i], b = poly[(i + 1) % poly.length];
      const e = [b[0] - a[0], b[1] - a[1]];
      const denom = cross(d, e);
      if (Math.abs(denom) < 1e-12) continue;
      const ac = [a[0] - c[0], a[1] - c[1]];
      const u = cross(ac, e) / denom;
      const v = cross(ac, d) / denom;
      if (u >= 0 && v >= -1e-9 && v <= 1 + 1e-9 && (best === null || u < best)) best = u;
    }
    return best === null ? c : [c[0] + d[0] * best, c[1] + d[1] * best];
  }
  function sideVec(side) {
    return side === 'n' ? [0, -1] : side === 'e' ? [1, 0] : side === 's' ? [0, 1] : [-1, 0];
  }
  function port(s, side) {
    const c = center(s), v = sideVec(side), far = s.w + s.h + 10;
    return rayHit(shapePoly(s), c, [c[0] + v[0] * far, c[1] + v[1] * far]);
  }
  function autoSide(from, toward) {
    const dx = toward[0] - from[0], dy = toward[1] - from[1];
    if (Math.abs(dx) >= Math.abs(dy)) return dx >= 0 ? 'e' : 'w';
    return dy >= 0 ? 's' : 'n';
  }
  function simplify(pts) {
    const out = [];
    for (const p of pts) {
      const l = out[out.length - 1];
      if (l && Math.abs(l[0] - p[0]) < 0.01 && Math.abs(l[1] - p[1]) < 0.01) continue;
      out.push(p);
    }
    let i = 1;
    while (i + 1 < out.length) {
      const a = out[i - 1], b = out[i], c = out[i + 1];
      if (Math.abs(cross([b[0] - a[0], b[1] - a[1]], [c[0] - b[0], c[1] - b[1]])) < 1e-6) out.splice(i, 1);
      else i++;
    }
    return out;
  }
  function ortho(p1, d1, p2, d2) {
    const s = ORTHO_STUB;
    const horiz = (d) => d[0] !== 0;
    if (horiz(d1) !== horiz(d2)) {
      const corner = horiz(d1) ? [p2[0], p1[1]] : [p1[0], p2[1]];
      if (dot([corner[0] - p1[0], corner[1] - p1[1]], d1) >= s &&
          dot([corner[0] - p2[0], corner[1] - p2[1]], d2) >= s) {
        return simplify([p1, corner, p2]);
      }
    }
    if (horiz(d1) === horiz(d2) && dot(d1, d2) < 0) {
      if (horiz(d1)) {
        const mx = (p1[0] + p2[0]) / 2;
        if ((mx - p1[0]) * d1[0] >= s && (mx - p2[0]) * d2[0] >= s) {
          return simplify([p1, [mx, p1[1]], [mx, p2[1]], p2]);
        }
      } else {
        const my = (p1[1] + p2[1]) / 2;
        if ((my - p1[1]) * d1[1] >= s && (my - p2[1]) * d2[1] >= s) {
          return simplify([p1, [p1[0], my], [p2[0], my], p2]);
        }
      }
    }
    if (horiz(d1) === horiz(d2) && dot(d1, d2) > 0) {
      if (horiz(d1)) {
        const ex = d1[0] > 0 ? Math.max(p1[0], p2[0]) + s : Math.min(p1[0], p2[0]) - s;
        return simplify([p1, [ex, p1[1]], [ex, p2[1]], p2]);
      }
      const ey = d1[1] > 0 ? Math.max(p1[1], p2[1]) + s : Math.min(p1[1], p2[1]) - s;
      return simplify([p1, [p1[0], ey], [p2[0], ey], p2]);
    }
    const a = [p1[0] + d1[0] * s, p1[1] + d1[1] * s];
    const b = [p2[0] + d2[0] * s, p2[1] + d2[1] * s];
    let pts;
    if (horiz(d1)) {
      if (horiz(d2)) { const my = (a[1] + b[1]) / 2; pts = [p1, a, [a[0], my], [b[0], my], b, p2]; }
      else pts = [p1, a, [a[0], b[1]], b, p2];
    } else if (!horiz(d2)) {
      const mx = (a[0] + b[0]) / 2; pts = [p1, a, [mx, a[1]], [mx, b[1]], b, p2];
    } else {
      pts = [p1, a, [b[0], a[1]], b, p2];
    }
    return simplify(pts);
  }
  function unit(a, b) {
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const l = Math.sqrt(dx * dx + dy * dy);
    return l < 1e-9 ? [0, 0] : [dx / l, dy / l];
  }
  const shift = (p, d, k) => [p[0] + d[0] * k, p[1] + d[1] * k];
  function cubic(p0, c1, c2, p1, t) {
    const u = 1 - t;
    const a = u * u * u, b = 3 * u * u * t, c = 3 * u * t * t, d = t * t * t;
    return [a * p0[0] + b * c1[0] + c * c2[0] + d * p1[0], a * p0[1] + b * c1[1] + c * c2[1] + d * p1[1]];
  }
  const headSize = (sw) => 9 + sw * 1.5;

  function simplifyDupes(pts) {
    const out = [];
    for (const p of pts) {
      const l = out[out.length - 1];
      if (!l || Math.abs(l[0] - p[0]) > 0.01 || Math.abs(l[1] - p[1]) > 0.01) out.push(p);
    }
    if (out.length === 1) out.push(out[0]);
    return out;
  }
  function finishPolyline(pts, radius, si, ei) {
    const k = pts.length;
    const startTip = [pts[0], pts[Math.min(1, k - 1)]];
    const endTip = [pts[k - 1], pts[Math.max(0, k - 2)]];
    const p = pts.slice();
    if (k >= 2) {
      p[0] = shift(pts[0], unit(pts[0], pts[1]), Math.min(si, dist(pts[0], pts[1]) * 0.9));
      p[k - 1] = shift(pts[k - 1], unit(pts[k - 1], pts[k - 2]), Math.min(ei, dist(pts[k - 1], pts[k - 2]) * 0.9));
    }
    let d = 'M' + n(p[0][0]) + ',' + n(p[0][1]);
    for (let i = 1; i < k; i++) {
      if (radius > 0 && i + 1 < k) {
        const a = p[i - 1], b = p[i], c = p[i + 1];
        const r = Math.min(radius, dist(a, b) / 2, dist(b, c) / 2);
        const q1 = shift(b, unit(b, a), r), q2 = shift(b, unit(b, c), r);
        d += ' L' + n(q1[0]) + ',' + n(q1[1]) + ' Q' + n(b[0]) + ',' + n(b[1]) + ' ' + n(q2[0]) + ',' + n(q2[1]);
      } else {
        d += ' L' + n(p[i][0]) + ',' + n(p[i][1]);
      }
    }
    return { line: pts, d, startTip, endTip };
  }

  /** Geometry of a connector. `shapes` maps id → shape. */
  function edgeGeom(e, shapes, si, ei) {
    const route = e.attrs.route || 'straight';
    const via = e.via || [];
    const shapeOf = (end) => (end.id !== undefined ? shapes.get(end.id) : null);
    const reference = (end) => {
      if (end.id === undefined) return [end.x, end.y];
      const s = shapes.get(end.id);
      if (!s) return null;
      return end.side ? port(s, end.side) : center(s);
    };
    const rf = reference(e.from), rt = reference(e.to);
    if (!rf || !rt) return null;
    const aimStart = via.length ? via[0] : rt;
    const aimEnd = via.length ? via[via.length - 1] : rf;
    const a = shapeOf(e.from), b = shapeOf(e.to);
    if (a && b && a.id === b.id && !via.length) {
      const x = a.x, cy = a.y + a.h / 2, w = a.w, h = a.h;
      return finishPolyline([[x + w, cy - h / 4], [x + w + 30, cy - h / 4], [x + w + 30, cy + h / 4], [x + w, cy + h / 4]], 8, si, ei);
    }
    const resolve = (end, aim) => {
      const s = shapeOf(end);
      if (s && end.side) return [port(s, end.side), end.side];
      if (s) {
        const c = center(s);
        const side = autoSide(c, aim);
        return route === 'orthogonal' ? [port(s, side), side] : [rayHit(shapePoly(s), c, aim), side];
      }
      const p = [end.x, end.y];
      return [p, autoSide(p, aim)];
    };
    const [p1, s1] = resolve(e.from, aimStart);
    const [p2, s2] = resolve(e.to, aimEnd);
    if (route === 'orthogonal') return finishPolyline(ortho(p1, sideVec(s1), p2, sideVec(s2)), 8, si, ei);
    if (route === 'curved') {
      const segs = [];
      if (!via.length) {
        const k = clamp(dist(p1, p2) * 0.4, 20, 160);
        segs.push([p1, shift(p1, sideVec(s1), k), shift(p2, sideVec(s2), k), p2]);
      } else {
        const pts = [p1].concat(via, [p2]);
        const m = pts.length;
        for (let i = 0; i < m - 1; i++) {
          const p0 = pts[i === 0 ? 0 : i - 1], aa = pts[i], bb = pts[i + 1], p3 = pts[Math.min(i + 2, m - 1)];
          segs.push([aa, [aa[0] + (bb[0] - p0[0]) / 6, aa[1] + (bb[1] - p0[1]) / 6],
            [bb[0] - (p3[0] - aa[0]) / 6, bb[1] - (p3[1] - aa[1]) / 6], bb]);
        }
      }
      const line = [];
      segs.forEach((s, k) => {
        for (let i = 0; i <= 16; i++) {
          if (k > 0 && i === 0) continue;
          line.push(cubic(s[0], s[1], s[2], s[3], i / 16));
        }
      });
      const first = segs[0], last = segs[segs.length - 1];
      const t0 = dist(first[0], first[1]) > 1e-6 ? first[1] : first[2];
      const t1 = dist(last[3], last[2]) > 1e-6 ? last[2] : last[1];
      const segs2 = segs.map(s => s.slice());
      segs2[0][0] = shift(first[0], unit(first[0], t0), si);
      segs2[segs2.length - 1][3] = shift(last[3], unit(last[3], t1), ei);
      let d = 'M' + n(segs2[0][0][0]) + ',' + n(segs2[0][0][1]);
      for (const s of segs2) {
        d += ' C' + n(s[1][0]) + ',' + n(s[1][1]) + ' ' + n(s[2][0]) + ',' + n(s[2][1]) + ' ' + n(s[3][0]) + ',' + n(s[3][1]);
      }
      return { line, d, startTip: [first[0], t0], endTip: [last[3], t1] };
    }
    return finishPolyline(simplifyDupes([p1].concat(via, [p2])), 0, si, ei);
  }

  /* ── end markers (common.rs: end_marker) ────────────────────── */
  function endMarker(tip, from, kind, size, fill, stroke) {
    const dx = tip[0] - from[0], dy = tip[1] - from[1];
    const len = Math.sqrt(dx * dx + dy * dy);
    if (len < 1e-9 || !kind || kind === 'none') return ['', 0];
    const ux = dx / len, uy = dy / len, px = -uy, py = ux;
    const l = size, w = size * 0.5;
    const pt = (along, side) => [tip[0] - ux * along + px * side, tip[1] - uy * along + py * side];
    const poly = (pts, f) => '<polygon points="' + pts.map(p => n(p[0]) + ',' + n(p[1])).join(' ') +
      '" style="fill:' + f + ';stroke:' + stroke + ';stroke-width:1.2;stroke-linejoin:round"/>';
    switch (kind) {
      case 'arrow': return [poly([tip, pt(l, w), pt(l * 0.8, 0), pt(l, -w)], stroke), l * 0.8];
      case 'triangle': return [poly([tip, pt(l * 1.1, w * 1.1), pt(l * 1.1, -w * 1.1)], fill), l * 1.1];
      case 'open': {
        const a = pt(l, w), b = pt(l, -w);
        return ['<polyline points="' + n(a[0]) + ',' + n(a[1]) + ' ' + n(tip[0]) + ',' + n(tip[1]) + ' ' + n(b[0]) + ',' + n(b[1]) +
          '" style="fill:none;stroke:' + stroke + ';stroke-width:1.5;stroke-linejoin:round;stroke-linecap:round"/>', 0];
      }
      case 'diamond': case 'odiamond': {
        const f = kind === 'diamond' ? stroke : fill;
        return [poly([tip, pt(l * 0.9, w * 0.9), pt(l * 1.8, 0), pt(l * 0.9, -w * 0.9)], f), l * 1.8];
      }
      case 'circle': case 'ocircle': {
        const r = size * 0.38, c = pt(r, 0), f = kind === 'circle' ? stroke : fill;
        return ['<circle cx="' + n(c[0]) + '" cy="' + n(c[1]) + '" r="' + n(r) + '" style="fill:' + f + ';stroke:' + stroke + ';stroke-width:1.2"/>', r * 2];
      }
      case 'cross': {
        const c = pt(size * 0.5, 0), r = size * 0.4;
        return ['<path d="M' + n(c[0] - r) + ',' + n(c[1] - r) + ' L' + n(c[0] + r) + ',' + n(c[1] + r) +
          ' M' + n(c[0] - r) + ',' + n(c[1] + r) + ' L' + n(c[0] + r) + ',' + n(c[1] - r) +
          '" style="fill:none;stroke:' + stroke + ';stroke-width:1.8;stroke-linecap:round"/>', 0];
      }
      default: return ['', 0];
    }
  }

  function polylineMid(pts) {
    if (!pts.length) return [0, 0];
    if (pts.length === 1) return pts[0];
    let total = 0;
    for (let i = 1; i < pts.length; i++) total += dist(pts[i - 1], pts[i]);
    let acc = 0;
    for (let i = 1; i < pts.length; i++) {
      const l = dist(pts[i - 1], pts[i]);
      if (acc + l >= total / 2 && l > 1e-9) {
        const t = (total / 2 - acc) / l;
        return [pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * t, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * t];
      }
      acc += l;
    }
    return pts[pts.length - 1];
  }

  /* ── text ───────────────────────────────────────────────────── */
  function textArea(s) {
    const { x, y, w, h } = s;
    const sym = symbol(s.kind);
    if (sym) return symbolTextArea(sym, x, y, w, h);
    switch (s.kind) {
      case 'ellipse': case 'cloud': return [x + w * 0.15, y + h * 0.15, w * 0.7, h * 0.7];
      case 'diamond': return [x + w * 0.22, y + h * 0.22, w * 0.56, h * 0.56];
      case 'triangle': return [x + w * 0.25, y + h * 0.4, w * 0.5, h * 0.55];
      case 'hexagon': { const i = Math.min(w * 0.2, h / 2); return [x + i, y + 4, w - 2 * i, h - 8]; }
      case 'parallelogram': { const k = Math.min(w * 0.2, h); return [x + k / 2 + 4, y + 4, w - k - 8, h - 8]; }
      case 'cylinder': { const ry = Math.min(h / 4, 12); return [x + 6, y + ry * 2 + 2, w - 12, h - ry * 2 - 8]; }
      case 'document': { const a = Math.min(h * 0.1, 10); return [x + 6, y + 6, w - 12, h - 12 - a]; }
      case 'actor': return [x - 40, y + h + 6, w + 80, 0];
      default: return [x + 6, y + 6, w - 12, h - 12];
    }
  }
  function textSVG(text, area, o, actor) {
    if (!text) return ['', [area[0], area[1], area[0], area[1]]];
    const lines = wrap(text, o.size, Math.max(area[2], 10), o.bold);
    const lh = o.size * 1.25;
    const block = lines.length * lh;
    const by = actor ? area[1] : o.valign === 'top' ? area[1] :
      o.valign === 'bottom' ? area[1] + area[3] - block : area[1] + (area[3] - block) / 2;
    const ax = o.align === 'left' ? area[0] : o.align === 'right' ? area[0] + area[2] : area[0] + area[2] / 2;
    const anchor = o.align === 'left' ? 'start' : o.align === 'right' ? 'end' : 'middle';
    let style = 'fill:' + o.color;
    if (o.bold) style += ';font-weight:600';
    if (o.italic) style += ';font-style:italic';
    let out = '';
    let maxw = 0;
    lines.forEach((l, i) => {
      const y = by + i * lh + lh / 2 + o.size * 0.35;
      maxw = Math.max(maxw, tw(l, o.size, o.bold));
      out += '<text x="' + n(ax) + '" y="' + n(y) + '" font-size="' + n(o.size) + '" text-anchor="' + anchor +
        '" style="' + style + '">' + esc(l) + '</text>';
    });
    const x0 = anchor === 'start' ? ax : anchor === 'end' ? ax - maxw : ax - maxw / 2;
    return [out, [x0, by, x0 + maxw, by + block]];
  }

  /* ── renderer ───────────────────────────────────────────────── */
  function dashCss(a, sw) {
    const d = a.dash;
    if (d === 'dashed' || d === '1' || d === 'true') return ';stroke-dasharray:' + n(sw * 4) + ',' + n(sw * 3);
    if (d === 'dotted') return ';stroke-dasharray:' + n(sw * 0.1) + ',' + n(sw * 2.4) + ';stroke-linecap:round';
    return '';
  }
  function shapeDefaults(kind) {
    const sym = symbol(kind);
    if (sym && sym.lineStyle) return [DEF_BG, DEF_TEXT];
    if (kind === 'note') return [NOTE_FILL, NOTE_STROKE];
    if (kind === 'text') return ['none', 'none'];
    if (kind === 'actor') return [DEF_FILL, DEF_TEXT];
    return [DEF_FILL, DEF_STROKE];
  }
  const ptsAttr = (p) => p.map(q => n(q[0]) + ',' + n(q[1])).join(' ');
  function Extent() { this.x0 = Infinity; this.y0 = Infinity; this.x1 = -Infinity; this.y1 = -Infinity; }
  Extent.prototype.add = function (x, y) {
    this.x0 = Math.min(this.x0, x); this.y0 = Math.min(this.y0, y);
    this.x1 = Math.max(this.x1, x); this.y1 = Math.max(this.y1, y);
  };
  Extent.prototype.addBox = function (b) {
    if (b[2] > b[0] || b[3] > b[1]) { this.add(b[0], b[1]); this.add(b[2], b[3]); }
  };

  const CLOUD = [[0.25, 0.25], [0.05, 0.25], [0, 0.5], [0.16, 0.55], [0, 0.6], [0.04, 0.9], [0.31, 0.8],
    [0.4, 1], [0.7, 1], [0.8, 0.8], [1, 0.8], [1, 0.6], [0.875, 0.5], [1, 0.3], [0.8, 0.1], [0.625, 0.2],
    [0.5, 0.05], [0.3, 0.05], [0.25, 0.25]];

  function shapeSVG(s, ext) {
    const [df, ds] = shapeDefaults(s.kind);
    const a = s.attrs;
    const fill = aColor(a, 'fill') || df;
    const stroke = aColor(a, 'stroke') || ds;
    const swv = aNum(a, 'sw');
    const sw = clamp(swv === null ? 1.5 : swv, 0, 40);
    const style = 'fill:' + fill + ';stroke:' + stroke + ';stroke-width:' + n(sw) + dashCss(a, sw);
    const lineStyle = 'fill:none;stroke:' + stroke + ';stroke-width:' + n(sw) + dashCss(a, sw) + ';stroke-linecap:round;stroke-linejoin:round';
    const { x, y, w, h } = s;
    const cx = x + w / 2, cy = y + h / 2;
    let out = '';
    switch (s.kind) {
      case 'rect': case 'text': {
        const rv = aNum(a, 'radius');
        const r = clamp(rv === null ? 0 : rv, 0, Math.min(w, h) / 2);
        out += '<rect x="' + n(x) + '" y="' + n(y) + '" width="' + n(w) + '" height="' + n(h) + '" rx="' + n(r) + '" style="' + style + '"/>';
        break;
      }
      case 'ellipse':
        out += '<ellipse cx="' + n(cx) + '" cy="' + n(cy) + '" rx="' + n(w / 2) + '" ry="' + n(h / 2) + '" style="' + style + '"/>';
        break;
      case 'diamond': case 'triangle': case 'hexagon': case 'parallelogram':
        out += '<polygon points="' + ptsAttr(shapePoly(s)) + '" style="' + style + '"/>';
        break;
      case 'cylinder': {
        const ry = Math.min(h / 4, 12);
        const x0 = n(x), x1 = n(x + w), t = n(y + ry), b = n(y + h - ry), rx = n(w / 2), ryS = n(ry);
        out += '<path d="M' + x0 + ',' + t + ' A' + rx + ',' + ryS + ' 0 0 0 ' + x1 + ',' + t + ' L' + x1 + ',' + b +
          ' A' + rx + ',' + ryS + ' 0 0 1 ' + x0 + ',' + b + ' Z" style="' + style + '"/><ellipse cx="' + n(cx) + '" cy="' + t +
          '" rx="' + rx + '" ry="' + ryS + '" style="' + style + '"/>';
        break;
      }
      case 'document': {
        const k = Math.min(h * 0.1, 10);
        out += '<path d="M' + n(x) + ',' + n(y) + ' L' + n(x + w) + ',' + n(y) + ' L' + n(x + w) + ',' + n(y + h - k) +
          ' C' + n(x + w * 0.75) + ',' + n(y + h - k * 3) + ' ' + n(x + w * 0.25) + ',' + n(y + h + k) + ' ' + n(x) + ',' + n(y + h - k) +
          ' Z" style="' + style + '"/>';
        break;
      }
      case 'note': {
        const f = Math.min(16, w * 0.25, h * 0.25);
        out += '<path d="M' + n(x) + ',' + n(y) + ' L' + n(x + w - f) + ',' + n(y) + ' L' + n(x + w) + ',' + n(y + f) +
          ' L' + n(x + w) + ',' + n(y + h) + ' L' + n(x) + ',' + n(y + h) + ' Z" style="' + style + '"/><path d="M' +
          n(x + w - f) + ',' + n(y) + ' L' + n(x + w - f) + ',' + n(y + f) + ' L' + n(x + w) + ',' + n(y + f) + '" style="' + lineStyle + '"/>';
        break;
      }
      case 'cloud': {
        const p = (i) => [x + CLOUD[i][0] * w, y + CLOUD[i][1] * h];
        let d = 'M' + n(p(0)[0]) + ',' + n(p(0)[1]);
        for (let k = 0; k < 6; k++) {
          const i = 1 + k * 3;
          d += ' C' + n(p(i)[0]) + ',' + n(p(i)[1]) + ' ' + n(p(i + 1)[0]) + ',' + n(p(i + 1)[1]) + ' ' + n(p(i + 2)[0]) + ',' + n(p(i + 2)[1]);
        }
        out += '<path d="' + d + ' Z" style="' + style + '"/>';
        break;
      }
      case 'actor': {
        const r = Math.min(w * 0.25, h * 0.12);
        out += '<circle cx="' + n(cx) + '" cy="' + n(y + r) + '" r="' + n(r) + '" style="' + style + '"/>';
        const c = n(cx), aY = n(y + 2 * r), bY = n(y + h * 0.65), l = n(x), rr = n(x + w), arm = n(y + h * 0.35), ft = n(y + h);
        out += '<path d="M' + c + ',' + aY + ' L' + c + ',' + bY + ' M' + l + ',' + arm + ' L' + rr + ',' + arm +
          ' M' + c + ',' + bY + ' L' + l + ',' + ft + ' M' + c + ',' + bY + ' L' + rr + ',' + ft + '" style="' + lineStyle + '"/>';
        break;
      }
      default: {
        const sym = symbol(s.kind);
        if (sym) out += symbolSVG(sym, x, y, w, h, fill, stroke, sw, dashCss(a, sw));
      }
    }
    ext.add(x, y);
    ext.add(x + w, y + h);
    const sv = aNum(a, 'size');
    const o = {
      size: clamp(sv === null ? 14 : sv, 4, 200),
      color: aColor(a, 'color') || DEF_TEXT,
      bold: aFlag(a, 'bold'),
      italic: aFlag(a, 'italic'),
      align: a.align || 'center',
      valign: a.valign || 'middle',
    };
    const below = labelBelow(s.kind);
    const [t, tb] = textSVG(s.text, textArea(s), o, below);
    if (below) ext.addBox(tb);
    return out + t;
  }

  function edgeSVG(e, shapes, bg, ext, editor) {
    const a = e.attrs;
    const stroke = aColor(a, 'stroke') || DEF_EDGE;
    const swv = aNum(a, 'sw');
    const sw = clamp(swv === null ? 1.5 : swv, 0.2, 40);
    const head = (k, def) => (HEADS.includes(a[k]) ? a[k] : def);
    const sh = head('start', 'none');
    const eh = head('end', e.kind === 'arrow' ? 'arrow' : 'none');
    const size = headSize(sw);
    const probe = edgeGeom(e, shapes, 0, 0);
    if (!probe) return '';
    const [sm, si] = endMarker(probe.startTip[0], probe.startTip[1], sh, size, bg, stroke);
    const [em, ei] = endMarker(probe.endTip[0], probe.endTip[1], eh, size, bg, stroke);
    const g = edgeGeom(e, shapes, si, ei);
    if (!g) return '';
    let out = '';
    if (editor) out += '<path class="de-hit" d="' + probe.d + '"/>';
    out += '<path d="' + g.d + '" style="fill:none;stroke:' + stroke + ';stroke-width:' + n(sw) + dashCss(a, sw) +
      ';stroke-linejoin:round;stroke-linecap:round"/>';
    out += sm + em;
    for (const p of probe.line) {
      ext.add(p[0] - size / 2, p[1] - size / 2);
      ext.add(p[0] + size / 2, p[1] + size / 2);
    }
    if (e.text) {
      const fv = aNum(a, 'size');
      const fs = clamp(fv === null ? 12 : fv, 4, 200);
      const color = aColor(a, 'color') || DEF_TEXT;
      const bold = aFlag(a, 'bold');
      const lines = wrap(e.text, fs, 240, bold);
      const lh = fs * 1.25;
      let lw = 0;
      for (const l of lines) lw = Math.max(lw, tw(l, fs, bold));
      lw += 8;
      const bh = lines.length * lh + 4;
      const [mx, my] = polylineMid(probe.line);
      out += '<rect x="' + n(mx - lw / 2) + '" y="' + n(my - bh / 2) + '" width="' + n(lw) + '" height="' + n(bh) +
        '" rx="3" style="fill:' + bg + ';fill-opacity:0.9;stroke:none"/>';
      const o = { size: fs, color, bold, italic: aFlag(a, 'italic'), align: 'center', valign: 'middle' };
      out += textSVG(e.text, [mx - 120, my - bh / 2 + 2, 240, bh - 4], o, false)[0];
      ext.add(mx - lw / 2, my - bh / 2);
      ext.add(mx + lw / 2, my + bh / 2);
    }
    return out;
  }

  function penPath(pts) {
    let d = 'M' + n(pts[0][0]) + ',' + n(pts[0][1]);
    if (pts.length === 1) d += ' L' + n(pts[0][0]) + ',' + n(pts[0][1]);
    else if (pts.length === 2) d += ' L' + n(pts[1][0]) + ',' + n(pts[1][1]);
    else {
      for (let i = 1; i < pts.length - 1; i++) {
        const m = [(pts[i][0] + pts[i + 1][0]) / 2, (pts[i][1] + pts[i + 1][1]) / 2];
        d += ' Q' + n(pts[i][0]) + ',' + n(pts[i][1]) + ' ' + n(m[0]) + ',' + n(m[1]);
      }
      const l = pts[pts.length - 1];
      d += ' L' + n(l[0]) + ',' + n(l[1]);
    }
    return d;
  }
  function penSVG(p, ext, editor) {
    const stroke = aColor(p.attrs, 'stroke') || DEF_EDGE;
    const swv = aNum(p.attrs, 'sw');
    const sw = clamp(swv === null ? 2 : swv, 0.2, 60);
    const d = penPath(p.pts);
    for (const q of p.pts) { ext.add(q[0] - sw, q[1] - sw); ext.add(q[0] + sw, q[1] + sw); }
    return (editor ? '<path class="de-hit" d="' + d + '"/>' : '') +
      '<path d="' + d + '" style="fill:none;stroke:' + stroke + ';stroke-width:' + n(sw) + dashCss(p.attrs, sw) +
      ';stroke-linecap:round;stroke-linejoin:round"/>';
  }

  function shapeMap(model) {
    const m = new Map();
    for (const it of model.items) if (it.type === 'shape') m.set(it.id, it);
    return m;
  }

  /** Inner markup (one <g data-id> per element) and the content extent. */
  function itemSVG(it, shapes, bg, ext, editor) {
    let inner;
    if (it.type === 'shape') inner = shapeSVG(it, ext);
    else if (it.type === 'edge') inner = edgeSVG(it, shapes, bg, ext, editor);
    else inner = penSVG(it, ext, editor);
    if (!inner) return '';
    if (editor && it.type === 'shape') {
      inner = '<rect class="de-hitbox" x="' + n(it.x) + '" y="' + n(it.y) + '" width="' + n(it.w) + '" height="' + n(it.h) + '"/>' + inner;
    }
    const ov = aNum(it.attrs, 'opacity');
    const op = ov !== null && ov < 1 ? ' style="opacity:' + n(clamp(ov, 0, 1)) + '"' : '';
    const extra = editor ? ' data-type="' + it.type + '"' : '';
    return '<g data-id="' + esc(it.id) + '"' + extra + op + '>' + inner + '</g>';
  }

  function renderItems(model, opts) {
    const editor = !!(opts && opts.editor);
    const bg = aColor(model.canvas || {}, 'bg') || DEF_BG;
    const shapes = shapeMap(model);
    const ext = new Extent();
    let body = '';
    for (const it of model.items) body += itemSVG(it, shapes, bg, ext, editor);
    return { body, ext };
  }

  /** One item rendered against the shapes of `model` (editor previews). */
  function renderOne(model, it) {
    const bg = aColor(model.canvas || {}, 'bg') || DEF_BG;
    return itemSVG(it, shapeMap(model), bg, new Extent(), false);
  }

  function renderSVG(model) {
    const bg = aColor(model.canvas || {}, 'bg') || DEF_BG;
    const { body, ext } = renderItems(model);
    if (!body || !isFinite(ext.x0)) {
      return '<svg xmlns="http://www.w3.org/2000/svg" width="260" height="70" viewBox="0 0 260 70" class="drawing-svg drawing-empty" style="font-family:Inter,system-ui,sans-serif;background:' + bg +
        '"><rect x="1" y="1" width="258" height="68" rx="8" style="fill:none;stroke:var(--d-muted, #6e7a89);stroke-dasharray:5,4"/><text x="130" y="40" font-size="13" text-anchor="middle" style="fill:var(--d-muted, #6e7a89)">Empty drawing — double-click to edit</text></svg>';
    }
    const x0 = ext.x0 - PAD, y0 = ext.y0 - PAD, w = ext.x1 - ext.x0 + PAD * 2, h = ext.y1 - ext.y0 + PAD * 2;
    return '<svg xmlns="http://www.w3.org/2000/svg" width="' + n(w) + '" height="' + n(h) + '" viewBox="' + n(x0) + ' ' + n(y0) + ' ' + n(w) + ' ' + n(h) +
      '" class="drawing-svg" style="font-family:Inter,system-ui,sans-serif;background:' + bg + '">' + body + '</svg>';
  }

  /** Bounding box of one item (for selection / hit testing). */
  function itemBox(it, model) {
    if (it.type === 'shape') {
      if (labelBelow(it.kind) && it.text) {
        const ext = new Extent();
        shapeSVG(it, ext);
        return [ext.x0, ext.y0, ext.x1, ext.y1];
      }
      return [it.x, it.y, it.x + it.w, it.y + it.h];
    }
    const ext = new Extent();
    if (it.type === 'edge') {
      const g = edgeGeom(it, shapeMap(model), 0, 0);
      if (!g) return null;
      for (const p of g.line) ext.add(p[0], p[1]);
    } else {
      for (const p of it.pts) ext.add(p[0], p[1]);
    }
    return isFinite(ext.x0) ? [ext.x0, ext.y0, ext.x1, ext.y1] : null;
  }

  root.TengwarDrawing = {
    SHAPE_KINDS, HEADS, PAD, DEF_BG,
    n, wrap, textWidth, tokenize, parse, serialize, serializeItem, validColor,
    shapePoly, port, center, rayHit, autoSide, edgeGeom, polylineMid, penPath,
    renderItems, renderOne, renderSVG, itemBox, shapeMap, isIdent, textArea, textWidthBold: tw,
    symbol, isShapeKind, symbols: () => symbolLib().symbols, symbolCategories: () => symbolLib().categories,
  };
})(typeof window !== 'undefined' ? window : globalThis);

/* ═══ END CORE ═══ */


/* ═══════════════════════════════════════════════════════════════
   PART 2 — EDITOR UI
   ═══════════════════════════════════════════════════════════════ */

const TD = window.TengwarDrawing;

const DE_ICON = (p) => `<svg viewBox="0 0 24 24">${p}</svg>`;
const DE_TOOLS = [
  { id: 'select', label: 'Select', key: 'V', icon: '<path d="M5 3l13 8-6 1.5L9 19z"/>' },
  { id: 'hand', label: 'Pan (or hold Space)', key: 'H', icon: '<path d="M8 13V5.5a1.5 1.5 0 0 1 3 0V12m0-7v-.5a1.5 1.5 0 0 1 3 0V12m0-6.5a1.5 1.5 0 0 1 3 0V13m0-4.5a1.5 1.5 0 0 1 3 0V15a6 6 0 0 1-6 6h-1.5a6 6 0 0 1-5-2.7L4.4 15a1.5 1.5 0 0 1 2.4-1.8L8 15"/>' },
  { sep: true },
  { id: 'rect', label: 'Rectangle', key: 'R', kind: 'rect', icon: '<rect x="3" y="6" width="18" height="12"/>' },
  { id: 'rounded', label: 'Rounded rectangle', key: 'U', kind: 'rect', attrs: { radius: '12' }, icon: '<rect x="3" y="6" width="18" height="12" rx="4"/>' },
  { id: 'ellipse', label: 'Ellipse', key: 'E', kind: 'ellipse', icon: '<ellipse cx="12" cy="12" rx="9" ry="6.5"/>' },
  { id: 'diamond', label: 'Diamond', key: 'D', kind: 'diamond', icon: '<path d="M12 3l9 9-9 9-9-9z"/>' },
  { id: 'triangle', label: 'Triangle', kind: 'triangle', icon: '<path d="M12 4l9 16H3z"/>' },
  { id: 'hexagon', label: 'Hexagon', kind: 'hexagon', icon: '<path d="M7 5h10l4 7-4 7H7l-4-7z"/>' },
  { id: 'parallelogram', label: 'Parallelogram', kind: 'parallelogram', icon: '<path d="M7 6h14l-4 12H3z"/>' },
  { id: 'cylinder', label: 'Database', kind: 'cylinder', icon: '<ellipse cx="12" cy="6" rx="7" ry="2.5"/><path d="M5 6v12c0 1.4 3.1 2.5 7 2.5s7-1.1 7-2.5V6"/>' },
  { id: 'document', label: 'Document', kind: 'document', icon: '<path d="M4 4h16v13c-4-3-8 3-16 0z"/>' },
  { id: 'note', label: 'Note', key: 'N', kind: 'note', icon: '<path d="M4 4h12l4 4v12H4z"/><path d="M16 4v4h4"/>' },
  { id: 'cloud', label: 'Cloud', kind: 'cloud', icon: '<path d="M7 18a4 4 0 0 1-.6-8A5.5 5.5 0 0 1 17 8.5a4.8 4.8 0 0 1 .5 9.5z"/>' },
  { id: 'actor', label: 'Actor', kind: 'actor', icon: '<circle cx="12" cy="5" r="2.5"/><path d="M12 7.5V15M6 10h12M12 15l-4.5 6M12 15l4.5 6"/>' },
  { id: 'text', label: 'Text', key: 'T', kind: 'text', icon: '<path d="M5 6V4h14v2M12 4v16M9 20h6"/>' },
  { sep: true },
  { id: 'arrow', label: 'Arrow / connector', key: 'A', icon: '<path d="M4 20L19 5M11 5h8v8"/>' },
  { id: 'line', label: 'Line', key: 'L', icon: '<path d="M4 20L20 4"/>' },
  { id: 'pen', label: 'Freehand', key: 'P', icon: '<path d="M3 17c3-4 5-9 8-9s1 7 4 7 3-5 6-6"/>' },
];
const DE_SIZE = {
  rect: [140, 70], ellipse: [120, 80], diamond: [120, 90], triangle: [120, 100], hexagon: [140, 70],
  parallelogram: [140, 70], cylinder: [100, 110], document: [140, 90], note: [150, 110], cloud: [160, 100],
  actor: [40, 80], text: [160, 40],
};
const DE_COLORS = ['#ffffff', '#e9ecef', '#adb5bd', '#495057', '#1e1e1e',
  '#ffc9c9', '#e03131', '#ffd8a8', '#f08c00', '#ffec99', '#f59f00',
  '#b2f2bb', '#2f9e44', '#a5d8ff', '#1971c2', '#eebefa', '#9c36b5'];
const DE_HEADS = ['none', 'arrow', 'open', 'triangle', 'diamond', 'odiamond', 'circle', 'ocircle', 'cross'];
const DE_KINDS = TD.SHAPE_KINDS;
const DE_ICON_LIB = '<rect x="3" y="3" width="7" height="7" rx="1.5"/><circle cx="17.5" cy="6.5" r="3.5"/><path d="M6.5 14l3.5 7H3z"/><path d="M14 14h7v7h-7z"/>';

/* Symbol library panel: open state, folded categories, recently used. */
const DE_LIB = {
  open: localStorage.getItem('tengwar-drawing-lib') !== 'false',
  q: '',
  closed: new Set((() => { try { return JSON.parse(localStorage.getItem('tengwar-drawing-lib-closed') || '[]'); } catch (e) { return []; } })()),
  recent: (() => { try { return JSON.parse(localStorage.getItem('tengwar-drawing-recent') || '[]'); } catch (e) { return []; } })(),
  thumbs: new Map(),
};

/** Tool object for an id: the fixed tools, or "sym:<name>" for a library symbol. */
function deToolById(id) {
  const t = DE_TOOLS.find(x => x.id === id);
  if (t) return t;
  if (typeof id === 'string' && id.startsWith('sym:')) {
    const m = TD.symbol(id.slice(4));
    if (m) return { id, kind: m.name, label: m.label, sym: m };
  }
  return null;
}
const DE_MAX_UNDO = 200;

/** Editor state. There is one editor; it is built on first use. */
const D = {
  built: false, open: false,
  // DOM
  root: null, stage: null, svg: null, world: null, content: null, overlay: null, gridRect: null,
  props: null, status: null, info: null, hint: null, editWrap: null, editEl: null, menu: null, zoomLabel: null,
  contentHTML: null, overlayHTML: null, propsHTML: null,   // last markup written (see deSetHTML)
  // document
  model: { canvas: {}, items: [], raw: [] },
  sel: new Set(), tool: 'select',
  // view: screen = world * zoom + (ox, oy)
  zoom: 1, ox: 0, oy: 0,
  grid: localStorage.getItem('tengwar-drawing-grid') !== 'false',
  snap: localStorage.getItem('tengwar-drawing-snap') !== 'false',   // grid snapping
  gridSize: 20,
  // history: JSON snapshots; `committed` is the state the undo stack ends at
  undo: [], redo: [], committed: '',
  // `applied` is the source last written into the Markdown document
  applied: '', onApply: null, applyChain: null,
  // interaction
  drag: null, hover: null, hoverPort: null, editing: null, spaceHeld: false,
  raf: 0, lastPointer: null, clipFallback: 0,
};
let deClipboard = null;

/* ── small helpers ─────────────────────────────────────────── */
const deById = (id) => D.model.items.find(it => it.id === id) || null;
const deSelItems = () => D.model.items.filter(it => D.sel.has(it.id));
const deShapes = () => TD.shapeMap(D.model);
function deSnapV(v, e) { return (D.snap && !(e && e.altKey)) ? Math.round(v / D.gridSize) * D.gridSize : Math.round(v * 2) / 2; }
function deNewId(prefix) {
  let max = 0;
  for (const it of D.model.items) {
    const m = new RegExp('^' + prefix + '(\\d+)$').exec(it.id);
    if (m) max = Math.max(max, parseInt(m[1], 10));
  }
  return prefix + (max + 1);
}
function deToWorld(cx, cy) {
  const r = D.svg.getBoundingClientRect();
  return [(cx - r.left - D.ox) / D.zoom, (cy - r.top - D.oy) / D.zoom];
}
function deToScreen(x, y) { return [x * D.zoom + D.ox, y * D.zoom + D.oy]; }
const deEsc = (s) => escapeHtml(String(s));

/* ── DOM ───────────────────────────────────────────────────── */
function deBuild() {
  if (D.built) return;
  D.built = true;
  const root = document.getElementById('drawing-editor') || (() => {
    const el = document.createElement('div');
    el.id = 'drawing-editor';
    document.body.appendChild(el);
    return el;
  })();
  const tools = DE_TOOLS.map(t => t.sep ? '<div class="de-tool-sep"></div>' :
    `<button class="de-tool" data-tool="${t.id}" title="${deEsc(t.label)}${t.key ? ' (' + t.key + ')' : ''}">${DE_ICON(t.icon)}</button>`).join('') +
    `<div class="de-tool-sep"></div><button class="de-tool de-lib-toggle" data-lib="1" title="Symbol library — network, UML, circuits, signs … (I)">${DE_ICON(DE_ICON_LIB)}</button>`;
  root.innerHTML = `
  <div class="de-box" role="dialog" aria-label="Drawing editor">
    <div class="de-top">
      <svg class="de-logo" viewBox="0 0 24 24"><path d="M3 17c3-4 5-9 8-9s1 7 4 7 3-5 6-6"/><rect x="3" y="3" width="7" height="5" rx="1"/></svg>
      <span class="de-title">Drawing</span>
      <span class="de-dirty" title="Unsaved changes">●</span>
      <div class="de-group">
        <button class="de-btn" data-act="undo" title="Undo (Ctrl+Z)">${DE_ICON('<path d="M9 14L4 9l5-5"/><path d="M4 9h10a6 6 0 0 1 0 12h-3"/>')}</button>
        <button class="de-btn" data-act="redo" title="Redo (Ctrl+Y)">${DE_ICON('<path d="M15 14l5-5-5-5"/><path d="M20 9H10a6 6 0 0 0 0 12h3"/>')}</button>
      </div>
      <div class="de-group">
        <button class="de-btn" data-act="zoom-out" title="Zoom out (Ctrl+−)">−</button>
        <button class="de-btn de-zoom" data-act="zoom-reset" title="Reset zoom (Ctrl+0)">100%</button>
        <button class="de-btn" data-act="zoom-in" title="Zoom in (Ctrl+=)">+</button>
        <button class="de-btn" data-act="fit" title="Fit drawing (Shift+1)">Fit</button>
      </div>
      <div class="de-group">
        <button class="de-btn de-toggle" data-act="grid" title="Show grid">Grid</button>
        <button class="de-btn de-toggle" data-act="snap" title="Snap to grid (hold Alt to bypass)">Snap</button>
      </div>
      <span class="de-spacer"></span>
      <button class="de-btn" data-act="cancel" title="Close without saving">Cancel</button>
      <button class="de-btn primary" data-act="save" title="Write the drawing into the document and close (Ctrl+Enter). Ctrl+S also saves the file.">Save</button>
    </div>
    <div class="de-main">
      <div class="de-tools">${tools}</div>
      <div class="de-lib">
        <div class="de-lib-head">
          <input class="de-lib-search" type="search" spellcheck="false" placeholder="Search symbols …" title="Search by name or German word, e.g. router, Widerstand, Schalter" aria-label="Search symbols">
          <button class="de-lib-close" data-lib="1" title="Hide the library (I)">×</button>
        </div>
        <div class="de-lib-list"></div>
        <div class="de-lib-foot">Click a symbol, then click on the canvas — or drag it there.</div>
      </div>
      <div class="de-stage" tabindex="0">
        <svg class="de-svg" xmlns="http://www.w3.org/2000/svg">
          <defs>
            <pattern id="de-grid-pat" patternUnits="userSpaceOnUse" width="20" height="20">
              <circle cx="1" cy="1" r="1" class="de-grid-dot"/>
            </pattern>
          </defs>
          <rect class="de-grid" x="0" y="0" width="100%" height="100%" fill="url(#de-grid-pat)"/>
          <g class="de-world"><g class="de-content"></g><g class="de-overlay"></g></g>
        </svg>
        <div class="de-text-wrap" hidden><div class="de-text-edit" spellcheck="false"></div></div>
        <div class="de-menu" hidden></div>
        <div class="de-hint">Pick a shape on the left and click or drag on the canvas.<br>Hover a shape and drag one of its blue points to connect it.</div>
      </div>
      <div class="de-props"></div>
    </div>
    <div class="de-status"><span class="de-status-msg"></span><span class="de-status-info"></span></div>
  </div>`;
  D.root = root;
  D.stage = root.querySelector('.de-stage');
  D.svg = root.querySelector('.de-svg');
  D.world = root.querySelector('.de-world');
  D.content = root.querySelector('.de-content');
  D.overlay = root.querySelector('.de-overlay');
  D.gridRect = root.querySelector('.de-grid');
  D.props = root.querySelector('.de-props');
  D.status = root.querySelector('.de-status-msg');
  D.info = root.querySelector('.de-status-info');
  D.editWrap = root.querySelector('.de-text-wrap');
  D.editEl = root.querySelector('.de-text-edit');
  // plaintext-only keeps pasted rich text out; fall back where unsupported.
  D.editEl.contentEditable = 'plaintext-only';
  if (D.editEl.contentEditable !== 'plaintext-only') D.editEl.contentEditable = 'true';
  D.menu = root.querySelector('.de-menu');
  D.zoomLabel = root.querySelector('.de-zoom');
  D.hint = root.querySelector('.de-hint');

  root.querySelector('.de-tools').addEventListener('click', (e) => {
    if (e.target.closest('[data-lib]')) { deToggleLib(); return; }
    const b = e.target.closest('[data-tool]');
    if (b) deSetTool(b.dataset.tool);
  });
  deWireLib(root);
  root.querySelector('.de-top').addEventListener('click', (e) => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const act = b.dataset.act;
    if (act === 'undo') deUndo();
    else if (act === 'redo') deRedo();
    else if (act === 'zoom-in') deZoomBy(1.2);
    else if (act === 'zoom-out') deZoomBy(1 / 1.2);
    else if (act === 'zoom-reset') deSetZoom(1);
    else if (act === 'fit') deFit();
    else if (act === 'grid') { D.grid = !D.grid; localStorage.setItem('tengwar-drawing-grid', String(D.grid)); deUpdateChrome(); }
    else if (act === 'snap') { D.snap = !D.snap; localStorage.setItem('tengwar-drawing-snap', String(D.snap)); deUpdateChrome(); }
    else if (act === 'cancel') deClose(false);
    else if (act === 'save') deSaveAndClose();
  });

  D.svg.addEventListener('pointerdown', dePointerDown);
  D.svg.addEventListener('pointermove', dePointerMove);
  D.svg.addEventListener('pointerup', dePointerUp);
  D.svg.addEventListener('pointercancel', dePointerUp);
  D.svg.addEventListener('pointerleave', () => { if (!D.drag) { D.hover = null; deRenderOverlay(); } });
  D.svg.addEventListener('dblclick', deDblClick);
  D.svg.addEventListener('contextmenu', deContextMenu);
  D.stage.addEventListener('wheel', deWheel, { passive: false });
  D.stage.addEventListener('copy', deOnCopy);
  D.stage.addEventListener('cut', deOnCut);
  D.stage.addEventListener('paste', deOnPaste);
  D.editEl.addEventListener('blur', () => { if (D.editing) deCommitEdit(); });
  D.editWrap.addEventListener('pointerdown', (e) => {
    e.stopPropagation();
    if (e.target === D.editWrap) { e.preventDefault(); D.editEl.focus(); }
  });
  D.menu.addEventListener('pointerdown', (e) => e.stopPropagation());
  D.menu.addEventListener('click', deMenuClick);
  D.props.addEventListener('click', dePropsClick);
  D.props.addEventListener('input', (e) => dePropsInput(e, false));
  D.props.addEventListener('change', (e) => dePropsInput(e, true));
  window.addEventListener('keydown', deKeyDown, true);
  window.addEventListener('keyup', deKeyUp, true);
  window.addEventListener('resize', () => { if (D.open) deApplyView(); });
}

/* ── symbol library panel ──────────────────────────────────── */
function deToggleLib(force) {
  DE_LIB.open = force === undefined ? !DE_LIB.open : force;
  localStorage.setItem('tengwar-drawing-lib', String(DE_LIB.open));
  if (DE_LIB.open) deRenderLib();
  deUpdateChrome();
  requestAnimationFrame(() => { if (D.open) deApplyView(); });
  if (DE_LIB.open) D.root.querySelector('.de-lib-search').focus({ preventScroll: true });
  else D.stage.focus();
}

/** Small picture of a symbol for the library, tight around it. */
function deSymThumb(m) {
  if (DE_LIB.thumbs.has(m.name)) return DE_LIB.thumbs.get(m.name);
  const it = { type: 'shape', kind: m.name, id: 'thumb', x: 0, y: 0, w: m.size[0], h: m.size[1], text: '', attrs: {} };
  const { body, ext } = TD.renderItems({ canvas: {}, items: [it] });
  const p = 2, n = TD.n;
  const svg = `<svg viewBox="${n(ext.x0 - p)} ${n(ext.y0 - p)} ${n(ext.x1 - ext.x0 + 2 * p)} ${n(ext.y1 - ext.y0 + 2 * p)}" preserveAspectRatio="xMidYMid meet" aria-hidden="true">${body}</svg>`;
  DE_LIB.thumbs.set(m.name, svg);
  return svg;
}

function deLibMatches(m, words) {
  const hay = (m.name + ' ' + m.label + ' ' + m.tags + ' ' + m.category).toLowerCase();
  return words.every(w => hay.includes(w));
}

function deRenderLib() {
  const list = D.root && D.root.querySelector('.de-lib-list');
  if (!list) return;
  const words = DE_LIB.q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const tile = (m) => `<button class="de-sym${'sym:' + m.name === D.tool ? ' active' : ''}" data-sym="${m.name}" draggable="true" title="${deEsc(m.label)}">${deSymThumb(m)}<span>${deEsc(m.label)}</span></button>`;
  const section = (id, name, items) => {
    const closed = !words.length && DE_LIB.closed.has(id);
    return `<section class="de-lib-cat${closed ? ' closed' : ''}"><h5 data-cat="${id}"><span class="de-lib-chev">▾</span>${deEsc(name)}<i>${items.length}</i></h5>` +
      `<div class="de-lib-grid">${closed ? '' : items.map(tile).join('')}</div></section>`;
  };
  let h = '';
  if (!words.length) {
    const recent = DE_LIB.recent.map(TD.symbol).filter(Boolean);
    if (recent.length) h += section('recent', 'Recently used', recent);
  }
  for (const [id, name] of TD.symbolCategories()) {
    const items = TD.symbols().filter(m => m.category === id && (!words.length || deLibMatches(m, words)));
    if (items.length) h += section(id, name, items);
  }
  list.innerHTML = h || `<div class="de-lib-empty">No symbol matches “${deEsc(DE_LIB.q.trim())}”.</div>`;
}

/** Enter in the search field: the first hit becomes the tool. */
function deLibPickFirst() {
  const first = D.root.querySelector('.de-lib-list .de-lib-cat:not(.recent) .de-sym, .de-lib-list .de-sym');
  if (!first) return;
  deSetTool('sym:' + first.dataset.sym);
  D.stage.focus({ preventScroll: true });
}

function deRememberSymbol(name) {
  DE_LIB.recent = [name].concat(DE_LIB.recent.filter(x => x !== name)).slice(0, 8);
  localStorage.setItem('tengwar-drawing-recent', JSON.stringify(DE_LIB.recent));
  if (DE_LIB.open && !DE_LIB.q.trim()) deRenderLib();
}

/** Puts a symbol with its centre at x, y (world coordinates) and selects it. */
function deInsertSymbol(name, x, y) {
  const m = TD.symbol(name);
  if (!m) return null;
  const [w, h] = m.size;
  const it = deAddShape(m.name, deSnapV(x - w / 2), deSnapV(y - h / 2), w, h, {});
  D.sel = new Set([it.id]);
  deRememberSymbol(name);
  deSetTool('select');
  deCommit();
  deRenderAll();
  D.stage.focus({ preventScroll: true });
  return it;
}

function deWireLib(root) {
  const lib = root.querySelector('.de-lib'), list = root.querySelector('.de-lib-list'), search = root.querySelector('.de-lib-search');
  root.querySelector('.de-lib-close').addEventListener('click', () => deToggleLib(false));
  search.addEventListener('input', () => { DE_LIB.q = search.value; deRenderLib(); });
  list.addEventListener('click', (e) => {
    const h = e.target.closest('h5[data-cat]');
    if (h) {
      const id = h.dataset.cat;
      if (DE_LIB.closed.has(id)) DE_LIB.closed.delete(id); else DE_LIB.closed.add(id);
      localStorage.setItem('tengwar-drawing-lib-closed', JSON.stringify([...DE_LIB.closed]));
      deRenderLib();
      return;
    }
    const b = e.target.closest('.de-sym');
    if (!b) return;
    const id = 'sym:' + b.dataset.sym;
    deSetTool(D.tool === id ? 'select' : id);
  });
  // Double-click: straight into the middle of the visible canvas.
  list.addEventListener('dblclick', (e) => {
    const b = e.target.closest('.de-sym');
    if (!b) return;
    const r = D.svg.getBoundingClientRect();
    const [x, y] = deToWorld(r.left + r.width / 2, r.top + r.height / 2);
    deInsertSymbol(b.dataset.sym, x, y);
  });
  list.addEventListener('dragstart', (e) => {
    const b = e.target.closest('.de-sym');
    if (!b) return;
    e.dataTransfer.setData('application/x-tengwar-symbol', b.dataset.sym);
    e.dataTransfer.effectAllowed = 'copy';
  });
  D.stage.addEventListener('dragover', (e) => {
    if (![...e.dataTransfer.types].includes('application/x-tengwar-symbol')) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  });
  D.stage.addEventListener('drop', (e) => {
    const name = e.dataTransfer.getData('application/x-tengwar-symbol');
    if (!name) return;
    e.preventDefault();
    const [x, y] = deToWorld(e.clientX, e.clientY);
    deInsertSymbol(name, x, y);
  });
  lib.addEventListener('pointerdown', (e) => e.stopPropagation());
}

/* ── open / close ──────────────────────────────────────────── */
function isDrawingEditorOpen() { return D.open; }

/**
 * Opens the editor. `onApply(source)` writes the drawing back and
 * returns true on success. Returns immediately.
 */
function openDrawingEditor({ source = '', title = 'Drawing', onApply = null } = {}) {
  deBuild();
  if (D.open) return;
  D.model = TD.parse(source);
  D.sel = new Set();
  D.undo = []; D.redo = [];
  D.committed = deSnapshot();
  D.applied = TD.serialize(D.model);
  D.onApply = onApply;
  D.tool = 'select';
  D.drag = null; D.hover = null; D.editing = null;
  D.contentHTML = D.overlayHTML = D.propsHTML = null;
  D.open = true;
  D.root.classList.add('show');
  D.root.querySelector('.de-title').textContent = title;
  if (typeof closeAllDropdowns === 'function') closeAllDropdowns();
  if (DE_LIB.open) deRenderLib();
  requestAnimationFrame(() => {
    deRenderAll();
    deFit(true);
    D.stage.focus();
  });
  deStatus('');
}

function deIsDirty() { return TD.serialize(D.model) !== D.applied; }

function deClose(force) {
  if (!D.open) return;
  if (D.editing) deCommitEdit();
  if (!force && deIsDirty() && !confirm('Discard the changes to this drawing?')) return;
  D.open = false;
  D.root.classList.remove('show');
  deHideMenu();
  if (blockModeEnabled === false && typeof editorTA !== 'undefined') editorTA.focus();
}

/** Writes the drawing into the document (and optionally saves the
 *  file). Calls are queued, so pressing Save twice can't insert the
 *  drawing twice. Resolves to true on success. */
function deApply(saveFileToo) {
  if (D.editing) deCommitEdit();
  const run = async () => {
    const src = TD.serialize(D.model);
    if (src !== D.applied && D.onApply) {
      let ok = false;
      try { ok = await D.onApply(src); } catch (err) { console.error('drawing apply failed:', err); }
      if (!ok) return false;
      D.applied = src;
    }
    deUpdateChrome();
    if (saveFileToo && typeof saveFile === 'function') await saveFile();
    else deStatus('Drawing written to the document');
    return true;
  };
  D.applyChain = (D.applyChain || Promise.resolve()).then(run, run);
  return D.applyChain;
}

async function deSaveAndClose() {
  if (await deApply(false)) deClose(true);
}

/* ── history ───────────────────────────────────────────────── */
function deSnapshot() {
  return JSON.stringify({ canvas: D.model.canvas, items: D.model.items, raw: D.model.raw });
}
function deCommit() {
  const s = deSnapshot();
  if (s === D.committed) return;
  D.undo.push(D.committed);
  if (D.undo.length > DE_MAX_UNDO) D.undo.shift();
  D.redo.length = 0;
  D.committed = s;
  deUpdateChrome();
}
function deRestore(s) {
  const m = JSON.parse(s);
  D.model = { canvas: m.canvas || {}, items: m.items || [], raw: m.raw || [] };
  for (const id of Array.from(D.sel)) if (!deById(id)) D.sel.delete(id);
  D.committed = s;
  deRenderAll();
}
function deUndo() {
  if (D.editing) deCommitEdit();
  if (!D.undo.length) return;
  D.redo.push(D.committed);
  deRestore(D.undo.pop());
}
function deRedo() {
  if (D.editing) deCommitEdit();
  if (!D.redo.length) return;
  D.undo.push(D.committed);
  deRestore(D.redo.pop());
}

/* ── view ──────────────────────────────────────────────────── */
function deApplyView() {
  D.world.setAttribute('transform', `translate(${D.ox} ${D.oy}) scale(${D.zoom})`);
  const pat = D.root.querySelector('#de-grid-pat');
  let g = D.gridSize * D.zoom;
  while (g < 10) g *= 2;        // zoomed far out: show every 2nd/4th dot only
  pat.setAttribute('width', g);
  pat.setAttribute('height', g);
  pat.setAttribute('patternTransform', `translate(${D.ox % g} ${D.oy % g})`);
  D.zoomLabel.textContent = Math.round(D.zoom * 100) + '%';
  if (D.editing) dePositionEditor();
  deRenderOverlay();
}
function deSetZoom(z, cx, cy) {
  const r = D.svg.getBoundingClientRect();
  if (cx === undefined) { cx = r.width / 2; cy = r.height / 2; }
  const nz = Math.min(4, Math.max(0.2, z));
  D.ox = cx - (cx - D.ox) * (nz / D.zoom);
  D.oy = cy - (cy - D.oy) * (nz / D.zoom);
  D.zoom = nz;
  deApplyView();
}
function deZoomBy(f) { deSetZoom(D.zoom * f); }
function deContentBox() {
  const { ext } = TD.renderItems(D.model);
  return isFinite(ext.x0) ? [ext.x0, ext.y0, ext.x1, ext.y1] : null;
}
function deFit(initial) {
  const r = D.svg.getBoundingClientRect();
  const b = deContentBox();
  if (!b) { D.zoom = 1; D.ox = 40; D.oy = 40; deApplyView(); return; }
  const m = 40;
  const z = Math.min((r.width - m * 2) / Math.max(1, b[2] - b[0]), (r.height - m * 2) / Math.max(1, b[3] - b[1]));
  D.zoom = Math.min(initial ? 1 : 2, Math.max(0.2, z));
  D.ox = (r.width - (b[2] - b[0]) * D.zoom) / 2 - b[0] * D.zoom;
  D.oy = (r.height - (b[3] - b[1]) * D.zoom) / 2 - b[1] * D.zoom;
  deApplyView();
}

/* ── rendering ─────────────────────────────────────────────── */
/** Canvas markup; the element being text-edited is drawn without its
 *  text so the editing box does not show it twice. */
function deContentHTML() {
  let model = D.model;
  if (D.editing) {
    const id = D.editing.id;
    model = { canvas: model.canvas, raw: model.raw,
      items: model.items.map(it => (it.id === id ? Object.assign({}, it, { text: '' }) : it)) };
  }
  return TD.renderItems(model, { editor: true }).body;
}
/** Unchanged markup is not re-inserted: replacing the element under the
 *  pointer between the two clicks of a double-click makes the browser
 *  drop the dblclick event. */
function deSetHTML(el, key, html) {
  if (D[key] === html) return;
  D[key] = html;
  el.innerHTML = html;
}
function deRenderContent() {
  deSetHTML(D.content, 'contentHTML', deContentHTML());
  D.hint.hidden = D.model.items.length > 0;
}
function deRenderAll() {
  if (D.raf) { cancelAnimationFrame(D.raf); D.raf = 0; }
  deRenderContent();
  deRenderOverlay();
  deRenderProps();
  deUpdateChrome();
}
function deScheduleRender() {
  if (D.raf) return;
  D.raf = requestAnimationFrame(() => {
    D.raf = 0;
    deRenderContent();
    deRenderOverlay();
    if (D.editing) dePositionEditor();
  });
}
function deUpdateChrome() {
  if (!D.built) return;
  D.root.querySelectorAll('.de-tool').forEach(b => b.classList.toggle('active', b.dataset.tool === D.tool || (!!b.dataset.lib && DE_LIB.open)));
  D.root.querySelectorAll('.de-sym').forEach(b => b.classList.toggle('active', 'sym:' + b.dataset.sym === D.tool));
  D.root.classList.toggle('lib-open', DE_LIB.open);
  D.root.querySelector('[data-act="grid"]').classList.toggle('active', D.grid);
  D.root.querySelector('[data-act="snap"]').classList.toggle('active', D.snap);
  D.root.querySelector('[data-act="undo"]').disabled = !D.undo.length;
  D.root.querySelector('[data-act="redo"]').disabled = !D.redo.length;
  D.gridRect.style.display = D.grid ? '' : 'none';
  D.root.querySelector('.de-dirty').classList.toggle('show', D.open && deIsDirty());
  const bg = TD.validColor(D.model.canvas.bg) ? D.model.canvas.bg : '';
  D.stage.style.background = bg || '';
  D.stage.className = 'de-stage tool-' + D.tool + (D.spaceHeld ? ' panning' : '');
  const n = D.sel.size;
  D.info.textContent = (n ? n + ' selected · ' : '') + D.model.items.length + ' element' + (D.model.items.length === 1 ? '' : 's');
}
function deStatus(msg) { if (D.status) D.status.textContent = msg || ''; }

const dePx = (v) => v / D.zoom;   // screen pixels → world units

function deHandleRect(x, y, kind, data) {
  const s = dePx(8);
  return `<rect class="de-handle ${kind}" data-h="${data}" x="${TD.n(x - s / 2)}" y="${TD.n(y - s / 2)}" width="${TD.n(s)}" height="${TD.n(s)}"/>`;
}
function deHandleDot(x, y, cls, data, r) {
  return `<circle class="de-handle ${cls}" data-h="${data}" cx="${TD.n(x)}" cy="${TD.n(y)}" r="${TD.n(dePx(r || 5))}"/>`;
}
const DE_SIDE = { n: [0, -1], e: [1, 0], s: [0, 1], w: [-1, 0] };
function dePortsFor(s) {
  return ['n', 'e', 's', 'w'].map(side => [side, TD.port(s, side)]);
}

function deRenderOverlay() {
  if (!D.overlay) return;
  let o = '';
  const shapes = deShapes();
  const items = deSelItems();
  const single = items.length === 1 ? items[0] : null;
  for (const it of items) {
    const b = TD.itemBox(it, D.model);
    if (!b) continue;
    const pad = dePx(4);
    if (it.type === 'edge') {
      const g = TD.edgeGeom(it, shapes, 0, 0);
      if (g) o += `<path class="de-sel-edge" d="${g.d}"/>`;
    } else {
      o += `<rect class="de-sel-box" x="${TD.n(b[0] - pad)}" y="${TD.n(b[1] - pad)}" width="${TD.n(b[2] - b[0] + pad * 2)}" height="${TD.n(b[3] - b[1] + pad * 2)}"/>`;
    }
  }
  if (single && single.type === 'shape' && !D.editing) {
    const { x, y, w, h } = single;
    const hs = { nw: [x, y], n: [x + w / 2, y], ne: [x + w, y], e: [x + w, y + h / 2], se: [x + w, y + h], s: [x + w / 2, y + h], sw: [x, y + h], w: [x, y + h / 2] };
    for (const k of Object.keys(hs)) o += deHandleRect(hs[k][0], hs[k][1], 'resize r-' + k, 'resize:' + k);
  }
  if (single && single.type === 'edge' && !D.editing) {
    const g = TD.edgeGeom(single, shapes, 0, 0);
    if (g) {
      const route = single.attrs.route || 'straight';
      if (route !== 'orthogonal') {
        const pts = [g.line[0]].concat(single.via, [g.line[g.line.length - 1]]);
        const label = single.text ? TD.polylineMid(g.line) : null;
        for (let i = 0; i < pts.length - 1; i++) {
          // "Add bend" handle at the segment middle — moved aside when the
          // label sits there, so it doesn't cover the text.
          let f = 0.5;
          const mm = [(pts[i][0] + pts[i + 1][0]) / 2, (pts[i][1] + pts[i + 1][1]) / 2];
          if (label && Math.hypot(mm[0] - label[0], mm[1] - label[1]) < dePx(24)) f = 0.22;
          const m = [pts[i][0] + (pts[i + 1][0] - pts[i][0]) * f, pts[i][1] + (pts[i + 1][1] - pts[i][1]) * f];
          o += deHandleDot(m[0], m[1], 'mid', 'mid:' + i, 4);
        }
        single.via.forEach((p, i) => { o += deHandleRect(p[0], p[1], 'via', 'via:' + i); });
      }
      o += deHandleDot(g.line[0][0], g.line[0][1], 'end', 'end:from', 6);
      const last = g.line[g.line.length - 1];
      o += deHandleDot(last[0], last[1], 'end', 'end:to', 6);
    }
  }
  // Connection points: on the drop target while connecting, otherwise
  // on the hovered shape and — just outside it, so they don't cover the
  // resize handles — on the selected shape.
  const portsOf = (shape, outside) => {
    for (const [side, p] of dePortsFor(shape)) {
      const active = D.hoverPort && D.hoverPort.id === shape.id && D.hoverPort.side === side;
      const off = outside ? dePx(20) : 0;
      const q = [p[0] + DE_SIDE[side][0] * off, p[1] + DE_SIDE[side][1] * off];
      if (outside) o += `<line class="de-port-stem" x1="${TD.n(p[0])}" y1="${TD.n(p[1])}" x2="${TD.n(q[0])}" y2="${TD.n(q[1])}"/>`;
      o += deHandleDot(q[0], q[1], 'port' + (outside ? ' out' : '') + (active ? ' active' : ''),
        'port:' + shape.id + ':' + side, active ? 6 : 4.5);
    }
  };
  const target = D.drag && D.drag.target ? deById(D.drag.target) : null;
  if (target && target.type === 'shape') {
    const b = TD.itemBox(target, D.model);
    const pad = dePx(3);
    o += `<rect class="de-target" x="${TD.n(b[0] - pad)}" y="${TD.n(b[1] - pad)}" width="${TD.n(b[2] - b[0] + pad * 2)}" height="${TD.n(b[3] - b[1] + pad * 2)}"/>`;
    portsOf(target, false);
  } else if (!D.editing && !D.drag && (D.tool === 'select' || D.tool === 'arrow' || D.tool === 'line')) {
    if (single && single.type === 'shape' && D.tool === 'select') portsOf(single, true);
    const hs = deById(D.hover);
    if (hs && hs.type === 'shape' && !(single && single.id === hs.id && D.tool === 'select')) portsOf(hs, false);
  }
  if (D.drag) {
    const d = D.drag;
    if (d.mode === 'band' && d.cur) {
      const x0 = Math.min(d.start[0], d.cur[0]), y0 = Math.min(d.start[1], d.cur[1]);
      o += `<rect class="de-band" x="${TD.n(x0)}" y="${TD.n(y0)}" width="${TD.n(Math.abs(d.cur[0] - d.start[0]))}" height="${TD.n(Math.abs(d.cur[1] - d.start[1]))}"/>`;
    }
    if (d.preview) o += `<g class="de-preview">${d.preview}</g>`;
  }
  deSetHTML(D.overlay, 'overlayHTML', o);
}

/* ── tools ─────────────────────────────────────────────────── */
function deSetTool(t) {
  if (D.editing) deCommitEdit();
  D.tool = t;
  deUpdateChrome();
  deRenderOverlay();
  const tool = deToolById(t);
  deStatus(tool && !tool.sep ? (t === 'select' ? '' : tool.label + ' — ' + deToolHint(t)) : '');
}
function deToolHint(t) {
  if (t === 'hand') return 'drag to pan';
  if (t === 'pen') return 'drag to draw, Esc when done';
  if (t === 'arrow' || t === 'line') return 'drag from a shape (or anywhere) to another shape';
  if (t === 'text') return 'click to place text';
  return 'click to place, drag to size';
}

/* ── hit testing ───────────────────────────────────────────── */
function deHitItem(target) {
  const g = target && target.closest && target.closest('.de-content [data-id]');
  return g ? g.getAttribute('data-id') : null;
}
function deShapeAt(w, excludeId) {
  for (let i = D.model.items.length - 1; i >= 0; i--) {
    const it = D.model.items[i];
    if (it.type !== 'shape' || it.id === excludeId) continue;
    const pad = dePx(6);
    if (w[0] >= it.x - pad && w[0] <= it.x + it.w + pad && w[1] >= it.y - pad && w[1] <= it.y + it.h + pad) return it;
  }
  return null;
}
/** Resolves where a dragged connector end lands. */
function deEndpointAt(w, e, excludeShape) {
  const s = deShapeAt(w, excludeShape);
  if (s) {
    let best = null;
    for (const [side, p] of dePortsFor(s)) {
      const dd = Math.hypot(p[0] - w[0], p[1] - w[1]);
      if (dd <= dePx(14) && (!best || dd < best.d)) best = { side, d: dd };
    }
    return { end: { id: s.id, side: best ? best.side : null }, target: s.id, port: best ? { id: s.id, side: best.side } : null };
  }
  return { end: { x: deSnapV(w[0], e), y: deSnapV(w[1], e) }, target: null, port: null };
}

/* ── pointer handling ──────────────────────────────────────── */
function dePointerDown(e) {
  deHideMenu();
  if (e.button === 2) return;
  if (D.editing) deCommitEdit();
  D.stage.focus({ preventScroll: true });
  const w = deToWorld(e.clientX, e.clientY);
  D.lastPointer = w;
  const startPan = e.button === 1 || D.spaceHeld || D.tool === 'hand';
  try { D.svg.setPointerCapture(e.pointerId); } catch (_) {}
  if (startPan) {
    D.drag = { mode: 'pan', sx: e.clientX, sy: e.clientY, ox: D.ox, oy: D.oy };
    D.stage.classList.add('panning');
    return;
  }
  const h = e.target.closest && e.target.closest('[data-h]');
  const hData = h ? h.getAttribute('data-h') : null;

  if (D.tool === 'pen') {
    D.drag = { mode: 'pen', pts: [w] };
    return;
  }
  if (D.tool === 'arrow' || D.tool === 'line' || (hData && hData.startsWith('port:'))) {
    let from;
    if (hData && hData.startsWith('port:')) {
      const [, id, side] = hData.split(':');
      from = { id, side };
    } else {
      const r = deEndpointAt(w, e);
      from = r.end;
    }
    D.drag = { mode: 'connect', kind: D.tool === 'line' ? 'line' : 'arrow', from, cur: w, target: null, moved: false };
    return;
  }
  if (D.tool !== 'select') {
    const tool = deToolById(D.tool);
    if (tool && tool.kind) {
      const sp = [deSnapV(w[0], e), deSnapV(w[1], e)];
      D.drag = { mode: 'create', tool, start: sp, cur: sp };
      if (tool.kind === 'text') {
        D.drag = null;
        const [tw_, th_] = DE_SIZE.text;
        const it = deAddShape('text', sp[0] - tw_ / 2, sp[1] - th_ / 2, tw_, th_, {});
        deSetTool('select');
        deStartEdit(it.id);
      }
      return;
    }
  }
  // Select tool.
  if (hData) {
    const [kind, a] = hData.split(':');
    const it = D.sel.size === 1 ? deSelItems()[0] : null;
    if (kind === 'resize' && it) {
      D.drag = { mode: 'resize', id: it.id, handle: a, orig: { x: it.x, y: it.y, w: it.w, h: it.h }, start: w };
      return;
    }
    if (kind === 'end' && it) {
      D.drag = { mode: 'endpoint', id: it.id, which: a, target: null };
      return;
    }
    if (kind === 'via' && it) {
      D.drag = { mode: 'via', id: it.id, index: parseInt(a, 10) };
      return;
    }
    if (kind === 'mid' && it) {
      const i = parseInt(a, 10);
      it.via.splice(i, 0, [deSnapV(w[0], e), deSnapV(w[1], e)]);
      D.drag = { mode: 'via', id: it.id, index: i };
      deScheduleRender();
      return;
    }
  }
  const id = deHitItem(e.target);
  if (id) {
    if (e.shiftKey || e.ctrlKey || e.metaKey) {
      if (D.sel.has(id)) D.sel.delete(id); else D.sel.add(id);
      deRenderOverlay(); deRenderProps(); deUpdateChrome();
      if (!D.sel.has(id)) return;
    } else if (!D.sel.has(id)) {
      D.sel = new Set([id]);
      deRenderOverlay(); deRenderProps(); deUpdateChrome();
    }
    const grabbed = deById(id);
    D.drag = {
      mode: 'move', start: w, moved: false, grab: grabbed,
      orig: JSON.stringify(deMoveSet()),
      anchor: grabbed && grabbed.type === 'shape' ? [grabbed.x, grabbed.y] : null,
      dup: e.altKey,
    };
    return;
  }
  if (!(e.shiftKey || e.ctrlKey || e.metaKey)) { D.sel.clear(); deRenderProps(); deUpdateChrome(); }
  D.drag = { mode: 'band', start: w, cur: null, base: new Set(D.sel) };
  deRenderOverlay();
}

function dePointerMove(e) {
  const w = deToWorld(e.clientX, e.clientY);
  D.lastPointer = w;
  const d = D.drag;
  if (!d) {
    // Hover: connection points.
    const h = e.target.closest && e.target.closest('[data-h^="port:"]');
    let hoverId = deHitItem(e.target);
    if (h) hoverId = h.getAttribute('data-h').split(':')[1];
    const hs = hoverId ? deById(hoverId) : null;
    const nextHover = hs && hs.type === 'shape' ? hs.id : null;
    const nextPort = h ? { id: h.getAttribute('data-h').split(':')[1], side: h.getAttribute('data-h').split(':')[2] } : null;
    if (nextHover !== D.hover || JSON.stringify(nextPort) !== JSON.stringify(D.hoverPort)) {
      D.hover = nextHover;
      D.hoverPort = nextPort;
      deRenderOverlay();
    }
    return;
  }
  switch (d.mode) {
    case 'pan':
      D.ox = d.ox + (e.clientX - d.sx);
      D.oy = d.oy + (e.clientY - d.sy);
      deApplyView();
      return;
    case 'pen': {
      const last = d.pts[d.pts.length - 1];
      if (Math.hypot(w[0] - last[0], w[1] - last[1]) >= dePx(2)) d.pts.push(w);
      // Same width / colour the finished stroke will get (see pointerup).
      const sw = parseFloat(localStorage.getItem('tengwar-drawing-pen-sw')) || 2;
      const col = localStorage.getItem('tengwar-drawing-pen-color');
      const stroke = col && TD.validColor(col) ? col : 'var(--d-fg, #1a2029)';
      d.preview = `<path d="${TD.penPath(d.pts)}" style="fill:none;stroke:${stroke};stroke-width:${sw};stroke-linecap:round;stroke-linejoin:round"/>`;
      deRenderOverlay();
      return;
    }
    case 'create': {
      d.cur = [deSnapV(w[0], e), deSnapV(w[1], e)];
      const r = deCreateRect(d, e);
      const tmp = { type: 'shape', kind: d.tool.kind, id: '__preview', x: r[0], y: r[1], w: r[2], h: r[3], text: '', attrs: Object.assign({}, d.tool.attrs || {}) };
      d.preview = TD.renderOne(D.model, tmp);
      deRenderOverlay();
      return;
    }
    case 'connect': {
      d.cur = w;
      d.moved = true;
      const r = deEndpointAt(w, e, null);
      d.target = r.target;
      D.hoverPort = r.port;
      const tmp = { type: 'edge', kind: d.kind, id: '__preview', from: d.from, to: r.end, text: '', via: [], attrs: deNewEdgeAttrs(d.from, r.end) };
      d.preview = TD.renderOne(D.model, tmp);
      deRenderOverlay();
      return;
    }
    case 'move': {
      let dx = w[0] - d.start[0], dy = w[1] - d.start[1];
      if (!d.moved && Math.hypot(dx, dy) < dePx(3)) return;
      if (!d.moved && d.dup) {
        // Alt+drag duplicates the selection and moves the copy.
        const copies = deDuplicateSel(0);
        d.orig = JSON.stringify(deMoveSet());
        d.grab = copies.find(c => c.type === 'shape') || copies[0];
        d.anchor = d.grab && d.grab.type === 'shape' ? [d.grab.x, d.grab.y] : null;
      }
      d.moved = true;
      if (d.anchor) {
        dx = deSnapV(d.anchor[0] + dx, e) - d.anchor[0];
        dy = deSnapV(d.anchor[1] + dy, e) - d.anchor[1];
      } else if (D.snap && !e.altKey) {
        dx = Math.round(dx / D.gridSize) * D.gridSize;
        dy = Math.round(dy / D.gridSize) * D.gridSize;
      }
      deMoveSelection(JSON.parse(d.orig), dx, dy);
      deScheduleRender();
      return;
    }
    case 'resize': {
      const it = deById(d.id);
      if (!it) return;
      deResize(it, d, w, e);
      deScheduleRender();
      return;
    }
    case 'endpoint': {
      const it = deById(d.id);
      if (!it) return;
      const other = d.which === 'from' ? it.to : it.from;
      const r = deEndpointAt(w, e, null);
      // Do not connect both ends to the same side of one shape.
      if (r.end.id !== undefined && other.id === r.end.id && other.side === r.end.side && r.end.side) r.end.side = null;
      it[d.which] = r.end;
      d.target = r.target;
      D.hoverPort = r.port;
      deScheduleRender();
      return;
    }
    case 'via': {
      const it = deById(d.id);
      if (!it) return;
      it.via[d.index] = [deSnapV(w[0], e), deSnapV(w[1], e)];
      deScheduleRender();
      return;
    }
    case 'band': {
      d.cur = w;
      const x0 = Math.min(d.start[0], w[0]), y0 = Math.min(d.start[1], w[1]);
      const x1 = Math.max(d.start[0], w[0]), y1 = Math.max(d.start[1], w[1]);
      const next = new Set(d.base);
      for (const it of D.model.items) {
        const b = TD.itemBox(it, D.model);
        if (b && b[0] >= x0 && b[1] >= y0 && b[2] <= x1 && b[3] <= y1) next.add(it.id);
      }
      D.sel = next;
      deRenderOverlay();
      deUpdateChrome();
      return;
    }
  }
}

function dePointerUp(e) {
  const d = D.drag;
  D.drag = null;
  try { D.svg.releasePointerCapture(e.pointerId); } catch (_) {}
  D.stage.classList.remove('panning');
  if (!d) return;
  const w = deToWorld(e.clientX, e.clientY);
  switch (d.mode) {
    case 'pen': {
      const pts = deSimplify(d.pts, dePx(1.2)).map(p => [Math.round(p[0] * 2) / 2, Math.round(p[1] * 2) / 2]);
      if (pts.length >= 2 || (pts.length === 1 && d.pts.length === 1)) {
        const attrs = {};
        const sw = localStorage.getItem('tengwar-drawing-pen-sw');
        const col = localStorage.getItem('tengwar-drawing-pen-color');
        if (sw && sw !== '2') attrs.sw = sw;
        if (col && TD.validColor(col)) attrs.stroke = col;
        const it = { type: 'pen', id: deNewId('p'), pts, attrs };
        D.model.items.push(it);
        deCommit();
      }
      deRenderAll();
      return;
    }
    case 'create': {
      const r = deCreateRect(d, e);
      const it = deAddShape(d.tool.kind, r[0], r[1], r[2], r[3], Object.assign({}, d.tool.attrs || {}));
      if (d.tool.sym) deRememberSymbol(d.tool.sym.name);
      D.sel = new Set([it.id]);
      deSetTool('select');
      deCommit();
      deRenderAll();
      return;
    }
    case 'connect': {
      const r = deEndpointAt(w, e, null);
      const from = d.from;
      const fromPt = from.id !== undefined ? null : [from.x, from.y];
      const tooShort = fromPt ? Math.hypot(r.end.x - fromPt[0], r.end.y - fromPt[1]) < dePx(8) && r.end.id === undefined
        : (r.end.id === from.id && !r.end.side) || (r.end.id === undefined && (() => {
          const s = deById(from.id);
          return s && w[0] >= s.x && w[0] <= s.x + s.w && w[1] >= s.y && w[1] <= s.y + s.h;
        })());
      D.hoverPort = null;
      if (tooShort) { deRenderAll(); return; }
      const it = { type: 'edge', kind: d.kind, id: deNewId(d.kind === 'line' ? 'l' : 'e'), from, to: r.end, text: '', via: [], attrs: deNewEdgeAttrs(from, r.end) };
      D.model.items.push(it);
      D.sel = new Set([it.id]);
      if (D.tool !== 'select') deSetTool('select');
      deCommit();
      deRenderAll();
      return;
    }
    case 'move':
      if (d.moved) deCommit();
      else if (!(e.shiftKey || e.ctrlKey || e.metaKey) && d.grab) { D.sel = new Set([d.grab.id]); }
      deRenderAll();
      return;
    case 'resize': case 'endpoint': case 'via':
      D.hoverPort = null;
      deCommit();
      deRenderAll();
      return;
    case 'band':
      deRenderAll();
      return;
    default:
      deRenderOverlay();
  }
}

function deCreateRect(d, e) {
  const [x0, y0] = d.start, [x1, y1] = d.cur;
  let w = Math.abs(x1 - x0), h = Math.abs(y1 - y0);
  if (w < 6 && h < 6) {
    const [dw, dh] = DE_SIZE[d.tool.kind] || (d.tool.sym ? d.tool.sym.size : [120, 60]);
    return [deSnapV(x0 - dw / 2, e), deSnapV(y0 - dh / 2, e), dw, dh];
  }
  if (d.tool.sym && d.tool.sym.fixed) {             // icons keep their proportions
    const ratio = d.tool.sym.size[0] / d.tool.sym.size[1];
    if (w / Math.max(h, 1) > ratio) h = w / ratio; else w = h * ratio;
  } else if (e.shiftKey) { const m = Math.max(w, h); w = m; h = m; }
  return [x1 < x0 ? x0 - w : x0, y1 < y0 ? y0 - h : y0, Math.max(w, 8), Math.max(h, 8)];
}

function deAddShape(kind, x, y, w, h, attrs) {
  const it = { type: 'shape', kind, id: deNewId('s'), x, y, w, h, text: '', attrs: attrs || {} };
  D.model.items.push(it);
  return it;
}

function deNewEdgeAttrs(from, to) {
  const attrs = {};
  const bothFree = from.id === undefined && to.id === undefined;
  const route = localStorage.getItem('tengwar-drawing-route') || 'orthogonal';
  if (!bothFree && route !== 'straight') attrs.route = route;
  return attrs;
}

/** The selection plus unselected connectors whose both ends sit on
 *  selected shapes — their bend points have to travel along. */
function deMoveSet() {
  const sel = deSelItems();
  const ids = new Set(sel.filter(i => i.type === 'shape').map(i => i.id));
  const extra = D.model.items.filter(it => it.type === 'edge' && !D.sel.has(it.id) && it.via.length &&
    it.from.id !== undefined && it.to.id !== undefined && ids.has(it.from.id) && ids.has(it.to.id));
  return sel.concat(extra);
}
function deMoveSelection(origItems, dx, dy) {
  const selShapes = new Set(origItems.filter(o => o.type === 'shape').map(o => o.id));
  for (const o of origItems) {
    const it = deById(o.id);
    if (!it) continue;
    if (it.type === 'shape') { it.x = o.x + dx; it.y = o.y + dy; }
    else if (it.type === 'pen') it.pts = o.pts.map(p => [p[0] + dx, p[1] + dy]);
    else if (it.type === 'edge') {
      const fromMoves = o.from.id === undefined || selShapes.has(o.from.id);
      const toMoves = o.to.id === undefined || selShapes.has(o.to.id);
      if (o.from.id === undefined) it.from = { x: o.from.x + dx, y: o.from.y + dy };
      if (o.to.id === undefined) it.to = { x: o.to.x + dx, y: o.to.y + dy };
      if (fromMoves && toMoves) it.via = o.via.map(p => [p[0] + dx, p[1] + dy]);
    }
  }
}

function deResize(it, d, w, e) {
  const o = d.orig;
  let x0 = o.x, y0 = o.y, x1 = o.x + o.w, y1 = o.y + o.h;
  const px = deSnapV(w[0], e), py = deSnapV(w[1], e);
  if (d.handle.includes('w')) x0 = Math.min(px, x1 - 8);
  if (d.handle.includes('e')) x1 = Math.max(px, x0 + 8);
  if (d.handle.includes('n')) y0 = Math.min(py, y1 - 8);
  if (d.handle.includes('s')) y1 = Math.max(py, y0 + 8);
  // Shift keeps the proportions; for icon symbols it is the other way round.
  const sym = TD.symbol(it.kind);
  const keep = sym && sym.fixed ? !e.shiftKey : e.shiftKey;
  if (keep && d.handle.length === 2) {
    const ratio = o.w / o.h;
    const nw = x1 - x0, nh = y1 - y0;
    if (nw / nh > ratio) {
      const fix = nh * ratio;
      if (d.handle.includes('w')) x0 = x1 - fix; else x1 = x0 + fix;
    } else {
      const fix = nw / ratio;
      if (d.handle.includes('n')) y0 = y1 - fix; else y1 = y0 + fix;
    }
  }
  it.x = x0; it.y = y0; it.w = x1 - x0; it.h = y1 - y0;
}

/** Ramer–Douglas–Peucker. */
function deSimplify(pts, eps) {
  if (pts.length < 3) return pts.slice();
  const a = pts[0], b = pts[pts.length - 1];
  let idx = -1, maxd = 0;
  for (let i = 1; i < pts.length - 1; i++) {
    const p = pts[i];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const dd = l < 1e-9 ? Math.hypot(p[0] - a[0], p[1] - a[1]) : Math.abs((b[0] - a[0]) * (a[1] - p[1]) - (a[0] - p[0]) * (b[1] - a[1])) / l;
    if (dd > maxd) { maxd = dd; idx = i; }
  }
  if (maxd <= eps) return [a, b];
  const left = deSimplify(pts.slice(0, idx + 1), eps), right = deSimplify(pts.slice(idx), eps);
  return left.slice(0, -1).concat(right);
}

function deWheel(e) {
  if (!D.open) return;
  e.preventDefault();
  if (e.ctrlKey || e.metaKey) {
    const r = D.svg.getBoundingClientRect();
    deSetZoom(D.zoom * Math.exp(-e.deltaY * 0.0018), e.clientX - r.left, e.clientY - r.top);
  } else {
    const k = e.deltaMode === 1 ? 16 : 1;
    D.ox -= (e.shiftKey && !e.deltaX ? e.deltaY : e.deltaX) * k;
    D.oy -= (e.shiftKey && !e.deltaX ? 0 : e.deltaY) * k;
    deApplyView();
  }
}

function deDblClick(e) {
  // Pointer capture retargets the event to the <svg>; look at what is
  // actually under the pointer.
  const under = document.elementFromPoint(e.clientX, e.clientY) || e.target;
  const h = under.closest && under.closest('[data-h^="via:"]');
  if (h) {
    const it = D.sel.size === 1 ? deSelItems()[0] : null;
    if (it && it.type === 'edge') {
      it.via.splice(parseInt(h.getAttribute('data-h').split(':')[1], 10), 1);
      deCommit();
      deRenderAll();
    }
    return;
  }
  const id = deHitItem(under);
  if (id) { deStartEdit(id); return; }
  if (D.tool === 'select') {
    const w = deToWorld(e.clientX, e.clientY);
    const [tw_, th_] = DE_SIZE.text;
    const it = deAddShape('text', deSnapV(w[0] - tw_ / 2), deSnapV(w[1] - th_ / 2), tw_, th_, {});
    D.sel = new Set([it.id]);
    deStartEdit(it.id);
  }
}

/* ── text editing ──────────────────────────────────────────── */
function deStartEdit(id) {
  const it = deById(id);
  if (!it || it.type === 'pen') return;
  D.editing = { id, before: it.text };
  D.sel = new Set([id]);
  const el = D.editEl;
  el.textContent = it.text || '';
  D.editWrap.hidden = false;
  dePositionEditor();
  deScheduleRender();          // hides the element's own text while editing
  deRenderProps();
  requestAnimationFrame(() => {
    el.focus();
    const range = document.createRange();
    range.selectNodeContents(el);
    const s = window.getSelection();
    s.removeAllRanges();
    s.addRange(range);
  });
}
function dePositionEditor() {
  const ed = D.editing;
  if (!ed) return;
  const it = deById(ed.id);
  if (!it) return;
  const wrap = D.editWrap, el = D.editEl;
  const a = it.attrs;
  const size = parseFloat(a.size) || (it.type === 'edge' ? 12 : 14);
  let area;
  if (it.type === 'edge') {
    const g = TD.edgeGeom(it, deShapes(), 0, 0);
    const m = g ? TD.polylineMid(g.line) : [0, 0];
    area = [m[0] - 120, m[1] - size, 240, size * 2];
  } else {
    area = TD.textArea(it);
    if (it.kind === 'actor') area = [area[0], area[1], area[2], size * 2.5];
  }
  const [sx, sy] = deToScreen(area[0], area[1]);
  wrap.style.left = sx + 'px';
  wrap.style.top = sy + 'px';
  wrap.style.width = Math.max(40, area[2] * D.zoom) + 'px';
  wrap.style.height = Math.max(size * 1.3 * D.zoom, area[3] * D.zoom) + 'px';
  wrap.style.alignItems = it.type === 'edge' ? 'center' :
    a.valign === 'top' ? 'flex-start' : a.valign === 'bottom' ? 'flex-end' : 'center';
  el.style.fontSize = size * D.zoom + 'px';
  el.style.fontWeight = deFlag(a.bold) ? '600' : '';
  el.style.fontStyle = deFlag(a.italic) ? 'italic' : '';
  el.style.textAlign = it.type === 'edge' ? 'center' : (a.align || 'center');
  el.style.color = TD.validColor(a.color) ? a.color : '';
}
function deCommitEdit() {
  const ed = D.editing;
  if (!ed) return;
  D.editing = null;
  const it = deById(ed.id);
  const el = D.editEl;
  const text = (el.innerText || '').replace(/\r/g, '').replace(/\u00a0/g, ' ').replace(/\n+$/, '');
  D.editWrap.hidden = true;
  el.textContent = '';
  if (it) {
    it.text = text;
    // An empty free-text element disappears.
    if (it.type === 'shape' && it.kind === 'text' && !text.trim()) {
      D.model.items = D.model.items.filter(x => x !== it);
      D.sel.delete(it.id);
    }
  }
  deCommit();
  deRenderAll();
  D.stage.focus({ preventScroll: true });
}

/* ── selection operations ──────────────────────────────────── */
function deDeleteSel() {
  if (!D.sel.size) return;
  const gone = new Set(D.sel);
  D.model.items = D.model.items.filter(it => {
    if (gone.has(it.id)) return false;
    if (it.type === 'edge' && ((it.from.id && gone.has(it.from.id)) || (it.to.id && gone.has(it.to.id)))) return false;
    return true;
  });
  D.sel.clear();
  deCommit();
  deRenderAll();
}
function deSelectAll() {
  D.sel = new Set(D.model.items.map(it => it.id));
  deRenderOverlay(); deRenderProps(); deUpdateChrome();
}
/** Copies of the selection (ids remapped, connections kept inside). */
function deCloneItems(items, offset) {
  const shapes = deShapes();
  const map = new Map();
  const out = [];
  const prefixOf = (it) => it.type === 'shape' ? 's' : it.type === 'pen' ? 'p' : (it.kind === 'line' ? 'l' : 'e');
  const taken = new Set(D.model.items.map(i => i.id));
  const fresh = (prefix) => {
    let k = 1;
    for (const id of taken) { const m = new RegExp('^' + prefix + '(\\d+)$').exec(id); if (m) k = Math.max(k, parseInt(m[1], 10) + 1); }
    const id = prefix + k;
    taken.add(id);
    return id;
  };
  for (const it of items) if (it.type === 'shape') map.set(it.id, fresh('s'));
  for (const it of items) {
    const c = JSON.parse(JSON.stringify(it));
    if (it.type === 'shape') { c.id = map.get(it.id); c.x += offset; c.y += offset; }
    else if (it.type === 'pen') { c.id = fresh('p'); c.pts = c.pts.map(p => [p[0] + offset, p[1] + offset]); }
    else {
      c.id = fresh(prefixOf(it));
      const g = TD.edgeGeom(it, shapes, 0, 0);
      const fix = (end, pt) => {
        if (end.id !== undefined && map.has(end.id)) return { id: map.get(end.id), side: end.side };
        const p = end.id !== undefined ? pt : [end.x, end.y];
        return { x: p[0] + offset, y: p[1] + offset };
      };
      c.from = fix(it.from, g ? g.line[0] : [0, 0]);
      c.to = fix(it.to, g ? g.line[g.line.length - 1] : [0, 0]);
      c.via = c.via.map(p => [p[0] + offset, p[1] + offset]);
    }
    out.push(c);
  }
  return out;
}
function deDuplicateSel(offset) {
  const copies = deCloneItems(deSelItems(), offset === undefined ? D.gridSize : offset);
  D.model.items.push(...copies);
  D.sel = new Set(copies.map(c => c.id));
  return copies;
}
function deCopy() {
  const items = deSelItems();
  if (!items.length) return null;
  const text = items.map(TD.serializeItem).join('\n') + '\n';
  deClipboard = { items: JSON.parse(JSON.stringify(items)), shapes: Array.from(deShapes().values()), text, pastes: 0 };
  return text;
}
function dePasteItems(items, fromInternal) {
  // Edges that point to shapes outside the copied set keep their position.
  const saved = D.model;
  if (fromInternal && deClipboard) {
    D.model = { canvas: saved.canvas, raw: saved.raw, items: saved.items.concat(deClipboard.shapes.filter(s => !saved.items.some(i => i.id === s.id))) };
  }
  deClipboard && fromInternal && (deClipboard.pastes += 1);
  const offset = fromInternal && deClipboard ? D.gridSize * deClipboard.pastes : D.gridSize;
  const copies = deCloneItems(items, offset);
  D.model = saved;
  D.model.items.push(...copies);
  D.sel = new Set(copies.map(c => c.id));
  deCommit();
  deRenderAll();
}
function deOnCopy(e) {
  if (!D.open || D.editing) return;
  const text = deCopy();
  if (text && e.clipboardData) { e.clipboardData.setData('text/plain', text); e.preventDefault(); }
}
function deOnCut(e) {
  if (!D.open || D.editing) return;
  clearTimeout(D.clipFallback);
  deOnCopy(e);
  deDeleteSel();
}
function deOnPaste(e) {
  if (!D.open || D.editing) return;
  clearTimeout(D.clipFallback);
  const text = e.clipboardData ? e.clipboardData.getData('text/plain') : '';
  e.preventDefault();
  if (deClipboard && (!text || text === deClipboard.text)) { dePasteItems(deClipboard.items, true); return; }
  // Drawing source (e.g. copied from a ```drawing block) becomes elements;
  // anything else is pasted as a text element.
  const parsed = TD.parse(text || '');
  if (parsed.items.length && !parsed.raw.length) { dePasteItems(parsed.items, false); return; }
  if (text && text.trim()) {
    // Plain text becomes a text element at the pointer.
    const p = D.lastPointer || [0, 0];
    const it = deAddShape('text', deSnapV(p[0]), deSnapV(p[1]), Math.min(400, Math.max(80, TD.textWidth(text.split('\n')[0], 14) + 20)), 40, {});
    it.text = text.trim();
    D.sel = new Set([it.id]);
    deCommit();
    deRenderAll();
  } else if (deClipboard) {
    dePasteItems(deClipboard.items, true);
  }
}
function deReorder(mode) {
  const items = D.model.items;
  const sel = items.filter(it => D.sel.has(it.id));
  if (!sel.length) return;
  const rest = items.filter(it => !D.sel.has(it.id));
  if (mode === 'front') D.model.items = rest.concat(sel);
  else if (mode === 'back') D.model.items = sel.concat(rest);
  else {
    const arr = items.slice();
    const idxs = arr.map((it, i) => (D.sel.has(it.id) ? i : -1)).filter(i => i >= 0);
    if (mode === 'forward') {
      for (let k = idxs.length - 1; k >= 0; k--) {
        const i = idxs[k];
        if (i + 1 < arr.length && !D.sel.has(arr[i + 1].id)) [arr[i], arr[i + 1]] = [arr[i + 1], arr[i]];
      }
    } else {
      for (const i of idxs) if (i > 0 && !D.sel.has(arr[i - 1].id)) [arr[i], arr[i - 1]] = [arr[i - 1], arr[i]];
    }
    D.model.items = arr;
  }
  deCommit();
  deRenderAll();
}
function deAlign(mode) {
  const shapes = deSelItems().filter(it => it.type === 'shape');
  if (shapes.length < 2) return;
  const x0 = Math.min(...shapes.map(s => s.x)), x1 = Math.max(...shapes.map(s => s.x + s.w));
  const y0 = Math.min(...shapes.map(s => s.y)), y1 = Math.max(...shapes.map(s => s.y + s.h));
  if (mode === 'dist-h' || mode === 'dist-v') {
    if (shapes.length < 3) return;
    const horiz = mode === 'dist-h';
    const sorted = shapes.slice().sort((a, b) => (horiz ? a.x - b.x : a.y - b.y));
    const total = sorted.reduce((s, it) => s + (horiz ? it.w : it.h), 0);
    const gap = ((horiz ? x1 - x0 : y1 - y0) - total) / (sorted.length - 1);
    let cur = horiz ? x0 : y0;
    for (const it of sorted) {
      if (horiz) { it.x = cur; cur += it.w + gap; } else { it.y = cur; cur += it.h + gap; }
    }
  } else {
    for (const s of shapes) {
      if (mode === 'left') s.x = x0;
      else if (mode === 'center') s.x = (x0 + x1) / 2 - s.w / 2;
      else if (mode === 'right') s.x = x1 - s.w;
      else if (mode === 'top') s.y = y0;
      else if (mode === 'middle') s.y = (y0 + y1) / 2 - s.h / 2;
      else if (mode === 'bottom') s.y = y1 - s.h;
    }
  }
  deCommit();
  deRenderAll();
}
function deNudge(dx, dy) {
  if (!D.sel.size) return;
  deMoveSelection(JSON.parse(JSON.stringify(deMoveSet())), dx, dy);
  deCommit();
  deRenderAll();
}

/* ── keyboard ──────────────────────────────────────────────── */
function deKeyDown(e) {
  if (!D.open) return;
  const t = e.target;
  const inField = t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
  const mod = e.ctrlKey || e.metaKey;
  const k = e.key;
  const kl = (k || '').toLowerCase();
  if (inField) {
    const isSave = mod && kl === 's';
    if (D.editing && t === D.editEl && (k === 'Escape' || (k === 'Enter' && mod))) {
      e.preventDefault(); e.stopImmediatePropagation(); deCommitEdit(); return;
    }
    if (isSave) { e.preventDefault(); e.stopImmediatePropagation(); if (D.editing) deCommitEdit(); deApply(true); return; }
    if (k === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); t.blur(); D.stage.focus(); return; }
    if (k === 'Enter' && t.classList.contains('de-lib-search')) { e.preventDefault(); e.stopImmediatePropagation(); deLibPickFirst(); return; }
    e.stopImmediatePropagation();
    return;
  }
  e.stopImmediatePropagation();
  if (t && t.tagName === 'BUTTON' && t !== D.stage && (k === 'Enter' || k === ' ')) return;
  if (k === ' ') { e.preventDefault(); if (!D.spaceHeld) { D.spaceHeld = true; deUpdateChrome(); } return; }
  if (mod) {
    // Clipboard keys are left to the browser so copy/cut/paste events fire.
    // If the webview doesn't fire the event (no clipboard access), the
    // internal clipboard still works through these fallbacks.
    if (kl === 'c') { deCopy(); return; }
    if (kl === 'x') {
      clearTimeout(D.clipFallback);
      D.clipFallback = setTimeout(() => { if (deCopy()) deDeleteSel(); }, 80);
      return;
    }
    if (kl === 'v') {
      clearTimeout(D.clipFallback);
      D.clipFallback = setTimeout(() => { if (deClipboard) dePasteItems(deClipboard.items, true); }, 80);
      return;
    }
    e.preventDefault();
    if (kl === 'z' && !e.shiftKey) deUndo();
    else if (kl === 'y' || (kl === 'z' && e.shiftKey)) deRedo();
    else if (kl === 's') deApply(true);
    else if (kl === 'a') deSelectAll();
    else if (kl === 'd') { if (D.sel.size) { deDuplicateSel(); deCommit(); deRenderAll(); } }
    else if (kl === 'enter') deSaveAndClose();
    else if (kl === '0') deSetZoom(1);
    else if (kl === '=' || kl === '+') deZoomBy(1.2);
    else if (kl === '-' || kl === '_') deZoomBy(1 / 1.2);
    else if (k === ']' || e.code === 'BracketRight') deReorder(e.shiftKey ? 'front' : 'forward');
    else if (k === '[' || e.code === 'BracketLeft') deReorder(e.shiftKey ? 'back' : 'backward');
    return;
  }
  if (k === 'Escape') {
    e.preventDefault();
    if (!D.menu.hidden) { deHideMenu(); return; }
    if (D.drag) { D.drag = null; deRestore(D.committed); return; }
    if (D.tool !== 'select') { deSetTool('select'); return; }
    if (D.sel.size) { D.sel.clear(); deRenderAll(); return; }
    // Never throw work away on a stray Esc: with unsaved changes the
    // editor stays open (Save or Cancel decide).
    if (deIsDirty()) { deStatus('Unsaved changes — Save (Ctrl+Enter) or Cancel'); return; }
    deClose(true);
    return;
  }
  if (k === 'Delete' || k === 'Backspace') { e.preventDefault(); deDeleteSel(); return; }
  if (k === 'Enter' || k === 'F2') {
    e.preventDefault();
    const it = D.sel.size === 1 ? deSelItems()[0] : null;
    if (it && it.type !== 'pen') deStartEdit(it.id);
    return;
  }
  if (k.startsWith('Arrow')) {
    e.preventDefault();
    const step = e.shiftKey ? D.gridSize : 1;
    const dx = k === 'ArrowLeft' ? -step : k === 'ArrowRight' ? step : 0;
    const dy = k === 'ArrowUp' ? -step : k === 'ArrowDown' ? step : 0;
    deNudge(dx, dy);
    return;
  }
  if (e.shiftKey && e.code === 'Digit1') { e.preventDefault(); deFit(); return; }
  if (e.altKey) return;
  const tool = DE_TOOLS.find(x => x.key && x.key.toLowerCase() === kl);
  if (tool) { e.preventDefault(); deSetTool(tool.id); return; }
  if (kl === 'i') { e.preventDefault(); deToggleLib(); return; }
  if (kl === 'o') { e.preventDefault(); deSetTool('ellipse'); }
}
function deKeyUp(e) {
  if (!D.open) return;
  if (e.key === ' ') { D.spaceHeld = false; deUpdateChrome(); }
}

/* ── context menu ──────────────────────────────────────────── */
function deContextMenu(e) {
  e.preventDefault();
  if (D.editing) deCommitEdit();
  const id = deHitItem(e.target);
  if (id && !D.sel.has(id)) { D.sel = new Set([id]); deRenderAll(); }
  if (!id && D.sel.size && !e.shiftKey) { D.sel.clear(); deRenderAll(); }
  D.lastPointer = deToWorld(e.clientX, e.clientY);
  const has = D.sel.size > 0;
  const one = D.sel.size === 1 ? deSelItems()[0] : null;
  const items = [];
  if (one && one.type !== 'pen') items.push(['edit', 'Edit text', 'Enter']);
  if (has) items.push(['duplicate', 'Duplicate', 'Ctrl+D'], ['copy', 'Copy', 'Ctrl+C']);
  if (deClipboard) items.push(['paste', 'Paste', 'Ctrl+V']);
  if (has) items.push(['-'], ['front', 'Bring to front', 'Ctrl+Shift+]'], ['back', 'Send to back', 'Ctrl+Shift+['], ['-'], ['delete', 'Delete', 'Del']);
  if (!has) items.push(['text', 'Add text here', 'Dbl-click'], ['all', 'Select all', 'Ctrl+A']);
  D.menu.innerHTML = items.map(([a, l, k]) => a === '-' ? '<div class="de-menu-sep"></div>' :
    `<button data-m="${a}"><span>${deEsc(l)}</span><kbd>${deEsc(k || '')}</kbd></button>`).join('');
  const r = D.stage.getBoundingClientRect();
  D.menu.hidden = false;
  const mw = D.menu.offsetWidth, mh = D.menu.offsetHeight;
  D.menu.style.left = Math.min(e.clientX - r.left, r.width - mw - 4) + 'px';
  D.menu.style.top = Math.min(e.clientY - r.top, r.height - mh - 4) + 'px';
}
function deHideMenu() { if (D.menu) D.menu.hidden = true; }
function deMenuClick(e) {
  const b = e.target.closest('[data-m]');
  if (!b) return;
  deHideMenu();
  const a = b.dataset.m;
  if (a === 'edit') { const it = deSelItems()[0]; if (it) deStartEdit(it.id); }
  else if (a === 'duplicate') { deDuplicateSel(); deCommit(); deRenderAll(); }
  else if (a === 'copy') deCopy();
  else if (a === 'paste' && deClipboard) dePasteItems(deClipboard.items, true);
  else if (a === 'front') deReorder('front');
  else if (a === 'back') deReorder('back');
  else if (a === 'delete') deDeleteSel();
  else if (a === 'all') deSelectAll();
  else if (a === 'text') {
    const p = D.lastPointer || [0, 0];
    const [tw_, th_] = DE_SIZE.text;
    const it = deAddShape('text', deSnapV(p[0] - tw_ / 2), deSnapV(p[1] - th_ / 2), tw_, th_, {});
    deStartEdit(it.id);
  }
}

/* ── properties panel ──────────────────────────────────────── */
function deSwatches(prop, current, opts) {
  const o = opts || {};
  let h = '<div class="de-swatches">';
  if (o.auto) h += `<button class="de-sw de-sw-auto${!current ? ' on' : ''}" data-p="${prop}" data-v="" title="Theme colour">A</button>`;
  if (o.none) h += `<button class="de-sw de-sw-none${current === 'none' ? ' on' : ''}" data-p="${prop}" data-v="none" title="None"></button>`;
  for (const c of DE_COLORS) {
    h += `<button class="de-sw${current && current.toLowerCase() === c ? ' on' : ''}" data-p="${prop}" data-v="${c}" style="background:${c}" title="${c}"></button>`;
  }
  const hex = current && /^#[0-9a-f]{6}$/i.test(current) ? current : '#5f7de0';
  h += `<label class="de-sw de-sw-custom" title="Custom colour"><input type="color" data-p="${prop}" value="${hex}"></label>`;
  return h + '</div>';
}
function deSeg(prop, current, options) {
  return '<div class="de-seg">' + options.map(([v, label, title]) =>
    `<button class="${current === v ? 'on' : ''}" data-p="${prop}" data-v="${v}" title="${deEsc(title || label)}">${label}</button>`).join('') + '</div>';
}
function deRange(prop, current, min, max, step, def) {
  // `current` comes from the Markdown source: escape it.
  const v = deEsc(current === undefined || current === '' ? def : current);
  return `<div class="de-range"><input type="range" data-p="${prop}" min="${min}" max="${max}" step="${step}" value="${v}"><input type="number" data-p="${prop}" min="${min}" max="${max}" step="${step}" value="${v}"></div>`;
}
/** Boolean attribute as the renderer reads it (1 / true / yes). */
const deFlag = (v) => v === '1' || v === 'true' || v === 'yes';
const deRow = (label, html) => `<div class="de-row"><label>${label}</label>${html}</div>`;
const deWide = (label, html) => `<div class="de-row de-wide"><label>${label}</label>${html}</div>`;

function deRenderProps() {
  if (!D.props) return;
  const items = deSelItems();
  let h = '';
  if (!items.length) {
    const bg = D.model.canvas.bg || '';
    h += '<h4>Drawing</h4>';
    h += deWide('Background', deSwatches('canvas.bg', bg, { auto: true }));
    h += deRow('Grid size', `<input type="number" class="de-num" data-p="gridsize" min="5" max="100" step="5" value="${D.gridSize}">`);
    h += deRow('New connectors', deSeg('pref.route', localStorage.getItem('tengwar-drawing-route') || 'orthogonal',
      [['straight', 'Straight'], ['orthogonal', 'Elbow'], ['curved', 'Curved']]));
    const keys = [
      ['V', 'select'], ['H / Space', 'pan'], ['R  U  E  D', 'rect, rounded, ellipse, diamond'],
      ['N  T', 'note, text'], ['A  L  P', 'arrow, line, pen'],
      ['Dbl-click', 'edit text / new text'], ['Drag a blue dot', 'connect shapes'],
      ['I', 'symbol library'], ['Ctrl+D', 'duplicate'], ['Alt+drag', 'copy'], ['Shift', 'square / keep ratio (icons: free)'],
      ['Alt', 'no snapping'], ['Ctrl+wheel', 'zoom'], ['Shift+1', 'fit'],
      ['Ctrl+S', 'write + save file'], ['Ctrl+Enter', 'save & close'],
    ];
    h += '<h4>Shortcuts</h4><div class="de-keys">' +
      keys.map(([k, d]) => `<kbd>${deEsc(k)}</kbd><span>${deEsc(d)}</span>`).join('') + '</div>';
    deSetPropsHTML(h);
    return;
  }
  const first = items[0];
  const a = first.attrs;
  const shapes = items.filter(i => i.type === 'shape');
  const edges = items.filter(i => i.type === 'edge');
  const pens = items.filter(i => i.type === 'pen');
  const firstSym = first.type === 'shape' ? TD.symbol(first.kind) : null;
  const title = items.length === 1 ? (firstSym ? firstSym.label : first.type === 'shape' ? first.kind : first.type === 'edge' ? first.kind : 'freehand') : items.length + ' elements';
  h += `<h4>${deEsc(title.charAt(0).toUpperCase() + title.slice(1))}<span class="de-id">${items.length === 1 ? deEsc(first.id) : ''}</span></h4>`;
  if (shapes.length) {
    const s = shapes[0];
    const sym = TD.symbol(s.kind);
    // A symbol can be swapped for another one of its group (AND gate → OR gate …).
    const kinds = sym ? TD.symbols().filter(m => m.category === sym.category).map(m => [m.name, m.label]) : DE_KINDS.map(k => [k, k]);
    h += deRow(sym ? 'Symbol' : 'Shape', '<select data-p="kind">' + kinds.map(([k, l]) => `<option value="${k}"${k === s.kind ? ' selected' : ''}>${deEsc(l)}</option>`).join('') + '</select>');
    h += deWide('Fill', deSwatches('fill', s.attrs.fill, { auto: true, none: true }));
  }
  h += deWide(shapes.length ? 'Line' : 'Colour', deSwatches('stroke', a.stroke, { auto: true, none: shapes.length > 0 }));
  h += deRow('Width', deRange('sw', a.sw, 0, 12, 0.5, first.type === 'pen' ? 2 : 1.5));
  h += deRow('Style', deSeg('dash', a.dash || '', [['', 'Solid'], ['dashed', 'Dashed'], ['dotted', 'Dotted']]));
  if (shapes.length && shapes.every(s => s.kind === 'rect' || s.kind === 'text')) h += deRow('Corners', deRange('radius', shapes[0].attrs.radius, 0, 40, 1, 0));
  h += deRow('Opacity', deRange('opacity', a.opacity, 0.1, 1, 0.05, 1));
  if (edges.length) {
    const ed = edges[0];
    h += '<h4>Route &amp; ends</h4>';
    h += deRow('Route', deSeg('route', ed.attrs.route || 'straight', [['straight', 'Straight'], ['orthogonal', 'Elbow'], ['curved', 'Curved']]));
    const headSel = (p, cur) => `<select data-p="${p}">` + DE_HEADS.map(x => `<option value="${x}"${x === cur ? ' selected' : ''}>${x}</option>`).join('') + '</select>';
    h += deRow('Start', headSel('start', ed.attrs.start || 'none'));
    h += deRow('End', headSel('end', ed.attrs.end || (ed.kind === 'arrow' ? 'arrow' : 'none')));
    h += `<div class="de-btns"><button data-a="swap">Reverse</button><button data-a="clearvia"${ed.via.length ? '' : ' disabled'}>Clear bends</button></div>`;
  }
  if (shapes.length || edges.length) {
    const tt = shapes[0] || edges[0];
    h += '<h4>Text</h4>';
    const bold = deFlag(tt.attrs.bold), italic = deFlag(tt.attrs.italic);
    h += deRow('Size', `<div class="de-inline"><input type="number" class="de-num" data-p="size" min="6" max="120" step="1" value="${deEsc(tt.attrs.size || (tt.type === 'edge' ? 12 : 14))}">` +
      `<button class="de-tog${bold ? ' on' : ''}" data-p="bold" data-v="${bold ? '' : '1'}" title="Bold"><b>B</b></button>` +
      `<button class="de-tog${italic ? ' on' : ''}" data-p="italic" data-v="${italic ? '' : '1'}" title="Italic"><i>I</i></button></div>`);
    h += deWide('Text colour', deSwatches('color', tt.attrs.color, { auto: true }));
    if (shapes.length) {
      h += deRow('Align', deSeg('align', shapes[0].attrs.align || 'center', [['left', '⟸', 'Left'], ['center', '≡', 'Centre'], ['right', '⟹', 'Right']]));
      h += deRow('Vertical', deSeg('valign', shapes[0].attrs.valign || 'middle', [['top', '⤒', 'Top'], ['middle', '↕', 'Middle'], ['bottom', '⤓', 'Bottom']]));
    }
  }
  if (items.length === 1 && first.type === 'shape') {
    const f = (p, v) => `<input type="number" class="de-num" data-p="${p}" step="1" value="${TD.n(v)}">`;
    h += '<h4>Geometry</h4>';
    h += `<div class="de-geo"><label>X ${f('geo.x', first.x)}</label><label>Y ${f('geo.y', first.y)}</label><label>W ${f('geo.w', first.w)}</label><label>H ${f('geo.h', first.h)}</label></div>`;
  }
  h += '<h4>Arrange</h4><div class="de-btns">' +
    '<button data-a="front" title="Ctrl+Shift+]">To front</button><button data-a="back" title="Ctrl+Shift+[">To back</button>' +
    '<button data-a="dup" title="Ctrl+D">Duplicate</button><button data-a="del" class="danger" title="Delete">Delete</button></div>';
  if (shapes.length >= 2) {
    h += '<div class="de-btns de-align">' +
      [['left', 'Left'], ['center', 'Centre'], ['right', 'Right'], ['top', 'Top'], ['middle', 'Middle'], ['bottom', 'Bottom']]
        .map(([m, l]) => `<button data-align="${m}">${l}</button>`).join('') +
      (shapes.length >= 3 ? '<button data-align="dist-h">Space H</button><button data-align="dist-v">Space V</button>' : '') + '</div>';
  }
  if (pens.length && items.length === pens.length) h += '<p class="de-tip">Tip: the pen tool keeps its last colour and width.</p>';
  deSetPropsHTML(h);
}
/** Replacing the panel while the pointer is on one of its buttons would
 *  swallow the click, so unchanged markup is left alone. */
function deSetPropsHTML(h) {
  deSetHTML(D.props, 'propsHTML', h);
}

function deApplyProp(prop, value) {
  const items = deSelItems();
  if (prop === 'canvas.bg') {
    if (value) D.model.canvas.bg = value; else delete D.model.canvas.bg;
    return;
  }
  if (prop === 'pref.route') { localStorage.setItem('tengwar-drawing-route', value); return; }
  if (prop === 'gridsize') {
    const g = parseInt(value, 10);
    if (g >= 5 && g <= 100) { D.gridSize = g; deApplyView(); }
    return;
  }
  for (const it of items) {
    if (prop.startsWith('geo.')) {
      if (it.type !== 'shape') continue;
      const k = prop.slice(4), v = parseFloat(value);
      if (!isFinite(v)) continue;
      it[k] = (k === 'w' || k === 'h') ? Math.max(4, v) : v;
      continue;
    }
    if (prop === 'kind') {
      if (it.type !== 'shape') continue;
      const to = TD.symbol(value);
      if (to && to.fixed && it.kind !== value) it.h = Math.round(it.w * to.size[1] / to.size[0] * 2) / 2;
      it.kind = value;
      continue;
    }
    const shapeOnly = ['fill', 'radius', 'align', 'valign'];
    const edgeOnly = ['route', 'start', 'end'];
    if (shapeOnly.includes(prop) && it.type !== 'shape') continue;
    if (edgeOnly.includes(prop) && it.type !== 'edge') continue;
    if (['size', 'bold', 'italic', 'color'].includes(prop) && it.type === 'pen') continue;
    // Default values are dropped so the Markdown source stays short.
    if (value === '' || value === undefined || value === null || deIsDefault(it, prop, String(value))) delete it.attrs[prop];
    else it.attrs[prop] = String(value);
    if (prop === 'route') localStorage.setItem('tengwar-drawing-route', value || 'straight');
    if (it.type === 'pen') {
      if (prop === 'stroke') localStorage.setItem('tengwar-drawing-pen-color', value || '');
      if (prop === 'sw') localStorage.setItem('tengwar-drawing-pen-sw', value || '2');
    }
  }
}
function deIsDefault(it, prop, v) {
  const x = parseFloat(v);
  switch (prop) {
    case 'opacity': return x >= 1;
    case 'radius': return x === 0;
    case 'sw': return x === (it.type === 'pen' ? 2 : 1.5);
    case 'size': return x === (it.type === 'edge' ? 12 : 14);
    case 'align': return v === 'center';
    case 'valign': return v === 'middle';
    case 'route': return v === 'straight';
    case 'start': return v === 'none';
    case 'end': return v === (it.kind === 'arrow' ? 'arrow' : 'none');
    case 'bold': case 'italic': return !deFlag(v);
    default: return false;
  }
}
function dePropsClick(e) {
  const b = e.target.closest('button');
  if (!b || b.disabled) return;
  if (b.dataset.p !== undefined) {
    deApplyProp(b.dataset.p, b.dataset.v);
    deCommit();
    deRenderAll();
    return;
  }
  switch (b.dataset.a) {
    case 'front': deReorder('front'); break;
    case 'back': deReorder('back'); break;
    case 'dup': deDuplicateSel(); deCommit(); deRenderAll(); break;
    case 'del': deDeleteSel(); break;
    case 'swap':
      // Reverse the direction: the ends trade places, the heads stay
      // "start" and "end" — so the arrowhead now points the other way.
      for (const it of deSelItems()) {
        if (it.type !== 'edge') continue;
        [it.from, it.to] = [it.to, it.from];
        it.via.reverse();
      }
      deCommit(); deRenderAll(); break;
    case 'clearvia':
      for (const it of deSelItems()) if (it.type === 'edge') it.via = [];
      deCommit(); deRenderAll(); break;
  }
  if (b.dataset.align) deAlign(b.dataset.align);
}
function dePropsInput(e, final) {
  const el = e.target;
  const p = el.dataset && el.dataset.p;
  if (!p) return;
  let v = el.value;
  if (el.type === 'number' && v === '') return;
  deApplyProp(p, v);
  if (el.type === 'range') {
    const twin = el.parentNode.querySelector('input[type="number"]');
    if (twin) twin.value = v;
  }
  if (final) { deCommit(); deRenderAll(); }
  else deScheduleRender();
}

/* ═══════════════════════════════════════════════════════════════
   PART 3 — INTEGRATION WITH THE MARKDOWN EDITOR

   A drawing lives in the document as

       ```drawing
       rect s1 40,40 140x70 "Start"
       arrow e1 s1 -> s2
       ```

   The preview tags every rendered drawing with its position among the
   document's drawing fences (data-drawing-index) and its source
   (data-mermaid). Edits are written back into exactly that fence; the
   source acts as a check, so a stale index can never overwrite a
   different block.
   ═══════════════════════════════════════════════════════════════ */

/** End offset of a leading YAML front matter block (mirrors
 *  strip_frontmatter in markdown.rs), or 0. */
function frontMatterEnd(text) {
  if (!text.startsWith('---\n')) return 0;
  let i = 4;
  for (;;) {
    const j = text.indexOf('\n', i);
    const line = text.slice(i, j < 0 ? text.length : j);
    if (line === '---') return j < 0 ? text.length : j + 1;
    if (j < 0) return 0;
    i = j + 1;
  }
}

function stripIndent(line, n) {
  let k = 0;
  while (k < n && line[k] === ' ') k++;
  return line.slice(k);
}

/**
 * Fenced code blocks of `text` in document order. Each entry has the
 * offsets of the opening line (`start`) and the end of the closing line
 * (`end`), the fence character / length / indentation, the info string,
 * and the content lines with the fence's indentation removed (CommonMark
 * rules; fences inside list items are found, ones inside block quotes
 * are not).
 */
function findFences(text) {
  const out = [];
  let pos = frontMatterEnd(text);
  let open = null;
  while (pos <= text.length) {
    const nl = text.indexOf('\n', pos);
    const end = nl < 0 ? text.length : nl;
    const line = text.slice(pos, end);
    if (!open) {
      const m = /^( *)(`{3,}|~{3,})(.*)$/.exec(line);
      if (m && !(m[2][0] === '`' && m[3].includes('`'))) {
        const info = m[3].trim();
        open = { start: pos, indent: m[1].length, ch: m[2][0], len: m[2].length, info,
          lang: info.split(/\s+/)[0] || '', body: [] };
      }
    } else {
      const t = line.trim();
      if (t.length >= open.len && t[0] === open.ch && /^(`+|~+)$/.test(t)) {
        open.end = end;
        out.push(open);
        open = null;
      } else {
        open.body.push(stripIndent(line, open.indent));
      }
    }
    if (nl < 0) break;
    pos = nl + 1;
  }
  if (open) { open.end = text.length; open.unclosed = true; out.push(open); }
  return out;
}

function findLangFences(text, lang) {
  return findFences(text).filter(f => f.lang === lang);
}
function findDrawingFences(text) { return findLangFences(text, 'drawing'); }
function fenceBody(f) { return f.body.length ? f.body.join('\n') + '\n' : ''; }
function normBody(s) {
  return String(s).split('\n').map(l => l.replace(/\s+$/, '')).join('\n').replace(/^\n+|\n+$/g, '');
}

/** The `lang` fence for (index, source), or null if it is gone. The
 *  source is the check: a stale index never hits a different block. */
function locateFence(text, lang, index, body) {
  const all = findLangFences(text, lang);
  const want = normBody(body);
  if (all[index] && normBody(fenceBody(all[index])) === want) return all[index];
  let best = null;
  all.forEach((f, i) => {
    if (normBody(fenceBody(f)) !== want) return;
    if (!best || Math.abs(i - index) < Math.abs(best.i - index)) best = { f, i };
  });
  return best ? best.f : null;
}
function locateDrawing(text, index, body) { return locateFence(text, 'drawing', index, body); }

/** A fence long enough that no content line can close it. */
function fenceFor(body, ch, minLen) {
  let len = Math.max(3, minLen);
  for (const l of body.split('\n')) {
    const t = l.trim();
    if (t.length >= 3 && t[0] === ch && t.split('').every(c => c === ch)) len = Math.max(len, t.length + 1);
  }
  return ch.repeat(len);
}
function buildFence(body, indent, ch, len, info) {
  const fence = fenceFor(body, ch, len);
  const pad = ' '.repeat(indent);
  const content = body.replace(/\n$/, '');
  const lines = content ? content.split('\n').map(l => (l && indent ? pad + l : l)) : [];
  return pad + fence + info + '\n' + (lines.length ? lines.join('\n') + '\n' : '') + pad + fence;
}

/** `text` with fence `f` replaced by a drawing fence holding `body`. */
function replaceFence(text, f, body) {
  return text.slice(0, f.start) + buildFence(body, f.indent, f.ch, f.len, f.info || 'drawing') + text.slice(f.end);
}

/**
 * Inserts a new fence (```drawing unless `info` says otherwise) at `pos`:
 * on a line boundary, after any code block or front matter the position
 * falls into, with a blank line on both sides. Returns { text, start }.
 */
function insertFenceAt(text, pos, body, info) {
  pos = Math.max(0, Math.min(pos, text.length));
  pos = Math.max(pos, frontMatterEnd(text));
  for (const f of findFences(text)) {
    if (pos > f.start && pos <= f.end) { pos = f.end; break; }
  }
  if (pos > 0 && text[pos - 1] !== '\n') {
    const nl = text.indexOf('\n', pos);
    pos = nl < 0 ? text.length : nl;
  }
  const before = text.slice(0, pos), after = text.slice(pos);
  const block = buildFence(body, 0, '`', 3, info || 'drawing');
  const pre = !before ? '' : before.endsWith('\n\n') ? '' : before.endsWith('\n') ? '\n' : '\n\n';
  const post = !after ? '\n' : after.startsWith('\n\n') ? '' : after.startsWith('\n') ? '\n' : '\n\n';
  return { text: before + pre + block + post + after, start: before.length + pre.length };
}

/** Title for the editor window: "Drawing — notes.md". */
function drawingEditorTitle() {
  const tab = activeTabId ? tabs.get(activeTabId) : null;
  return 'Drawing' + (tab && tab.name ? ' — ' + tab.name : '');
}

/**
 * Writes `body` into the document for `ref` ({index, body} for an
 * existing ```lang block, {insertAt} for a new one). Afterwards `ref`
 * points at the written fence, so further saves from the same editor
 * session update that block instead of inserting another one.
 */
async function applyFenceToEditor(ref, body, lang) {
  lang = lang || 'drawing';
  const what = lang === 'drawing' ? 'drawing' : 'diagram';
  await vimQueue;
  if (blockModeEnabled && editingBlockIdx >= 0) await commitBlockEdit();
  if (ref.tabId !== activeTabId) {
    showToast('The ' + what + ' belongs to another tab — switch back to it to save', 'error');
    return false;
  }
  const text = editorTA.value;
  const sel0 = editorTA.selectionStart, sel1 = editorTA.selectionEnd;
  let next, start, caret0, caret1;
  if (ref.index === undefined) {
    const r = insertFenceAt(text, ref.insertAt, body, lang);
    next = r.text;
    start = r.start;
    caret0 = caret1 = start;          // inside the fence: Draw re-opens it
  } else {
    const f = locateFence(text, lang, ref.index, ref.body);
    if (!f) {
      showToast('Could not find the ' + what + ' in the document any more', 'error');
      return false;
    }
    next = replaceFence(text, f, body);
    start = f.start;
    const shift = (p) => (p <= f.start ? p : p >= f.end ? p + next.length - text.length : f.start);
    caret0 = shift(sel0);
    caret1 = shift(sel1);
  }
  if (next !== text) {
    if (typeof pushUndoSnapshot === 'function') pushUndoSnapshot(text);
    const st = editorTA.scrollTop;
    editorTA.value = next;
    editorTA.setSelectionRange(caret0, caret1);
    editorTA.scrollTop = st;
    // The next typing burst must not undo back past this change.
    if (typeof lastSessionValue !== 'undefined') lastSessionValue = next;
    _lastHighlightedText = null;
    updateHighlight();
    syncTextToBackend();
    markTabModified();
    debouncedRender();
    scheduleAutoSave();
    updateStatusbar();
    if (blockModeEnabled) await enterBlockMode();
  }
  ref.index = findLangFences(next, lang).findIndex(f => f.start === start);
  ref.body = body;
  delete ref.insertAt;
  return true;
}
function applyDrawingToEditor(ref, body) { return applyFenceToEditor(ref, body, 'drawing'); }

function openDrawingRef(ref, source) {
  openDrawingEditor({
    source,
    title: drawingEditorTitle(),
    onApply: (src) => applyDrawingToEditor(ref, src),
  });
}

/** Opens the editor for a rendered drawing (preview pane or block editor). */
async function openDrawingFromElement(el) {
  if (!el || isDrawingEditorOpen()) return;
  if (blockModeEnabled && editingBlockIdx >= 0) await commitBlockEdit();
  const body = (el.getAttribute('data-mermaid') || '').replace(/^drawing\n?/, '');
  let index = parseInt(el.getAttribute('data-drawing-index') || '0', 10) || 0;
  // In block mode every block is rendered on its own, so the index is
  // local to the block: add the drawings of the blocks above it.
  const blockEl = el.closest('#block-editor .block');
  if (blockEl) {
    const bi = parseInt(blockEl.dataset.idx, 10) || 0;
    for (let i = 0; i < bi && i < currentBlocks.length; i++) index += findDrawingFences(currentBlocks[i].raw).length;
  }
  if (!locateDrawing(editorTA.value, index, body)) {
    showToast('This drawing can only be edited as text (is it inside a quote?)', 'error');
    return;
  }
  openDrawingRef({ index, body, tabId: activeTabId }, body);
}

/** Where a new drawing goes: the caret, or in block mode the caret of
 *  the block being edited (else the end of the document). `caret` is
 *  false when there is no real caret to look for a drawing under. */
async function drawingCursorOffset() {
  if (!blockModeEnabled) return { pos: editorTA.selectionStart, caret: true };
  const idx = editingBlockIdx;
  if (idx < 0) return { pos: editorTA.value.length, caret: false };
  const ta = document.querySelector('#block-editor .block-edit');
  const caret = ta ? ta.selectionStart : 0;
  if (ta) currentBlocks[idx].raw = ta.value;
  await commitBlockEdit();
  if (idx >= currentBlocks.length) return { pos: editorTA.value.length, caret: false };
  const end = joinBlocks(currentBlocks.slice(0, idx + 1)).length;
  const raw = currentBlocks[idx].raw;
  return { pos: Math.max(0, end - raw.length) + Math.min(caret, raw.length), caret: true };
}

/**
 * Toolbar / shortcut entry point: edits the drawing under the cursor,
 * otherwise starts a new one that is inserted at the cursor on save.
 */
async function insertOrEditDrawing(forceNew) {
  if (isDrawingEditorOpen()) return;
  if (!activeTabId) { showToast('Open or create a file first', 'error'); return; }
  await vimQueue;
  const { pos, caret } = await drawingCursorOffset();
  const text = editorTA.value;
  if (!forceNew && caret) {
    const all = findDrawingFences(text);
    const i = all.findIndex(f => pos >= f.start && pos <= f.end);
    if (i >= 0) {
      const body = fenceBody(all[i]);
      openDrawingRef({ index: i, body, tabId: activeTabId }, body);
      return;
    }
  }
  openDrawingRef({ insertAt: pos, tabId: activeTabId }, '');
}
function insertDrawing() { return insertOrEditDrawing(true); }
function editDrawingAtCursor() { return insertOrEditDrawing(false); }

// The Draw button is wired in 42-diagram-editor.js: it edits the drawing
// or diagram at the cursor, or offers the gallery of things to insert.

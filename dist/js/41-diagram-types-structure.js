"use strict";

/* ═══════════════════════════════════════════════════════════════
   DIAGRAM TYPES — boxes and links

   Flowchart, sequence, class, state, entity relationship, mindmap,
   requirement, C4, git graph and block diagram: the types made of
   elements and the links between them, with the ID helpers they share.
   Each def() registers one type with the core in 41-diagram-data.js;
   the helpers come from its `kit`.
   ═══════════════════════════════════════════════════════════════ */

((K) => {
  const { def, S, T, oneLine, q, unq, splitTop, num, slug, uniqueId, IND, choice, filled,
    problem, kv } = K;

  /* ═══ shared by the structural diagrams ════════════════════════ */
  const BR = (v) => T(v).replace(/\r?\n/g, '<br/>');
  const UNBR = (v) => S(v).replace(/<br\s*\/?>/gi, '\n');
  const ID_RE = /^[\p{L}\p{N}_][\p{L}\p{N}_-]*$/u;
  // Free text → identifier, remembering what was typed so links that use
  // the typed text still find the element.
  function makeIds() {
    const used = new Set(), byKey = new Map(), lower = new Map();
    return {
      add(key, id) { byKey.set(key, id); if (!lower.has(key.toLowerCase())) lower.set(key.toLowerCase(), id); },
      fresh(text, reserved) {
        let base = ID_RE.test(T(text)) ? T(text) : slug(text, 'n');
        if (reserved && reserved.has(base.toLowerCase())) base += '_';
        return uniqueId(base, used);
      },
      claim(id) { used.add(id); },
      find(key) { key = T(key); return byKey.get(key) || lower.get(key.toLowerCase()) || null; },
    };
  }

  /* ═══ Flowchart ════════════════════════════════════════════════ */
  const FC_SHAPES = [
    ['rect', 'Rectangle', '[', ']'], ['round', 'Rounded', '(', ')'], ['stadium', 'Pill', '([', '])'],
    ['subroutine', 'Subroutine', '[[', ']]'], ['cylinder', 'Database', '[(', ')]'], ['circle', 'Circle', '((', '))'],
    ['double-circle', 'Double circle', '(((', ')))'], ['diamond', 'Decision', '{', '}'], ['hexagon', 'Hexagon', '{{', '}}'],
    ['parallelogram', 'Input / output', '[/', '/]'], ['parallelogram-alt', 'Input / output (left)', '[\\', '\\]'],
    ['trapezoid', 'Trapezoid', '[/', '\\]'], ['trapezoid-alt', 'Trapezoid (upside down)', '[\\', '/]'], ['asym', 'Flag', '>', ']'],
  ];
  const FC_SHAPE = new Map(FC_SHAPES.map((s) => [s[0], s]));
  // Same order as the Rust parser: longer openers first.
  const FC_OPENERS = [['(((', [[')))', 'double-circle']]], ['((', [['))', 'circle']]], ['([', [['])', 'stadium']]],
    ['[[', [[']]', 'subroutine']]], ['[(', [[')]', 'cylinder']]], ['[/', [['/]', 'parallelogram'], ['\\]', 'trapezoid']]],
    ['[\\', [['\\]', 'parallelogram-alt'], ['/]', 'trapezoid-alt']]], ['{{', [['}}', 'hexagon']]], ['[', [[']', 'rect']]],
    ['(', [[')', 'round']]], ['{', [['}', 'diamond']]], ['>', [[']', 'asym']]]];
  const FC_LINES = [['-->', 'Arrow'], ['---', 'Line'], ['-.->', 'Dotted arrow'], ['-.-', 'Dotted line'], ['==>', 'Thick arrow'],
    ['===', 'Thick line'], ['<-->', 'Arrows both ways'], ['--o', 'Circle end'], ['--x', 'Cross end'], ['~~~', 'Invisible']];
  const FC_RESERVED = new Set(['end', 'graph', 'subgraph', 'flowchart', 'style', 'class', 'classdef', 'click', 'linkstyle', 'direction']);
  const fcIdChar = (c) => c != null && /[\p{L}\p{N}_.]/u.test(c);

  function fcClean(s) {
    let t = T(s);
    if (t.length >= 2 && t[0] === '`' && t.endsWith('`')) t = t.slice(1, -1);
    return t.replace(/#(quot|lt|gt|amp|nbsp|\d+);/g, (m0, c) => ({ quot: '"', lt: '<', gt: '>', amp: '&', nbsp: ' ' })[c]
      || (/^\d+$/.test(c) ? String.fromCodePoint(+c) : m0));
  }
  // A label in Mermaid quotes; a double quote becomes #quot; (decoded by the renderer).
  const fcLabel = (v) => (/^[\p{L}\p{N} _.,!?'-]+$/u.test(T(v)) ? T(v) : '"' + BR(v).replace(/"/g, '#quot;') + '"');

  function fcSplitStatements(line) {
    const out = [];
    let cur = '', inQ = false, depth = 0;
    for (const c of line) {
      if (c === '"') inQ = !inQ;
      else if (!inQ && '[({'.includes(c)) depth++;
      else if (!inQ && ')]}'.includes(c)) depth--;
      else if (c === ';' && !inQ && depth <= 0) { out.push(cur); cur = ''; continue; }
      cur += c;
    }
    out.push(cur);
    return out;
  }

  function fcShape(cur) {
    const s = cur.s;
    for (const [open, closers] of FC_OPENERS) {
      if (!s.startsWith(open, cur.i)) continue;
      const save = cur.i;
      cur.i += open.length;
      let text = '', quoted = false;
      if (s[cur.i] === '"') {
        quoted = true;
        const e = s.indexOf('"', cur.i + 1);
        text = s.slice(cur.i + 1, e < 0 ? s.length : e);
        cur.i = e < 0 ? s.length : e + 1;
      }
      let best = null;
      for (const [close, shape] of closers) {
        const p = s.indexOf(close, cur.i);
        if (p >= 0 && (!best || p < best.p)) best = { p, close, shape };
      }
      if (!best) { cur.i = save; return null; }
      if (!quoted) text = s.slice(cur.i, best.p);
      cur.i = best.p + best.close.length;
      return { text: fcClean(text), shape: best.shape };
    }
    return null;
  }

  function fcNode(cur) {
    const s = cur.s, start = cur.i;
    while (cur.i < s.length) {
      const c = s[cur.i];
      if (fcIdChar(c)) cur.i++;
      else if (c === '-' && fcIdChar(s[cur.i + 1])) cur.i++;
      else break;
    }
    const id = s.slice(start, cur.i);
    if (!id) return null;
    const def = fcShape(cur);
    let cls = '';
    if (s.startsWith(':::', cur.i)) {
      cur.i += 3;
      const b = cur.i;
      while (cur.i < s.length && /[\w-]/.test(s[cur.i])) cur.i++;
      cls = s.slice(b, cur.i);
    }
    return { id, def, cls };
  }

  function fcBody(cur) {
    const s = cur.s, st = cur.i, c = s[cur.i];
    if (c === '~') {
      while (s[cur.i] === '~') cur.i++;
      if (cur.i - st >= 3) return { kind: 'invisible', len: cur.i - st };
    } else if (c === '=') {
      while (s[cur.i] === '=') cur.i++;
      if (cur.i - st >= 2 || s[cur.i] === '>') return { kind: 'thick', len: cur.i - st };
    } else if (c === '-') {
      cur.i++;
      if (s[cur.i] === '.') {
        while (s[cur.i] === '.') cur.i++;
        if (s[cur.i] === '-') cur.i++;
        return { kind: 'dotted', len: cur.i - st };
      }
      while (s[cur.i] === '-') cur.i++;
      if (cur.i - st >= 2 || s[cur.i] === '>') return { kind: 'solid', len: cur.i - st };
    }
    cur.i = st;
    return null;
  }

  function fcHead(cur) {
    const s = cur.s, c = s[cur.i];
    if (c === '>') { cur.i++; return 'arrow'; }
    if ((c === 'o' || c === 'x') && (cur.i + 1 >= s.length || /[\s|]/.test(s[cur.i + 1]))) { cur.i++; return c === 'o' ? 'circle' : 'cross'; }
    return '';
  }

  function fcEdge(cur) {
    const s = cur.s, save = cur.i;
    let start = '';
    if (s[cur.i] === '<') { start = 'arrow'; cur.i++; }
    else if ((s[cur.i] === 'o' || s[cur.i] === 'x') && '-=.'.includes(s[cur.i + 1] || '#')) { start = s[cur.i] === 'o' ? 'circle' : 'cross'; cur.i++; }
    const body = fcBody(cur);
    if (!body) { cur.i = save; return null; }
    let end = fcHead(cur), label = '';
    if (!end && body.len === 2 && /\s/.test(s[cur.i] || '')) {           // A -- text --> B
      const rest = s.slice(cur.i);
      const closers = { solid: ['-->', '---', '--o', '--x'], thick: ['==>', '===', '==o', '==x'], dotted: ['.->', '.-'] }[body.kind] || [];
      let best = null;
      for (const c of closers) { const p = rest.indexOf(c); if (p >= 0 && (!best || p < best.p)) best = { p, c }; }
      if (best) {
        label = rest.slice(0, best.p).trim();
        cur.i += best.p + best.c.length;
        while ('-=.'.includes(s[cur.i] || '#')) cur.i++;
        const last = best.c[best.c.length - 1];
        end = last === '>' ? 'arrow' : last === 'o' ? 'circle' : last === 'x' ? 'cross' : fcHead(cur);
      }
    }
    while (/\s/.test(s[cur.i] || '')) cur.i++;
    if (s[cur.i] === '|') {                                              // A -->|text| B
      const e = s.indexOf('|', cur.i + 1);
      label = unq(s.slice(cur.i + 1, e < 0 ? s.length : e));
      cur.i = e < 0 ? s.length : e + 1;
    }
    return { kind: body.kind, start, end, label: fcClean(label) };
  }

  function fcChain(line) {
    const cur = { s: line, i: 0 };
    const ws = () => { while (cur.i < line.length && /\s/.test(line[cur.i])) cur.i++; };
    const groups = [], ops = [];
    for (;;) {
      ws();
      const group = [];
      for (;;) {
        const spec = fcNode(cur);
        if (!spec) break;
        group.push(spec);
        ws();
        if (line[cur.i] === '&') { cur.i++; ws(); continue; }
        break;
      }
      if (!group.length) break;
      groups.push(group);
      ws();
      if (cur.i >= line.length) break;
      const op = fcEdge(cur);
      if (!op) break;
      ops.push(op);
    }
    ops.length = Math.min(ops.length, Math.max(0, groups.length - 1));
    return { groups, ops, rest: line.slice(cur.i).trim() };
  }

  function fcLineOp(e) {
    if (e.kind === 'invisible') return '~~~';
    if (e.kind === 'dotted') return e.end === 'arrow' ? '-.->' : '-.-';
    if (e.kind === 'thick') return e.end === 'arrow' ? '==>' : '===';
    if (e.start === 'arrow' && e.end === 'arrow') return '<-->';
    if (e.end === 'circle') return '--o';
    if (e.end === 'cross') return '--x';
    return e.end === 'arrow' ? '-->' : '---';
  }

  def({
    id: 'flowchart', name: 'Flowchart', group: 'Diagrams', desc: 'Steps, decisions and arrows', keyword: 'flowchart',
    match: (kw) => kw === 'flowchart' || kw === 'graph' || kw.startsWith('flowchart-'),
    options: [{ key: 'direction', label: 'Direction', type: 'choice', choices: choice([['TD', 'Top → down'], ['LR', 'Left → right'], ['BT', 'Bottom → up'], ['RL', 'Right → left']]) }],
    sheets: [
      { id: 'nodes', title: 'Boxes', columns: [
        { title: 'ID', type: 'text', width: 90, hint: 'Optional; links can also use the text' },
        { title: 'Text', type: 'text', width: 190 },
        { title: 'Shape', type: 'choice', width: 130, choices: choice(FC_SHAPES.map((s) => [s[0], s[1]])) },
        { title: 'Group', type: 'text', width: 120, hint: 'Boxes with the same group are framed together' },
      ] },
      { id: 'links', title: 'Arrows', columns: [
        { title: 'From', type: 'text', width: 130, hint: 'ID or text of a box' },
        { title: 'To', type: 'text', width: 130, hint: 'ID or text of a box' },
        { title: 'Label', type: 'text', width: 140 },
        { title: 'Line', type: 'choice', width: 130, choices: choice(FC_LINES) },
      ] },
    ],
    sample: () => ({ opts: { direction: 'LR' }, sheets: {
      nodes: [['start', 'Start', 'stadium', ''], ['auth', 'Logged in?', 'diamond', ''], ['login', 'Login page', 'parallelogram', ''],
        ['api', 'Business logic', 'subroutine', 'Server'], ['db', 'Database', 'cylinder', 'Server'], ['done', 'Done', 'circle', '']],
      links: [['start', 'auth', '', '-->'], ['auth', 'login', 'no', '-->'], ['login', 'auth', '', '-.->'], ['auth', 'api', 'yes', '-->'],
        ['api', 'db', 'query', '-->'], ['db', 'done', '', '==>']],
    } }),
    gen(m, ctx) {
      const out = ['flowchart ' + (m.opts.direction || 'TD')];
      const ids = makeIds(), nodes = [], byId = new Map();
      const add = (id, text, shape, group) => {
        const n = { id, text, shape: FC_SHAPE.has(shape) ? shape : 'rect', group: T(group) };
        nodes.push(n); byId.set(id, n);
        return n;
      };
      m.sheets.nodes.forEach((r, i) => {
        if (!filled(r)) return;
        const typed = T(r[0]), text = T(r[1]) || typed;
        if (typed && ids.find(typed) && byId.has(ids.find(typed))) return problem(ctx, 'nodes', i, 0, 'This ID is used twice');
        if (T(r[2]) && !FC_SHAPE.has(T(r[2]))) problem(ctx, 'nodes', i, 2, 'Unknown shape — using a rectangle');
        const id = ids.fresh(typed || text, FC_RESERVED);
        if (typed) ids.add(typed, id);
        if (T(r[1])) ids.add(T(r[1]), id);
        add(id, text, T(r[2]), r[3]);
      });
      const resolve = (key) => {
        let id = ids.find(key);
        if (!id) { id = ids.fresh(key, FC_RESERVED); ids.add(T(key), id); add(id, T(key), 'rect', ''); }
        return id;
      };
      const links = [];
      m.sheets.links.forEach((r, i) => {
        if (!filled(r)) return;
        if (!T(r[0])) return problem(ctx, 'links', i, 0, 'Missing start box');
        if (!T(r[1])) return problem(ctx, 'links', i, 1, 'Missing end box');
        const op = FC_LINES.some(([v]) => v === T(r[3])) ? T(r[3]) : '-->';
        if (T(r[3]) && op !== T(r[3])) problem(ctx, 'links', i, 3, 'Unknown line — using an arrow');
        const label = T(r[2]) && op !== '~~~' ? '|' + (/^[\p{L}\p{N} _.,!?'-]+$/u.test(T(r[2])) ? T(r[2]) : '"' + BR(r[2]).replace(/\|/g, '/').replace(/"/g, '#quot;') + '"') + '|' : '';
        links.push(IND + resolve(r[0]) + ' ' + op + label + ' ' + resolve(r[1]));
      });
      const decl = (n) => {
        const [, , open, close] = FC_SHAPE.get(n.shape);
        return n.text === n.id && n.shape === 'rect' ? n.id : n.id + open + fcLabel(n.text) + close;
      };
      for (const n of nodes) if (!n.group && (n.text !== n.id || n.shape !== 'rect')) out.push(IND + decl(n));
      const groups = [...new Set(nodes.filter((n) => n.group).map((n) => n.group))];
      const gIds = makeIds();
      for (const g of groups) {
        const gid = (m.groupIds && m.groupIds[g]) || gIds.fresh(g, FC_RESERVED);
        gIds.claim(gid);
        out.push(IND + 'subgraph ' + gid + (gid === g ? '' : ' [' + fcLabel(g) + ']'));
        for (const n of nodes) if (n.group === g) out.push(IND + IND + decl(n));
        out.push(IND + 'end');
      }
      return out.concat(links);
    },
    parse(head, lines, m) {
      const d = T(head).split(/\s+/)[0].replace(/;$/, '').toUpperCase();
      m.opts.direction = d === 'TB' ? 'TD' : ['TD', 'BT', 'LR', 'RL'].includes(d) ? d : 'TD';
      m.groupIds = {};
      const nodes = new Map(), order = [], stack = [];
      const touch = (spec) => {
        const g = stack.length ? stack[stack.length - 1] : '';
        let n = nodes.get(spec.id);
        if (!n) {
          n = { id: spec.id, text: spec.def ? spec.def.text : spec.id, shape: spec.def ? spec.def.shape : 'rect', group: g };
          nodes.set(spec.id, n);
          order.push(n);
        } else {
          if (spec.def) { n.text = spec.def.text; n.shape = spec.def.shape; }
          if (g && !n.group) n.group = g;     // referenced inside a subgraph: moves into it
        }
        if (spec.cls) m.extra.push('class ' + spec.id + ' ' + spec.cls);
      };
      for (const raw of lines) {
        for (const stmt of fcSplitStatements(raw)) {
          const line = T(stmt);
          let x;
          if (!line || line.startsWith('%%')) continue;
          if (line === 'end' || /^end\s/.test(line)) { stack.pop(); continue; }
          if ((x = /^subgraph(?:\s+(.*))?$/.exec(line))) {
            let rest = T(x[1]), id = '', title = '';
            const b = rest.indexOf('[');
            if (rest.startsWith('"')) title = fcClean(unq(rest));
            else if (b > 0) { id = rest.slice(0, b).trim(); title = fcClean(unq(rest.slice(b + 1).replace(/\]\s*$/, ''))); }
            else { id = rest; title = rest; }
            title = title || id || 'Group ' + (Object.keys(m.groupIds).length + 1);
            if (id) m.groupIds[title] = id;
            stack.push(title);
            continue;
          }
          if ((x = /^direction\s+(\w+)/.exec(line))) {
            if (!stack.length) m.opts.direction = x[1].toUpperCase() === 'TB' ? 'TD' : x[1].toUpperCase();
            continue;
          }
          if (/^(classDef|class|style|linkStyle|click)\b/.test(line)) { m.extra.push(line); continue; }
          const { groups, ops } = fcChain(line);
          if (!groups.length) { m.extra.push(line); continue; }
          groups.forEach((g) => g.forEach(touch));
          ops.forEach((op, k) => {
            for (const a of groups[k]) for (const b of groups[k + 1]) m.sheets.links.push([a.id, b.id, UNBR(op.label), fcLineOp(op)]);
          });
        }
      }
      for (const n of order) m.sheets.nodes.push([n.id, UNBR(n.text), n.shape, n.group]);
    },
  });

  /* ═══ Sequence diagram ═════════════════════════════════════════ */
  const SEQ_ARROWS = [['->>', 'Arrow'], ['-->>', 'Dashed arrow (reply)'], ['->', 'Line'], ['-->', 'Dashed line'], ['-x', 'Cross'],
    ['--x', 'Dashed cross'], ['-)', 'Async'], ['--)', 'Dashed async'], ['<<->>', 'Both ways'], ['<<-->>', 'Both ways, dashed']];
  const SEQ_ARROW_TOKENS = ['<<-->>', '<<->>', '-->>', '->>', '--x', '-x', '--)', '-)', '-->', '->'];
  const SEQ_STEPS = [['', 'Message'], ['note over', 'Note over'], ['note left of', 'Note left of'], ['note right of', 'Note right of'],
    ['loop', 'Loop …'], ['alt', 'If …'], ['else', '… else'], ['opt', 'Optional …'], ['par', 'Parallel …'], ['and', '… and'],
    ['critical', 'Critical …'], ['option', '… option'], ['break', 'Break …'], ['rect', 'Highlight …'], ['end', 'End of block'],
    ['activate', 'Activate'], ['deactivate', 'Deactivate']];
  const SEQ_OPEN = ['loop', 'alt', 'opt', 'par', 'critical', 'break', 'rect'];
  const SEQ_BRANCH = ['else', 'and', 'option'];

  function seqMessage(line) {
    let best = null;
    for (const a of SEQ_ARROW_TOKENS) {
      const p = line.indexOf(a);
      if (p > 0 && (!best || p < best.p || (p === best.p && a.length > best.a.length))) best = { p, a };
    }
    if (!best) return null;
    const from = line.slice(0, best.p).trim();
    let rest = line.slice(best.p + best.a.length), act = '';
    if (rest[0] === '+' || rest[0] === '-') { act = rest[0]; rest = rest.slice(1); }
    const c = rest.indexOf(':');
    const to = (c >= 0 ? rest.slice(0, c) : rest).trim();
    if (!from || !to) return null;
    return { from, to, arrow: best.a, act, text: c >= 0 ? rest.slice(c + 1).trim() : '' };
  }

  def({
    id: 'sequence', name: 'Sequence diagram', group: 'Diagrams', desc: 'Messages between participants over time', keyword: 'sequenceDiagram',
    match: (kw) => kw.startsWith('sequenceDiagram'),
    options: [{ key: 'title', label: 'Title', type: 'text' }, { key: 'autonumber', label: 'Number the messages', type: 'check' }],
    sheets: [
      { id: 'steps', title: 'Messages', columns: [
        { title: 'Kind', type: 'choice', width: 120, choices: choice(SEQ_STEPS), hint: 'Empty = message' },
        { title: 'From', type: 'text', width: 110 },
        { title: 'To', type: 'text', width: 110 },
        { title: 'Arrow', type: 'choice', width: 130, choices: choice(SEQ_ARROWS) },
        { title: 'Act.', type: 'choice', width: 70, choices: choice([['', '—'], ['+', '+ start'], ['-', '− stop']]), hint: '+ activates the receiver, − ends the sender’s activation' },
        { title: 'Text', type: 'text', width: 200 },
      ] },
      { id: 'parts', title: 'Participants', columns: [
        { title: 'ID', type: 'text', width: 100, hint: 'Short name used in the messages' },
        { title: 'Name', type: 'text', width: 160, hint: 'Shown in the diagram' },
        { title: 'Kind', type: 'choice', width: 110, choices: choice([['participant', 'Box'], ['actor', 'Person']]) },
      ] },
    ],
    sample: () => ({ opts: { title: '', autonumber: true }, sheets: {
      parts: [['U', 'User', 'actor'], ['B', 'Browser', 'participant'], ['S', 'Server', 'participant']],
      steps: [['', 'U', 'B', '->>', '', 'Open note'], ['', 'B', 'S', '->>', '+', 'GET /notes/42'],
        ['alt', '', '', '', '', 'cached'], ['', 'S', 'B', '-->>', '', '304 Not Modified'], ['else', '', '', '', '', 'changed'],
        ['', 'S', 'B', '-->>', '-', '200 OK + HTML'], ['end', '', '', '', '', ''], ['note over', 'B', 'S', '', '', 'Later: WebSocket']],
    } }),
    gen(m, ctx) {
      const out = ['sequenceDiagram'];
      if (T(m.opts.title)) out.push(IND + 'title ' + oneLine(m.opts.title));
      if (m.opts.autonumber) out.push(IND + 'autonumber');
      const ids = makeIds();
      m.sheets.parts.forEach((r, i) => {
        if (!filled(r)) return;
        const typed = T(r[0]) || T(r[1]);
        const id = ids.fresh(typed);
        ids.add(typed, id);
        if (T(r[1])) ids.add(T(r[1]), id);
        const name = oneLine(r[1]);
        out.push(IND + (T(r[2]) === 'actor' ? 'actor ' : 'participant ') + id + (name && name !== id ? ' as ' + name : ''));
      });
      const who = (key) => {
        let id = ids.find(key);
        if (!id) { id = ids.fresh(key); ids.add(T(key), id); if (id !== T(key)) out.push(IND + 'participant ' + id + ' as ' + oneLine(key)); }
        return id;
      };
      let depth = 0;
      const text = (v) => BR(v).replace(/;/g, ',');
      m.sheets.steps.forEach((r, i) => {
        if (!filled(r)) return;
        const kind = T(r[0]).toLowerCase(), pad = () => IND + IND.repeat(Math.max(0, depth));
        if (!kind) {
          if (!T(r[1]) || !T(r[2])) return problem(ctx, 'steps', i, T(r[1]) ? 2 : 1, 'A message needs From and To');
          const arrow = SEQ_ARROW_TOKENS.includes(T(r[3])) ? T(r[3]) : '->>';
          const act = T(r[4]) === '+' || T(r[4]) === '-' ? T(r[4]) : '';
          out.push(pad() + who(r[1]) + arrow + act + who(r[2]) + ': ' + text(r[5]));
        } else if (kind.startsWith('note')) {
          if (!T(r[1])) return problem(ctx, 'steps', i, 1, 'A note needs a participant');
          const over = kind === 'note over' && T(r[2]) ? who(r[1]) + ',' + who(r[2]) : who(r[1]);
          out.push(pad() + 'Note ' + kind.slice(5) + ' ' + over + ': ' + text(r[5]));
        } else if (SEQ_OPEN.includes(kind)) {
          out.push(pad() + kind + (T(r[5]) ? ' ' + oneLine(r[5]) : ''));
          depth++;
        } else if (SEQ_BRANCH.includes(kind)) {
          if (!depth) return problem(ctx, 'steps', i, 0, '"' + kind + '" outside a block');
          out.push(IND + IND.repeat(depth - 1) + kind + (T(r[5]) ? ' ' + oneLine(r[5]) : ''));
        } else if (kind === 'end') {
          if (!depth) return problem(ctx, 'steps', i, 0, '"end" without a block');
          depth--;
          out.push(pad() + 'end');
        } else if (kind === 'activate' || kind === 'deactivate') {
          if (!T(r[1])) return problem(ctx, 'steps', i, 1, 'Needs a participant');
          out.push(pad() + kind + ' ' + who(r[1]));
        } else problem(ctx, 'steps', i, 0, 'Unknown kind');
      });
      while (depth-- > 0) out.push(IND + IND.repeat(depth) + 'end');
      return out;
    },
    parse(head, lines, m) {
      let box = 0, depth = 0;
      for (const raw of lines) {
        const line = T(raw);
        if (!line) continue;
        const kw = (/^[A-Za-z-]+/.exec(line) || [''])[0].toLowerCase();
        const rest = line.slice(kw.length).trim();
        let x;
        if (kw === 'title') m.opts.title = rest.replace(/^:\s*/, '');
        else if (kw === 'autonumber') m.opts.autonumber = rest !== 'off';
        else if (kw === 'box') box++;
        else if (kw === 'end' && box && !depth) box--;
        else if (kw === 'participant' || kw === 'actor' || (kw === 'create' && /^(participant|actor)\b/i.test(rest))) {
          const decl = kw === 'create' ? rest : line;
          const k = /^actor/i.test(decl) ? 'actor' : 'participant';
          const body = decl.replace(/^(participant|actor)\s+/i, '');
          const as = body.split(/\s+as\s+/);
          m.sheets.parts.push([unq(as[0]), as.length > 1 ? as.slice(1).join(' as ').trim() : '', k]);
        } else if (kw === 'note' && (x = /^note\s+(over|left of|right of)\s+([^:]+?)\s*:\s*(.*)$/i.exec(line))) {
          const who = x[2].split(',').map((s) => s.trim());
          m.sheets.steps.push(['note ' + x[1].toLowerCase(), who[0], who[1] || '', '', '', UNBR(x[3])]);
        } else if (SEQ_OPEN.includes(kw)) { m.sheets.steps.push([kw, '', '', '', '', rest]); depth++; }
        else if (SEQ_BRANCH.includes(kw) && depth) m.sheets.steps.push([kw, '', '', '', '', rest]);
        else if (kw === 'end' && depth) { m.sheets.steps.push(['end', '', '', '', '', '']); depth--; }
        else if (kw === 'activate' || kw === 'deactivate') m.sheets.steps.push([kw, rest, '', '', '', '']);
        else if ((x = seqMessage(line))) m.sheets.steps.push(['', x.from, x.to, x.arrow, x.act, UNBR(x.text)]);
        else m.extra.push(raw);
      }
    },
  });

  /* ═══ Class diagram ════════════════════════════════════════════ */
  const CLASS_RELS = [['<|--', 'Inheritance'], ['*--', 'Composition'], ['o--', 'Aggregation'], ['-->', 'Association'], ['--', 'Link'],
    ['..>', 'Dependency'], ['..|>', 'Realization'], ['..', 'Dashed link']];
  const CLASS_REL_RE = /^(<\||\*|o|<)?(--|\.\.)(\|>|\*|o|>)?$/;
  const className = (v) => T(v).replace(/\s+/g, '_').replace(/[^\p{L}\p{N}_~]/gu, '');
  def({
    id: 'class', name: 'Class diagram', group: 'Diagrams', desc: 'Classes, members and relations', keyword: 'classDiagram',
    match: (kw) => kw.startsWith('classDiagram'),
    options: [],
    sheets: [
      { id: 'members', title: 'Classes', columns: [
        { title: 'Class', type: 'text', width: 140, hint: 'Empty = same class as above' },
        { title: 'Member', type: 'text', width: 260, hint: '+name : Type, +method() Type, <<interface>> …' },
      ] },
      { id: 'rels', title: 'Relations', columns: [
        { title: 'From', type: 'text', width: 120 },
        { title: 'Relation', type: 'choice', width: 130, choices: choice(CLASS_RELS) },
        { title: 'To', type: 'text', width: 120 },
        { title: 'Label', type: 'text', width: 120 },
        { title: 'From count', type: 'text', width: 80, hint: 'e.g. 1, 0..1, *' },
        { title: 'To count', type: 'text', width: 80 },
      ] },
    ],
    sample: () => ({ opts: {}, sheets: {
      members: [['Document', '+String title'], ['', '+save() bool'], ['Note', '+List~String~ tags'], ['Drawing', '+exportSvg() String'],
        ['Shape', '<<abstract>>'], ['', '+int x'], ['', '+int y']],
      rels: [['Document', '<|--', 'Note', '', '', ''], ['Document', '<|--', 'Drawing', '', '', ''], ['Drawing', '*--', 'Shape', 'contains', '1', '*']],
    } }),
    gen(m, ctx) {
      const out = ['classDiagram'], classes = new Map();
      let cur = '';
      m.sheets.members.forEach((r, i) => {
        if (!filled(r)) return;
        if (T(r[0])) cur = className(r[0]);
        if (!cur) return problem(ctx, 'members', i, 0, 'Missing class name');
        if (!classes.has(cur)) classes.set(cur, []);
        if (T(r[1])) classes.get(cur).push(oneLine(r[1]).replace(/[{}]/g, ''));
      });
      for (const [name, members] of classes) {
        if (!members.length) { out.push(IND + 'class ' + name); continue; }
        out.push(IND + 'class ' + name + ' {');
        for (const mem of members) out.push(IND + IND + mem);
        out.push(IND + '}');
      }
      m.sheets.rels.forEach((r, i) => {
        if (!filled(r)) return;
        const a = className(r[0]), b = className(r[2]), op = T(r[1]) || '--';
        if (!a) return problem(ctx, 'rels', i, 0, 'Missing class');
        if (!b) return problem(ctx, 'rels', i, 2, 'Missing class');
        if (!CLASS_REL_RE.test(op)) return problem(ctx, 'rels', i, 1, 'Unknown relation');
        const card = (v) => (T(v) ? ' ' + q(v) : '');
        out.push(IND + a + card(r[4]) + ' ' + op + card(r[5]) + ' ' + b + (T(r[3]) ? ' : ' + oneLine(r[3]) : ''));
      });
      return out;
    },
    parse(head, lines, m) {
      // Members are collected per class (in order of first mention) and
      // written as rows: class name in the first row, empty below.
      const classes = new Map();
      const add = (cls, text) => {
        if (!classes.has(cls)) classes.set(cls, []);
        if (T(text)) classes.get(cls).push(T(text));
      };
      let open = null, ns = 0;
      for (const raw of lines) {
        const line = T(raw);
        let x;
        if (!line) continue;
        if (open) {
          if (line === '}') open = null; else add(open, line);
          continue;
        }
        if (/^namespace\s+.*\{\s*$/.test(line)) { ns++; continue; }
        if (line === '}' && ns) { ns--; continue; }
        if ((x = /^class\s+([\p{L}\p{N}_~]+)\s*(\{)?\s*(\})?\s*$/u.exec(line))) {
          add(x[1], '');
          if (x[2] && !x[3]) open = x[1];
          continue;
        }
        if ((x = /^<<(.+)>>\s+([\p{L}\p{N}_~]+)$/u.exec(line))) { add(x[2], '<<' + x[1] + '>>'); continue; }
        if ((x = /^([\p{L}\p{N}_~]+)\s*(?:"([^"]*)")?\s*(<\||\*|o|<)?(--|\.\.)(\|>|\*|o|>)?\s*(?:"([^"]*)")?\s*([\p{L}\p{N}_~]+)\s*(?::\s*(.*))?$/u.exec(line))) {
          m.sheets.rels.push([x[1], (x[3] || '') + x[4] + (x[5] || ''), x[7], T(x[8] || ''), x[2] || '', x[6] || '']);
          continue;
        }
        if ((x = /^([\p{L}\p{N}_~]+)\s*:\s*(.+)$/u.exec(line))) { add(x[1], x[2]); continue; }
        m.extra.push(raw);
      }
      for (const [cls, members] of classes) {
        if (!members.length) m.sheets.members.push([cls, '']);
        members.forEach((t, k) => m.sheets.members.push([k ? '' : cls, t]));
      }
    },
  });

  /* ═══ State diagram ════════════════════════════════════════════ */
  def({
    id: 'state', name: 'State diagram', group: 'Diagrams', desc: 'States and transitions', keyword: 'stateDiagram-v2',
    match: (kw) => kw.startsWith('stateDiagram'),
    options: [],
    sheets: [
      { id: 'trans', title: 'Transitions', columns: [
        { title: 'From', type: 'text', width: 130, hint: '[*] = start' },
        { title: 'To', type: 'text', width: 130, hint: '[*] = end' },
        { title: 'Label', type: 'text', width: 150 },
        { title: 'Inside', type: 'text', width: 110, hint: 'Composite state this transition belongs to' },
      ] },
      { id: 'states', title: 'States', columns: [
        { title: 'State', type: 'text', width: 130 },
        { title: 'Label', type: 'text', width: 140, hint: 'Shown instead of the name' },
        { title: 'Description', type: 'text', width: 170 },
        { title: 'Inside', type: 'text', width: 110, hint: 'Composite state it belongs to' },
      ] },
    ],
    sample: () => ({ opts: {}, sheets: {
      trans: [['[*]', 'Draft', '', ''], ['Draft', 'Review', 'submit', ''], ['[*]', 'Content', '', 'Review'], ['Content', 'Technical', 'ok', 'Review'],
        ['Technical', '[*]', 'ok', 'Review'], ['Review', 'Draft', 'changes needed', ''], ['Review', 'Published', 'approved', ''], ['Published', '[*]', '', '']],
      states: [['Published', '', 'visible to everyone', '']],
    } }),
    gen(m, ctx) {
      const out = ['stateDiagram-v2'], ids = makeIds(), states = new Map();
      const ensure = (key, inside) => {
        if (T(key) === '[*]') return '[*]';
        let id = ids.find(key);
        if (!id) {
          id = ids.fresh(key);
          ids.add(T(key), id);
          states.set(id, { id, label: id === T(key) ? '' : T(key), desc: '', parent: T(inside) });
        }
        return id;
      };
      m.sheets.states.forEach((r, i) => {
        if (!filled(r)) return;
        if (!T(r[0])) return problem(ctx, 'states', i, 0, 'Missing state');
        const id = ensure(r[0], r[3]);
        const s = states.get(id);
        if (!s) return;
        if (T(r[1])) s.label = T(r[1]);
        if (T(r[2])) s.desc = T(r[2]);
        if (T(r[3])) s.parent = T(r[3]);
      });
      const trans = [];
      m.sheets.trans.forEach((r, i) => {
        if (!filled(r)) return;
        if (!T(r[0])) return problem(ctx, 'trans', i, 0, 'Missing state');
        if (!T(r[1])) return problem(ctx, 'trans', i, 1, 'Missing state');
        trans.push({ a: ensure(r[0], r[3]), b: ensure(r[1], r[3]), label: oneLine(r[2]), inside: T(r[3]) });
      });
      // Composite states: everything named in an "Inside" column.
      const parentId = (p) => (p ? ensure(p, '') : '');
      for (const s of states.values()) s.parentId = parentId(s.parent);
      for (const t of trans) t.parentId = parentId(t.inside);
      const composites = new Set([...states.values()].map((s) => s.parentId).concat(trans.map((t) => t.parentId)).filter(Boolean));
      for (const id of composites) if (!states.has(id)) states.set(id, { id, label: '', desc: '', parentId: '' });
      const emit = (scope, pad, seen) => {
        for (const s of states.values()) {
          if (s.parentId !== scope || seen.has(s.id)) continue;
          seen.add(s.id);
          if (s.label) out.push(pad + 'state ' + q(s.label) + ' as ' + s.id);
          if (s.desc) out.push(pad + s.id + ' : ' + oneLine(s.desc));
          if (composites.has(s.id)) {
            out.push(pad + 'state ' + s.id + ' {');
            emit(s.id, pad + IND, seen);
            out.push(pad + '}');
          }
        }
        for (const t of trans) if (t.parentId === scope) out.push(pad + t.a + ' --> ' + t.b + (t.label ? ' : ' + t.label : ''));
      };
      emit('', IND, new Set());
      return out;
    },
    parse(head, lines, m) {
      const stack = [], states = new Map();
      const st = (id) => {
        if (!states.has(id)) states.set(id, { id, label: '', desc: '', inside: stack.length ? stack[stack.length - 1] : '', show: false });
        return states.get(id);
      };
      let note = null;
      for (const raw of lines) {
        const line = T(raw);
        let x;
        if (note) { m.extra.push(raw); if (/^end\s+note$/i.test(line)) note = null; continue; }
        if (!line) continue;
        if (/^note\s/i.test(line)) { m.extra.push(raw); if (!line.includes(':')) note = true; continue; }
        if (line === '}') { stack.pop(); continue; }
        if ((x = /^state\s+"([^"]*)"\s+as\s+([\p{L}\p{N}_]+)\s*(\{)?$/u.exec(line))) {
          const s = st(x[2]); s.label = x[1]; s.show = true;
          if (x[3]) stack.push(x[2]);
          continue;
        }
        if ((x = /^state\s+([\p{L}\p{N}_]+)\s*\{$/u.exec(line))) { const s = st(x[1]); s.show = true; stack.push(x[1]); continue; }
        if ((x = /^(\S+)\s*-->\s*(\S+?)\s*(?::\s*(.*))?$/.exec(line))) {
          if (x[1] !== '[*]') st(x[1]);
          if (x[2] !== '[*]') st(x[2]);
          m.sheets.trans.push([x[1], x[2], T(x[3] || ''), stack.length ? stack[stack.length - 1] : '']);
          continue;
        }
        if ((x = /^([\p{L}\p{N}_]+)\s*:\s*(.+)$/u.exec(line))) { const s = st(x[1]); s.desc = x[2].trim(); s.show = true; continue; }
        m.extra.push(raw);
      }
      for (const s of states.values()) if (s.show) m.sheets.states.push([s.id, s.label, s.desc, s.inside]);
    },
  });

  /* ═══ Entity relationship ══════════════════════════════════════ */
  const ER_CARD = choice([['one', 'exactly one'], ['zero-one', 'zero or one'], ['many', 'one or more'], ['zero-many', 'zero or more']]);
  const ER_LEFT = { one: '||', 'zero-one': '|o', many: '}|', 'zero-many': '}o' };
  const ER_RIGHT = { one: '||', 'zero-one': 'o|', many: '|{', 'zero-many': 'o{' };
  const invert = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [v, k]));
  const ER_LEFT_INV = invert(ER_LEFT), ER_RIGHT_INV = invert(ER_RIGHT);
  const erName = (v) => T(v).replace(/\s+/g, '_').replace(/[^\p{L}\p{N}_-]/gu, '');
  def({
    id: 'er', name: 'Entity relationship', group: 'Diagrams', desc: 'Tables, columns and how they relate', keyword: 'erDiagram',
    match: (kw) => kw.startsWith('erDiagram'),
    options: [],
    sheets: [
      { id: 'attrs', title: 'Entities', columns: [
        { title: 'Entity', type: 'text', width: 130, hint: 'Empty = same as above' },
        { title: 'Type', type: 'text', width: 90 },
        { title: 'Column', type: 'text', width: 130 },
        { title: 'Key', type: 'choice', width: 80, choices: choice([['', '—'], ['PK', 'PK'], ['FK', 'FK'], ['UK', 'UK'], ['PK, FK', 'PK, FK']]) },
        { title: 'Comment', type: 'text', width: 150 },
      ] },
      { id: 'rels', title: 'Relationships', columns: [
        { title: 'Entity', type: 'text', width: 120 },
        { title: 'has', type: 'choice', width: 120, choices: ER_CARD, hint: 'How many of this side per row on the other side' },
        { title: 'of', type: 'choice', width: 120, choices: ER_CARD, hint: 'How many of the other side per row on this side' },
        { title: 'Entity', type: 'text', width: 120 },
        { title: 'Label', type: 'text', width: 120 },
        { title: 'Line', type: 'choice', width: 120, choices: choice([['--', 'solid (identifying)'], ['..', 'dashed']]) },
      ] },
    ],
    sample: () => ({ opts: {}, sheets: {
      attrs: [['CUSTOMER', 'int', 'id', 'PK', ''], ['', 'string', 'name', '', ''], ['', 'string', 'email', 'UK', 'unique'],
        ['ORDER', 'int', 'id', 'PK', ''], ['', 'int', 'customer_id', 'FK', ''], ['', 'date', 'created', '', ''],
        ['LINE-ITEM', 'int', 'order_id', 'FK', ''], ['', 'int', 'quantity', '', '']],
      rels: [['CUSTOMER', 'one', 'zero-many', 'ORDER', 'places', '--'], ['ORDER', 'one', 'many', 'LINE-ITEM', 'contains', '--']],
    } }),
    gen(m, ctx) {
      const out = ['erDiagram'];
      m.sheets.rels.forEach((r, i) => {
        if (!filled(r)) return;
        const a = erName(r[0]), b = erName(r[3]);
        if (!a) return problem(ctx, 'rels', i, 0, 'Missing entity');
        if (!b) return problem(ctx, 'rels', i, 3, 'Missing entity');
        const l = ER_LEFT[T(r[1])] || '||', rr = ER_RIGHT[T(r[2])] || 'o{';
        out.push(IND + a + ' ' + l + (T(r[5]) === '..' ? '..' : '--') + rr + ' ' + b + ' : ' + q(r[4]));
      });
      const ents = new Map();
      let cur = '';
      m.sheets.attrs.forEach((r, i) => {
        if (!filled(r)) return;
        if (T(r[0])) cur = erName(r[0]);
        if (!cur) return problem(ctx, 'attrs', i, 0, 'Missing entity');
        if (!ents.has(cur)) ents.set(cur, []);
        if (!T(r[1]) && !T(r[2])) return;
        if (!T(r[1]) || !T(r[2])) return problem(ctx, 'attrs', i, T(r[1]) ? 2 : 1, 'A column needs a type and a name');
        const keys = T(r[3]).toUpperCase().split(/[\s,]+/).filter((k) => ['PK', 'FK', 'UK'].includes(k));
        ents.get(cur).push(IND + IND + T(r[1]).replace(/\s+/g, '_') + ' ' + T(r[2]).replace(/\s+/g, '_') + (keys.length ? ' ' + keys.join(', ') : '') + (T(r[4]) ? ' ' + q(r[4]) : ''));
      });
      for (const [name, cols] of ents) {
        if (!cols.length) { out.push(IND + name + ' { }'); continue; }
        out.push(IND + name + ' {', ...cols, IND + '}');
      }
      return out;
    },
    parse(head, lines, m) {
      let open = null;
      for (const raw of lines) {
        const line = T(raw);
        let x;
        if (!line) continue;
        if (open) {
          if (line === '}') { if (!open.any) m.sheets.attrs.push([open.name, '', '', '', '']); open = null; continue; }
          if ((x = /^(\S+)\s+(\S+)((?:\s+(?:PK|FK|UK)\s*,?)*)\s*(?:"([^"]*)")?$/.exec(line))) {
            m.sheets.attrs.push([open.any ? '' : open.name, x[1], x[2], x[3].split(/[\s,]+/).filter(Boolean).join(', '), x[4] || '']);
            open.any = true;
          } else m.extra.push(raw);
          continue;
        }
        if ((x = /^([\p{L}\p{N}_-]+)\s*\{\s*(\})?$/u.exec(line))) { if (x[2]) m.sheets.attrs.push([x[1], '', '', '', '']); else open = { name: x[1], any: false }; continue; }
        if ((x = /^([\p{L}\p{N}_-]+)\s*(\|\||\|o|\}\||\}o)(--|\.\.)(\|\||o\||\|\{|o\{)\s*([\p{L}\p{N}_-]+)\s*(?::\s*(.*))?$/u.exec(line))) {
          m.sheets.rels.push([x[1], ER_LEFT_INV[x[2]], ER_RIGHT_INV[x[4]], x[5], unq(x[6] || ''), x[3]]);
          continue;
        }
        m.extra.push(raw);
      }
    },
  });

  /* ═══ Mindmap ══════════════════════════════════════════════════ */
  const MM_SHAPES = [['', 'Plain', '', ''], ['square', 'Square', '[', ']'], ['rounded', 'Rounded', '(', ')'], ['circle', 'Circle', '((', '))'],
    ['bang', 'Bang', '))', '(('], ['cloud', 'Cloud', ')', '('], ['hexagon', 'Hexagon', '{{', '}}']];
  const MM_PARSE = [['((', '))', 'circle'], ['))', '((', 'bang'], ['{{', '}}', 'hexagon'], ['[', ']', 'square'], ['(', ')', 'rounded'], [')', '(', 'cloud']];
  def({
    id: 'mindmap', name: 'Mind map', group: 'Diagrams', desc: 'Ideas branching from one topic', keyword: 'mindmap',
    match: (kw) => kw === 'mindmap',
    options: [],
    sheets: [{ id: 'nodes', title: 'Topics', columns: [
      { title: 'Level', type: 'number', width: 60, hint: '1 = centre, 2 = branch, 3 = sub-branch …' },
      { title: 'Topic', type: 'text', width: 220 },
      { title: 'Shape', type: 'choice', width: 110, choices: choice(MM_SHAPES.map((s) => [s[0], s[1]])) },
    ] }],
    sample: () => ({ opts: {}, sheets: { nodes: [
      ['1', 'Notes app', 'circle'], ['2', 'Editor', ''], ['3', 'Vim mode', ''], ['3', 'Block editor', ''], ['2', 'Preview', ''],
      ['3', 'Diagrams', ''], ['3', 'Math', ''], ['2', 'Files', ''], ['3', 'Git', ''], ['3', 'Templates', ''],
    ] } }),
    gen(m, ctx) {
      const out = ['mindmap'];
      let prev = 0, k = 0;
      m.sheets.nodes.forEach((r, i) => {
        if (!filled(r)) return;
        let lvl = T(r[0]) ? Math.round(num(r[0])) : prev || 1;
        if (!Number.isFinite(lvl) || lvl < 1) { problem(ctx, 'nodes', i, 0, 'Level must be 1 or more'); lvl = prev || 1; }
        if (!prev) lvl = 1;
        else if (lvl === 1) { problem(ctx, 'nodes', i, 0, 'Only the first topic can be the centre — treated as level 2'); lvl = 2; }
        else if (lvl > prev + 1) lvl = prev + 1;
        prev = lvl;
        const text = oneLine(r[1]) || ' ';
        const sh = MM_SHAPES.find((s) => s[0] === T(r[2])) || MM_SHAPES[0];
        const body = sh[0] ? 'n' + ++k + sh[2] + text.replace(/[()[\]{}]/g, ' ').trim() + sh[3] : (/^[([{)]/.test(text) ? q(text) : text);
        out.push('  '.repeat(lvl) + body);
      });
      return out;
    },
    parse(head, lines, m) {
      const stack = [];
      for (const raw of lines) {
        let t = T(raw);
        if (!t) continue;
        if (t.startsWith('::icon(') || t.startsWith(':::')) { m.extra.push(raw); continue; }
        const c = t.indexOf(':::');
        if (c > 0) t = t.slice(0, c).trim();
        const indent = raw.length - raw.replace(/^\s+/, '').length;
        while (stack.length && stack[stack.length - 1] >= indent) stack.pop();
        stack.push(indent);
        const idEnd = (/^[\p{L}\p{N}_-]*/u.exec(t) || [''])[0].length;
        const rest = t.slice(idEnd);
        let text = t, shape = '';
        for (const [open, close, sh] of MM_PARSE) {
          if (rest.startsWith(open) && rest.endsWith(close) && rest.length >= open.length + close.length) {
            text = rest.slice(open.length, rest.length - close.length);
            shape = sh;
            break;
          }
        }
        m.sheets.nodes.push([String(stack.length), unq(text).replace(/^`|`$/g, ''), shape]);
      }
    },
  });

  /* ═══ Requirement diagram ══════════════════════════════════════ */
  const REQ_KINDS = [['requirement', 'Requirement'], ['functionalRequirement', 'Functional'], ['interfaceRequirement', 'Interface'],
    ['performanceRequirement', 'Performance'], ['physicalRequirement', 'Physical'], ['designConstraint', 'Design constraint']];
  const REQ_RELS = ['contains', 'copies', 'derives', 'satisfies', 'verifies', 'refines', 'traces'];
  const reqName = (v) => T(v).replace(/\s+/g, '_').replace(/[^\p{L}\p{N}_-]/gu, '');
  def({
    id: 'requirement', name: 'Requirements', group: 'Diagrams', desc: 'Requirements and what satisfies them', keyword: 'requirementDiagram',
    match: (kw) => kw.startsWith('requirementDiagram'),
    options: [],
    sheets: [
      { id: 'reqs', title: 'Requirements', columns: [
        { title: 'Name', type: 'text', width: 120 },
        { title: 'Kind', type: 'choice', width: 120, choices: choice(REQ_KINDS) },
        { title: 'ID', type: 'text', width: 60 },
        { title: 'Text', type: 'text', width: 220 },
        { title: 'Risk', type: 'choice', width: 80, choices: choice([['', '—'], ['low', 'low'], ['medium', 'medium'], ['high', 'high']]) },
        { title: 'Verified by', type: 'choice', width: 110, choices: choice([['', '—'], ['analysis', 'analysis'], ['inspection', 'inspection'], ['test', 'test'], ['demonstration', 'demonstration']]) },
      ] },
      { id: 'elems', title: 'Elements', columns: [
        { title: 'Name', type: 'text', width: 120 }, { title: 'Type', type: 'text', width: 110 }, { title: 'Document', type: 'text', width: 200 },
      ] },
      { id: 'rels', title: 'Relations', columns: [
        { title: 'From', type: 'text', width: 120 },
        { title: 'Relation', type: 'choice', width: 110, choices: choice(REQ_RELS.map((r) => [r, r])) },
        { title: 'To', type: 'text', width: 120 },
      ] },
    ],
    sample: () => ({ opts: {}, sheets: {
      reqs: [['store', 'requirement', '1', 'Drawings are stored in Markdown', 'medium', 'test'],
        ['export', 'functionalRequirement', '1.1', 'Same look in PDF and HTML', 'low', 'inspection'],
        ['fast', 'performanceRequirement', '1.2', 'Redraw in under 16 ms', 'high', 'demonstration']],
      elems: [['editor', 'module', 'dist/js/40-drawing.js'], ['renderer', 'module', 'src/diagram/drawing.rs']],
      rels: [['store', 'contains', 'export'], ['store', 'contains', 'fast'], ['editor', 'satisfies', 'store'], ['renderer', 'satisfies', 'export']],
    } }),
    gen(m, ctx) {
      const out = ['requirementDiagram'];
      m.sheets.reqs.forEach((r, i) => {
        if (!filled(r)) return;
        const name = reqName(r[0]);
        if (!name) return problem(ctx, 'reqs', i, 0, 'Missing name');
        const kind = REQ_KINDS.some(([k]) => k === T(r[1])) ? T(r[1]) : 'requirement';
        out.push(IND + kind + ' ' + name + ' {');
        if (T(r[2])) out.push(IND + IND + 'id: ' + oneLine(r[2]));
        if (T(r[3])) out.push(IND + IND + 'text: ' + oneLine(r[3]));
        if (T(r[4])) out.push(IND + IND + 'risk: ' + T(r[4]).toLowerCase());
        if (T(r[5])) out.push(IND + IND + 'verifymethod: ' + T(r[5]).toLowerCase());
        out.push(IND + '}');
      });
      m.sheets.elems.forEach((r, i) => {
        if (!filled(r)) return;
        const name = reqName(r[0]);
        if (!name) return problem(ctx, 'elems', i, 0, 'Missing name');
        out.push(IND + 'element ' + name + ' {');
        if (T(r[1])) out.push(IND + IND + 'type: ' + oneLine(r[1]));
        if (T(r[2])) out.push(IND + IND + 'docref: ' + oneLine(r[2]));
        out.push(IND + '}');
      });
      m.sheets.rels.forEach((r, i) => {
        if (!filled(r)) return;
        if (!reqName(r[0]) || !reqName(r[2])) return problem(ctx, 'rels', i, reqName(r[0]) ? 2 : 0, 'Missing name');
        const rel = REQ_RELS.includes(T(r[1]).toLowerCase()) ? T(r[1]).toLowerCase() : 'traces';
        out.push(IND + reqName(r[0]) + ' - ' + rel + ' -> ' + reqName(r[2]));
      });
      return out;
    },
    parse(head, lines, m) {
      let open = null;
      for (const raw of lines) {
        const line = T(raw);
        let x;
        if (!line) continue;
        if (open) {
          if (line === '}') { m.sheets[open.sheet].push(open.row); open = null; continue; }
          if ((x = /^(\w+)\s*:\s*(.*)$/.exec(line))) {
            const key = x[1].toLowerCase(), v = unq(x[2]);
            const idx = open.sheet === 'reqs' ? { id: 2, text: 3, risk: 4, verifymethod: 5 }[key] : { type: 1, docref: 2 }[key];
            if (idx != null) open.row[idx] = v; else m.extra.push(raw);
          }
          continue;
        }
        if ((x = /^(\w+)\s+([\p{L}\p{N}_-]+)\s*\{$/u.exec(line))) {
          if (x[1] === 'element') open = { sheet: 'elems', row: [x[2], '', ''] };
          else if (REQ_KINDS.some(([k]) => k === x[1])) open = { sheet: 'reqs', row: [x[2], x[1], '', '', '', ''] };
          else m.extra.push(raw);
          continue;
        }
        if ((x = /^([\p{L}\p{N}_-]+)\s*-\s*(\w+)\s*->\s*([\p{L}\p{N}_-]+)$/u.exec(line))) { m.sheets.rels.push([x[1], x[2], x[3]]); continue; }
        if ((x = /^([\p{L}\p{N}_-]+)\s*<-\s*(\w+)\s*-\s*([\p{L}\p{N}_-]+)$/u.exec(line))) { m.sheets.rels.push([x[3], x[2], x[1]]); continue; }
        m.extra.push(raw);
      }
    },
  });

  /* ═══ C4 ═══════════════════════════════════════════════════════ */
  const C4_KINDS = ['Person', 'Person_Ext', 'System', 'System_Ext', 'SystemDb', 'SystemDb_Ext', 'SystemQueue', 'SystemQueue_Ext',
    'Container', 'Container_Ext', 'ContainerDb', 'ContainerDb_Ext', 'ContainerQueue', 'ContainerQueue_Ext',
    'Component', 'Component_Ext', 'ComponentDb', 'ComponentDb_Ext', 'ComponentQueue', 'ComponentQueue_Ext'];
  const C4_BOUNDS = ['Boundary', 'Enterprise_Boundary', 'System_Boundary', 'Container_Boundary'];
  const C4_RELS = ['Rel', 'BiRel', 'Rel_U', 'Rel_D', 'Rel_L', 'Rel_R', 'Rel_Back'];
  const c4Args = (s) => splitTop(s, ',').map((a) => unq(a));
  const c4Q = (v) => q(v);
  def({
    id: 'c4', name: 'C4 architecture', group: 'Diagrams', desc: 'People, systems, containers and how they talk', keyword: 'C4Context',
    match: (kw) => kw.startsWith('C4'),
    options: [
      { key: 'level', label: 'Level', type: 'choice', choices: choice([['C4Context', 'Context'], ['C4Container', 'Container'], ['C4Component', 'Component'], ['C4Dynamic', 'Dynamic'], ['C4Deployment', 'Deployment']]) },
      { key: 'title', label: 'Title', type: 'text' },
    ],
    sheets: [
      { id: 'elems', title: 'Elements', columns: [
        { title: 'Kind', type: 'choice', width: 130, choices: choice(C4_KINDS.map((k) => [k, k.replace(/_/g, ' ')])) },
        { title: 'ID', type: 'text', width: 80 },
        { title: 'Name', type: 'text', width: 130 },
        { title: 'Description', type: 'text', width: 180 },
        { title: 'Technology', type: 'text', width: 110, hint: 'Containers and components only' },
        { title: 'In boundary', type: 'text', width: 110 },
      ] },
      { id: 'rels', title: 'Relations', columns: [
        { title: 'From', type: 'text', width: 100 }, { title: 'To', type: 'text', width: 100 }, { title: 'Label', type: 'text', width: 150 },
        { title: 'Technology', type: 'text', width: 110 },
        { title: 'Direction', type: 'choice', width: 100, choices: choice([['Rel', 'auto'], ['Rel_D', 'down'], ['Rel_U', 'up'], ['Rel_L', 'left'], ['Rel_R', 'right'], ['BiRel', 'both ways'], ['Rel_Back', 'back']]) },
      ] },
      { id: 'bounds', title: 'Boundaries', columns: [
        { title: 'ID', type: 'text', width: 90 }, { title: 'Name', type: 'text', width: 150 },
        { title: 'Kind', type: 'choice', width: 140, choices: choice(C4_BOUNDS.map((k) => [k, k.replace(/_/g, ' ')])) },
        { title: 'In boundary', type: 'text', width: 110 },
      ] },
    ],
    sample: () => ({ opts: { level: 'C4Context', title: 'System context' }, sheets: {
      elems: [['Person', 'user', 'User', 'Writes notes and drawings', '', ''], ['System', 'app', 'Notes app', 'Markdown editor', '', 'pc'],
        ['SystemDb', 'vault', 'Vault', 'Markdown files', '', 'pc'], ['System_Ext', 'git', 'Git remote', 'GitHub / GitLab', '', '']],
      rels: [['user', 'app', 'edits', '', 'Rel'], ['app', 'vault', 'reads / writes', '', 'Rel'], ['app', 'git', 'push / pull', 'HTTPS', 'Rel']],
      bounds: [['pc', 'Own computer', 'Enterprise_Boundary', '']],
    } }),
    gen(m, ctx) {
      const out = [m.opts.level || 'C4Context'];
      if (T(m.opts.title)) out.push(IND + 'title ' + oneLine(m.opts.title));
      const ids = makeIds();
      const elems = [], bounds = [];
      m.sheets.bounds.forEach((r, i) => {
        if (!filled(r)) return;
        const id = ids.fresh(T(r[0]) || T(r[1]));
        ids.add(T(r[0]) || T(r[1]), id);
        if (T(r[1])) ids.add(T(r[1]), id);
        bounds.push({ id, name: T(r[1]) || id, kind: C4_BOUNDS.includes(T(r[2])) ? T(r[2]) : 'Boundary', parent: T(r[3]) });
      });
      m.sheets.elems.forEach((r, i) => {
        if (!filled(r)) return;
        const kind = C4_KINDS.find((k) => k.toLowerCase() === T(r[0]).toLowerCase()) || 'System';
        if (T(r[0]) && kind.toLowerCase() !== T(r[0]).toLowerCase()) problem(ctx, 'elems', i, 0, 'Unknown kind — using System');
        const id = ids.fresh(T(r[1]) || T(r[2]));
        ids.add(T(r[1]) || T(r[2]), id);
        if (T(r[2])) ids.add(T(r[2]), id);
        elems.push({ id, kind, name: T(r[2]) || id, desc: T(r[3]), tech: T(r[4]), parent: T(r[5]) });
      });
      const parentOf = (key) => (key ? ids.find(key) || '' : '');
      const call = (e) => {
        const tech = /^(Container|Component)/.test(e.kind);
        const args = [e.id, c4Q(e.name)];
        if (tech) args.push(c4Q(e.tech));
        if (e.desc || tech) args.push(c4Q(e.desc));
        while (args.length > 2 && args[args.length - 1] === '""') args.pop();
        return e.kind + '(' + args.join(', ') + ')';
      };
      const emit = (scope, pad) => {
        for (const e of elems) if (parentOf(e.parent) === scope) out.push(pad + call(e));
        for (const b of bounds) {
          if (parentOf(b.parent) !== scope || b.id === scope) continue;
          out.push(pad + b.kind + '(' + b.id + ', ' + c4Q(b.name) + ') {');
          emit(b.id, pad + IND);
          out.push(pad + '}');
        }
      };
      for (const e of elems) if (e.parent && !parentOf(e.parent)) {
        const id = ids.fresh(e.parent); ids.add(e.parent, id);
        bounds.push({ id, name: e.parent, kind: 'Boundary', parent: '' });
      }
      emit('', IND);
      m.sheets.rels.forEach((r, i) => {
        if (!filled(r)) return;
        const a = ids.find(r[0]), b = ids.find(r[1]);
        if (!a) return problem(ctx, 'rels', i, 0, 'Unknown element');
        if (!b) return problem(ctx, 'rels', i, 1, 'Unknown element');
        const kind = C4_RELS.includes(T(r[4])) ? T(r[4]) : 'Rel';
        out.push(IND + kind + '(' + [a, b, c4Q(r[2])].concat(T(r[3]) ? [c4Q(r[3])] : []).join(', ') + ')');
      });
      return out;
    },
    parse(head, lines, m, kw) {
      m.opts.level = ['C4Context', 'C4Container', 'C4Component', 'C4Dynamic', 'C4Deployment'].includes(kw) ? kw : 'C4Context';
      const stack = [];
      for (const raw of lines) {
        const line = T(raw);
        let x;
        if (!line) continue;
        if (line === '}') { stack.pop(); continue; }
        if ((x = /^title\s+(.*)$/.exec(line))) { m.opts.title = x[1].trim(); continue; }
        if ((x = /^(\w+)\s*\((.*)\)\s*(\{)?\s*$/.exec(line))) {
          const name = x[1], args = c4Args(x[2]), inside = stack.length ? stack[stack.length - 1] : '';
          if (args.some((a) => a.startsWith('$'))) { m.extra.push(raw); if (x[3]) stack.push('?'); continue; }
          if (C4_KINDS.includes(name)) {
            const tech = /^(Container|Component)/.test(name);
            m.sheets.elems.push([name, args[0] || '', args[1] || '', (tech ? args[3] : args[2]) || '', tech ? args[2] || '' : '', inside]);
            continue;
          }
          if (C4_BOUNDS.includes(name) && x[3]) {
            m.sheets.bounds.push([args[0] || '', args[1] || '', name, inside]);
            stack.push(args[0] || '');
            continue;
          }
          if (C4_RELS.includes(name) || /^Rel_/.test(name)) {
            const dir = { Rel_Up: 'Rel_U', Rel_Down: 'Rel_D', Rel_Left: 'Rel_L', Rel_Right: 'Rel_R' }[name] || name;
            m.sheets.rels.push([args[0] || '', args[1] || '', args[2] || '', args[3] || '', C4_RELS.includes(dir) ? dir : 'Rel']);
            continue;
          }
          if (x[3]) stack.push('?');
        }
        m.extra.push(raw);
      }
    },
  });

  /* ═══ Git graph ════════════════════════════════════════════════ */
  def({
    id: 'gitgraph', name: 'Git graph', group: 'Diagrams', desc: 'Commits, branches and merges', keyword: 'gitGraph',
    match: (kw) => kw.startsWith('gitGraph'),
    options: [{ key: 'orientation', label: 'Direction', type: 'choice', choices: choice([['LR', 'Left → right'], ['TB', 'Top → down'], ['BT', 'Bottom → up']]) }],
    sheets: [{ id: 'steps', title: 'Steps', columns: [
      { title: 'Action', type: 'choice', width: 110, choices: choice([['commit', 'commit'], ['branch', 'branch'], ['checkout', 'checkout'], ['merge', 'merge'], ['cherry-pick', 'cherry-pick']]) },
      { title: 'Branch', type: 'text', width: 140, hint: 'For branch, checkout and merge' },
      { title: 'Commit ID', type: 'text', width: 110, hint: 'For commit and merge; the commit to pick for cherry-pick' },
      { title: 'Tag', type: 'text', width: 80 },
      { title: 'Type', type: 'choice', width: 100, choices: choice([['', 'normal'], ['HIGHLIGHT', 'highlight'], ['REVERSE', 'reverse']]) },
    ] }],
    sample: () => ({ opts: { orientation: 'LR' }, sheets: { steps: [
      ['commit', '', 'init', '', ''], ['commit', '', 'readme', '', ''], ['branch', 'feature', '', '', ''], ['commit', '', 'editor', '', ''],
      ['commit', '', 'renderer', '', ''], ['checkout', 'main', '', '', ''], ['commit', '', 'hotfix', '', 'HIGHLIGHT'],
      ['merge', 'feature', '', 'v2.0', ''],
    ] } }),
    gen(m, ctx) {
      const o = m.opts.orientation;
      const out = ['gitGraph' + (o && o !== 'LR' ? ' ' + o + ':' : '')];
      const opt = (k, v) => (T(v) ? ' ' + k + ': ' + q(v) : '');
      const branch = (v) => T(v).replace(/\s+/g, '-');
      m.sheets.steps.forEach((r, i) => {
        if (!filled(r)) return;
        const a = (T(r[0]) || 'commit').toLowerCase(), type = /^(HIGHLIGHT|REVERSE|NORMAL)$/i.test(T(r[4])) ? ' type: ' + T(r[4]).toUpperCase() : '';
        if (a === 'commit') out.push(IND + 'commit' + opt('id', r[2]) + opt('tag', r[3]) + type);
        else if (a === 'branch' || a === 'checkout') {
          if (!T(r[1])) return problem(ctx, 'steps', i, 1, 'Needs a branch name');
          out.push(IND + a + ' ' + branch(r[1]));
        } else if (a === 'merge') {
          if (!T(r[1])) return problem(ctx, 'steps', i, 1, 'Needs the branch to merge');
          out.push(IND + 'merge ' + branch(r[1]) + opt('id', r[2]) + opt('tag', r[3]) + type);
        } else if (a === 'cherry-pick') {
          if (!T(r[2])) return problem(ctx, 'steps', i, 2, 'Needs the commit ID to pick');
          out.push(IND + 'cherry-pick' + opt('id', r[2]) + opt('tag', r[3]));
        } else problem(ctx, 'steps', i, 0, 'Unknown action');
      });
      return out;
    },
    parse(head, lines, m) {
      const o = (/^(LR|TB|BT)\b/.exec(T(head).replace(/:$/, '')) || [])[1];
      m.opts.orientation = o || 'LR';
      for (const raw of lines) {
        const line = T(raw);
        const kw = (/^[a-z-]+/.exec(line) || [''])[0];
        const rest = line.slice(kw.length).trim();
        if (kw === 'commit') { const a = kv(rest); m.sheets.steps.push(['commit', '', a.id || '', a.tag || '', a.type || '']); }
        else if (kw === 'branch' || kw === 'checkout' || kw === 'switch') {
          const name = rest.split(/\s+/)[0];
          if (kw === 'branch' && /\border\s*:/.test(rest)) m.extra.push(raw);
          if (!(kw === 'branch' && /\border\s*:/.test(rest))) m.sheets.steps.push([kw === 'switch' ? 'checkout' : kw, unq(name), '', '', '']);
        } else if (kw === 'merge') { const name = rest.split(/\s+/)[0]; const a = kv(rest.slice(name.length)); m.sheets.steps.push(['merge', unq(name), a.id || '', a.tag || '', a.type || '']); }
        else if (kw === 'cherry-pick') { const a = kv(rest); m.sheets.steps.push(['cherry-pick', '', a.id || '', a.tag || '', '']); }
        else if (line) m.extra.push(raw);
      }
    },
  });

  /* ═══ Block diagram ════════════════════════════════════════════ */
  def({
    id: 'block', name: 'Block diagram', group: 'Diagrams', desc: 'Boxes in a grid, optionally connected', keyword: 'block-beta',
    match: (kw) => kw.startsWith('block'),
    options: [{ key: 'columns', label: 'Columns', type: 'text', width: 50 }],
    sheets: [
      { id: 'blocks', title: 'Blocks', columns: [
        { title: 'ID', type: 'text', width: 90, hint: '"space" = empty cell' },
        { title: 'Text', type: 'text', width: 200 },
        { title: 'Width', type: 'number', width: 70, hint: 'How many columns the block spans' },
      ] },
      { id: 'links', title: 'Arrows', columns: [
        { title: 'From', type: 'text', width: 110 }, { title: 'To', type: 'text', width: 110 }, { title: 'Label', type: 'text', width: 150 },
      ] },
    ],
    sample: () => ({ opts: { columns: '3' }, sheets: {
      blocks: [['ui', 'User interface', '3'], ['editor', 'Editor', ''], ['preview', 'Preview', ''], ['draw', 'Drawing editor', ''],
        ['space', '', '3'], ['core', 'Rust core', '3']],
      links: [['preview', 'core', 'render']],
    } }),
    gen(m, ctx) {
      const out = ['block-beta'];
      const cols = Math.round(num(m.opts.columns));
      if (Number.isFinite(cols) && cols > 0) out.push(IND + 'columns ' + cols);
      else if (T(m.opts.columns)) problem(ctx, 'opts', 0, 'columns', 'Columns must be a number');
      const ids = makeIds();
      m.sheets.blocks.forEach((r, i) => {
        if (!filled(r)) return;
        const w = T(r[2]) ? Math.round(num(r[2])) : 1;
        if (!(w >= 1)) problem(ctx, 'blocks', i, 2, 'Width must be 1 or more');
        const span = w > 1 ? ':' + w : '';
        if (T(r[0]).toLowerCase() === 'space' && !T(r[1])) { out.push(IND + 'space' + span); return; }
        const id = ids.fresh(T(r[0]) || T(r[1]), new Set(['space', 'end', 'block', 'columns']));
        ids.add(T(r[0]) || T(r[1]), id);
        if (T(r[1])) ids.add(T(r[1]), id);
        out.push(IND + id + (T(r[1]) && T(r[1]) !== id ? '[' + q(r[1]) + ']' : '') + span);
      });
      m.sheets.links.forEach((r, i) => {
        if (!filled(r)) return;
        const a = ids.find(r[0]), b = ids.find(r[1]);
        if (!a) return problem(ctx, 'links', i, 0, 'Unknown block');
        if (!b) return problem(ctx, 'links', i, 1, 'Unknown block');
        out.push(IND + a + (T(r[2]) ? ' -- ' + q(r[2]) + ' --> ' : ' --> ') + b);
      });
      return out;
    },
    parse(head, lines, m) {
      let nested = 0;
      for (const raw of lines) {
        const line = T(raw);
        let x;
        if (!line) continue;
        if ((x = /^columns\s+(\S+)/.exec(line))) { if (!nested) m.opts.columns = x[1]; else m.extra.push(raw); continue; }
        if (/^block\b/.test(line)) { nested++; m.extra.push(raw); continue; }
        if (line === 'end' && nested) { nested--; m.extra.push(raw); continue; }
        if (nested || /^(classDef|class|style)\b/.test(line)) { m.extra.push(raw); continue; }
        if ((x = /^([\p{L}\p{N}_-]+)\s*(?:--\s*"([^"]*)"\s*)?-->\s*([\p{L}\p{N}_-]+)$/u.exec(line))) { m.sheets.links.push([x[1], x[3], x[2] || '']); continue; }
        for (const tok of splitTop(line, ' ').map((s) => T(s)).filter(Boolean)) {
          const t = /^([\p{L}\p{N}_-]+)(?:\[(.*)\])?(?::(\d+))?$/u.exec(tok);
          if (!t) { m.extra.push(tok); continue; }
          if (t[1] === 'space') m.sheets.blocks.push(['space', '', t[3] || '']);
          else m.sheets.blocks.push([t[1], t[2] != null ? unq(t[2]) : '', t[3] || '']);
        }
      }
    },
  });
})(TengwarDiagramData.kit);

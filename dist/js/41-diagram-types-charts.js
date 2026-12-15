"use strict";

/* ═══════════════════════════════════════════════════════════════
   DIAGRAM TYPES — charts

   Pie, XY chart (bars and lines), quadrant chart, Sankey, Gantt,
   timeline, user journey, kanban and packet: the types whose tables
   are mostly numbers, dates and labels. Each def() registers one type
   with the core in 41-diagram-data.js (see its header for what
   sample / gen / parse do); the helpers come from its `kit`.
   ═══════════════════════════════════════════════════════════════ */

((K) => {
  const { def, S, T, oneLine, q, unq, splitTop, num, isNum, fmt, parseDate, formatDate,
    duration, parseCSVLine, csv, IND, choice, filled, problem, kv } = K;

  /* ═══ Pie ═══════════════════════════════════════════════════════ */
  def({
    id: 'pie', name: 'Pie chart', group: 'Charts', desc: 'Parts of a whole', keyword: 'pie',
    match: (kw) => kw === 'pie',
    options: [
      { key: 'title', label: 'Title', type: 'text' },
      { key: 'showData', label: 'Show values', type: 'check' },
    ],
    sheets: [{ id: 'slices', title: 'Slices', columns: [
      { title: 'Label', type: 'text', width: 220 },
      { title: 'Value', type: 'number', width: 110 },
    ] }],
    sample: () => ({ opts: { title: 'Time per task', showData: true }, sheets: { slices: [
      ['Writing', '42'], ['Research', '21'], ['Editing', '12'], ['Meetings', '9'], ['Breaks', '16'],
    ] } }),
    gen(m, ctx) {
      let head = 'pie';
      if (m.opts.showData) head += ' showData';
      if (T(m.opts.title)) head += ' title ' + oneLine(m.opts.title);
      const out = [head];
      m.sheets.slices.forEach((r, i) => {
        if (!filled(r)) return;
        const v = num(r[1]);
        if (!Number.isFinite(v)) return problem(ctx, 'slices', i, 1, 'Not a number');
        if (v < 0) return problem(ctx, 'slices', i, 1, 'Pie slices can\'t be negative');
        out.push(IND + q(r[0]) + ' : ' + fmt(v));
      });
      return out;
    },
    parse(head, lines, m) {
      let h = T(head);
      if (/^showData\b/i.test(h)) { m.opts.showData = true; h = h.replace(/^showData\s*/i, ''); }
      const t = /^title\s+(.*)$/i.exec(h);
      if (t) m.opts.title = t[1].trim();
      for (const raw of lines) {
        const line = T(raw);
        let x;
        if (/^showData$/i.test(line)) m.opts.showData = true;
        else if ((x = /^title\s+(.*)$/i.exec(line))) m.opts.title = x[1].trim();
        else if ((x = /^("[^"]*"|'[^']*'|[^:]+?)\s*:\s*([^:]+)$/.exec(line)) && isNum(x[2])) m.sheets.slices.push([unq(x[1]), fmt(num(x[2]))]);
        else m.extra.push(raw);
      }
    },
  });

  /* ═══ XY chart (bars and lines) ═════════════════════════════════ */
  def({
    id: 'xychart', name: 'Bar & line chart', group: 'Charts', desc: 'Values per category, bars and/or lines', keyword: 'xychart-beta',
    match: (kw) => kw.startsWith('xychart'),
    options: [
      { key: 'title', label: 'Title', type: 'text' },
      { key: 'horizontal', label: 'Horizontal', type: 'check' },
      { key: 'xTitle', label: 'X axis', type: 'text', placeholder: 'axis title' },
      { key: 'yTitle', label: 'Y axis', type: 'text', placeholder: 'axis title' },
      { key: 'yMin', label: 'Min', type: 'text', width: 60, placeholder: 'auto' },
      { key: 'yMax', label: 'Max', type: 'text', width: 60, placeholder: 'auto' },
    ],
    // Columns 2… are the data series (model.series: [{name, kind}]).
    sheets: [{ id: 'data', title: 'Data', series: true, columns: [{ title: 'Category', type: 'text', width: 150 }] }],
    sample: () => ({ opts: { title: 'Notes per month', horizontal: false, xTitle: '', yTitle: 'Notes', yMin: '', yMax: '' },
      series: [{ name: 'Written', kind: 'bar' }, { name: 'Edited', kind: 'line' }],
      sheets: { data: [['Jan', '34', '30'], ['Feb', '48', '41'], ['Mar', '52', '50'], ['Apr', '61', '58'], ['May', '70', '64'], ['Jun', '66', '70']] } }),
    gen(m, ctx) {
      const out = ['xychart-beta' + (m.opts.horizontal ? ' horizontal' : '')];
      if (T(m.opts.title)) out.push(IND + 'title ' + q(m.opts.title));
      const rows = m.sheets.data.map((r, i) => ({ r, i })).filter(({ r }) => filled(r));
      const label = (s) => (/^[\p{L}\p{N}_.\- ]+$/u.test(T(s)) && !/^\s|\s$/.test(S(s)) ? T(s) : q(s));
      const xs = rows.map(({ r }) => label(T(r[0]) || ' '));
      out.push(IND + 'x-axis ' + (T(m.opts.xTitle) ? q(m.opts.xTitle) + ' ' : '') + '[' + xs.join(', ') + ']');
      const lo = num(m.opts.yMin), hi = num(m.opts.yMax);
      let y = T(m.opts.yTitle) ? q(m.opts.yTitle) : '';
      if (Number.isFinite(lo) && Number.isFinite(hi) && hi > lo) y += (y ? ' ' : '') + fmt(lo) + ' --> ' + fmt(hi);
      else if (T(m.opts.yMin) || T(m.opts.yMax)) problem(ctx, 'opts', 0, 'yMin', 'Min and Max need two numbers, Max above Min');
      if (y) out.push(IND + 'y-axis ' + y);
      (m.series || []).forEach((s, k) => {
        const vals = rows.map(({ r, i }) => {
          const v = num(r[k + 1]);
          if (!Number.isFinite(v)) {
            if (T(r[k + 1])) problem(ctx, 'data', i, k + 1, 'Not a number');
            return '0';
          }
          return fmt(v);
        });
        out.push(IND + (s.kind === 'line' ? 'line' : 'bar') + (T(s.name) ? ' ' + q(s.name) : '') + ' [' + vals.join(', ') + ']');
      });
      return out;
    },
    parse(head, lines, m) {
      m.opts = { title: '', horizontal: /\bhorizontal\b/i.test(head), xTitle: '', yTitle: '', yMin: '', yMax: '' };
      m.series = [];
      let cats = null, range = null;
      const axis = (s) => {
        const a = { title: '', labels: null, range: null };
        let rest = T(s);
        const t = /^"([^"]*)"\s*/.exec(rest);
        if (t) { a.title = t[1]; rest = rest.slice(t[0].length); }
        const b = rest.indexOf('[');
        if (b >= 0) {
          if (!a.title) a.title = rest.slice(0, b).trim();
          a.labels = splitTop(rest.slice(b + 1).replace(/\]\s*$/, ''), ',').map(unq).filter((x) => x !== '');
          return a;
        }
        const r = /^(.*?)\s*(-?[\d.]+)\s*-->\s*(-?[\d.]+)$/.exec(rest);
        if (r) { if (!a.title) a.title = r[1].trim(); a.range = [r[2], r[3]]; } else if (!a.title) a.title = rest;
        return a;
      };
      const data = [];
      for (const raw of lines) {
        const line = T(raw);
        let x;
        if ((x = /^title\s+(.*)$/.exec(line))) m.opts.title = unq(x[1]);
        else if ((x = /^x-axis\b(.*)$/.exec(line))) { const a = axis(x[1]); m.opts.xTitle = a.title; cats = a.labels; range = a.range; }
        else if ((x = /^y-axis\b(.*)$/.exec(line))) { const a = axis(x[1]); m.opts.yTitle = a.title; if (a.range) { m.opts.yMin = a.range[0]; m.opts.yMax = a.range[1]; } }
        else if ((x = /^(bar|line)\b\s*(.*?)\s*\[(.*)\]\s*$/.exec(line))) {
          m.series.push({ name: unq(x[2]), kind: x[1] });
          data.push(x[3].split(',').map((v) => T(v)));
        } else m.extra.push(raw);
      }
      const count = Math.max(cats ? cats.length : 0, ...data.map((d) => d.length), 0);
      for (let i = 0; i < count; i++) {
        let cat = cats && cats[i] != null ? cats[i] : String(i + 1);
        if (!cats && range) cat = fmt(+range[0] + (+range[1] - +range[0]) * i / Math.max(1, count - 1));
        m.sheets.data.push([cat, ...data.map((d) => (d[i] == null ? '' : d[i]))]);
      }
    },
  });

  /* ═══ Quadrant chart ═══════════════════════════════════════════ */
  const unit = (v) => {               // 0…1; also accepts 75 % and 0–100
    let x = num(v, { percent: true });
    if (Number.isFinite(x) && x > 1 && x <= 100 && !/%/.test(S(v))) x /= 100;
    return x;
  };
  def({
    id: 'quadrant', name: 'Quadrant chart', group: 'Charts', desc: 'Items placed on two axes', keyword: 'quadrantChart',
    match: (kw) => kw.startsWith('quadrantChart'),
    options: [
      { key: 'title', label: 'Title', type: 'text' },
      { key: 'xLow', label: 'X from', type: 'text', width: 110 }, { key: 'xHigh', label: 'to', type: 'text', width: 110 },
      { key: 'yLow', label: 'Y from', type: 'text', width: 110 }, { key: 'yHigh', label: 'to', type: 'text', width: 110 },
      { key: 'q2', label: 'Top left', type: 'text', width: 110 }, { key: 'q1', label: 'Top right', type: 'text', width: 110 },
      { key: 'q3', label: 'Bottom left', type: 'text', width: 110 }, { key: 'q4', label: 'Bottom right', type: 'text', width: 110 },
    ],
    sheets: [{ id: 'points', title: 'Points', columns: [
      { title: 'Name', type: 'text', width: 200 },
      { title: 'X (0–1 or %)', type: 'number', width: 110, hint: '0.75, 75 and 75 % all mean three quarters' },
      { title: 'Y (0–1 or %)', type: 'number', width: 110, hint: '0.75, 75 and 75 % all mean three quarters' },
    ] }],
    sample: () => ({ opts: { title: 'Effort vs. impact', xLow: 'Low effort', xHigh: 'High effort', yLow: 'Low impact', yHigh: 'High impact',
      q1: 'Plan', q2: 'Do now', q3: 'Later', q4: 'Skip' }, sheets: { points: [
      ['Search', '0.3', '0.85'], ['Dark mode', '0.25', '0.6'], ['Plugins', '0.85', '0.55'], ['New icons', '0.2', '0.25'], ['Sync', '0.75', '0.8'],
    ] } }),
    gen(m, ctx) {
      const o = m.opts, out = ['quadrantChart'];
      const clean = (s) => oneLine(s).replace(/-->/g, '→');
      if (T(o.title)) out.push(IND + 'title ' + oneLine(o.title));
      if (T(o.xLow) || T(o.xHigh)) out.push(IND + 'x-axis ' + clean(o.xLow) + (T(o.xHigh) ? ' --> ' + clean(o.xHigh) : ''));
      if (T(o.yLow) || T(o.yHigh)) out.push(IND + 'y-axis ' + clean(o.yLow) + (T(o.yHigh) ? ' --> ' + clean(o.yHigh) : ''));
      for (const k of [1, 2, 3, 4]) if (T(o['q' + k])) out.push(IND + 'quadrant-' + k + ' ' + oneLine(o['q' + k]));
      m.sheets.points.forEach((r, i) => {
        if (!filled(r)) return;
        const x = unit(r[1]), y = unit(r[2]);
        if (!(x >= 0 && x <= 1)) return problem(ctx, 'points', i, 1, 'Needs a number from 0 to 1 (or a percentage)');
        if (!(y >= 0 && y <= 1)) return problem(ctx, 'points', i, 2, 'Needs a number from 0 to 1 (or a percentage)');
        const name = oneLine(r[0]) || 'Point';
        out.push(IND + (/[:[\]"]/.test(name) ? q(name) : name) + ': [' + fmt(x) + ', ' + fmt(y) + ']');
      });
      return out;
    },
    parse(head, lines, m) {
      for (const raw of lines) {
        const line = T(raw);
        let x;
        if ((x = /^title\s+(.*)$/.exec(line))) m.opts.title = x[1].trim();
        else if ((x = /^([xy])-axis\s+(.*)$/.exec(line))) {
          const [lo, hi] = x[2].split('-->').map((s) => unq(s));
          m.opts[x[1] + 'Low'] = lo || ''; m.opts[x[1] + 'High'] = hi || '';
        } else if ((x = /^quadrant-([1-4])\s*:?\s*(.*)$/.exec(line))) m.opts['q' + x[1]] = unq(x[2]);
        else if ((x = /^("[^"]*"|[^:]+?)\s*:\s*\[\s*([^,\]]+)\s*,\s*([^\]]+)\]/.exec(line))) m.sheets.points.push([unq(x[1]), T(x[2]), T(x[3])]);
        else m.extra.push(raw);
      }
    },
  });

  /* ═══ Sankey ═══════════════════════════════════════════════════ */
  def({
    id: 'sankey', name: 'Sankey', group: 'Charts', desc: 'Flows between stages', keyword: 'sankey-beta',
    match: (kw) => kw.startsWith('sankey'),
    options: [],
    sheets: [{ id: 'flows', title: 'Flows', columns: [
      { title: 'From', type: 'text', width: 170 }, { title: 'To', type: 'text', width: 170 }, { title: 'Amount', type: 'number', width: 100 },
    ] }],
    sample: () => ({ opts: {}, sheets: { flows: [
      ['Solar', 'Home', '40'], ['Solar', 'Battery', '25'], ['Solar', 'Grid', '15'], ['Wind', 'Home', '20'],
      ['Wind', 'Grid', '30'], ['Battery', 'Home', '20'], ['Battery', 'Car', '5'], ['Grid', 'Industry', '45'],
    ] } }),
    gen(m, ctx) {
      const out = ['sankey-beta'];
      m.sheets.flows.forEach((r, i) => {
        if (!filled(r)) return;
        const v = num(r[2]);
        if (!T(r[0])) return problem(ctx, 'flows', i, 0, 'Missing source');
        if (!T(r[1])) return problem(ctx, 'flows', i, 1, 'Missing target');
        if (!(v > 0)) return problem(ctx, 'flows', i, 2, 'Needs a positive number');
        out.push(csv(oneLine(r[0])) + ',' + csv(oneLine(r[1])) + ',' + fmt(v));
      });
      return out;
    },
    parse(head, lines, m) {
      for (const raw of lines) {
        const line = T(raw);
        const c = parseCSVLine(line);
        if (c.length >= 3 && isNum(c[2])) m.sheets.flows.push([c[0], c[1], fmt(num(c[2]))]);
        else if (line) m.extra.push(raw);
      }
    },
  });

  /* ═══ Gantt ════════════════════════════════════════════════════ */
  const GANTT_TAGS = ['done', 'active', 'crit', 'milestone'];
  def({
    id: 'gantt', name: 'Gantt chart', group: 'Charts', desc: 'Tasks on a timeline', keyword: 'gantt', extraAt: 'start',
    match: (kw) => kw === 'gantt',
    options: [
      { key: 'title', label: 'Title', type: 'text' },
      { key: 'dateFormat', label: 'Dates as', type: 'choice', choices: choice([['YYYY-MM-DD', '2026-11-14'], ['DD.MM.YYYY', '14.11.2026']]) },
      { key: 'weekends', label: 'Skip weekends', type: 'check' },
    ],
    sheets: [{ id: 'tasks', title: 'Tasks', columns: [
      { title: 'Section', type: 'text', width: 120, hint: 'Empty = same as above' },
      { title: 'Task', type: 'text', width: 170 },
      { title: 'ID', type: 'text', width: 60, hint: 'Optional, for "after ID"' },
      { title: 'Start', type: 'date', width: 120, hint: 'Date, "after ID" or empty (= after the previous task)' },
      { title: 'End / duration', type: 'text', width: 120, hint: 'Date or duration: 5d, 2w, 3 Tage' },
      { title: 'Status', type: 'choice', width: 110, choices: choice([['', '—'], ['done', 'done'], ['active', 'active'], ['crit', 'critical'], ['milestone', 'milestone'], ['crit active', 'critical + active']]) },
    ] }],
    sample: () => ({ opts: { title: 'Release plan', dateFormat: 'YYYY-MM-DD', weekends: false }, sheets: { tasks: [
      ['Planning', 'Requirements', 'a1', '2026-11-02', '5d', 'done'],
      ['', 'Design', 'a2', 'after a1', '4d', 'done'],
      ['Build', 'Editor', 'b1', 'after a2', '12d', 'active'],
      ['', 'Diagram fixes', 'b2', 'after a2', '8d', ''],
      ['', 'Tests', 'b3', 'after b1', '5d', 'crit'],
      ['Release', 'Documentation', 'c1', 'after b2', '6d', ''],
      ['', 'Release', 'm1', 'after b3', '0d', 'milestone'],
    ] } }),
    gen(m, ctx) {
      const fmtDate = m.opts.dateFormat || 'YYYY-MM-DD';
      const out = ['gantt'];
      if (T(m.opts.title)) out.push(IND + 'title ' + oneLine(m.opts.title));
      out.push(IND + 'dateFormat ' + fmtDate);
      if (m.opts.weekends) out.push(IND + 'excludes weekends');
      out.push(...m.extra.map((l) => IND + T(l)));
      let section = null;
      m.sheets.tasks.forEach((r, i) => {
        if (!filled(r)) return;
        const name = oneLine(r[1]).replace(/[:;#]/g, ' ').trim();
        if (T(r[0]) && T(r[0]) !== section) { section = T(r[0]); out.push(IND + 'section ' + oneLine(section)); }
        if (!name) return problem(ctx, 'tasks', i, 1, 'Missing task name');
        const tags = T(r[5]).toLowerCase().split(/[\s,]+/).filter((t) => GANTT_TAGS.includes(t));
        if (T(r[5]) && /critical/i.test(r[5]) && !tags.includes('crit')) tags.unshift('crit');
        const id = T(r[2]).replace(/[\s,:]+/g, '_');
        const date = (v) => { const p = parseDate(v); return p ? formatDate(p, fmtDate) : null; };
        let start = T(r[3]);
        if (start && !/^after\s/i.test(start)) {
          const d = date(start);
          if (d) start = d; else { problem(ctx, 'tasks', i, 3, 'Not a date (2026-11-14 or 14.11.2026) or "after ID"'); start = ''; }
        }
        let end = T(r[4]);
        if (end && !/^until\s/i.test(end)) {
          const d = duration(end) || date(end);
          if (d) end = d; else { problem(ctx, 'tasks', i, 4, 'Not a date or a duration like 5d'); end = ''; }
        }
        if (!end) end = tags.includes('milestone') ? '0d' : '1d';
        const items = [...tags];
        if (id) items.push(id);
        if (start) items.push(start);
        items.push(end);
        out.push(IND + name + ' :' + items.join(', '));
      });
      return out;
    },
    genExtra: false,                    // gantt places its extra lines itself (before the tasks)
    parse(head, lines, m) {
      m.opts = { title: '', dateFormat: 'YYYY-MM-DD', weekends: false };
      let section = '';
      for (const raw of lines) {
        const line = T(raw);
        let x;
        if ((x = /^title\s+(.*)$/.exec(line))) m.opts.title = x[1].trim();
        else if ((x = /^dateFormat\s+(.*)$/.exec(line))) m.opts.dateFormat = x[1].trim();
        else if ((x = /^section\s+(.*)$/.exec(line))) section = x[1].trim();
        else if (/^excludes\s+weekends\s*$/i.test(line)) m.opts.weekends = true;
        else if (/^(excludes|axisFormat|tickInterval|todayMarker|weekday|displayMode|inclusiveEndDates|click|includes)\b/i.test(line) || !line.includes(':')) m.extra.push(raw);
        else {
          const c = line.indexOf(':');
          const name = line.slice(0, c).trim();
          const items = line.slice(c + 1).split(',').map((s) => s.trim()).filter(Boolean);
          const tags = [];
          while (items.length && GANTT_TAGS.includes(items[0])) tags.push(items.shift());
          let id = '', start = '', end = '';
          const startLike = (s) => /^after\s/.test(s) || !!parseDate(s) || /^\d/.test(s);
          if (items.length >= 3) [id, start, end] = items;
          else if (items.length === 2) { if (startLike(items[0])) [start, end] = items; else [id, end] = items; }
          else if (items.length === 1) end = items[0];
          m.sheets.tasks.push([section, name, id, start, end, tags.join(' ')]);
          section = '';
        }
      }
    },
  });

  /* ═══ Timeline ═════════════════════════════════════════════════ */
  def({
    id: 'timeline', name: 'Timeline', group: 'Charts', desc: 'Events by period', keyword: 'timeline',
    match: (kw) => kw === 'timeline',
    options: [{ key: 'title', label: 'Title', type: 'text' }],
    sheets: [{ id: 'events', title: 'Events', columns: [
      { title: 'Section', type: 'text', width: 120, hint: 'Optional; empty = same as above' },
      { title: 'Period', type: 'text', width: 130, hint: 'Empty = another event in the same period' },
      { title: 'Event', type: 'text', width: 240 },
    ] }],
    sample: () => ({ opts: { title: 'Project history' }, sheets: { events: [
      ['', '2024', 'First prototype'], ['', '', 'Vim mode'], ['', 'Spring 2025', 'Block editor'], ['', '', 'Wikilinks'],
      ['', 'Autumn 2025', '19 diagram types'], ['', 'Winter 2026', 'Drawing editor'],
    ] } }),
    gen(m) {
      const out = ['timeline'];
      if (T(m.opts.title)) out.push(IND + 'title ' + oneLine(m.opts.title));
      let section = null, cur = null;
      const flush = () => { if (cur) out.push(IND + cur.join(' : ')); cur = null; };
      for (const r of m.sheets.events) {
        if (!filled(r)) continue;
        const clean = (s) => oneLine(s).replace(/:/g, ' -');
        if (T(r[0]) && T(r[0]) !== section) { flush(); section = T(r[0]); out.push(IND + 'section ' + clean(section)); }
        if (T(r[1]) || !cur) { flush(); cur = [clean(r[1]) || ' ']; }
        if (T(r[2])) cur.push(clean(r[2]));
      }
      flush();
      return out;
    },
    parse(head, lines, m) {
      let section = '', period = '';
      for (const raw of lines) {
        const line = T(raw);
        let x;
        if ((x = /^title\s+(.*)$/.exec(line))) m.opts.title = x[1].trim();
        else if ((x = /^section\s+(.*)$/.exec(line))) section = x[1].trim();
        else if (line.startsWith(':')) {
          for (const e of line.slice(1).split(':').map((s) => s.trim()).filter(Boolean)) { m.sheets.events.push([section, '', e]); section = ''; }
        } else if (line) {
          const parts = line.split(':').map((s) => s.trim());
          period = parts.shift();
          const evs = parts.filter(Boolean);
          if (!evs.length) { m.sheets.events.push([section, period, '']); section = ''; }
          evs.forEach((e, k) => { m.sheets.events.push([section, k ? '' : period, e]); section = ''; });
        }
      }
    },
  });

  /* ═══ User journey ═════════════════════════════════════════════ */
  def({
    id: 'journey', name: 'User journey', group: 'Charts', desc: 'Steps with a 1–5 mood score', keyword: 'journey',
    match: (kw) => kw === 'journey',
    options: [{ key: 'title', label: 'Title', type: 'text' }],
    sheets: [{ id: 'steps', title: 'Steps', columns: [
      { title: 'Section', type: 'text', width: 120, hint: 'Empty = same as above' },
      { title: 'Step', type: 'text', width: 190 },
      { title: 'Score (1–5)', type: 'number', width: 90 },
      { title: 'Who', type: 'text', width: 150, hint: 'Comma-separated' },
    ] }],
    sample: () => ({ opts: { title: 'Writing a note' }, sheets: { steps: [
      ['Write', 'Open file', '5', 'Me'], ['', 'Type text', '4', 'Me'], ['Draw', 'Open editor', '5', 'Me'],
      ['', 'Connect shapes', '4', 'Me, Colleague'], ['Share', 'Commit', '4', 'Me'], ['', 'Review', '2', 'Colleague'],
    ] } }),
    gen(m, ctx) {
      const out = ['journey'];
      if (T(m.opts.title)) out.push(IND + 'title ' + oneLine(m.opts.title));
      let section = null;
      m.sheets.steps.forEach((r, i) => {
        if (!filled(r)) return;
        if (T(r[0]) && T(r[0]) !== section) { section = T(r[0]); out.push(IND + 'section ' + oneLine(section)); }
        if (!T(r[1])) return problem(ctx, 'steps', i, 1, 'Missing step');
        let s = num(r[2]);
        if (!Number.isFinite(s)) { if (T(r[2])) problem(ctx, 'steps', i, 2, 'Score must be 1–5'); s = 3; }
        s = Math.max(1, Math.min(5, Math.round(s)));
        const who = T(r[3]).split(/\s*[,;]\s*/).filter(Boolean).join(', ');
        out.push(IND + IND + oneLine(r[1]).replace(/:/g, ' -') + ': ' + s + (who ? ': ' + who : ''));
      });
      return out;
    },
    parse(head, lines, m) {
      let section = '';
      for (const raw of lines) {
        const line = T(raw);
        let x;
        if ((x = /^title\s+(.*)$/.exec(line))) m.opts.title = x[1].trim();
        else if ((x = /^section\s+(.*)$/.exec(line))) section = x[1].trim();
        else if ((x = /^([^:]+):\s*([^:]*?)\s*(?::\s*(.*))?$/.exec(line)) && isNum(x[2])) {
          m.sheets.steps.push([section, x[1].trim(), T(x[2]), T(x[3] || '')]);
          section = '';
        } else if ((x = /^(\d+)\s*:\s*([^:]+?)\s*(?::\s*(.*))?$/.exec(line))) {
          // Older inverted form `5: Task: Actor` (the renderer accepts it too).
          m.sheets.steps.push([section, x[2].trim(), x[1], T(x[3] || '')]);
          section = '';
        } else m.extra.push(raw);
      }
    },
  });

  /* ═══ Kanban ═══════════════════════════════════════════════════ */
  def({
    id: 'kanban', name: 'Kanban board', group: 'Charts', desc: 'Cards in columns', keyword: 'kanban',
    match: (kw) => kw === 'kanban',
    options: [],
    sheets: [{ id: 'cards', title: 'Cards', columns: [
      { title: 'Column', type: 'text', width: 120, hint: 'Empty = same as above' },
      { title: 'Card', type: 'text', width: 200 },
      { title: 'Assigned', type: 'text', width: 100 },
      { title: 'Priority', type: 'choice', width: 90, choices: choice([['', '—'], ['Very High', 'Very High'], ['High', 'High'], ['Low', 'Low'], ['Very Low', 'Very Low']]) },
      { title: 'Ticket', type: 'text', width: 80 },
    ] }],
    sample: () => ({ opts: {}, sheets: { cards: [
      ['To do', 'Redesign icons', '', 'Low', ''], ['', 'PNG export', 'Sam', '', 'T-12'],
      ['In progress', 'Drawing editor', 'Me', 'High', 'T-7'], ['', 'Diagram bugs', 'Me', '', ''],
      ['Review', 'README', 'Sam', '', ''], ['Done', 'Block editor', '', '', ''], ['', 'Wikilinks', '', '', ''],
    ] } }),
    gen(m) {
      const out = ['kanban'];
      let column = null, k = 0;
      for (const r of m.sheets.cards) {
        if (!filled(r)) continue;
        if (T(r[0]) && T(r[0]) !== column) { column = T(r[0]); out.push('  ' + oneLine(column).replace(/[[\]]/g, '')); }
        else if (column === null) { column = 'To do'; out.push('  To do'); }
        if (!T(r[1])) continue;
        const meta = [['assigned', r[2]], ['priority', r[3]], ['ticket', r[4]]].filter(([, v]) => T(v))
          .map(([key, v]) => key + ": '" + oneLine(v).replace(/'/g, '’') + "'");
        out.push('    c' + ++k + '[' + oneLine(r[1]).replace(/[[\]]/g, '') + ']' + (meta.length ? '@{ ' + meta.join(', ') + ' }' : ''));
      }
      return out;
    },
    parse(head, lines, m) {
      let colIndent = null, column = '', pending = false;
      for (const raw of lines) {
        if (!T(raw)) continue;
        const indent = raw.length - raw.replace(/^\s+/, '').length;
        if (colIndent === null) colIndent = indent;
        if (indent <= colIndent) {
          if (pending) m.sheets.cards.push([column, '', '', '', '']);
          column = T(raw).replace(/^[\w-]+\[(.*)\]$/, '$1');
          pending = true;
          continue;
        }
        let s = T(raw), meta = {};
        const at = s.indexOf('@{');
        if (at >= 0) { meta = kv(s.slice(at + 2).replace(/\}\s*$/, '')); s = s.slice(0, at).trim(); }
        const b = /^[\w-]*[[({](.*)[\])}]$/.exec(s);
        m.sheets.cards.push([pending ? column : '', unq(b ? b[1] : s), meta.assigned || '', meta.priority || '', meta.ticket || '']);
        pending = false;
      }
      if (pending) m.sheets.cards.push([column, '', '', '', '']);
    },
  });

  /* ═══ Packet ═══════════════════════════════════════════════════ */
  def({
    id: 'packet', name: 'Packet', group: 'Charts', desc: 'Bit fields of a protocol header', keyword: 'packet-beta',
    match: (kw) => kw.startsWith('packet'),
    options: [{ key: 'title', label: 'Title', type: 'text' }],
    sheets: [{ id: 'fields', title: 'Fields', columns: [
      { title: 'From bit', type: 'number', width: 80, hint: 'Empty = right after the previous field' },
      { title: 'To bit', type: 'number', width: 80, hint: 'Empty = a single bit' },
      { title: 'Field', type: 'text', width: 220 },
    ] }],
    sample: () => ({ opts: { title: 'UDP header' }, sheets: { fields: [
      ['0', '15', 'Source port'], ['16', '31', 'Destination port'], ['32', '47', 'Length'], ['48', '63', 'Checksum'], ['64', '95', 'Data'],
    ] } }),
    gen(m, ctx) {
      const out = ['packet-beta'];
      if (T(m.opts.title)) out.push(IND + 'title ' + oneLine(m.opts.title));
      let next = 0;
      m.sheets.fields.forEach((r, i) => {
        if (!filled(r)) return;
        let a = T(r[0]) ? num(r[0]) : next;
        let b = T(r[1]) ? num(r[1]) : a;
        if (!(Number.isInteger(a) && a >= 0)) return problem(ctx, 'fields', i, 0, 'Needs a whole number ≥ 0');
        if (!(Number.isInteger(b) && b >= a)) return problem(ctx, 'fields', i, 1, 'Needs a whole number ≥ the start bit');
        out.push(IND + (a === b ? a : a + '-' + b) + ': ' + q(r[2]));
        next = b + 1;
      });
      return out;
    },
    parse(head, lines, m) {
      let next = 0;
      for (const raw of lines) {
        const line = T(raw);
        let x;
        if ((x = /^title\s+(.*)$/.exec(line))) m.opts.title = x[1].trim();
        else if ((x = /^(\+?\d+)(?:\s*-\s*(\d+))?\s*:\s*(.*)$/.exec(line))) {
          let a, b;
          if (x[1][0] === '+') { a = next; b = next + +x[1].slice(1) - 1; } else { a = +x[1]; b = x[2] != null ? +x[2] : a; }
          m.sheets.fields.push([String(a), String(b), unq(x[3])]);
          next = b + 1;
        } else m.extra.push(raw);
      }
    },
  });
})(TengwarDiagramData.kit);

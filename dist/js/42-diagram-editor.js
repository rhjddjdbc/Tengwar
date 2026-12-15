"use strict";

/* ═══════════════════════════════════════════════════════════════
   DIAGRAM EDITOR — "Insert" gallery and a spreadsheet-style data
   editor for every diagram type.

   · The gallery (Draw button, Ctrl+Alt+D, palette) offers a free
     drawing or any diagram type, each with a live thumbnail.
   · The editor shows the type's tables in an Excel-like grid with a
     live preview. Keys and clipboard behave like a spreadsheet, so
     data can be pasted straight from Excel / LibreOffice / Sheets.
   · "Insert" / "Save" writes a ```mermaid block at the cursor or
     replaces the block the diagram came from.
   Table models, code generation and parsing: 41-diagram-data.js (core)
   and the type definitions in 41-diagram-types-*.js.
   ═══════════════════════════════════════════════════════════════ */

const DXD = TengwarDiagramData;

const DX = {
  built: false, open: false, type: null, model: null, sheet: '', ref: null, isNew: false,
  initialCode: '', code: '', problems: [], sel: { r: 0, c: 0, r2: 0, c2: 0 }, sheetSel: {},
  edit: null, dd: null, drag: false, undo: [], redo: [], optSnap: null, pristine: false, note: '',
  renderSeq: 0, renderTimer: 0, showCode: false, els: {},
};
const DXG = { built: false, open: false, ref: null, thumbs: new Map(), els: {} };

/* Functions offered by the fx button: [name, German name, what it does]. */
const DX_FUNCS = [
  ['SUM', 'SUMME', 'Adds up numbers — SUM(B1:B5)'], ['AVERAGE', 'MITTELWERT', 'Average — AVERAGE(B1:B5)'],
  ['MIN', 'MIN', 'Smallest number'], ['MAX', 'MAX', 'Largest number'], ['COUNT', 'ANZAHL', 'How many numbers there are'],
  ['ROUND', 'RUNDEN', 'Round — ROUND(B1; 2) keeps 2 decimals'], ['ROUNDUP', 'AUFRUNDEN', 'Round up'],
  ['ROUNDDOWN', 'ABRUNDEN', 'Round down'], ['SQRT', 'WURZEL', 'Square root (or √B1)'],
  ['POWER', 'POTENZ', 'Power — POWER(B1; 3) (or B1^3)'], ['ABS', 'BETRAG', 'The number without its sign'],
  ['MOD', 'REST', 'Remainder of a division'], ['INT', 'GANZZAHL', 'Rounds down to a whole number'],
  ['MEDIAN', 'MEDIAN', 'The middle value'], ['PRODUCT', 'PRODUKT', 'Multiplies numbers'], ['PI', 'PI', 'π = 3.14159…'],
];
/* Lists the fill handle continues (Jan → Feb …), checked in this order. */
const DX_SEQS = [
  ['Q1', 'Q2', 'Q3', 'Q4'],
  ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
  ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
  ['Jan', 'Feb', 'Mär', 'Apr', 'Mai', 'Jun', 'Jul', 'Aug', 'Sep', 'Okt', 'Nov', 'Dez'],
  ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'],
  ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'],
  ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'],
  ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'],
  ['Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag', 'Sonntag'],
];
const DX_NF = (() => { try { return new Intl.NumberFormat(undefined, { maximumFractionDigits: 10, useGrouping: false }); } catch (e) { return null; } })();

const DX_TAGS = {
  pie: 'kreis torte anteil circle donut prozent', xychart: 'balken säulen linie bar line column chart graph diagramm verlauf',
  quadrant: 'matrix portfolio prioritäten eisenhower', sankey: 'fluss energie ströme flow',
  gantt: 'zeitplan projekt plan termine schedule roadmap', timeline: 'zeitstrahl chronik geschichte history',
  journey: 'customer erlebnis nutzer ux', kanban: 'board aufgaben karten tasks', packet: 'bits header protokoll netzwerk',
  flowchart: 'ablauf prozess entscheidung fluss workflow', sequence: 'nachrichten ablauf interaktion api',
  class: 'uml klassen objekte', state: 'zustand automat status', er: 'datenbank tabellen relation entity sql',
  mindmap: 'ideen brainstorming gedanken', requirement: 'anforderungen', c4: 'architektur system container',
  gitgraph: 'branches commits verzweigung', block: 'blöcke raster layout', drawing: 'zeichnen frei skizze freehand sketch shapes',
};

const DX_SAMPLE_DRAWING = [
  'rect a 20,30 120x56 "Idea"',
  'ellipse b 200,30 120x56 "Plan" fill=#fde68a',
  'diamond c 110,130 120x70 "Do it?"',
  'arrow e1 a -> b',
  'arrow e2 b -> c',
  'arrow e3 c -> a "again" dash=dashed',
].join('\n');

const dxEsc = (s) => escapeHtml(String(s == null ? '' : s));
const dxT = (v) => String(v == null ? '' : v).trim();

/* ═══ Gallery ════════════════════════════════════════════════════ */
function dxBuildGallery() {
  if (DXG.built) return;
  const root = document.getElementById('diagram-gallery');
  if (!root) return;
  DXG.built = true;
  const card = (id, name, desc) => `<button class="dxg-card" data-type="${id}" title="${dxEsc(desc)}">
      <div class="dxg-thumb"><div class="dxg-wait"></div></div>
      <div class="dxg-name">${dxEsc(name)}</div><div class="dxg-desc">${dxEsc(desc)}</div></button>`;
  // Most used first; the free drawing leads the diagrams.
  const ORDER = { Diagrams: ['flowchart', 'sequence', 'mindmap', 'class', 'state', 'er', 'gitgraph', 'c4', 'requirement', 'block'],
    Charts: ['xychart', 'pie', 'gantt', 'timeline', 'quadrant', 'sankey', 'journey', 'kanban', 'packet'] };
  const groups = ['Diagrams', 'Charts'].map((g) => {
    const ids = ORDER[g].concat(DXD.types.filter((t) => t.group === g && !ORDER[g].includes(t.id)).map((t) => t.id));
    const cards = ids.map((id) => DXD.byId.get(id)).filter(Boolean).map((t) => card(t.id, t.name, t.desc));
    if (g === 'Diagrams') cards.unshift(card('drawing', 'Free drawing', 'Shapes, arrows and text — like draw.io'));
    return [g, cards];
  });
  root.innerHTML = `<div class="dxg-box" role="dialog" aria-label="Insert a drawing or diagram">
    <div class="dxg-head">
      <svg viewBox="0 0 24 24"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><path d="M14 17.5h7M17.5 14v7"/></svg>
      <h3>Insert</h3>
      <input class="dxg-search" type="search" placeholder="Filter (e.g. pie, gantt, Ablauf)…" spellcheck="false">
      <span class="dxg-spacer"></span>
      <button class="diff-btn dxg-close" title="Close (Esc)">✕</button>
    </div>
    <div class="dxg-body">${groups.map(([g, cards]) => `<section class="dxg-group"><h4>${g}</h4><div class="dxg-cards">${cards.join('')}</div></section>`).join('')}
      <div class="dxg-none">Nothing matches.</div>
    </div>
    <div class="dxg-foot">Pick a type to fill in its data like a spreadsheet — you can paste straight from Excel. Arrow keys move, Enter picks.</div>
  </div>`;
  DXG.root = root;
  DXG.els.search = root.querySelector('.dxg-search');
  DXG.els.body = root.querySelector('.dxg-body');
  root.addEventListener('mousedown', (e) => { if (e.target === root) dxCloseGallery(); });
  root.querySelector('.dxg-close').addEventListener('click', dxCloseGallery);
  root.addEventListener('click', (e) => {
    const c = e.target.closest('.dxg-card');
    if (c) dxPick(c.dataset.type);
  });
  DXG.els.search.addEventListener('input', dxFilterGallery);
  root.addEventListener('keydown', dxGalleryKey);
}

function dxFilterGallery() {
  const q = DXG.els.search.value.trim().toLowerCase();
  let any = false;
  for (const g of DXG.root.querySelectorAll('.dxg-group')) {
    let shown = 0;
    for (const c of g.querySelectorAll('.dxg-card')) {
      const t = DXD.byId.get(c.dataset.type);
      const hay = [c.dataset.type, c.textContent, t ? t.group : 'drawing', DX_TAGS[c.dataset.type] || ''].join(' ').toLowerCase();
      const hit = !q || q.split(/\s+/).every((w) => hay.includes(w));
      c.hidden = !hit;
      if (hit) shown++;
    }
    g.hidden = !shown;
    any = any || shown > 0;
  }
  DXG.root.querySelector('.dxg-none').hidden = any;
}

function dxGalleryKey(e) {
  if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); dxCloseGallery(); return; }
  const cards = [...DXG.root.querySelectorAll('.dxg-card')].filter((c) => !c.hidden);
  if (!cards.length) return;
  const cur = cards.indexOf(document.activeElement);
  if (e.key === 'Enter' && document.activeElement === DXG.els.search) { e.preventDefault(); dxPick(cards[0].dataset.type); return; }
  if (!['ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp'].includes(e.key)) return;
  if (document.activeElement === DXG.els.search && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) return;
  e.preventDefault();
  if (cur < 0) { cards[0].focus(); return; }
  const rect = (el) => el.getBoundingClientRect();
  const a = rect(cards[cur]);
  let best = null, bestD = Infinity;
  for (const c of cards) {
    if (c === cards[cur]) continue;
    const b = rect(c);
    const dx = (b.left + b.width / 2) - (a.left + a.width / 2), dy = (b.top + b.height / 2) - (a.top + a.height / 2);
    const ok = { ArrowRight: dx > 5 && Math.abs(dy) < a.height / 2, ArrowLeft: dx < -5 && Math.abs(dy) < a.height / 2, ArrowDown: dy > 5, ArrowUp: dy < -5 }[e.key];
    if (!ok) continue;
    const d = Math.abs(dx) + Math.abs(dy) * 2;
    if (d < bestD) { bestD = d; best = c; }
  }
  if (best) { best.focus(); best.scrollIntoView({ block: 'nearest' }); }
  else if (e.key === 'ArrowUp') DXG.els.search.focus();
}

async function dxThumbnails() {
  const jobs = [...DXG.root.querySelectorAll('.dxg-card')].map(async (c) => {
    const id = c.dataset.type, box = c.querySelector('.dxg-thumb');
    if (!DXG.thumbs.has(id)) {
      const code = id === 'drawing' ? 'drawing\n' + DX_SAMPLE_DRAWING : DXD.generate(DXD.sampleModel(id)).code;
      try { DXG.thumbs.set(id, await invoke('render_diagram', { code })); } catch (err) { DXG.thumbs.set(id, ''); }
    }
    box.innerHTML = DXG.thumbs.get(id) || '<div class="dxg-wait"></div>';
  });
  await Promise.all(jobs);
}

function dxOpenGallery(ref) {
  dxBuildGallery();
  if (!DXG.root) return;
  DXG.ref = ref;
  DXG.open = true;
  DXG.els.search.value = '';
  dxFilterGallery();
  DXG.root.classList.add('show');
  dxThumbnails();
  requestAnimationFrame(() => DXG.els.search.focus());
}

function dxCloseGallery() {
  if (!DXG.open) return;
  DXG.open = false;
  DXG.root.classList.remove('show');
  if (!DX.open && !(typeof isDrawingEditorOpen === 'function' && isDrawingEditorOpen()) && !blockModeEnabled) editorTA.focus();
}

function dxPick(id) {
  const ref = DXG.ref;
  dxCloseGallery();
  if (!ref) return;
  if (id === 'drawing') { openDrawingRef({ insertAt: ref.insertAt, tabId: ref.tabId }, ''); return; }
  dxOpenEditor(DXD.sampleModel(id), { insertAt: ref.insertAt, tabId: ref.tabId }, true);
}

/* ═══ Editor: building and opening ══════════════════════════════ */
function dxBuild() {
  if (DX.built) return;
  const root = document.getElementById('diagram-editor');
  if (!root) return;
  DX.built = true;
  root.innerHTML = `<div class="dx-box" role="dialog" aria-label="Diagram editor">
    <div class="dx-top">
      <svg class="dx-logo" viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18M9 4v16"/></svg>
      <span class="dx-title"></span><span class="dx-file"></span><span class="dx-dirty" title="Not written to the document yet">●</span>
      <span class="dx-spacer"></span>
      <button class="dx-btn" data-act="type" title="Pick another kind of diagram">Change type</button>
      <button class="dx-btn" data-act="code" title="Show the generated Markdown code">Code</button>
      <button class="dx-btn" data-act="cancel" title="Close without changes (Esc)">Cancel</button>
      <button class="dx-btn primary" data-act="apply" title="Write the diagram into the document (Ctrl+Enter)">Insert</button>
    </div>
    <div class="dx-main">
      <div class="dx-left">
        <div class="dx-opts"></div>
        <div class="dx-tabs"></div>
        <div class="dx-fbar">
          <span class="dx-fref" title="Selected cell">A1</span>
          <button class="dx-ffx" data-fx="menu" title="Operators and functions for the formula">fx<svg viewBox="0 0 24 24"><polyline points="6 9 12 15 18 9"/></svg></button>
          <input class="dx-finput" spellcheck="false" autocomplete="off" aria-label="Cell content or formula" placeholder="Value — or a formula: =B1*2 · =SUM(B1:B5) · =√B2">
        </div>
        <div class="dx-grid-wrap">
          <table class="dx-grid"></table>
          <input class="dx-input" spellcheck="false" autocomplete="off">
          <div class="dx-dd"></div>
          <div class="dx-fill" title="Drag to fill the cells below or beside (like Excel)"></div>
          <textarea class="dx-sink" aria-label="Table" spellcheck="false"></textarea>
        </div>
        <div class="dx-status"><span class="dx-msg"></span><span class="dx-keys">Ctrl+V pastes from Excel · F2 edits · = starts a formula · right-click for rows and columns</span></div>
      </div>
      <div class="dx-right">
        <div class="dx-preview"><div class="dx-svg"></div><div class="dx-err"></div><div class="dx-empty">Add some data on the left — or paste it from a spreadsheet.</div></div>
        <div class="dx-code-wrap"><div class="dx-code-head"><span>Markdown</span><button class="dx-btn" data-act="copy">Copy</button></div><textarea class="dx-code" readonly spellcheck="false"></textarea></div>
      </div>
    </div>
    <div class="dx-menu"></div>
    <div class="dx-fmenu"></div>
  </div>`;
  const $ = (s) => root.querySelector(s);
  DX.root = root;
  Object.assign(DX.els, {
    title: $('.dx-title'), file: $('.dx-file'), dirty: $('.dx-dirty'), opts: $('.dx-opts'), tabs: $('.dx-tabs'),
    wrap: $('.dx-grid-wrap'), grid: $('.dx-grid'), input: $('.dx-input'), dd: $('.dx-dd'), sink: $('.dx-sink'),
    msg: $('.dx-msg'), svg: $('.dx-svg'), err: $('.dx-err'), empty: $('.dx-empty'), codeWrap: $('.dx-code-wrap'),
    code: $('.dx-code'), menu: $('.dx-menu'), apply: $('[data-act="apply"]'), typeBtn: $('[data-act="type"]'), codeBtn: $('[data-act="code"]'),
    fref: $('.dx-fref'), finput: $('.dx-finput'), ffx: $('.dx-ffx'), fmenu: $('.dx-fmenu'), fill: $('.dx-fill'),
  });
  root.querySelector('.dx-top').addEventListener('click', (e) => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const act = b.dataset.act;
    if (act === 'apply') dxApply();
    else if (act === 'cancel') dxClose(false);
    else if (act === 'code') dxToggleCode();
    else if (act === 'type') dxChangeType();
  });
  root.querySelector('[data-act="copy"]').addEventListener('click', () => {
    DX.els.code.select();
    try { document.execCommand('copy'); showToast('Copied', 'success'); } catch (err) {}
    dxFocusGrid();
  });
  dxWireGrid();
  root.addEventListener('keydown', dxEditorKey);
  root.addEventListener('mousedown', (e) => {
    if (!e.target.closest('.dx-menu')) dxHideMenu();
    if (!e.target.closest('.dx-fmenu') && !e.target.closest('.dx-ffx')) DX.els.fmenu.classList.remove('show');
  });
}

function dxEditorTitle() {
  const tab = activeTabId ? tabs.get(activeTabId) : null;
  return tab && tab.name ? '— ' + tab.name : '';
}

function dxOpenEditor(model, ref, isNew) {
  dxBuild();
  if (!DX.root || !model) return;
  DX.type = DXD.byId.get(model.type);
  DX.model = model;
  DX.ref = ref;
  DX.isNew = isNew;
  DX.sheet = DX.type.sheets[0].id;
  DX.sheetSel = {};
  DX.sel = { r: 0, c: 0, r2: 0, c2: 0 };
  DX.undo = []; DX.redo = [];
  DX.edit = null;
  DX.point = null;
  DX.fill = null;
  DX.ver = (DX.ver || 0) + 1;
  DX.initialCode = isNew ? '' : DXD.generate(model).code;
  DX.pristine = isNew;          // still the untouched example data
  DX.note = model.fxDropped ? `${model.fxDropped} formula${model.fxDropped > 1 ? 's were' : ' was'} replaced by the number typed into the code` : '';
  delete model.fxDropped;
  DX.open = true;
  DX.els.title.textContent = (isNew ? 'New ' : '') + DX.type.name;
  DX.els.file.textContent = dxEditorTitle();
  DX.els.apply.textContent = isNew ? 'Insert' : 'Save';
  DX.els.typeBtn.hidden = !isNew;
  DX.els.svg.innerHTML = '';
  dxRenderOpts();
  dxRenderTabs();
  dxRenderGrid();
  dxUpdate(true);
  DX.root.classList.add('show');
  dxFocusGrid();
}

/** Opens the editor for an existing ```mermaid block. */
function dxOpenExisting(ref, code) {
  const model = DXD.parse(code);
  if (!model) {
    showToast('There is no table editor for this kind of diagram — edit it as text', 'info');
    return false;
  }
  dxOpenEditor(model, ref, false);
  return true;
}

function dxIsDirty() {
  return DX.open && DXD.generate(DX.model).code !== DX.initialCode && !(DX.isNew && !DX.undo.length);
}

function dxClose(force) {
  if (!DX.open) return;
  if (DX.edit) dxCommitEdit(null);
  if (!force && dxIsDirty() && !confirm('Discard the changes to this diagram?')) return;
  DX.open = false;
  dxHideMenu();
  DX.root.classList.remove('show');
  clearTimeout(DX.renderTimer);
  if (!blockModeEnabled) editorTA.focus();
}

function dxChangeType() {
  if (DX.undo.length && !confirm('Pick another type? The data entered so far is dropped.')) return;
  const ref = DX.ref;
  DX.open = false;
  DX.root.classList.remove('show');
  dxOpenGallery(ref);
}

async function dxApply() {
  if (DX.edit) dxCommitEdit(null);
  const { code, problems } = DXD.generate(DX.model);
  if (problems.length && !confirm(problems.length + (problems.length === 1 ? ' cell has a problem' : ' cells have problems') +
    ' (marked red) — those entries are left out. Write the diagram anyway?')) return;
  const ok = await applyFenceToEditor(DX.ref, code, 'mermaid');
  if (!ok) return;
  DX.initialCode = code;
  DX.undo = [];
  dxClose(true);
  showToast(DX.isNew ? 'Diagram inserted' : 'Diagram updated', 'success');
}

function dxToggleCode() {
  DX.showCode = !DX.showCode;
  DX.root.classList.toggle('dx-show-code', DX.showCode);
  DX.els.codeBtn.classList.toggle('active', DX.showCode);
  dxFocusGrid();
}

/* ═══ Options and sheet tabs ════════════════════════════════════ */
function dxRenderOpts() {
  const o = DX.model.opts;
  DX.els.opts.innerHTML = DX.type.options.map((d) => {
    const id = 'dxo-' + d.key;
    if (d.type === 'check') return `<label class="dx-opt dx-check"><input type="checkbox" id="${id}" data-k="${d.key}"${o[d.key] ? ' checked' : ''}> ${dxEsc(d.label)}</label>`;
    if (d.type === 'choice') {
      const known = d.choices.some((c) => c.value === o[d.key]);
      return `<label class="dx-opt"><span>${dxEsc(d.label)}</span><select id="${id}" data-k="${d.key}">` +
        d.choices.map((c) => `<option value="${dxEsc(c.value)}"${c.value === o[d.key] ? ' selected' : ''}>${dxEsc(c.label)}</option>`).join('') +
        (known ? '' : `<option value="${dxEsc(o[d.key])}" selected>${dxEsc(o[d.key])}</option>`) + '</select></label>';
    }
    return `<label class="dx-opt"><span>${dxEsc(d.label)}</span><input type="text" id="${id}" data-k="${d.key}" value="${dxEsc(o[d.key] || '')}"` +
      ` placeholder="${dxEsc(d.placeholder || '')}" style="width:${d.width || (d.key === 'title' ? 220 : 130)}px" spellcheck="false"></label>`;
  }).join('');
  DX.els.opts.hidden = !DX.type.options.length;
}

function dxRenderTabs() {
  const sheets = DX.type.sheets;
  const series = dxSheetDef().series;
  DX.els.tabs.innerHTML = (sheets.length > 1 ? sheets.map((s) => `<button class="dx-tab${s.id === DX.sheet ? ' active' : ''}" data-sheet="${s.id}">${dxEsc(s.title)}<span class="dx-count">${DX.model.sheets[s.id].filter((r) => r.some((c) => dxT(c))).length}</span></button>`).join('')
    : `<span class="dx-tab-label">${dxEsc(sheets[0].title)}</span>`) +
    '<span class="dx-spacer"></span>' +
    (series ? '<button class="dx-tool" data-tool="series" title="Add a data series (column)">+ Series</button>' : '') +
    '<button class="dx-tool" data-tool="row" title="Add a row below the selection (Ctrl++)">+ Row</button>' +
    '<button class="dx-tool" data-tool="clear" title="Empty this table">Clear</button>';
}

function dxSheetDef() { return DX.type.sheets.find((s) => s.id === DX.sheet); }
function dxCols() { return DXD.columnsFor(DX.type, dxSheetDef(), DX.model); }
function dxRows() { return DX.model.sheets[DX.sheet]; }
function dxCell(r, c) { const row = dxRows()[r]; return row && row[c] != null ? String(row[c]) : ''; }

function dxSwitchSheet(id) {
  if (id === DX.sheet) return;
  if (DX.edit) dxCommitEdit(null);
  DX.sheetSel[DX.sheet] = DX.sel;
  DX.sheet = id;
  DX.sel = DX.sheetSel[id] || { r: 0, c: 0, r2: 0, c2: 0 };
  dxRenderTabs();
  dxRenderGrid();
  dxUpdateStatus();
  dxFocusGrid();
}

/* ═══ Changes, undo ═════════════════════════════════════════════ */
function dxSnapshot() {
  return JSON.stringify({ model: DX.model, sheet: DX.sheet, sel: DX.sel });
}
function dxRestore(json) {
  const s = JSON.parse(json);
  DX.model = s.model;
  DX.ver++;
  if (DX.sheet !== s.sheet) { DX.sheet = s.sheet; }
  DX.sel = s.sel;
  dxRenderOpts();
  dxRenderTabs();
  dxRenderGrid();
  dxUpdate();
}

/** Runs `fn` as one undoable change of the table / options. */
function dxChange(fn, snap) {
  DX.pristine = false;
  DX.undo.push(snap || dxSnapshot());
  if (DX.undo.length > 300) DX.undo.shift();
  DX.redo = [];
  fn();
  DX.ver++;
  dxTrimRows();
  dxRenderTabs();
  dxRenderGrid();
  dxUpdate();
}

function dxUndo() {
  if (!DX.undo.length) return;
  DX.redo.push(dxSnapshot());
  dxRestore(DX.undo.pop());
}
function dxRedo() {
  if (!DX.redo.length) return;
  DX.undo.push(dxSnapshot());
  dxRestore(DX.redo.pop());
}

function dxTrimRows() {
  for (const id of Object.keys(DX.model.sheets)) {
    const rows = DX.model.sheets[id];
    while (rows.length && !rows[rows.length - 1].some((c) => dxT(c))) rows.pop();
  }
}

function dxSetCell(r, c, v) {
  const rows = dxRows(), n = dxCols().length;
  while (rows.length <= r) rows.push(new Array(n).fill(''));
  const row = rows[r];
  while (row.length < n) row.push('');
  row[c] = v;
}

/** Choice cells store the value; typing or pasting the label also works. */
function dxNormalize(col, v) {
  if (!col.choices) return v;
  const t = dxT(v).toLowerCase();
  const hit = col.choices.find((x) => x.value.toLowerCase() === t) || col.choices.find((x) => x.label.toLowerCase() === t);
  return hit ? hit.value : dxT(v);
}
function dxDisplay(col, v) {
  if (!col.choices) return v;
  const hit = col.choices.find((x) => x.value === v);
  return hit && v !== '' ? hit.label : v;
}

/* ═══ Formula results ═══════════════════════════════════════════ */
function dxValues() {
  if (DX.valuesVer !== DX.ver) { DX.values = DXD.evaluate(DX.model); DX.valuesVer = DX.ver; }
  return DX.values;
}
const dxIsFx = (col, v) => !!col && col.type === 'number' && DXD.isFormula(v);
function dxFmtNum(v) { return DX_NF ? DX_NF.format(v) : DXD.fxNum(v); }
function dxResult(r, c) { return dxValues().get(DX.sheet + ':' + r + ':' + c) || null; }
/** What a cell shows: the result for formulas, the label for choice values. */
function dxShown(r, c, col) {
  const v = dxCell(r, c);
  if (dxIsFx(col, v)) {
    const res = dxResult(r, c);
    return res ? (res.err || dxFmtNum(res.v)) : '';
  }
  return dxDisplay(col, v);
}

/* ═══ Grid rendering ════════════════════════════════════════════ */
function dxRowCount() { return Math.max(dxRows().length + 1, 12); }

// Like a spreadsheet, alignment follows the value, not the column: numbers and dates sit on
// the right, anything else (e.g. "after a1" in a Gantt start column) on the left.
function dxAlignRight(col, v) {
  if (col.type === 'number') return Number.isFinite(DXD.num(v));
  if (col.type === 'date') return !!DXD.parseDate(v);
  return false;
}

function dxRenderGrid() {
  const cols = dxCols(), n = dxRowCount();
  const probs = new Map();
  for (const p of DX.problems) if (p.sheet === DX.sheet) probs.set(p.row + ':' + p.col, p.msg);
  const { r1, r2, c1, c2 } = dxRange();
  let h = '<colgroup><col class="dx-rhcol">' + cols.map((c) => `<col style="width:${c.width || 120}px">`).join('') + '</colgroup><thead><tr><th class="dx-corner" title="Select all"></th>';
  cols.forEach((c, i) => {
    const kind = c.series != null ? `<button class="dx-kind" data-series="${c.series}" title="Bars or a line — click to switch">${c.kind === 'line' ? '╱ line' : '▮ bar'}</button>` : '';
    h += `<th data-c="${i}" class="${c.series != null ? 'dx-series' : ''}${i >= c1 && i <= c2 ? ' hl' : ''}" title="${dxEsc(c.hint || (c.series != null ? 'Double-click to rename' : ''))}${c.type === 'number' ? (c.hint || c.series != null ? '\n' : '') + 'Numbers or formulas (=…)' : ''}">` +
      `<span class="dx-colletter">${DXD.colName(i)}</span><span class="dx-colname">${dxEsc(c.title)}</span>${c.type === 'number' ? '<span class="dx-coltype">#</span>' : ''}${kind}</th>`;
  });
  h += '</tr></thead><tbody>';
  const rows = dxRows();
  const f = DX.fill ? dxFillTarget(DX.fill) : null;
  for (let r = 0; r < n; r++) {
    const ghost = r >= rows.length;
    h += `<tr${ghost ? ' class="ghost"' : ''}><th class="dx-rh${r >= r1 && r <= r2 ? ' hl' : ''}" data-r="${r}">${r + 1}</th>`;
    cols.forEach((col, c) => {
      const v = dxCell(r, c);
      const fx = dxIsFx(col, v), res = fx ? dxResult(r, c) : null;
      const cls = [];
      if (fx ? res && !res.err : dxAlignRight(col, v)) cls.push('num');
      if (fx) cls.push(res && res.err ? 'fx err' : 'fx');
      if (col.choices) cls.push('choice');
      if (r >= r1 && r <= r2 && c >= c1 && c <= c2) cls.push('sel');
      if (r === DX.sel.r2 && c === DX.sel.c2) cls.push('active');
      if (f && r >= f.r1 && r <= f.r2 && c >= f.c1 && c <= f.c2 && !(r >= r1 && r <= r2 && c >= c1 && c <= c2)) cls.push('fillt');
      const p = probs.get(r + ':' + c);
      if (p) cls.push('bad');
      const tip = fx ? v.trim() + (p ? '\n' + p : '') : p;
      h += `<td data-r="${r}" data-c="${c}" class="${cls.join(' ')}"${tip ? ` title="${dxEsc(tip)}"` : ''}>${dxEsc(dxShown(r, c, col))}` +
        (col.choices && r === DX.sel.r2 && c === DX.sel.c2 ? '<span class="dx-ddbtn" title="Choose (Alt+↓)">▾</span>' : '') + '</td>';
    });
    h += '</tr>';
  }
  DX.els.grid.innerHTML = h + '</tbody>';
  dxMarkRefs();
  dxPlaceFillHandle();
  dxSyncBar();
}

/* Formula bar: the selected cell's name and content. */
function dxSyncBar() {
  const { fref, finput } = DX.els;
  if (!fref) return;
  const { r2: r, c2: c } = DX.sel;
  const { r1, r2, c1, c2 } = dxRange();
  fref.textContent = r2 > r1 || c2 > c1 ? DXD.cellName(r1, c1) + ':' + DXD.cellName(r2, c2) : DXD.cellName(r, c);
  if (DX.edit) { if (DX.edit.el !== finput) finput.value = DX.edit.el.value; return; }
  const col = dxCols()[c];
  finput.value = col ? dxDisplay(col, dxCell(r, c)) : '';
}

/* While a formula is typed, the cells it refers to get coloured frames (like Excel). */
function dxMarkRefs() {
  const grid = DX.els.grid;
  grid.querySelectorAll('td.ref0, td.ref1, td.ref2, td.ref3').forEach((td) => td.classList.remove('ref0', 'ref1', 'ref2', 'ref3'));
  const e = DX.edit;
  if (!e || !DXD.isFormula(e.el.value) || !dxIsFx(dxCols()[e.c], '=')) return;
  DXD.fxRefs(e.el.value).forEach((x, k) => {
    for (let r = x.r1; r <= Math.min(x.r2, x.r1 + 400); r++) {
      for (let c = x.c1; c <= x.c2; c++) { const td = dxCellEl(r, c); if (td) td.classList.add('ref' + (k % 4)); }
    }
  });
}

function dxRange() {
  const s = DX.sel;
  return { r1: Math.min(s.r, s.r2), r2: Math.max(s.r, s.r2), c1: Math.min(s.c, s.c2), c2: Math.max(s.c, s.c2) };
}

function dxSelect(r, c, extend) {
  const ncol = dxCols().length;
  r = Math.max(0, Math.min(r, dxRowCount() + 200));
  c = Math.max(0, Math.min(c, ncol - 1));
  if (extend) { DX.sel.r2 = r; DX.sel.c2 = c; } else DX.sel = { r, c, r2: r, c2: c };
  dxRenderGrid();
  dxScrollToActive();
  dxPlaceFillHandle();
  dxUpdateStatus();
}

function dxCellEl(r, c) { return DX.els.grid.querySelector(`td[data-r="${r}"][data-c="${c}"]`); }

function dxScrollToActive() {
  const td = dxCellEl(DX.sel.r2, DX.sel.c2);
  if (!td) return;
  const w = DX.els.wrap, head = DX.els.grid.tHead ? DX.els.grid.tHead.offsetHeight : 0;
  const rh = DX.els.grid.querySelector('.dx-rh');
  const left = rh ? rh.offsetWidth : 0;
  if (td.offsetTop - head < w.scrollTop) w.scrollTop = td.offsetTop - head;
  else if (td.offsetTop + td.offsetHeight > w.scrollTop + w.clientHeight) w.scrollTop = td.offsetTop + td.offsetHeight - w.clientHeight;
  if (td.offsetLeft - left < w.scrollLeft) w.scrollLeft = td.offsetLeft - left;
  else if (td.offsetLeft + td.offsetWidth > w.scrollLeft + w.clientWidth) w.scrollLeft = td.offsetLeft + td.offsetWidth - w.clientWidth;
}

function dxFocusGrid() {
  if (!DX.open) return;
  const s = DX.els.sink;
  // The sink sits at the active cell so the IME / screen readers follow.
  const td = dxCellEl(DX.sel.r2, DX.sel.c2);
  if (td) { s.style.left = td.offsetLeft + 'px'; s.style.top = td.offsetTop + 'px'; }
  s.value = ' ';
  s.focus({ preventScroll: true });
  s.select();
}

/* ═══ Cell editing ══════════════════════════════════════════════ */
/**
 * Starts editing the active cell, in the cell itself or (`inBar`) in the formula bar.
 * `keepCaret`: the bar was clicked, leave the caret where the click put it.
 */
function dxStartEdit(mode, initial, inBar, keepCaret) {
  const { r2: r, c2: c } = DX.sel;
  const col = dxCols()[c];
  const td = dxCellEl(r, c);
  if (!td || !col) return;
  const cur = dxCell(r, c);
  const el = inBar ? DX.els.finput : DX.els.input;
  DX.edit = { r, c, mode, original: cur, el };
  DX.point = null;
  DX.els.fmenu.classList.remove('show');
  if (!keepCaret) el.value = initial != null ? initial : dxDisplay(col, cur);
  const inp = DX.els.input;
  if (!inBar) {
    inp.style.left = td.offsetLeft + 'px';
    inp.style.top = td.offsetTop + 'px';
    inp.style.width = Math.max(td.offsetWidth, 80) + 'px';
    inp.style.height = td.offsetHeight + 'px';
    inp.className = 'dx-input show' + (dxAlignRight(col, inp.value) && !DXD.isFormula(inp.value) ? ' num' : '');
    DX.els.finput.value = inp.value;
  } else inp.className = 'dx-input';
  DX.root.classList.add('dx-editing');
  DX.els.fill.classList.remove('show');
  if (document.activeElement !== el) el.focus({ preventScroll: true });
  if (!keepCaret) { const end = el.value.length; el.setSelectionRange(end, end); }
  if (col.choices && !inBar) dxOpenDropdown(initial == null);
  dxMarkRefs();
}

function dxCommitEdit(move) {
  const e = DX.edit;
  if (!e) return;
  DX.edit = null;
  DX.point = null;
  const col = dxCols()[e.c];
  let v = e.el.value;
  if (DX.dd && DX.dd.active >= 0 && DX.dd.items[DX.dd.active] && DX.dd.picked) v = DX.dd.items[DX.dd.active].value;
  else v = dxIsFx(col, v) ? v.trim() : dxNormalize(col, v);
  dxHideEditor();
  if (v !== e.original) dxChange(() => dxSetCell(e.r, e.c, v));
  if (move) dxMove(move);
  else dxRenderGrid();
  dxFocusGrid();
}

function dxCancelEdit() {
  if (!DX.edit) return;
  DX.edit = null;
  DX.point = null;
  dxHideEditor();
  dxSyncBar();
  dxMarkRefs();
  dxPlaceFillHandle();
  dxFocusGrid();
}

function dxHideEditor() {
  DX.els.input.className = 'dx-input';
  DX.root.classList.remove('dx-editing');
  dxCloseDropdown();
}

/* ═══ Formulas: inserting text, pointing at cells, $ references ═══ */
/** Puts `text` at the caret of the cell / bar editor, starting a formula if needed. */
function dxInsertText(text, caretBack) {
  if (!DX.edit) {
    const col = dxCols()[DX.sel.c2];
    if (!dxIsFx(col, '=')) { DX.note = 'Formulas work in number columns (marked #)'; dxUpdateStatus(); dxFocusGrid(); return; }
    const cur = dxCell(DX.sel.r2, DX.sel.c2);
    dxStartEdit('edit', DXD.isFormula(cur) ? cur : '=', true);
  }
  const el = DX.edit.el;
  if (!DXD.isFormula(el.value) && dxIsFx(dxCols()[DX.edit.c], '=') && el.selectionStart === 0) el.value = '=' + el.value;
  const a = el.selectionStart, b = el.selectionEnd;
  el.setRangeText(text, a, b, 'end');
  if (caretBack) { const p = el.selectionEnd - caretBack; el.setSelectionRange(p, p); }
  DX.point = null;
  dxEditInput();
  el.focus({ preventScroll: true });
}

/** Called whenever the text being edited changes. */
function dxEditInput() {
  const e = DX.edit;
  if (!e) return;
  if (e.el !== DX.els.finput) DX.els.finput.value = e.el.value;
  else if (DX.els.input.classList.contains('show')) DX.els.input.value = e.el.value;
  dxMarkRefs();
}

/** Can a click / arrow key put a cell reference into the formula at the caret? */
function dxPointable() {
  const e = DX.edit;
  if (!e || !DXD.isFormula(e.el.value) || !dxIsFx(dxCols()[e.c], '=')) return false;
  const el = e.el, at = el.selectionStart;
  if (DX.point && at === DX.point.e && el.selectionEnd === DX.point.e) return true;
  const before = el.value.slice(0, at).replace(/\s+$/, '');
  return /[=+\-*/:^(;,×÷·√−]$/.test(before);
}

/** Writes the reference to the cells r1,c1 … r2,c2 at the caret (replacing the previous one while pointing). */
function dxPointSet(ar, ac, r, c) {
  const e = DX.edit, el = e.el;
  const ref = ar === r && ac === c ? DXD.cellName(r, c)
    : DXD.cellName(Math.min(ar, r), Math.min(ac, c)) + ':' + DXD.cellName(Math.max(ar, r), Math.max(ac, c));
  const s = DX.point ? DX.point.s : el.selectionStart, end = DX.point ? DX.point.e : el.selectionEnd;
  el.setRangeText(ref, s, end, 'end');
  DX.point = { s, e: s + ref.length, ar, ac, r, c };
  dxEditInput();
}

function dxPointMove(dr, dc, extend) {
  const e = DX.edit, p = DX.point;
  const r = Math.max(0, (p ? p.r : e.r) + dr), c = Math.max(0, Math.min(dxCols().length - 1, (p ? p.c : e.c) + dc));
  if (extend && p) dxPointSet(p.ar, p.ac, r, c);
  else dxPointSet(r, c, r, c);
}

/** F4: A1 → $A$1 → A$1 → $A1 → A1 for the reference at the caret. */
function dxToggleDollar() {
  const el = DX.edit.el, v = el.value, at = el.selectionStart;
  const re = /\$?[A-Za-z]{1,3}\$?\d+/g;
  // The reference the caret is in, otherwise the last one before the caret.
  let m, hit = null;
  while ((m = re.exec(v))) {
    if (m.index > at) break;
    hit = m;
    if (at <= m.index + m[0].length) break;
  }
  for (m of hit ? [hit] : []) {
    const x = /^(\$?)([A-Za-z]{1,3})(\$?)(\d+)$/.exec(m[0]);
    const state = (x[1] ? 2 : 0) + (x[3] ? 1 : 0);          // 0: A1, 3: $A$1, 1: A$1, 2: $A1
    const next = { 0: 3, 3: 1, 1: 2, 2: 0 }[state];
    const t = (next & 2 ? '$' : '') + x[2] + (next & 1 ? '$' : '') + x[4];
    const keep = at > m.index + m[0].length ? at - m[0].length + t.length : null;
    el.setRangeText(t, m.index, m.index + m[0].length, 'end');
    if (keep != null) el.setSelectionRange(keep, keep);
    DX.point = null;
    dxEditInput();
  }
}

/** Σ: a SUM over the numbers above the cell (or left of it), ready to confirm with Enter. */
function dxAutoSum() {
  if (DX.edit) { dxInsertText('SUM()', 1); return; }
  const { r2: r, c2: c } = DX.sel, cols = dxCols();
  if (!dxIsFx(cols[c], '=')) { DX.note = 'Formulas work in number columns (marked #)'; dxUpdateStatus(); dxFocusGrid(); return; }
  const numAt = (rr, cc) => { const v = dxCell(rr, cc); return !!v.trim() && (DXD.isFormula(v) || Number.isFinite(DXD.num(v))); };
  let a = r - 1;
  while (a >= 0 && numAt(a, c)) a--;
  let f;
  if (a < r - 1) f = `=SUM(${DXD.cellName(a + 1, c)}:${DXD.cellName(r - 1, c)})`;
  else {
    let b = c - 1;
    while (b >= 0 && cols[b].type === 'number' && numAt(r, b)) b--;
    f = b < c - 1 ? `=SUM(${DXD.cellName(r, b + 1)}:${DXD.cellName(r, c - 1)})` : '=SUM()';
  }
  dxStartEdit('edit', f, false);
  if (f === '=SUM()') DX.els.input.setSelectionRange(5, 5);
  dxEditInput();
}

// Operators of the formula dropdown: [inserted text, label, tooltip]; "sum" is AutoSum.
const DX_OPS = [
  ['sum', 'Σ', 'Sum of the numbers above (AutoSum)'], ['+', '+', 'Add'], ['-', '−', 'Subtract'],
  ['*', '×', 'Multiply'], ['/', '÷', 'Divide (: works too)'], ['%', '%', 'Percent: 15% = 0.15'],
  ['√', '√', 'Square root'], ['^', 'xʸ', 'Power: B1^3'], ['²', 'x²', 'Squared'],
  ['(', '(', 'Open bracket'], [')', ')', 'Close bracket'],
];

function dxShowFuncMenu() {
  const m = DX.els.fmenu;
  if (m.classList.contains('show')) { m.classList.remove('show'); return; }
  m.innerHTML = '<div class="dx-fm-head">Operators</div><div class="dx-fm-ops">' +
    DX_OPS.map(([op, label, what]) => `<button data-op="${op}" title="${dxEsc(what)}">${label}</button>`).join('') +
    '</div><div class="dx-fm-head">Functions — German names work too</div>' + DX_FUNCS.map(([en, de, what]) =>
    `<div class="dx-fm-item" data-fn="${en}"><b>${en}</b>${de !== en ? `<i>${de}</i>` : ''}<span>${dxEsc(what)}</span></div>`).join('');
  const box = DX.root.querySelector('.dx-box').getBoundingClientRect(), b = DX.els.ffx.getBoundingClientRect();
  m.style.left = b.left - box.left + 'px';
  m.style.top = b.bottom - box.top + 4 + 'px';
  m.classList.add('show');
}

function dxMove(dir) {
  const ncol = dxCols().length;
  let { r2: r, c2: c } = DX.sel;
  if (dir === 'down') r++;
  else if (dir === 'up') r = Math.max(0, r - 1);
  else if (dir === 'right') { c++; if (c >= ncol) { c = 0; r++; } }
  else if (dir === 'left') { c--; if (c < 0) { c = ncol - 1; r = Math.max(0, r - 1); } }
  dxSelect(r, c, false);
}

/* Dropdown for choice columns (like Excel's data validation list). */
function dxOpenDropdown(showAll) {
  const col = dxCols()[DX.edit.c];
  const q = showAll ? '' : DX.els.input.value.trim().toLowerCase();
  const items = col.choices.filter((x) => !q || x.label.toLowerCase().includes(q) || x.value.toLowerCase().includes(q));
  const cur = DX.edit.original;
  DX.dd = { items, active: Math.max(0, items.findIndex((x) => x.value === cur)), picked: false };
  if (!items.length) { dxCloseDropdown(); return; }
  const td = dxCellEl(DX.edit.r, DX.edit.c), dd = DX.els.dd;
  dd.innerHTML = items.map((x, i) => `<div class="dx-dd-item${i === DX.dd.active ? ' active' : ''}" data-i="${i}">${dxEsc(x.label)}${x.label !== x.value && x.value ? `<span>${dxEsc(x.value)}</span>` : ''}</div>`).join('');
  dd.style.left = td.offsetLeft + 'px';
  dd.style.top = td.offsetTop + td.offsetHeight + 'px';
  dd.style.minWidth = td.offsetWidth + 'px';
  dd.classList.add('show');
  // Not enough room below the cell (in the window and in the scrolling table)? Open upwards.
  const cr = td.getBoundingClientRect(), wr = DX.els.wrap.getBoundingClientRect();
  const bottom = Math.min(window.innerHeight - 8, wr.bottom), top = Math.max(8, wr.top);
  if (cr.bottom + dd.offsetHeight > bottom && cr.top - top > bottom - cr.bottom) {
    dd.style.top = Math.max(td.offsetTop - dd.offsetHeight, td.offsetTop - (cr.top - top)) + 'px';
  }
  const a = dd.querySelector('.active');
  if (a) a.scrollIntoView({ block: 'nearest' });
}
function dxCloseDropdown() { DX.dd = null; DX.els.dd.classList.remove('show'); }
function dxDropdownStep(d) {
  if (!DX.dd) return;
  DX.dd.active = Math.max(0, Math.min(DX.dd.items.length - 1, DX.dd.active + d));
  DX.dd.picked = true;
  DX.els.dd.querySelectorAll('.dx-dd-item').forEach((el, i) => el.classList.toggle('active', i === DX.dd.active));
  const a = DX.els.dd.querySelector('.active');
  if (a) a.scrollIntoView({ block: 'nearest' });
}

/* ═══ Clipboard ═════════════════════════════════════════════════ */
function dxSelectionTSV() {
  const { r1, r2, c1, c2 } = dxRange(), cols = dxCols(), out = [];
  for (let r = r1; r <= Math.min(r2, dxRows().length - 1); r++) {
    const row = [];
    for (let c = c1; c <= c2; c++) row.push(dxShown(r, c, cols[c]));
    out.push(row);
  }
  return DXD.toTSV(out.length ? out : [['']]);
}

/** Remembers what was copied, so a paste into this table keeps formulas (shifted like Excel does). */
function dxRememberCopy(cut) {
  const { r1, r2, c1, c2 } = dxRange(), cells = [];
  for (let r = r1; r <= Math.min(r2, dxRows().length - 1); r++) {
    const row = [];
    for (let c = c1; c <= c2; c++) row.push(dxCell(r, c));
    cells.push(row);
  }
  const text = dxSelectionTSV();
  DX.clip = { text, cells: cells.length ? cells : [['']], r1, c1, cut, type: DX.type.id, sheet: DX.sheet };
  return text;
}

/** One copied cell → its content at (r, c): formulas move their references along. */
function dxMoved(v, dr, dc, col) {
  return dxIsFx(col, v) && (dr || dc) ? DXD.fxShift(v, dr, dc) : v;
}

function dxClearSelection() {
  const { r1, r2, c1, c2 } = dxRange();
  dxChange(() => {
    for (let r = r1; r <= Math.min(r2, dxRows().length - 1); r++) for (let c = c1; c <= c2; c++) dxSetCell(r, c, '');
  });
}

/** Pastes a block of cells (TSV from a spreadsheet) at the selection. */
function dxPaste(text) {
  const clip = DX.clip;
  const norm = (t) => String(t || '').replace(/\r/g, '').replace(/\n+$/, '');
  if (clip && clip.type === DX.type.id && clip.sheet === DX.sheet && norm(text) === norm(clip.text)) { dxPasteInternal(clip); return; }
  let block = DXD.parseTSV(text);
  if (!block.length) return;
  if (block.length > 1 && block[block.length - 1].every((v) => !dxT(v))) block.pop();
  const { r1, c1, r2, c2 } = dxRange();
  let cols = dxCols();
  const sheet = dxSheetDef();
  // A header row that repeats the column titles is skipped.
  const isHeader = (row) => row.every((v, j) => !dxT(v) || (cols[c1 + j] && cols[c1 + j].title.toLowerCase().startsWith(dxT(v).toLowerCase().slice(0, 4))));
  let names = null;
  if (sheet.series && block.length > 1) {
    // Chart data with series names in the first row (Excel's usual layout).
    const head = block[0], body = block.slice(1);
    const numericCol = (j) => body.some((r) => dxT(r[j])) && body.every((r) => !dxT(r[j]) || Number.isFinite(DXD.num(r[j])));
    const seriesCols = head.map((v, j) => j).filter((j) => c1 + j >= 1);
    if (seriesCols.length && seriesCols.every((j) => numericCol(j) && !Number.isFinite(DXD.num(head[j])))) {
      names = head;
      block = body;
    }
  } else if (block.length > 1 && isHeader(block[0])) block = block.slice(1);
  const single = block.length === 1 && block[0].length === 1;
  // Pasting a table at A1 of a new, untouched diagram replaces the example
  // data (in every table, and the example title) instead of mixing with it.
  const replace = DX.pristine && r1 === 0 && c1 === 0 && !single;
  dxChange(() => {
    if (replace) {
      const blank = DXD.blankModel(DX.type.id);
      for (const id of Object.keys(DX.model.sheets)) DX.model.sheets[id] = [];
      if (DX.model.series) DX.model.series = [];
      for (const o of DX.type.options) if (o.type === 'text') DX.model.opts[o.key] = blank.opts[o.key];
      DX.note = 'Replaced the example data with the pasted data — Ctrl+Z brings it back';
    }
    if (sheet.series) {
      const width = c1 + Math.max(...block.map((r) => r.length));
      while (dxCols().length < width) DX.model.series.push({ name: '', kind: 'bar' });
      if (names) names.forEach((v, j) => { const k = c1 + j - 1; if (k >= 0 && DX.model.series[k]) DX.model.series[k].name = dxT(v); });
      cols = dxCols();
    }
    if (single && (r2 > r1 || c2 > c1)) {               // one value into a range: fill it
      for (let r = r1; r <= r2; r++) for (let c = c1; c <= c2; c++) dxSetCell(r, c, dxNormalize(cols[c], block[0][0]));
      return;
    }
    block.forEach((row, i) => row.forEach((v, j) => {
      if (c1 + j < cols.length) dxSetCell(r1 + i, c1 + j, dxNormalize(cols[c1 + j], v.replace(/\r/g, '')));
    }));
    DX.sel = { r: r1, c: c1, r2: r1 + block.length - 1, c2: Math.min(cols.length - 1, c1 + Math.max(...block.map((r) => r.length)) - 1) };
  });
  if (replace) dxRenderOpts();
}

/** Paste of cells copied in this table: formulas stay formulas. */
function dxPasteInternal(clip) {
  const { r1, c1, r2, c2 } = dxRange(), cols = dxCols();
  const h = clip.cells.length, w = clip.cells[0].length;
  const fillRange = h === 1 && w === 1 && (r2 > r1 || c2 > c1);
  dxChange(() => {
    if (fillRange) {
      for (let r = r1; r <= r2; r++) for (let c = c1; c <= c2; c++) {
        if (c < cols.length) dxSetCell(r, c, clip.cut ? clip.cells[0][0] : dxMoved(clip.cells[0][0], r - clip.r1, c - clip.c1, cols[c]));
      }
      return;
    }
    clip.cells.forEach((row, i) => row.forEach((v, j) => {
      const c = c1 + j;
      if (c < cols.length) dxSetCell(r1 + i, c, clip.cut ? v : dxMoved(v, r1 - clip.r1, c1 - clip.c1, cols[c]));
    }));
    DX.sel = { r: r1, c: c1, r2: r1 + h - 1, c2: Math.min(cols.length - 1, c1 + w - 1) };
  });
  if (clip.cut) DX.clip = null;
}

/* ═══ Fill: handle, Ctrl+D / Ctrl+R ═════════════════════════════ */
function dxPlaceFillHandle() {
  const h = DX.els.fill;
  if (!h) return;
  const { r2, c2 } = dxRange();
  const td = !DX.edit && dxCellEl(r2, c2);
  if (!td) { h.classList.remove('show'); return; }
  h.style.left = td.offsetLeft + td.offsetWidth - 4 + 'px';
  h.style.top = td.offsetTop + td.offsetHeight - 4 + 'px';
  h.classList.add('show');
}

/** The cells a fill drag covers (source plus the extension in one direction). */
function dxFillTarget(f) {
  const down = Math.max(0, f.tr - f.r2), up = Math.max(0, f.r1 - f.tr), right = Math.max(0, f.tc - f.c2), left = Math.max(0, f.c1 - f.tc);
  if (Math.max(down, up) >= Math.max(right, left)) return { r1: f.r1 - up, r2: f.r2 + down, c1: f.c1, c2: f.c2 };
  return { r1: f.r1, r2: f.r2, c1: f.c1 - left, c2: f.c2 + right };
}

/**
 * The value the k-th cell after the source block gets (dir 1: down/right, -1: up/left):
 * a number series continues (1, 2 → 3), "Item 1" and month / weekday names count on,
 * anything else repeats, with formulas moving their references along.
 */
function dxFillValue(src, k, dir, col, dr, dc) {
  const vals = src.map((x) => x.v);
  const plain = vals.every((v) => v.trim() && !DXD.isFormula(v) && Number.isFinite(DXD.num(v)));
  if (plain && vals.length >= 2) {
    const nums = vals.map((v) => DXD.num(v)), step = nums[1] - nums[0];
    if (nums.every((x, i) => !i || Math.abs(x - nums[i - 1] - step) < 1e-9)) {
      const base = dir > 0 ? nums[nums.length - 1] : nums[0];
      return DXD.fxNum(base + dir * step * (k + 1));
    }
  }
  if (!col.choices && vals.every((v) => v.trim() && !DXD.isFormula(v))) {
    for (const seq of DX_SEQS) {
      const idx = vals.map((v) => seq.findIndex((x) => x.toLowerCase() === v.trim().toLowerCase()));
      if (idx.some((i) => i < 0)) continue;
      const step = idx.length >= 2 ? (idx[1] - idx[0] + seq.length) % seq.length || 1 : 1;
      const base = dir > 0 ? idx[idx.length - 1] : idx[0];
      const out = seq[(((base + dir * step * (k + 1)) % seq.length) + seq.length) % seq.length];
      const ref = vals[dir > 0 ? vals.length - 1 : 0].trim();
      return ref === ref.toUpperCase() && ref !== ref.toLowerCase() ? out.toUpperCase() : ref === ref.toLowerCase() ? out.toLowerCase() : out;
    }
    const m = vals.length === 1 && !plain ? /^(.*?)(\d+)(\D*)$/.exec(vals[0]) : null;
    if (m) {
      const nn = parseInt(m[2], 10) + dir * (k + 1);
      if (nn >= 0) return m[1] + String(nn).padStart(m[2].length, '0') + m[3];
    }
  }
  const at = dir > 0 ? k % src.length : src.length - 1 - (k % src.length);
  return dxMoved(src[at].v, dr(src[at]), dc(src[at]), col);
}

function dxDoFill(f) {
  const t = dxFillTarget(f), cols = dxCols();
  if (t.r1 === f.r1 && t.r2 === f.r2 && t.c1 === f.c1 && t.c2 === f.c2) return;
  dxChange(() => {
    if (t.r1 !== f.r1 || t.r2 !== f.r2) {                       // vertical
      const dir = t.r2 > f.r2 ? 1 : -1;
      for (let c = f.c1; c <= f.c2; c++) {
        const src = [];
        for (let r = f.r1; r <= f.r2; r++) src.push({ r, c, v: dxCell(r, c) });
        const targets = [];
        if (dir > 0) for (let r = f.r2 + 1; r <= t.r2; r++) targets.push(r);
        else for (let r = f.r1 - 1; r >= t.r1; r--) targets.push(r);
        targets.forEach((r, k) => dxSetCell(r, c, dxFillValue(src, k, dir, cols[c], (s) => r - s.r, () => 0)));
      }
    } else {                                                      // horizontal
      const dir = t.c2 > f.c2 ? 1 : -1;
      for (let r = f.r1; r <= f.r2; r++) {
        const targets = [];
        if (dir > 0) for (let c = f.c2 + 1; c <= t.c2; c++) targets.push(c);
        else for (let c = f.c1 - 1; c >= t.c1; c--) targets.push(c);
        const src = [];
        for (let c = f.c1; c <= f.c2; c++) src.push({ r, c, v: dxCell(r, c) });
        targets.forEach((c, k) => { if (c < cols.length) dxSetCell(r, c, dxFillValue(src, k, dir, cols[c], () => 0, (s) => c - s.c)); });
      }
    }
    DX.sel = { r: t.r1, c: t.c1, r2: t.r2, c2: t.c2 };
  });
}

/** Ctrl+D (down) / Ctrl+R (right): copies the first row / column of the selection over the rest. */
function dxFillCopy(down) {
  const { r1, r2, c1, c2 } = dxRange(), cols = dxCols();
  const sr = down ? (r2 > r1 ? r1 : r1 - 1) : null, sc = down ? null : (c2 > c1 ? c1 : c1 - 1);
  if ((down && sr < 0) || (!down && sc < 0)) return;
  dxChange(() => {
    for (let r = r1; r <= r2; r++) for (let c = c1; c <= c2; c++) {
      if (down && r === sr) continue;
      if (!down && c === sc) continue;
      const from = down ? [sr, c] : [r, sc];
      dxSetCell(r, c, dxMoved(dxCell(from[0], from[1]), r - from[0], c - from[1], cols[c]));
    }
  });
}

/* ═══ Rows and series ═══════════════════════════════════════════ */
/** After rows / columns moved: formula references follow (see TengwarDiagramData.fxRemap). */
function dxRemapFormulas(rowMap, colMap, ends) {
  const cols = dxCols();
  for (const row of dxRows()) {
    row.forEach((v, c) => { if (dxIsFx(cols[c], v)) row[c] = DXD.fxRemap(v, rowMap, colMap, ends); });
  }
}
function dxInsertRows(at, count) {
  dxChange(() => {
    const n = dxCols().length, rows = dxRows();
    while (rows.length < at) rows.push(new Array(n).fill(''));
    rows.splice(at, 0, ...Array.from({ length: count }, () => new Array(n).fill('')));
    dxRemapFormulas((r) => (r >= at ? r + count : r));
    DX.sel = { r: at, c: DX.sel.c2, r2: at, c2: DX.sel.c2 };
  });
}

function dxDeleteRows() {
  const { r1, r2 } = dxRange();
  if (r1 >= dxRows().length) return;
  dxChange(() => {
    dxRows().splice(r1, r2 - r1 + 1);
    const n = r2 - r1 + 1;
    dxRemapFormulas((r) => (r < r1 ? r : r > r2 ? r - n : -1));
    DX.sel = { r: r1, c: DX.sel.c2, r2: r1, c2: DX.sel.c2 };
  });
}

function dxMoveRows(d) {
  const { r1, r2 } = dxRange(), rows = dxRows();
  if (r2 >= rows.length || r1 + d < 0 || r2 + d >= rows.length) return;
  dxChange(() => {
    const part = rows.splice(r1, r2 - r1 + 1);
    rows.splice(r1 + d, 0, ...part);
    const order = rows.map((_, i) => i);
    order.splice(r1 + d, 0, ...order.splice(r1, r2 - r1 + 1));
    const where = new Map(order.map((old, i) => [old, i]));
    dxRemapFormulas((r) => (where.has(r) ? where.get(r) : r), null, true);
    DX.sel = { r: DX.sel.r + d, c: DX.sel.c, r2: DX.sel.r2 + d, c2: DX.sel.c2 };
  });
}

function dxAddSeries() {
  dxChange(() => { DX.model.series.push({ name: '', kind: DX.model.series.length % 2 ? 'line' : 'bar' }); });
  dxSelect(0, dxCols().length - 1, false);
}

/**
 * New empty column (a data series) at table column `at` — 1 is the first one after
 * the category column. Like Excel: cells and formula references right of it move one
 * column on, a range that spans the spot grows (=SUM(B1:D1) → =SUM(B1:E1)).
 */
function dxInsertColumn(at, like) {
  if (!DX.model.series) return;
  at = Math.max(1, Math.min(at, dxCols().length));
  dxChange(() => {
    const kind = like && like.kind ? like.kind : 'bar';
    DX.model.series.splice(at - 1, 0, { name: '', kind });
    for (const row of dxRows()) {
      while (row.length < at) row.push('');
      row.splice(at, 0, '');
    }
    dxRemapFormulas(null, (c) => (c >= at ? c + 1 : c));
    DX.sel = { r: DX.sel.r2, c: at, r2: DX.sel.r2, c2: at };
  });
}

function dxDeleteSeries(k) {
  if (!DX.model.series || DX.model.series.length <= 1) { showToast('A chart needs at least one series', 'info'); return; }
  dxChange(() => {
    DX.model.series.splice(k, 1);
    for (const row of dxRows()) row.splice(k + 1, 1);
    const gone = k + 1;
    dxRemapFormulas(null, (c) => (c === gone ? -1 : c > gone ? c - 1 : c));
    DX.sel = { r: DX.sel.r2, c: Math.min(DX.sel.c2, dxCols().length - 1), r2: DX.sel.r2, c2: Math.min(DX.sel.c2, dxCols().length - 1) };
  });
}

function dxRenameSeries(k) {
  const s = DX.model.series[k];
  showInputModal('Series name', 'Shown in the legend of the chart', s.name, (v) => {
    if (v == null) { dxFocusGrid(); return; }
    dxChange(() => { DX.model.series[k].name = v.trim(); });
    dxFocusGrid();
  });
}

/* ═══ Context menu ══════════════════════════════════════════════ */
function dxShowMenu(x, y) {
  const { r1, r2, c1 } = dxRange();
  const col = dxCols()[c1];
  const rowsSel = r2 - r1 + 1;
  const items = [
    ['above', 'Insert row above'], ['below', 'Insert row below'],
    ['delete', rowsSel > 1 ? 'Delete ' + rowsSel + ' rows' : 'Delete row', 'Ctrl+−'],
    ['up', 'Move up', 'Alt+↑'], ['down', 'Move down', 'Alt+↓'], ['-'],
    ['clear', 'Clear cells', 'Del'], ['copy', 'Copy', 'Ctrl+C'], ['filldown', 'Fill down', 'Ctrl+D'],
  ];
  if (DX.model.series) {
    items.push(['-']);
    if (c1 >= 1) items.push(['colleft', 'Insert column left']);
    items.push(['colright', 'Insert column right']);
  }
  if (col && col.series != null) items.push(['rename', 'Rename series…'], ['kind', col.kind === 'line' ? 'Show as bars' : 'Show as line'], ['delseries', 'Delete column']);
  const m = DX.els.menu;
  m.innerHTML = items.map(([k, label, key]) => (k === '-' ? '<div class="dx-sep"></div>' : `<div class="dx-mi" data-k="${k}">${dxEsc(label)}${key ? `<span>${key}</span>` : ''}</div>`)).join('');
  const box = DX.root.querySelector('.dx-box').getBoundingClientRect();
  m.style.left = Math.min(x - box.left, box.width - 200) + 'px';
  m.style.top = Math.min(y - box.top, box.height - items.length * 28 - 10) + 'px';
  m.classList.add('show');
  m.onclick = (e) => {
    const it = e.target.closest('.dx-mi');
    if (!it) return;
    dxHideMenu();
    const k = it.dataset.k;
    if (k === 'above') dxInsertRows(r1, 1);
    else if (k === 'below') dxInsertRows(r2 + 1, 1);
    else if (k === 'delete') dxDeleteRows();
    else if (k === 'up') dxMoveRows(-1);
    else if (k === 'down') dxMoveRows(1);
    else if (k === 'clear') dxClearSelection();
    else if (k === 'copy') dxCopyToClipboard();
    else if (k === 'filldown') dxFillCopy(true);
    else if (k === 'rename') dxRenameSeries(col.series);
    else if (k === 'kind') dxChange(() => { DX.model.series[col.series].kind = col.kind === 'line' ? 'bar' : 'line'; });
    else if (k === 'delseries') dxDeleteSeries(col.series);
    else if (k === 'colleft') dxInsertColumn(c1, col);
    else if (k === 'colright') dxInsertColumn(c1 + 1, col);
    if (k !== 'rename') dxFocusGrid();
  };
}
function dxHideMenu() { if (DX.els.menu) DX.els.menu.classList.remove('show'); }

function dxCopyToClipboard() {
  const text = dxRememberCopy(false);
  const done = () => showToast('Copied', 'success');
  if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done, () => {});
}

/* ═══ Grid events ═══════════════════════════════════════════════ */
function dxWireGrid() {
  const { wrap, grid, input, dd, sink, opts, tabs } = DX.els;

  grid.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return;
    if (e.target.closest('.dx-kind')) return;
    const td = e.target.closest('td'), th = e.target.closest('th');
    // Typing a formula: a click puts the cell's reference into it (drag for a range).
    if (td && DX.edit && dxPointable() && !(+td.dataset.r === DX.edit.r && +td.dataset.c === DX.edit.c)) {
      e.preventDefault();
      const r = +td.dataset.r, c = +td.dataset.c;
      if (e.shiftKey && DX.point) dxPointSet(DX.point.ar, DX.point.ac, r, c);
      else dxPointSet(r, c, r, c);
      DX.drag = 'point';
      return;
    }
    // Double-click, told by the click count: the first click re-renders the grid, so the
    // browser's dblclick event would only reach an ancestor of the cell that was hit.
    if (e.detail === 2 && !e.shiftKey) {
      const sh = e.target.closest('th.dx-series');
      if (td) {
        e.preventDefault();
        if (DX.edit) dxCommitEdit(null);
        dxSelect(+td.dataset.r, +td.dataset.c, false);
        dxStartEdit('edit');
        return;
      }
      if (sh && !e.target.closest('.dx-kind')) {
        e.preventDefault();
        if (DX.edit) dxCommitEdit(null);
        dxRenameSeries(dxCols()[+sh.dataset.c].series);
        return;
      }
    }
    if (DX.edit) dxCommitEdit(null);
    if (td) {
      e.preventDefault();
      const r = +td.dataset.r, c = +td.dataset.c;
      if (e.target.closest('.dx-ddbtn')) { dxSelect(r, c, false); dxStartEdit('edit'); return; }
      dxSelect(r, c, e.shiftKey);
      DX.drag = true;
      dxFocusGrid();
    } else if (th && th.classList.contains('dx-rh')) {
      e.preventDefault();
      const r = +th.dataset.r, last = dxCols().length - 1;
      if (e.shiftKey) { DX.sel.r2 = r; DX.sel.c = 0; DX.sel.c2 = last; dxRenderGrid(); } else { DX.sel = { r, c: 0, r2: r, c2: last }; dxRenderGrid(); }
      DX.drag = 'rows';
      dxUpdateStatus();
      dxFocusGrid();
    } else if (th && th.dataset.c != null) {
      e.preventDefault();
      const c = +th.dataset.c;
      DX.sel = { r: 0, c, r2: Math.max(0, dxRows().length - 1), c2: c };
      dxRenderGrid();
      dxUpdateStatus();
      dxFocusGrid();
    } else if (th && th.classList.contains('dx-corner')) {
      e.preventDefault();
      dxSelectAll();
    }
  });
  grid.addEventListener('mouseover', (e) => {
    if (!DX.drag) return;
    const td = e.target.closest('td'), th = e.target.closest('th.dx-rh');
    if (DX.drag === 'point') {
      if (td && DX.point && DX.edit) { const r = +td.dataset.r, c = +td.dataset.c; if (r !== DX.point.r || c !== DX.point.c) dxPointSet(DX.point.ar, DX.point.ac, r, c); }
      return;
    }
    if (DX.drag === 'fill') {
      if (td) { const r = +td.dataset.r, c = +td.dataset.c; if (r !== DX.fill.tr || c !== DX.fill.tc) { DX.fill.tr = r; DX.fill.tc = c; dxRenderGrid(); } }
      return;
    }
    if (DX.drag === 'rows' && (td || th)) { const r = +(td || th).dataset.r; if (r !== DX.sel.r2) { DX.sel.r2 = r; dxRenderGrid(); } }
    else if (DX.drag === true && td) { const r = +td.dataset.r, c = +td.dataset.c; if (r !== DX.sel.r2 || c !== DX.sel.c2) { DX.sel.r2 = r; DX.sel.c2 = c; dxRenderGrid(); } }
  });
  document.addEventListener('mouseup', () => {
    if (!DX.drag) return;
    const was = DX.drag;
    DX.drag = false;
    if (was === 'fill') { const f = DX.fill; DX.fill = null; dxDoFill(f); dxFocusGrid(); return; }
    if (was === 'point' && DX.edit) { DX.edit.el.focus({ preventScroll: true }); return; }
    dxUpdateStatus();
  });
  DX.els.fill.addEventListener('mousedown', (e) => {
    if (e.button !== 0 || DX.edit) return;
    e.preventDefault();
    e.stopPropagation();
    const r = dxRange();
    DX.fill = { r1: r.r1, r2: r.r2, c1: r.c1, c2: r.c2, tr: r.r2, tc: r.c2 };
    DX.drag = 'fill';
  });
  DX.els.fill.addEventListener('dblclick', (e) => {
    // Like Excel: double-clicking the handle fills down as far as the table has rows.
    e.preventDefault();
    const r = dxRange(), last = dxRows().length - 1;
    if (last > r.r2) dxDoFill({ r1: r.r1, r2: r.r2, c1: r.c1, c2: r.c2, tr: last, tc: r.c2 });
    dxFocusGrid();
  });
  grid.addEventListener('click', (e) => {
    const k = e.target.closest('.dx-kind');
    if (!k) return;
    const i = +k.dataset.series;
    dxChange(() => { DX.model.series[i].kind = DX.model.series[i].kind === 'line' ? 'bar' : 'line'; });
    dxFocusGrid();
  });
  grid.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    if (DX.edit) dxCommitEdit(null);
    const td = e.target.closest('td'), th = e.target.closest('th');
    if (td) {
      const r = +td.dataset.r, c = +td.dataset.c, { r1, r2, c1, c2 } = dxRange();
      if (!(r >= r1 && r <= r2 && c >= c1 && c <= c2)) dxSelect(r, c, false);
    } else if (th && th.dataset.c != null) dxSelect(DX.sel.r2, +th.dataset.c, false);
    dxShowMenu(e.clientX, e.clientY);
  });

  sink.addEventListener('keydown', dxGridKey);
  sink.addEventListener('copy', (e) => { e.preventDefault(); e.clipboardData.setData('text/plain', dxRememberCopy(false)); });
  sink.addEventListener('cut', (e) => { e.preventDefault(); e.clipboardData.setData('text/plain', dxRememberCopy(true)); dxClearSelection(); });
  sink.addEventListener('paste', (e) => { e.preventDefault(); dxPaste(e.clipboardData.getData('text/plain')); dxFocusGrid(); });
  // Characters typed with an IME or dead keys arrive as input, not keydown.
  sink.addEventListener('input', () => {
    const v = sink.value.replace(/^ /, '');
    if (v && !DX.edit) dxStartEdit('enter', v);
    else sink.value = ' ';
  });

  input.addEventListener('keydown', dxInputKey);
  input.addEventListener('input', () => {
    if (!DX.edit) return;
    DX.point = null;
    dxEditInput();
    if (dxCols()[DX.edit.c].choices) dxOpenDropdown(false);
  });
  const { finput, ffx, fmenu } = DX.els;
  finput.addEventListener('focus', () => { if (DX.open && !DX.edit) dxStartEdit('edit', null, true, true); });
  finput.addEventListener('keydown', dxInputKey);
  finput.addEventListener('input', () => { if (DX.edit) { DX.point = null; dxEditInput(); } });
  finput.addEventListener('blur', () => {
    setTimeout(() => { if (DX.edit && DX.edit.el === finput && document.activeElement !== finput) dxCommitEdit(null); }, 0);
  });
  // The dropdown keeps the focus (and caret) in the editor.
  ffx.addEventListener('mousedown', (e) => { e.preventDefault(); dxShowFuncMenu(); });
  fmenu.addEventListener('mousedown', (e) => {
    e.preventDefault();
    const op = e.target.closest('[data-op]');
    if (op) {
      fmenu.classList.remove('show');
      if (op.dataset.op === 'sum') dxAutoSum();
      else dxInsertText(op.dataset.op);
      return;
    }
    const it = e.target.closest('.dx-fm-item');
    if (!it) return;
    fmenu.classList.remove('show');
    if (it.dataset.fn === 'PI') dxInsertText('PI()');
    else dxInsertText(it.dataset.fn + '()', 1);
  });
  input.addEventListener('paste', (e) => {
    const text = e.clipboardData.getData('text/plain');
    if (/[\t\n]/.test(text.replace(/\n$/, ''))) {         // several cells: paste as a block
      e.preventDefault();
      dxCancelEdit();
      dxPaste(text);
      dxFocusGrid();
    }
  });
  input.addEventListener('blur', () => {
    setTimeout(() => { if (DX.edit && DX.edit.el === input && document.activeElement !== input && !DX.els.dd.matches(':hover')) dxCommitEdit(null); }, 0);
  });
  dd.addEventListener('mousedown', (e) => {
    const it = e.target.closest('.dx-dd-item');
    if (!it) return;
    e.preventDefault();
    DX.dd.active = +it.dataset.i;
    DX.dd.picked = true;
    dxCommitEdit(null);
  });

  opts.addEventListener('focusin', () => { DX.optSnap = dxSnapshot(); });
  opts.addEventListener('input', (e) => {
    const k = e.target.dataset.k;
    if (!k) return;
    DX.model.opts[k] = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
    dxUpdate();
  });
  opts.addEventListener('change', (e) => {
    const k = e.target.dataset.k;
    if (!k) return;
    DX.model.opts[k] = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
    if (DX.optSnap && DX.optSnap !== dxSnapshot()) { DX.undo.push(DX.optSnap); DX.redo = []; }
    DX.optSnap = dxSnapshot();
    dxUpdate();
  });
  opts.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target.tagName === 'INPUT') { e.preventDefault(); e.target.blur(); dxFocusGrid(); }
  });

  tabs.addEventListener('click', (e) => {
    const t = e.target.closest('[data-sheet]');
    if (t) { dxSwitchSheet(t.dataset.sheet); return; }
    const tool = e.target.closest('[data-tool]');
    if (!tool) return;
    if (tool.dataset.tool === 'row') dxInsertRows(Math.min(dxRange().r2 + 1, dxRows().length), 1);
    else if (tool.dataset.tool === 'series') dxAddSeries();
    else if (tool.dataset.tool === 'clear') {
      if (!dxRows().length) return;
      if (!confirm('Empty the table "' + dxSheetDef().title + '"?')) return;
      dxChange(() => {
        DX.model.sheets[DX.sheet] = [];
        if (dxSheetDef().series) DX.model.series = [{ name: '', kind: 'bar' }];
        DX.sel = { r: 0, c: 0, r2: 0, c2: 0 };
      });
    }
    dxFocusGrid();
  });
}

function dxSelectAll() {
  DX.sel = { r: 0, c: 0, r2: Math.max(0, dxRows().length - 1), c2: dxCols().length - 1 };
  dxRenderGrid();
  dxUpdateStatus();
  dxFocusGrid();
}

/* Keys while a cell is selected (not being edited). */
function dxGridKey(e) {
  const k = e.key, mod = e.ctrlKey || e.metaKey;
  const { r2: r, c2: c } = DX.sel, ncol = dxCols().length;
  const step = (dr, dc) => { e.preventDefault(); dxSelect(Math.max(0, r + dr), c + dc, e.shiftKey); };
  if (mod && (k === 'Enter' || k.toLowerCase() === 's')) { e.preventDefault(); dxApply(); return; }
  if (mod && k.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) dxRedo(); else dxUndo(); return; }
  if (mod && k.toLowerCase() === 'y') { e.preventDefault(); dxRedo(); return; }
  if (mod && k.toLowerCase() === 'a') { e.preventDefault(); dxSelectAll(); return; }
  if (mod && (k === '-' || k === '_')) { e.preventDefault(); dxDeleteRows(); return; }
  if (mod && (k === '+' || k === '=')) { e.preventDefault(); dxInsertRows(dxRange().r1, 1); return; }
  if (mod && (k === 'c' || k === 'x' || k === 'v')) return;          // clipboard events do the work
  if (mod && (k === 'd' || k === 'r')) { e.preventDefault(); dxFillCopy(k === 'd'); return; }
  if (e.altKey && (k === 'ArrowUp' || k === 'ArrowDown')) {
    e.preventDefault();
    if (k === 'ArrowDown' && dxCols()[c] && dxCols()[c].choices && !e.shiftKey) { dxStartEdit('edit'); return; }
    dxMoveRows(k === 'ArrowUp' ? -1 : 1);
    return;
  }
  if (mod && k.startsWith('Arrow')) {                                // jump to the edge of the data
    e.preventDefault();
    const last = Math.max(0, dxRows().length - 1);
    if (k === 'ArrowDown') dxSelect(last, c, e.shiftKey);
    else if (k === 'ArrowUp') dxSelect(0, c, e.shiftKey);
    else if (k === 'ArrowLeft') dxSelect(r, 0, e.shiftKey);
    else dxSelect(r, ncol - 1, e.shiftKey);
    return;
  }
  switch (k) {
    case 'ArrowDown': return step(1, 0);
    case 'ArrowUp': return step(-1, 0);
    case 'ArrowLeft': return step(0, -1);
    case 'ArrowRight': return step(0, 1);
    case 'Tab': e.preventDefault(); dxMove(e.shiftKey ? 'left' : 'right'); return;
    case 'Enter': e.preventDefault(); dxMove(e.shiftKey ? 'up' : 'down'); return;
    case 'Home': e.preventDefault(); dxSelect(mod ? 0 : r, 0, e.shiftKey); return;
    case 'End': e.preventDefault(); dxSelect(mod ? Math.max(0, dxRows().length - 1) : r, ncol - 1, e.shiftKey); return;
    case 'PageDown': return step(10, 0);
    case 'PageUp': return step(-10, 0);
    case 'F2': e.preventDefault(); dxStartEdit('edit'); return;
    case 'Delete': case 'Backspace': e.preventDefault(); dxClearSelection(); return;
    case 'Escape':
      e.preventDefault(); e.stopPropagation();
      // An open right-click or function menu closes first, then the editor.
      if (DX.els.menu.classList.contains('show')) { dxHideMenu(); return; }
      if (DX.els.fmenu.classList.contains('show')) { DX.els.fmenu.classList.remove('show'); return; }
      dxClose(false); return;
    case 'ContextMenu': {
      e.preventDefault();
      const td = dxCellEl(r, c);
      if (td) { const b = td.getBoundingClientRect(); dxShowMenu(b.left + 10, b.bottom); }
      return;
    }
    default:
      if (k.length === 1 && !mod && !e.altKey) { e.preventDefault(); dxStartEdit('enter', k); }
  }
}

/* Keys inside the cell editor and the formula bar. */
function dxInputKey(e) {
  const k = e.key, inp = DX.els.input;
  if (!DX.edit) return;
  const inBar = DX.edit.el === DX.els.finput;
  if (k === 'Escape') { e.preventDefault(); e.stopPropagation(); if (DX.dd) dxCloseDropdown(); else dxCancelEdit(); return; }
  if (k === 'F4') { e.preventDefault(); dxToggleDollar(); return; }
  // Typing a formula: arrow keys point at cells (Shift+arrow for a range), like in Excel.
  if (k.startsWith('Arrow') && !inBar && DX.edit.mode === 'enter' && !e.altKey && dxPointable()) {
    e.preventDefault();
    const d = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }[k];
    dxPointMove(d[0], d[1], e.shiftKey);
    return;
  }
  if (inBar && (k === 'ArrowLeft' || k === 'ArrowRight' || k === 'ArrowUp' || k === 'ArrowDown' || k === 'Home' || k === 'End')) { DX.point = null; return; }
  if (DX.dd && (k === 'ArrowDown' || k === 'ArrowUp')) { e.preventDefault(); dxDropdownStep(k === 'ArrowDown' ? 1 : -1); return; }
  if (k === 'Enter') { e.preventDefault(); if ((e.ctrlKey || e.metaKey)) { dxCommitEdit(null); dxApply(); return; } dxCommitEdit(e.shiftKey ? 'up' : 'down'); return; }
  if (k === 'Tab') { e.preventDefault(); dxCommitEdit(e.shiftKey ? 'left' : 'right'); return; }
  if (k === 'ArrowDown' || k === 'ArrowUp') { e.preventDefault(); dxCommitEdit(k === 'ArrowDown' ? 'down' : 'up'); return; }
  if ((k === 'ArrowLeft' || k === 'ArrowRight') && DX.edit && DX.edit.mode === 'enter') {
    const atEdge = k === 'ArrowLeft' ? inp.selectionStart === 0 : inp.selectionEnd === inp.value.length;
    if (atEdge || DX.edit.mode === 'enter') { e.preventDefault(); dxCommitEdit(k === 'ArrowLeft' ? 'left' : 'right'); }
    return;
  }
  if (e.altKey && k === 'ArrowDown' && dxCols()[DX.edit.c].choices) { e.preventDefault(); dxOpenDropdown(true); }
}

/* Keys anywhere in the editor that the grid doesn't handle. */
function dxEditorKey(e) {
  if (!DX.open) return;
  const mod = e.ctrlKey || e.metaKey;
  if (mod && e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); dxApply(); return; }
  if (e.key === 'Escape' && !DX.edit) {
    if (DX.els.menu.classList.contains('show')) { e.preventDefault(); dxHideMenu(); dxFocusGrid(); return; }
    if (DX.els.fmenu.classList.contains('show')) { e.preventDefault(); DX.els.fmenu.classList.remove('show'); dxFocusGrid(); return; }
    e.preventDefault();
    e.stopPropagation();
    dxClose(false);
  }
}

/* ═══ Preview, problems, status ═════════════════════════════════ */
function dxUpdate(now) {
  const { code, problems, values } = DXD.generate(DX.model);
  DX.values = values;
  DX.valuesVer = DX.ver;
  DX.code = code;
  const changed = JSON.stringify(problems) !== JSON.stringify(DX.problems);
  DX.problems = problems;
  if (changed) dxRenderGrid();
  DX.els.code.value = code;
  DX.els.dirty.classList.toggle('show', DX.isNew ? true : code !== DX.initialCode);
  dxUpdateStatus();
  clearTimeout(DX.renderTimer);
  DX.renderTimer = setTimeout(dxRenderPreview, now ? 0 : 140);
}

async function dxRenderPreview() {
  const seq = ++DX.renderSeq;
  const hasData = Object.values(DX.model.sheets).some((rows) => rows.some((r) => r.some((c) => dxT(c))));
  DX.els.empty.classList.toggle('show', !hasData);
  if (!hasData) { DX.els.svg.innerHTML = ''; DX.els.err.textContent = ''; return; }
  let html;
  try { html = await invoke('render_diagram', { code: DX.code }); } catch (err) { html = '<div class="error">' + dxEsc(String(err)) + '</div>'; }
  if (seq !== DX.renderSeq || !DX.open) return;
  const m = /^<div class="error">([\s\S]*)<\/div>$/.exec(String(html).trim());
  if (m) {
    // Keep the last good picture, explain what's wrong under it.
    DX.els.err.innerHTML = m[1];
    DX.els.svg.classList.add('stale');
  } else {
    DX.els.err.textContent = '';
    DX.els.svg.classList.remove('stale');
    DX.els.svg.innerHTML = html;
  }
}

function dxUpdateStatus() {
  if (!DX.open || !DX.els.msg) return;
  const here = DX.problems.filter((p) => p.sheet === DX.sheet);
  const other = DX.problems.length - here.length;
  const col = dxCols()[DX.sel.c2];
  const { r1, r2, c1, c2 } = dxRange();
  let msg = '';
  if (DX.note) { msg = dxEsc(DX.note); DX.note = ''; }
  else if (here.length) {
    const p = here[0], c = dxCols()[p.col];
    msg = `<b class="bad">⚠ ${here.length === 1 ? '1 problem' : here.length + ' problems'}</b> — row ${p.row + 1}${c ? ', ' + dxEsc(c.title) : ''}: ${dxEsc(p.msg)}`;
  } else if (other) msg = `<b class="bad">⚠ ${other} problem${other > 1 ? 's' : ''} in another table</b>`;
  else if (r2 > r1 || c2 > c1) msg = `${r2 - r1 + 1} × ${c2 - c1 + 1} cells selected`;
  else if (col && col.hint) msg = dxEsc(col.title) + ': ' + dxEsc(col.hint);
  if (DX.model.extra && DX.model.extra.length && !here.length) {
    const n = DX.model.extra.length;
    msg += (msg ? ' · ' : '') + `<span class="dx-extra" title="${dxEsc(DX.model.extra.join('\n'))}">${n} line${n > 1 ? 's' : ''} without a table (styles, comments …) kept as they are</span>`;
  }
  DX.els.msg.innerHTML = msg;
}

/* ═══ Entry points ══════════════════════════════════════════════ */
function isDiagramEditorOpen() { return DX.open || DXG.open; }

/** Draw button / Ctrl+Alt+D: edit the drawing or diagram under the
 *  cursor, otherwise pick something new to insert there. */
async function dxInsertOrEditAtCursor(forceGallery) {
  if (isDiagramEditorOpen() || (typeof isDrawingEditorOpen === 'function' && isDrawingEditorOpen())) return;
  if (!activeTabId) { showToast('Open or create a file first', 'error'); return; }
  await vimQueue;
  const { pos, caret } = await drawingCursorOffset();
  const text = editorTA.value;
  if (caret && !forceGallery) {
    const f = findFences(text).find((x) => pos >= x.start && pos <= x.end && (x.lang === 'drawing' || x.lang === 'mermaid'));
    if (f) {
      const body = fenceBody(f), index = findLangFences(text, f.lang).findIndex((x) => x.start === f.start);
      if (f.lang === 'drawing') openDrawingRef({ index, body, tabId: activeTabId }, body);
      else dxOpenExisting({ index, body, tabId: activeTabId }, body);
      return;
    }
  }
  dxOpenGallery({ insertAt: pos, tabId: activeTabId });
}

/** "Edit" on a rendered diagram (preview pane or block editor). */
async function dxEditFromElement(el) {
  if (!el || isDiagramEditorOpen()) return;
  if (blockModeEnabled && editingBlockIdx >= 0) await commitBlockEdit();
  const body = el.getAttribute('data-mermaid') || '';
  let index = parseInt(el.getAttribute('data-diagram-index') || '0', 10) || 0;
  const blockEl = el.closest('#block-editor .block');
  if (blockEl) {
    const bi = parseInt(blockEl.dataset.idx, 10) || 0;
    for (let i = 0; i < bi && i < currentBlocks.length; i++) index += findLangFences(currentBlocks[i].raw, 'mermaid').length;
  }
  if (!locateFence(editorTA.value, 'mermaid', index, body)) {
    showToast('This diagram can only be edited as text (is it inside a quote?)', 'error');
    return;
  }
  dxOpenExisting({ index, body, tabId: activeTabId }, body);
}

(function dxWire() {
  const btn = document.getElementById('drawBtn');
  // Shift+click: always the gallery, even with the cursor in a block.
  if (btn) btn.addEventListener('click', (e) => dxInsertOrEditAtCursor(e.shiftKey));
})();

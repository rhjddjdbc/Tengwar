"use strict";

/* ═══════════════════════════════════════════════════════════════
   PRESENTATION MODE — the open Markdown file as slides (F5)

   Splitting (presSplit, pure):
   • A line "---" with an empty line above it ends a slide ("Text\n---"
     right under a paragraph is a Markdown heading, so it is left alone).
   • Without any such line, every # and ## heading starts a slide.
   • Front matter is skipped; "---" inside code blocks never splits.
   • A line starting with "Note:" begins the speaker notes of a slide;
     they only show in the notes panel (N).
   Each slide is rendered exactly like the preview (Rust Markdown,
   diagrams, drawings, maths, local images) on a 1280×720 stage that is
   scaled to the screen. Text that does not fit gets smaller step by
   step; diagrams and pictures take the room that is left.
   ═══════════════════════════════════════════════════════════════ */

const PR_W = 1280, PR_H = 720, PR_FONT = 30;
const PR = {
  built: false, open: false, slides: [], refs: '', i: 0, els: {},
  tabId: null, startedAt: 0, timer: 0, idleTimer: 0, overview: false, ovSel: 0,
  black: false, notes: false, jump: '', wheelAt: 0, wasFullscreen: false, rendering: 0,
};

/* ── splitting ─────────────────────────────────────────────── */
/**
 * Markdown → { slides: [{ md, notes, from, line }], mode }.
 * `from` is the offset where the slide's text starts in `text`, `line`
 * its 1-based line; `mode` is 'rule' (split at ---), 'heading' or 'single'.
 */
function presSplit(text) {
  text = String(text || '').replace(/\r\n?/g, '\n');
  const fm = typeof frontMatterEnd === 'function' ? frontMatterEnd(text) : 0;
  const lines = [];
  let pos = 0;
  for (const t of text.split('\n')) { lines.push({ s: pos, t }); pos += t.length + 1; }
  // kind of every line: 'fm' (front matter), 'code' (inside / fence of a code block), 'text'
  const kind = [];
  let fence = null;
  for (const ln of lines) {
    if (ln.s < fm) { kind.push('fm'); continue; }
    if (fence) {
      kind.push('code');
      const c = ln.t.trim();
      if (c.length >= fence.length && c[0] === fence[0] && /^(`+|~+)$/.test(c)) fence = null;
      continue;
    }
    const m = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(ln.t);
    if (m && !(m[1][0] === '`' && m[2].includes('`'))) { fence = m[1]; kind.push('code'); continue; }
    kind.push('text');
  }
  const first = kind.findIndex((k) => k !== 'fm');
  if (first < 0) return { slides: [], mode: 'single' };
  const isRule = (k) => kind[k] === 'text' && /^ {0,3}-{3,}\s*$/.test(lines[k].t) &&
    (k === first || kind[k - 1] !== 'text' || lines[k - 1].t.trim() === '');
  const rules = [];
  for (let k = first; k < lines.length; k++) if (isRule(k)) rules.push(k);
  const segs = [];                                     // [from line, to line] inclusive
  let mode;
  if (rules.length) {
    mode = 'rule';
    let a = first;
    for (const r of rules) { segs.push([a, r - 1]); a = r + 1; }
    segs.push([a, lines.length - 1]);
  } else {
    const heads = [];
    for (let k = first; k < lines.length; k++) if (kind[k] === 'text' && /^ {0,3}#{1,2}(\s|$)/.test(lines[k].t)) heads.push(k);
    mode = heads.length ? 'heading' : 'single';
    let a = first;
    for (const h of heads) { if (h > a) segs.push([a, h - 1]); a = h; }
    segs.push([a, lines.length - 1]);
  }
  const slides = [];
  for (const [a, b] of segs) {
    let note = -1;
    for (let k = a; k <= b; k++) if (kind[k] === 'text' && /^\s{0,3}notes?:/i.test(lines[k].t)) { note = k; break; }
    const end = note >= 0 ? note - 1 : b;
    const md = lines.slice(a, end + 1).map((l) => l.t).join('\n');
    const notes = note >= 0 ? lines.slice(note, b + 1).map((l) => l.t).join('\n').replace(/^\s{0,3}notes?:\s*/i, '').trim() : '';
    if (!md.trim()) continue;
    let k = a;
    while (k < end && !lines[k].t.trim()) k++;
    slides.push({ md, notes, from: lines[k].s, line: k + 1 });
  }
  return { slides, mode };
}

/** Reference-style link definitions ("[x]: https://…") so links resolve on every slide. */
function presLinkRefs(text) {
  const out = [];
  let fence = null;
  for (const t of String(text || '').split('\n')) {
    const m = /^ {0,3}(`{3,}|~{3,})/.exec(t);
    if (fence) { if (m && m[1][0] === fence[0] && m[1].length >= fence.length && !t.slice(m[0].length).trim()) fence = null; continue; }
    if (m) { fence = m[1]; continue; }
    if (/^ {0,3}\[(?!\^)[^\]]+\]:\s*\S/.test(t)) out.push(t.trim());
  }
  return out.length ? '\n\n' + out.join('\n') + '\n' : '';
}

/* ── DOM ───────────────────────────────────────────────────── */
function presBuild() {
  if (PR.built) return;
  PR.built = true;
  const root = document.getElementById('presentation') || (() => {
    const el = document.createElement('div');
    el.id = 'presentation';
    document.body.appendChild(el);
    return el;
  })();
  const I = (p) => `<svg viewBox="0 0 24 24">${p}</svg>`;
  root.innerHTML = `
    <div class="pr-stage" role="region" aria-roledescription="slide"><div class="pr-slide"></div></div>
    <div class="pr-progress"><div class="pr-bar"></div></div>
    <div class="pr-notes" hidden><div class="pr-notes-head"><span>Speaker notes</span><span class="pr-notes-time"></span></div><div class="pr-notes-text"></div></div>
    <div class="pr-controls">
      <button data-pr="prev" title="Previous (←)">${I('<path d="M15 18l-6-6 6-6"/>')}</button>
      <span class="pr-count"></span>
      <button data-pr="next" title="Next (→, Space, click)">${I('<path d="M9 18l6-6-6-6"/>')}</button>
      <span class="pr-sep"></span>
      <button data-pr="overview" title="All slides (O)">${I('<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>')}</button>
      <button data-pr="notes" title="Speaker notes (N)">${I('<path d="M4 4h16v12H8l-4 4z"/><path d="M8 9h8M8 12h5"/>')}</button>
      <button data-pr="black" title="Black screen (B)">${I('<rect x="3" y="5" width="18" height="14" rx="2" fill="currentColor"/>')}</button>
      <button data-pr="full" title="Full screen on / off (F)">${I('<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>')}</button>
      <span class="pr-time" title="Time since the start"></span>
      <span class="pr-sep"></span>
      <button data-pr="exit" title="End the presentation (Esc)">${I('<path d="M6 6l12 12M18 6L6 18"/>')}</button>
    </div>
    <div class="pr-overview" hidden><div class="pr-ov-head"><span>All slides</span><span class="pr-ov-hint">Click a slide or use the arrow keys and Enter · Esc closes</span></div><div class="pr-ov-grid"></div></div>
    <div class="pr-black" hidden></div>
    <div class="pr-jump" hidden></div>
    <div class="pr-loading">Preparing slides…</div>`;
  const $ = (s) => root.querySelector(s);
  PR.root = root;
  Object.assign(PR.els, {
    stage: $('.pr-stage'), slide: $('.pr-slide'), bar: $('.pr-bar'), notes: $('.pr-notes'), notesText: $('.pr-notes-text'),
    notesTime: $('.pr-notes-time'), controls: $('.pr-controls'), count: $('.pr-count'), time: $('.pr-time'),
    overview: $('.pr-overview'), ovGrid: $('.pr-ov-grid'), black: $('.pr-black'), jump: $('.pr-jump'),
  });
  PR.els.controls.addEventListener('click', (e) => {
    const b = e.target.closest('[data-pr]');
    if (!b) return;
    e.stopPropagation();
    const a = b.dataset.pr;
    if (a === 'prev') presGo(PR.i - 1);
    else if (a === 'next') presGo(PR.i + 1);
    else if (a === 'overview') presToggleOverview();
    else if (a === 'notes') presToggleNotes();
    else if (a === 'black') presSetBlack(true);
    else if (a === 'full') presToggleFullscreen();
    else if (a === 'exit') presExit();
  });
  // Click: next slide; right-click: previous; links still work.
  root.addEventListener('click', (e) => {
    if (!PR.open || e.target.closest('.pr-controls, .pr-notes, .pr-overview')) return;
    if (PR.black) { presSetBlack(false); return; }
    const a = e.target.closest('a[href]');
    if (a) { e.preventDefault(); presOpenLink(a.getAttribute('href')); return; }
    presGo(PR.i + 1);
  });
  root.addEventListener('contextmenu', (e) => {
    if (!PR.open) return;
    e.preventDefault();
    if (e.target.closest('.pr-controls, .pr-notes, .pr-overview')) return;
    presGo(PR.i - 1);
  });
  root.addEventListener('wheel', (e) => {
    if (!PR.open || PR.overview || e.target.closest('.pr-notes')) return;
    e.preventDefault();
    const now = Date.now();
    if (now - PR.wheelAt < 380 || Math.abs(e.deltaY) < 4) return;
    PR.wheelAt = now;
    presGo(PR.i + (e.deltaY > 0 ? 1 : -1));
  }, { passive: false });
  root.addEventListener('mousemove', presWake);
  PR.els.ovGrid.addEventListener('click', (e) => {
    const t = e.target.closest('.pr-thumb');
    if (!t) return;
    e.stopPropagation();
    presToggleOverview(false);
    presGo(+t.dataset.i);
  });
  window.addEventListener('resize', () => { if (PR.open) presLayout(); });
  window.addEventListener('keydown', presKey, true);
}

/* ── open / close ──────────────────────────────────────────── */
function isPresentationOpen() { return PR.open; }

/** Starts the presentation of the open file; `fromCursor`: at the slide the cursor is in. */
async function startPresentation(fromCursor) {
  if (PR.open) return;
  if (typeof isAnyModalOpen === 'function' && isAnyModalOpen()) return;
  if (!activeTabId) { showToast('Open a file to present', 'error'); return; }
  let caret = 0;
  if (fromCursor && typeof drawingCursorOffset === 'function') {
    try { caret = (await drawingCursorOffset()).pos; } catch (e) { caret = editorTA.selectionStart; }
  }
  const text = editorTA.value;
  const { slides } = presSplit(text);
  if (!slides.length) { showToast('Nothing to present — the file is empty', 'info'); return; }
  presBuild();
  PR.slides = slides.map((s) => Object.assign(s, { el: null }));
  PR.refs = presLinkRefs(text);
  PR.tabId = activeTabId;
  PR.i = 0;
  if (fromCursor) for (let k = 0; k < slides.length; k++) if (slides[k].from <= caret) PR.i = k;
  PR.open = true;
  PR.overview = false; PR.black = false; PR.jump = '';
  PR.notes = localStorage.getItem('tengwar-pres-notes') === 'true';
  PR.prevFocus = document.activeElement;
  if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
  PR.root.classList.add('show', 'loading');
  document.body.classList.add('presenting');
  PR.root.focus({ preventScroll: true });
  PR.root.classList.toggle('with-notes', PR.notes);
  PR.els.notes.hidden = !PR.notes;
  PR.els.overview.hidden = true;
  PR.els.black.hidden = true;
  PR.els.jump.hidden = true;
  presLayout();
  PR.wasFullscreen = await presIsFullscreen();
  if (!PR.wasFullscreen) presSetFullscreen(true);
  const seq = ++PR.rendering;
  await Promise.all(PR.slides.map(async (s) => { s.el = await presRenderSlide(s); }));
  if (seq !== PR.rendering || !PR.open) return;
  PR.root.classList.remove('loading');
  PR.startedAt = Date.now();
  clearInterval(PR.timer);
  PR.timer = setInterval(presTick, 1000);
  presTick();
  presShow(PR.i, false);
  presWake();
  PR.root.focus({ preventScroll: true });
}

async function presExit() {
  if (!PR.open) return;
  PR.open = false;
  PR.rendering++;
  clearInterval(PR.timer);
  clearTimeout(PR.idleTimer);
  PR.root.classList.remove('show', 'loading', 'idle');
  document.body.classList.remove('presenting');
  PR.els.slide.replaceChildren();
  const s = PR.slides[PR.i];
  PR.slides = [];
  if (!PR.wasFullscreen) presSetFullscreen(false);
  // Back in the editor at the slide that was showing.
  if (s && activeTabId === PR.tabId && !blockModeEnabled) {
    editorTA.focus();
    try {
      await vimQueue;
      applySnapshot(await invoke('vim_go_to_line', { line: s.line }));
      updateHighlight();
    } catch (e) {
      editorTA.setSelectionRange(s.from, s.from);
    }
    const lh = parseFloat(getComputedStyle(editorTA).lineHeight) || 23;
    editorTA.scrollTop = Math.max(0, (s.line - 5) * lh);
  } else if (PR.prevFocus && PR.prevFocus.focus) PR.prevFocus.focus();
}

/* ── rendering ─────────────────────────────────────────────── */
async function presRenderSlide(s) {
  let html;
  try { html = await invoke('render_markdown', { input: s.md + PR.refs }); } catch (e) { html = '<div class="error">' + escapeHtml(String(e)) + '</div>'; }
  const content = document.createElement('div');
  content.className = 'pr-content';
  content.innerHTML = html;
  try { await renderDiagramsIn(content); } catch (e) { /* the slide still shows its text */ }
  if (typeof currentRepoPath !== 'undefined' && currentRepoPath) { try { await inlineLocalImages(content, currentRepoPath); } catch (e) {} }
  for (const p of content.querySelectorAll('p')) {
    const only = p.children.length === 1 && !p.textContent.trim() ? p.firstElementChild : null;
    if (only && only.tagName === 'IMG') p.classList.add('pr-media');
  }
  for (const cb of content.querySelectorAll('input[type="checkbox"]')) cb.disabled = true;
  // Diagrams fill the room that is left, but a tiny one is not blown up more than 1.8×.
  for (const svg of content.querySelectorAll('.diagram svg')) {
    const w = svg.getAttribute('width') || '', h = svg.getAttribute('height') || '';
    if (/^[\d.]+$/.test(w) && /^[\d.]+$/.test(h)) { svg.style.maxWidth = Math.round(w * 1.8) + 'px'; svg.style.maxHeight = Math.round(h * 1.8) + 'px'; }
  }
  const kids = [...content.children];
  const short = content.textContent.trim().length <= 280;
  const simple = kids.every((k) => /^H[1-6]$/.test(k.tagName) || (k.tagName === 'P' && !k.classList.contains('pr-media')));
  if (kids.length && kids.length <= 4 && simple && short) content.classList.add('pr-center');
  if (kids.length && /^H[12]$/.test(kids[0].tagName) && !content.classList.contains('pr-center')) content.classList.add('pr-titled');
  return content;
}

/** Text that does not fit gets smaller until it does (diagrams keep at least a third of the height). */
function presFit(content) {
  content.style.fontSize = PR_FONT + 'px';
  // Only boxes that stretch into the free room (diagrams, lone images) have a minimum height.
  // A display formula is as tall as it is: counting it here shrank the whole slide to the limit.
  const media = [...content.querySelectorAll(':scope > .diagram, :scope > .pr-media')];
  const tooSmall = () => media.some((m) => m.offsetHeight < 220);     // layout size, not the scaled one
  let size = PR_FONT;
  for (let k = 0; k < 14 && (content.scrollHeight > content.clientHeight + 1 || tooSmall()); k++) {
    size *= 0.9;
    content.style.fontSize = size.toFixed(2) + 'px';
  }
}

/** Scales the 1280×720 stage to the window (above the notes panel, if it is open). */
function presLayout() {
  const notesH = PR.notes ? PR.els.notes.offsetHeight : 0;
  const availH = window.innerHeight - notesH;
  const s = Math.min(window.innerWidth / PR_W, availH / PR_H) || 1;
  PR.els.stage.style.top = availH / 2 + 'px';
  PR.els.stage.style.transform = `translate(-50%, -50%) scale(${s})`;
  PR.els.controls.style.bottom = notesH + 18 + 'px';
  PR.root.querySelector('.pr-progress').style.bottom = notesH + 'px';
}

/* ── navigation ────────────────────────────────────────────── */
function presShow(i, animate) {
  const s = PR.slides[i];
  if (!s || !s.el) return;
  const prev = PR.i;
  PR.i = i;
  const slide = PR.els.slide;
  slide.replaceChildren(s.el);
  presFit(s.el);
  if (animate !== false) {
    slide.classList.remove('enter-next', 'enter-prev');
    void slide.offsetWidth;
    slide.classList.add(i >= prev ? 'enter-next' : 'enter-prev');
  }
  const n = PR.slides.length;
  PR.els.count.textContent = `${i + 1} / ${n}`;
  PR.els.bar.style.width = ((i + 1) / n * 100).toFixed(3) + '%';
  PR.els.notesText.textContent = s.notes || 'No notes for this slide. Write them under a line starting with "Note:".';
  PR.els.notesText.classList.toggle('empty', !s.notes);
}

function presGo(i) {
  if (!PR.open || !PR.slides.length || PR.root.classList.contains('loading')) return;
  const j = Math.max(0, Math.min(PR.slides.length - 1, i));
  if (j !== PR.i) presShow(j, true);
}

function presKey(e) {
  if (!PR.open) return;
  const k = e.key;
  // Every key stays inside the presentation: nothing is typed into the file behind it,
  // and F5 / Ctrl+R can't reload the window. Only the developer tools still open.
  e.stopPropagation();
  if (k === 'F12' || ((e.ctrlKey || e.metaKey) && e.shiftKey && (k === 'I' || k === 'i'))) return;
  e.preventDefault();
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  presWake();
  if (PR.overview) { presOverviewKey(e); return; }
  if (PR.black) { e.preventDefault(); presSetBlack(false); return; }
  if (/^[0-9]$/.test(k)) {
    e.preventDefault();
    PR.jump = (PR.jump + k).slice(-4);
    PR.els.jump.textContent = 'Go to slide ' + PR.jump + ' — Enter';
    PR.els.jump.hidden = false;
    return;
  }
  if (k === 'Enter' && PR.jump) {
    e.preventDefault();
    presGo(parseInt(PR.jump, 10) - 1);
    PR.jump = '';
    PR.els.jump.hidden = true;
    return;
  }
  if (PR.jump && k !== 'Shift') { PR.jump = ''; PR.els.jump.hidden = true; }
  switch (k) {
    case 'ArrowRight': case 'ArrowDown': case 'PageDown': case 'Enter': case 'l': case 'j':
      presGo(PR.i + 1); break;
    case ' ': presGo(PR.i + (e.shiftKey ? -1 : 1)); break;
    case 'ArrowLeft': case 'ArrowUp': case 'PageUp': case 'Backspace': case 'h': case 'k':
      presGo(PR.i - 1); break;
    case 'Home': presGo(0); break;
    case 'End': presGo(PR.slides.length - 1); break;
    case 'o': case 'O': case 'g': case 'G': presToggleOverview(); break;
    case 'b': case 'B': case '.': presSetBlack(true); break;
    case 'n': case 'N': presToggleNotes(); break;
    case 'f': case 'F': presToggleFullscreen(); break;
    case 'Escape': presExit(); break;
    default: return;
  }
  e.preventDefault();
}

/* ── overview, notes, black screen, timer ──────────────────── */
function presToggleOverview(force) {
  const on = force === undefined ? !PR.overview : force;
  PR.overview = on;
  PR.els.overview.hidden = !on;
  if (!on) return;
  const scale = 232 / PR_W;
  PR.els.ovGrid.innerHTML = '';
  PR.slides.forEach((s, i) => {
    const t = document.createElement('button');
    t.className = 'pr-thumb' + (i === PR.i ? ' current' : '');
    t.dataset.i = i;
    t.innerHTML = `<div class="pr-thumb-box"><div class="pr-thumb-slide" style="transform:scale(${scale})"></div></div><span>${i + 1}</span>`;
    const c = s.el.cloneNode(true);
    t.querySelector('.pr-thumb-slide').appendChild(c);
    PR.els.ovGrid.appendChild(t);
    presFit(c);
  });
  PR.ovSel = PR.i;
  const cur = PR.els.ovGrid.children[PR.i];
  if (cur) { cur.focus({ preventScroll: true }); cur.scrollIntoView({ block: 'center' }); }
}

function presOverviewKey(e) {
  const grid = PR.els.ovGrid, n = PR.slides.length;
  const cols = Math.max(1, Math.round(grid.clientWidth / 252));
  const move = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: cols, ArrowUp: -cols }[e.key];
  e.preventDefault();
  if (move) {
    PR.ovSel = Math.max(0, Math.min(n - 1, PR.ovSel + move));
    [...grid.children].forEach((c, i) => c.classList.toggle('sel', i === PR.ovSel));
    grid.children[PR.ovSel].scrollIntoView({ block: 'nearest' });
  } else if (e.key === 'Enter' || e.key === ' ') {
    presToggleOverview(false);
    presGo(PR.ovSel);
  } else if (e.key === 'Escape' || e.key === 'o' || e.key === 'O' || e.key === 'g' || e.key === 'G') presToggleOverview(false);
}

function presToggleNotes() {
  PR.notes = !PR.notes;
  localStorage.setItem('tengwar-pres-notes', String(PR.notes));
  PR.els.notes.hidden = !PR.notes;
  PR.root.classList.toggle('with-notes', PR.notes);
  presLayout();
  presFit(PR.slides[PR.i].el);
}

function presSetBlack(on) {
  PR.black = on;
  PR.els.black.hidden = !on;
}

function presTick() {
  const s = Math.floor((Date.now() - PR.startedAt) / 1000);
  const t = Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
  PR.els.time.textContent = t;
  PR.els.notesTime.textContent = t;
}

/** Shows the controls and the mouse pointer; both hide again after a moment. */
function presWake() {
  if (!PR.open) return;
  PR.root.classList.remove('idle');
  clearTimeout(PR.idleTimer);
  PR.idleTimer = setTimeout(() => { if (PR.open && !PR.overview) PR.root.classList.add('idle'); }, 2600);
}

/* ── full screen and links ─────────────────────────────────── */
function presWindow() {
  const w = window.__TAURI__ && window.__TAURI__.window;
  return w && typeof w.getCurrentWindow === 'function' ? w.getCurrentWindow() : null;
}
async function presIsFullscreen() {
  const w = presWindow();
  try { if (w && w.isFullscreen) return await w.isFullscreen(); } catch (e) {}
  return !!document.fullscreenElement;
}
async function presSetFullscreen(on) {
  const w = presWindow();
  try { if (w && w.setFullscreen) { await w.setFullscreen(on); return; } } catch (e) { /* not allowed → browser API */ }
  try {
    if (on && !document.fullscreenElement && document.documentElement.requestFullscreen) await document.documentElement.requestFullscreen();
    else if (!on && document.fullscreenElement) await document.exitFullscreen();
  } catch (e) { /* stays windowed */ }
}
async function presToggleFullscreen() {
  presSetFullscreen(!(await presIsFullscreen()));
}

async function presOpenLink(href) {
  // Only web and mail links leave the presentation; javascript:, data:, file: … never run.
  if (!/^(https?:|mailto:)/i.test(String(href || '').trim())) return;
  const opener = window.__TAURI__ && window.__TAURI__.opener;
  try {
    if (opener && typeof opener.openUrl === 'function') await opener.openUrl(href);
    else if (opener && typeof opener.open === 'function') await opener.open(href);
    else window.open(href, '_blank', 'noopener');
  } catch (e) { showToast('Could not open the link', 'error'); }
}

/* ── wiring ────────────────────────────────────────────────── */
(function presWire() {
  const btn = document.getElementById('presentBtn');
  if (btn) btn.addEventListener('click', (e) => startPresentation(e.shiftKey));
  // F5 means "present" now. Where the shortcut does not apply (e.g. typing in a search
  // field) it does nothing, instead of reloading the window and losing unsaved text.
  window.addEventListener('keydown', (e) => { if (e.key === 'F5' && !e.defaultPrevented) e.preventDefault(); });
})();

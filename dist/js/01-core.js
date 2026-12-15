"use strict";

const tauriInvoke = window.__TAURI__.core.invoke;

/* ── Line endings ─────────────────────────────────────────────────────────
   The editor works with "\n" only. A <textarea> silently drops every "\r",
   while the Vim engine in Rust counts bytes: with a CRLF file (Windows, git
   autocrlf) each line above the cursor shifted the caret one character
   away from where Rust actually typed. So text files are normalized to "\n"
   when read, and a file that used CRLF gets CRLF back when it is written —
   the file on disk keeps its line endings. All reads and writes of note
   files go through this function, so it's the one place to do it. */
const fileEol = new Map(); // path → "\r\n" for files that used CRLF
const TEXT_READS = new Set(['read_text_file', 'read_text_file_abs']);
const TEXT_WRITES = new Set(['write_text_file', 'write_text_file_abs']);

/** "\r\n" and lone "\r" → "\n". */
function normalizeEol(text) {
  return text.indexOf('\r') < 0 ? text : text.replace(/\r\n?/g, '\n');
}
/** The ending most lines of `text` use: "\r\n" or "\n" (also for no line break). */
function detectEol(text) {
  const crlf = (text.match(/\r\n/g) || []).length;
  const lf = (text.match(/\n/g) || []).length - crlf;
  return crlf > 0 && crlf >= lf ? '\r\n' : '\n';
}
/** Text with "\n" line endings written out with `eol`. */
function applyEol(text, eol) {
  const lf = normalizeEol(text);
  return eol === '\r\n' ? lf.replace(/\n/g, '\r\n') : lf;
}

async function invoke(cmd, args, options) {
  if (TEXT_WRITES.has(cmd) && args && typeof args.content === 'string' && fileEol.has(args.path)) {
    args = { ...args, content: applyEol(args.content, fileEol.get(args.path)) };
  }
  const result = await tauriInvoke(cmd, args, options);
  if (TEXT_READS.has(cmd) && typeof result === 'string' && args && args.path) {
    // Mixed files keep whichever ending most of their lines use.
    if (detectEol(result) === '\r\n') fileEol.set(args.path, '\r\n');
    else fileEol.delete(args.path);
    return normalizeEol(result);
  }
  if (cmd === 'rename_path' && args && args.oldPath && args.newPath) {
    // A renamed file — or every file inside a renamed folder — keeps its ending.
    for (const [p, eol] of [...fileEol]) {
      if (p === args.oldPath || p.startsWith(args.oldPath + '/') || p.startsWith(args.oldPath + '\\')) {
        fileEol.delete(p);
        fileEol.set(args.newPath + p.slice(args.oldPath.length), eol);
      }
    }
  }
  return result;
}
const { open: openDialog, save: saveDialog } = window.__TAURI__.dialog;
const { listen } = window.__TAURI__.event;

const svgIcon = (p) => `<svg viewBox="0 0 24 24" style="width:14px;height:14px;stroke:currentColor;fill:none;stroke-width:2;stroke-linecap:round;stroke-linejoin:round;">${p}</svg>`;
const ICON_FILE = svgIcon('<path d="M13 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><polyline points="13 2 13 9 20 9"/>');
const ICON_FOLDER = svgIcon('<path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/>');
const ICON_X = `<svg viewBox="0 0 24 24"><line x1="6" y1="6" x2="18" y2="18"/><line x1="18" y1="6" x2="6" y2="18"/></svg>`;

const editorTA = document.getElementById('editor');
const editorHighlight = document.getElementById('editor-highlight');
const editorHighlightCode = editorHighlight.querySelector('code');
const preview = document.getElementById('preview-pane');
const modeIndicator = document.getElementById('mode-indicator');
const currentFileLabel = document.getElementById('currentFile');
const toast = document.getElementById('toast');
const fileTree = document.getElementById('file-tree');
const tabsBar = document.getElementById('tabs-bar');
const zoomLabel = document.getElementById('zoomLabel');
const statusLine = document.getElementById('status-line');
const statusWords = document.getElementById('status-words');
const statusChars = document.getElementById('status-chars');
const statusVim = document.getElementById('status-vim');
const statusAutosave = document.getElementById('status-autosave');

let currentRepoPath = null;
let activeFolderAbs = null;      // abs path of the last-clicked folder, or null for root
let activeFolderRel = '';        // rel path of the last-clicked folder, or '' for root
let currentBranch = 'main';
let currentVimMode = 'normal';
let allFiles = [];
let renderTimeout = null;
let _lastRenderedValue = null;
let previewZoom = parseInt(localStorage.getItem('tengwar-zoom') || '100', 10);
let tabs = new Map();
let activeTabId = null;
let tabCounter = 0;
let vimEnabled = localStorage.getItem('tengwar-vim-enabled') !== 'false';
let blockModeEnabled = false;
let autoSaveEnabled = localStorage.getItem('tengwar-autosave') === 'true';
let autoSaveTimer = null;
let scrollSyncEnabled = localStorage.getItem('tengwar-scroll-sync') !== 'false';
let contextTarget = null;
let findMatches = [];
let findIndex = -1;

let vimQueue = Promise.resolve();
let lastAppliedCursor = 0;

/* ── After-hooks ─────────────────────────────────────────────────
   Features that must react when a folder is loaded, a tab becomes
   active or a file is saved (backlinks, outline, front matter, file
   count, templates) register here instead of wrapping loadFolder /
   switchToTab / saveFile on `window`. Hooks run after the function
   has finished, in registration order (= script order), each one
   awaited and isolated: an exception is logged and the remaining
   hooks still run, so one broken panel can't silently break the rest.
   A hook receives (result, ...arguments of the call).
   A hook registered after the function has already run catches up once
   with the last call: 30-init.js opens the first tab while later
   scripts are still loading, and their panels would miss it. */
const AFTER_HOOKS = { loadFolder: [], switchToTab: [], saveFile: [] };
const AFTER_LAST = {};

function afterHook(name, fn) {
  if (!AFTER_HOOKS[name]) throw new Error('unknown hook: ' + name);
  AFTER_HOOKS[name].push(fn);
  const last = AFTER_LAST[name];
  if (last) {
    Promise.resolve()
      .then(() => fn(last.result, ...last.args))
      .catch((e) => console.error('[' + name + ' hook]', e));
  }
}

async function runAfterHooks(name, result, args) {
  AFTER_LAST[name] = { result, args };
  for (const fn of AFTER_HOOKS[name].slice()) {
    try { await fn(result, ...args); }
    catch (e) { console.error('[' + name + ' hook]', e); }
  }
}

/* ── Popups stay inside the window ───────────────────────────────
   placePopup(el, anchor) puts a shown popup (position: fixed) below its
   anchor — above it when there is more room there — and keepInWindow(el)
   then shifts it in from the edges; a popup larger than the window gets
   a size limit and scrolls inside. keepInWindow also works for popups
   positioned absolutely inside a container (it moves them by the same
   number of pixels). In a small or tiled window (e.g. Sway) nothing ends
   up off-screen. */
const POPUP_MARGIN = 8;

function keepInWindow(el, margin = POPUP_MARGIN) {
  if (!el || !el.isConnected) return;
  const vw = window.innerWidth, vh = window.innerHeight;
  let r = el.getBoundingClientRect();
  if (!r.width && !r.height) return;
  if (r.height > vh - 2 * margin + 0.5) {
    el.style.maxHeight = Math.max(80, vh - 2 * margin) + 'px';
    el.style.overflowY = 'auto';
  }
  if (r.width > vw - 2 * margin + 0.5) {
    el.style.maxWidth = Math.max(120, vw - 2 * margin) + 'px';
    el.style.overflowX = 'auto';
  }
  r = el.getBoundingClientRect();
  let dx = 0, dy = 0;
  if (r.right > vw - margin) dx = vw - margin - r.right;
  if (r.left + dx < margin) dx = margin - r.left;
  if (r.bottom > vh - margin) dy = vh - margin - r.bottom;
  if (r.top + dy < margin) dy = margin - r.top;
  if (Math.abs(dx) >= 0.5 || Math.abs(dy) >= 0.5) {
    const cs = getComputedStyle(el);
    if (Math.abs(dx) >= 0.5) { el.style.left = (parseFloat(cs.left) || 0) + dx + 'px'; el.style.right = 'auto'; }
    if (Math.abs(dy) >= 0.5) { el.style.top = (parseFloat(cs.top) || 0) + dy + 'px'; el.style.bottom = 'auto'; }
  }
}

/** Below `anchor` (an element or a DOMRect), flipped above when that has more room; then kept in the window. */
function placePopup(el, anchor, { gap = 6, margin = POPUP_MARGIN } = {}) {
  const a = anchor && anchor.getBoundingClientRect ? anchor.getBoundingClientRect() : anchor;
  const vh = window.innerHeight;
  el.style.maxHeight = ''; el.style.maxWidth = ''; el.style.right = 'auto'; el.style.bottom = 'auto';
  el.style.left = a.left + 'px';
  el.style.top = a.bottom + gap + 'px';
  const h = el.getBoundingClientRect().height;
  const below = vh - margin - (a.bottom + gap), above = a.top - gap - margin;
  if (h > below && above > below) {
    if (h > above) { el.style.maxHeight = above + 'px'; el.style.overflowY = 'auto'; }
    el.style.top = Math.max(margin, a.top - gap - Math.min(h, above)) + 'px';
  } else if (h > below) {
    el.style.maxHeight = Math.max(80, below) + 'px'; el.style.overflowY = 'auto';
  }
  keepInWindow(el, margin);
}

// Safety net for every popup of the app (also ones positioned by their own
// code): whenever one is shown, moved or the window changes size, keep it in.
const POPUP_SELECTOR = [
  '.dropdown-menu.show', '#vault-menu.show', '#context-menu.show', '#wikilink-popup.show',
  '.dx-menu.show', '.dx-fmenu.show', '.dx-dd.show', '.de-menu:not([hidden])', '.ts-list',
  '.te-select.open .te-select-menu',
].join(',');
let _popupCheck = 0;
function keepPopupsInWindow() {
  if (_popupCheck) return;
  _popupCheck = requestAnimationFrame(() => {
    _popupCheck = 0;
    const open = document.querySelectorAll(POPUP_SELECTOR);
    for (const el of open) keepInWindow(el);
    // An info toast must not cover an open menu (in a small window it often would).
    document.body.classList.toggle('popup-open', open.length > 0);
  });
}
new MutationObserver(keepPopupsInWindow).observe(document.body, {
  subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'style', 'hidden'],
});
window.addEventListener('resize', keepPopupsInWindow);

function byteToJsIndex(text, byteOffset) {
  if (byteOffset <= 0) return 0;
  let bytes = 0, jsIdx = 0;
  while (jsIdx < text.length) {
    const code = text.codePointAt(jsIdx);
    const b = code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
    if (bytes + b > byteOffset) break;
    bytes += b;
    jsIdx += code > 0xFFFF ? 2 : 1;
  }
  return jsIdx;
}
function jsIndexToByte(text, jsIdx) {
  let bytes = 0;
  for (let i = 0; i < jsIdx && i < text.length; ) {
    const code = text.codePointAt(i);
    bytes += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
    i += code > 0xFFFF ? 2 : 1;
  }
  return bytes;
}
function advanceOneChar(text, jsIdx) {
  if (jsIdx >= text.length) return jsIdx;
  const code = text.codePointAt(jsIdx);
  return jsIdx + (code > 0xFFFF ? 2 : 1);
}

/* Where a textarea draws its caret, measured with a hidden copy ("mirror")
   of its text box. Two details matter for long documents:
   • the rest of the caret's line must be in the copy — it decides where the
     line wraps (a word that doesn't fit moves to the next line, caret too);
   • the line height must be the editor's unitless factor: the computed
     "22.95px" rounds differently, about 1 px off every 60 lines.
   The marker wraps the character after the caret (a zero-width space would
   add a line-break opportunity inside a word). Returns { top, left } in the
   textarea's content coordinates (add its position, subtract its scroll). */
function caretOffsetInTextarea(ta, pos, mirror) {
  const cs = getComputedStyle(ta);
  const m = mirror;
  m.style.cssText = 'position:absolute;top:0;left:-99999px;visibility:hidden;pointer-events:none;' +
    'overflow:hidden;border:0;box-sizing:border-box;margin:0;';
  for (const p of ['fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'fontVariantLigatures', 'fontFeatureSettings',
                   'fontKerning', 'letterSpacing', 'wordSpacing', 'tabSize', 'textTransform', 'textIndent',
                   'whiteSpace', 'wordBreak', 'overflowWrap',
                   'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft']) {
    m.style[p] = cs[p];
  }
  const lh = parseFloat(cs.lineHeight), fs = parseFloat(cs.fontSize);
  m.style.lineHeight = lh && fs ? String(+(lh / fs).toFixed(4)) : cs.lineHeight;
  m.style.width = ta.clientWidth + 'px';
  const text = ta.value;
  pos = Math.max(0, Math.min(pos, text.length));
  let eol = text.indexOf('\n', pos);
  if (eol < 0) eol = text.length;
  const ch = pos < eol ? String.fromCodePoint(text.codePointAt(pos)) : '​';
  m.textContent = text.slice(0, pos);
  const mark = document.createElement('span');
  mark.textContent = ch;
  m.appendChild(mark);
  m.appendChild(document.createTextNode(text.slice(pos < eol ? pos + ch.length : pos, eol)));
  return { top: mark.offsetTop, left: mark.offsetLeft };
}

function escapeHtml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function showToast(msg, type = 'success') {
  toast.textContent = msg;
  toast.className = 'show ' + type;
  clearTimeout(toast._t);
  toast._t = setTimeout(() => { toast.className = type; }, 2200);
}
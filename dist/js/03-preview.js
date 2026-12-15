"use strict";

/* ═══════════════════════════════════════════════════════════════
   ZOOM
   ═══════════════════════════════════════════════════════════════ */
function applyZoom(z) {
  previewZoom = Math.max(40, Math.min(300, Math.round(z)));
  preview.style.zoom = (previewZoom / 100);
  zoomLabel.textContent = previewZoom + '%';
  localStorage.setItem('tengwar-zoom', String(previewZoom));
}
function zoomIn() { applyZoom(previewZoom + 10); }
function zoomOut() { applyZoom(previewZoom - 10); }
function zoomFit() {
  const prev = preview.style.zoom;
  preview.style.zoom = '1';
  const contentWidth = preview.scrollWidth;
  preview.style.zoom = prev;
  const paneWidth = preview.clientWidth - 40;
  const pct = (paneWidth / contentWidth) * 100;
  applyZoom(Math.min(200, Math.max(40, pct)));
}
function zoomReset() { applyZoom(100); }

/* ═══════════════════════════════════════════════════════════════
   RENDER (preview pane)

   The new content is built off-screen — Markdown, then every diagram,
   then local images — and swapped in at once. That keeps the preview
   from flashing empty diagram boxes on every keystroke.

   Each render takes a generation number. A render that is overtaken
   by a newer one (slow diagram, fast typing) stops at its next await
   instead of writing stale HTML; before, two overlapping renders both
   ran makeInteractive() on the same DOM, so every task checkbox got
   two click handlers and a click toggled the task twice (= no change).
   ═══════════════════════════════════════════════════════════════ */
let _renderGen = 0;
let _renderLatest = Promise.resolve();

function render(force = false) {
  const value = editorTA.value;
  if (!force && value === _lastRenderedValue) return _renderLatest;
  _lastRenderedValue = value;
  const gen = ++_renderGen;
  const job = renderPreview(value, gen);
  _renderLatest = job;
  // Callers that await render() (export, print) get the newest content
  // even if this particular render was overtaken.
  return job.then(() => (_renderLatest !== job ? _renderLatest : undefined));
}

async function renderPreview(value, gen) {
  const stale = () => gen !== _renderGen;
  try {
    const html = await invoke('render_markdown', { input: value });
    if (stale()) return;
    const tmp = document.createElement('div');
    tmp.innerHTML = html;
    await renderDiagramsIn(tmp);
    if (stale()) return;
    if (currentRepoPath) await inlineLocalImages(tmp, currentRepoPath);
    if (stale()) return;
    const frag = document.createDocumentFragment();
    while (tmp.firstChild) frag.appendChild(tmp.firstChild);
    preview.replaceChildren(frag);
    for (const el of preview.querySelectorAll('.diagram')) attachDiagramToolbar(el);
    makeInteractive();
  } catch (e) {
    console.error('render error:', e);
    if (!stale()) _lastRenderedValue = null;   // let the next call retry
  }
}

/**
 * Renders every diagram placeholder inside `container` in place.
 * getAttribute() already decodes the entities the Rust side wrote into
 * data-mermaid; the old code decoded a second time, which turned a
 * literal "&lt;" or "&amp;" in a diagram into "<" / "&".
 */
async function renderDiagramsIn(container) {
  const els = Array.from(container.querySelectorAll('.diagram[data-mermaid]'));
  await Promise.all(els.map(async (el) => {
    const code = el.getAttribute('data-mermaid');
    try {
      el.innerHTML = await invoke('render_diagram', { code });
    } catch (e) {
      el.innerHTML = `<div class="error">${escapeHtml(String(e))}</div>`;
    }
  }));
}

/** Hover toolbar of a diagram: "Edit" opens the drawing editor or, for
 *  other diagrams, the table editor; in the block editor also "Text"
 *  (edit the fence source instead). */
function diagramToolbarHTML(isDrawing, inBlock) {
  const what = isDrawing ? 'drawing' : 'diagram';
  const edit = isDrawing ? 'Edit the drawing' : 'Edit the diagram’s data in a table';
  return '<div class="diagram-toolbar">' +
    `<button data-dl="edit" title="${edit}${inBlock ? '' : ' (or double-click it)'}">Edit</button>` +
    (inBlock ? `<button data-dl="source" title="Edit the ${what} as text">Text</button>` : '') +
    '<button data-dl="svg" title="Download SVG">SVG</button>' +
    '<button data-dl="png" title="Download PNG">PNG</button></div>';
}

function attachDiagramToolbar(el) {
  if (el.querySelector('.diagram-toolbar')) return;
  const isDrawing = el.classList.contains('drawing');
  el.insertAdjacentHTML('beforeend', diagramToolbarHTML(isDrawing, false));
  el.lastElementChild.querySelectorAll('button').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (btn.dataset.dl === 'edit') editDiagramElement(el);
      else downloadDiagram(el, btn.dataset.dl);
    });
  });
  el.addEventListener('dblclick', (e) => {
    if (e.target.closest('.diagram-toolbar') || (!isDrawing && !el.querySelector('svg'))) return;
    e.preventDefault();
    const sel = window.getSelection();
    if (sel) sel.removeAllRanges();
    editDiagramElement(el);
  });
}

/** Drawings open the drawing editor, everything else the table editor. */
function editDiagramElement(el) {
  if (el.classList.contains('drawing')) openDrawingFromElement(el);
  else if (typeof dxEditFromElement === 'function') dxEditFromElement(el);
}

function downloadDiagram(el, format) {
  const svg = el.querySelector(':scope > svg') || el.querySelector('svg');
  if (!svg) { showToast('No diagram to download', 'error'); return; }
  const base = el.classList.contains('drawing') ? 'drawing' : 'diagram';
  const clone = svg.cloneNode(true);
  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  clone.setAttribute('xmlns:xlink', 'http://www.w3.org/1999/xlink');
  const w = parseInt(clone.getAttribute('width') || '800', 10);
  const h = parseInt(clone.getAttribute('height') || '600', 10);
  const cs = getComputedStyle(document.body);
  const vars = ['--d-bg','--d-box','--d-box2','--d-box3','--d-box4',
                '--d-stroke','--d-stroke2','--d-stroke3',
                '--d-fg','--d-muted','--d-accent','--d-accent2','--d-accent3',
                '--d-grid','--d-line'];
  const inlineVars = vars.map(v => {
    const val = cs.getPropertyValue(v).trim();
    return val ? `${v}: ${val};` : '';
  }).join(' ');
  const existingStyle = clone.getAttribute('style') || '';
  clone.setAttribute('style', existingStyle + ' ' + inlineVars);
  const svgStr = new XMLSerializer().serializeToString(clone);
  const svgFinal = '<?xml version="1.0" encoding="UTF-8"?>\n' + svgStr;
  if (format === 'svg') {
    const blob = new Blob([svgFinal], { type: 'image/svg+xml;charset=utf-8' });
    downloadBlob(blob, base + '.svg');
    showToast('Saved ' + base + '.svg');
    return;
  }
  if (format === 'png') {
    const blob = new Blob([svgFinal], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      const scale = 2;
      const canvas = document.createElement('canvas');
      canvas.width = w * scale; canvas.height = h * scale;
      const ctx = canvas.getContext('2d');
      ctx.scale(scale, scale);
      const isDark = document.body.classList.contains('preview-dark');
      ctx.fillStyle = isDark ? '#161b22' : '#ffffff';
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);
      URL.revokeObjectURL(url);
      canvas.toBlob(pngBlob => {
        if (pngBlob) { downloadBlob(pngBlob, base + '.png'); showToast('Saved ' + base + '.png'); }
        else showToast('PNG export failed', 'error');
      }, 'image/png');
    };
    img.onerror = (e) => {
      console.error('PNG conversion error:', e);
      showToast('PNG conversion failed', 'error');
      URL.revokeObjectURL(url);
    };
    img.src = url;
  }
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function debouncedRender() {
  clearTimeout(renderTimeout);
  renderTimeout = setTimeout(render, 200);
}

async function inlineLocalImages(container, basePath) {
  const imgs = container.querySelectorAll('img[src]');
  for (const img of imgs) {
    const src = img.getAttribute('src');
    if (!src || /^(https?:|data:|asset:|tauri:)/.test(src)) continue;
    if (img.dataset.embedded === '1') continue;
    const cleaned = src.replace(/^\.\//, '').replace(/^\//, '');
    const absPath = basePath + '/' + cleaned;
    try {
      const dataUrl = await invoke('image_to_data_url', { path: absPath });
      img.setAttribute('src', dataUrl);
      img.dataset.embedded = '1';
    } catch (e) {
      console.warn('Image not found:', absPath);
      img.style.opacity = '0.3';
      img.alt = (img.alt || '') + ' (not found)';
    }
  }
}

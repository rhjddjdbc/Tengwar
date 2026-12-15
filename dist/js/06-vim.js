"use strict";

/* ═══════════════════════════════════════════════════════════════
   VIM SNAPSHOT
   ═══════════════════════════════════════════════════════════════ */

let _caretMirror = null;
function ensureCaretVisible(pos) {
  if (!editorTA.clientHeight || !editorTA.clientWidth) return;
  try {
    if (!_caretMirror) {
      _caretMirror = document.createElement('div');
      document.body.appendChild(_caretMirror);
    }
    const cs = getComputedStyle(editorTA);
    const lh = parseFloat(cs.lineHeight) || (parseFloat(cs.fontSize) * 1.5) || 20;
    const y = caretOffsetInTextarea(editorTA, pos, _caretMirror).top;
    const top = editorTA.scrollTop;
    const view = editorTA.clientHeight;
    const margin = Math.min(lh * 2, view / 4);
    if (y < top + margin) editorTA.scrollTop = Math.max(0, y - margin);
    else if (y + lh > top + view - margin) editorTA.scrollTop = y + lh - view + margin;
  } catch (e) { /* ignore */ }
}

function applySnapshot(snap, { scroll = true } = {}) {
  if (editorTA.value !== snap.text) {
    const st = editorTA.scrollTop, sl = editorTA.scrollLeft;
    editorTA.value = snap.text;
    editorTA.scrollTop = st;
    editorTA.scrollLeft = sl;
    updateHighlight();
  }
  currentVimMode = snap.mode;
  const text = editorTA.value;
  let caretPos;
  if (snap.mode === 'visual' && snap.visual_start != null && snap.visual_end != null) {
    const aByte = Math.min(snap.visual_start, snap.visual_end);
    const bByte = Math.max(snap.visual_start, snap.visual_end);
    const aJs = byteToJsIndex(text, aByte);
    const bJs = byteToJsIndex(text, bByte);
    const bEnd = advanceOneChar(text, bJs);
    editorTA.setSelectionRange(aJs, bEnd);
    caretPos = bJs;
  } else {
    // snap.cursor is a UTF-8 byte offset from Rust. byteToJsIndex
    // converts it to a JS character index and stops internally when
    // it reaches the end of the string, so no manual clamp is needed.
    //
    // The previous Math.min(snap.cursor, snap.text.length) clamp
    // broke on files containing multi-byte characters (umlauts,
    // accents, CJK, emoji): snap.text.length is the JS character
    // count, but snap.cursor is a byte offset, so at the end of a
    // file the byte offset exceeds the character count and was
    // clamped to the wrong number.
    const cByte = Math.max(0, snap.cursor);
    const cJs = byteToJsIndex(text, cByte);
    editorTA.selectionStart = editorTA.selectionEnd = cJs;
    caretPos = cJs;
  }
  lastAppliedCursor = editorTA.selectionStart;
  if (scroll) ensureCaretVisible(caretPos);

  if (vimEnabled) {
    const labels = { normal: 'NORMAL', insert: 'INSERT', visual: 'VISUAL' };
    modeIndicator.textContent = labels[snap.mode] || snap.mode.toUpperCase();
    modeIndicator.classList.toggle('insert', snap.mode === 'insert');
    modeIndicator.classList.toggle('visual', snap.mode === 'visual');
  }
  updateStatusbar();
  // Text and cursor are committed now. Listeners (the wikilink popup in
  // 37-wikilink-autocomplete.js) can't rely on keyup/input here: in Vim
  // mode the keystroke is handled by Rust and the snapshot arrives later.
  window.dispatchEvent(new CustomEvent('vim:snapshot-applied', { detail: { mode: snap.mode } }));
}

function syncTextToBackend() {
  if (!vimEnabled) return;
  const text = editorTA.value;
  const selStart = editorTA.selectionStart;
  const selEnd = editorTA.selectionEnd;
  const wasInsert = currentVimMode === 'insert';
  vimQueue = vimQueue.then(async () => {
    try {
      let snap = await invoke('vim_set_text', { text });
      if (wasInsert && snap.mode !== 'insert') {
        snap = await invoke('vim_handle_key', {
          event: {
            key: 'i', ctrl: false, shift: false, alt: false, meta: false,
            cursor_hint: jsIndexToByte(text, selStart),
          },
        });
      }
      applySnapshot(snap, { scroll: false });
      editorTA.setSelectionRange(selStart, selEnd);
      ensureCaretVisible(selStart);
      updateStatusbar();
    } catch (err) { console.error('vim sync error:', err); }
  });
}
"use strict";

/* ═══════════════════════════════════════════════════════════════
   DROPDOWNS
   ═══════════════════════════════════════════════════════════════ */
const dropdownMap = new Map();
document.querySelectorAll('.dropdown').forEach(dd => {
  const menu = dd.querySelector('.dropdown-menu');
  if (!menu) return;
  dropdownMap.set(dd, menu);
  document.body.appendChild(menu);
});

function closeAllDropdowns() {
  dropdownMap.forEach((menu, dd) => {
    dd.classList.remove('open');
    menu.classList.remove('show');
  });
}

function positionDropdownMenu(toggle, menu) {
  placePopup(menu, toggle);              // below (or above) the button, inside the window
}

/** The open dropdown, if any, as [wrapper, menu]. */
function openDropdown() {
  for (const [dd, menu] of dropdownMap) if (dd.classList.contains('open')) return [dd, menu];
  return null;
}

dropdownMap.forEach((menu, dd) => {
  const toggle = dd.querySelector('[data-toggle]');
  if (!toggle) return;
  toggle.addEventListener('click', (e) => {
    e.stopPropagation();
    const wasOpen = dd.classList.contains('open');
    closeAllDropdowns();
    if (!wasOpen) {
      dd.classList.add('open');
      menu.classList.add('show');
      // A button cut off at the edge of a narrow toolbar is scrolled into view first.
      toggle.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      positionDropdownMenu(toggle, menu);
    }
  });
});

document.addEventListener('click', (e) => {
  if (!e.target.closest('.dropdown') && !e.target.closest('.dropdown-menu')) {
    closeAllDropdowns();
  }
});
// Scrolling the menu itself or the toolbar (narrow windows) keeps the menu open
// and moves it along; any other scrolling closes it.
document.addEventListener('scroll', (e) => {
  const open = openDropdown();
  if (!open) return;
  const [dd, menu] = open;
  if (menu.contains(e.target)) return;
  const toggle = dd.querySelector('[data-toggle]');
  if (e.target && e.target.contains && e.target.contains(dd)) {
    const r = toggle.getBoundingClientRect(), bar = e.target.getBoundingClientRect ? e.target.getBoundingClientRect() : null;
    if (!bar || (r.right > bar.left && r.left < bar.right)) { positionDropdownMenu(toggle, menu); return; }
  }
  closeAllDropdowns();
}, true);
window.addEventListener('resize', closeAllDropdowns);
window.addEventListener('blur', closeAllDropdowns);

document.querySelectorAll('.dropdown-menu .dropdown-item').forEach(item => {
  item.addEventListener('click', () => {
    const action = item.dataset.action;
    closeAllDropdowns();
    handleDropdownAction(action);
  });
});

function handleDropdownAction(action) {
  switch (action) {
    case 'export-html': exportHtml(); break;
    case 'export-pdf': exportPdf(); break;
    case 'split-toggle': window.__layout.toggleDirection(); break;
    case 'pane-swap': window.__layout.swapPanes(); break;
    case 'focus-editor': window.__layout.focusEditor(); break;
    case 'focus-preview': window.__layout.focusPreview(); break;
    case 'reset-layout': window.__layout.reset(); break;
    case 'toggle-theme': applyTheme(!document.body.classList.contains('preview-dark')); break;
    case 'toggle-vim': applyVim(!vimEnabled); break;
    case 'toggle-block-mode': applyBlockMode(!blockModeEnabled); break;
    case 'toggle-sidebar': applySidebarSide(!document.body.classList.contains('sidebar-right')); break;
    case 'toggle-autosave': applyAutoSave(!autoSaveEnabled); break;
    case 'toggle-scrollsync': applyScrollSync(!scrollSyncEnabled); break;
    case 'edit-theme': openThemeEditor(document.body.classList.contains('preview-dark') ? 'dark' : 'light'); break;
    case 'edit-keybindings': openKeybindings(); break;
    case 'open-templates-settings': openTemplatesSettings(); break;
    case 'open-git-gpg': showGitGpgDialog(); break;
  }
}

/* ═══════════════════════════════════════════════════════════════
   SETTINGS
   One popup instead of an ever longer dropdown. Every control acts at
   once (no Save button) and shows the current state, also when the
   setting was changed elsewhere (shortcut, command palette).
   ═══════════════════════════════════════════════════════════════ */
const settingsPopup = document.getElementById('settings-popup');
const settingsBody = document.getElementById('st-body');
let settingsReturnFocus = null;

function settingsState() {
  const lay = window.__layout && window.__layout.state ? window.__layout.state() : { direction: 'horizontal', swapped: false };
  return {
    dark: document.body.classList.contains('preview-dark'),
    sidebarRight: document.body.classList.contains('sidebar-right'),
    stacked: lay.direction === 'vertical',
    editorSecond: lay.swapped,
    vim: vimEnabled, block: blockModeEnabled, autosave: autoSaveEnabled, scrollsync: scrollSyncEnabled,
  };
}

function renderSettings() {
  const st = settingsState();
  const seg = (key, value, options) => `<div class="st-seg" role="radiogroup" data-key="${key}">` + options.map(([v, label]) =>
    `<button type="button" role="radio" aria-checked="${v === value}" class="${v === value ? 'on' : ''}" data-v="${v}">${label}</button>`).join('') + '</div>';
  const row = (label, hint, control) => `<div class="st-row"><div class="st-label">${label}${hint ? `<span>${hint}</span>` : ''}</div>${control}</div>`;
  const sw = (key, on) => `<button type="button" class="st-switch${on ? ' on' : ''}" role="switch" aria-checked="${on}" data-key="${key}"><span></span></button>`;
  const link = (act, label) => `<button type="button" class="st-link" data-act="${act}">${label}<svg viewBox="0 0 24 24"><polyline points="9 6 15 12 9 18"/></svg></button>`;
  const first = st.stacked ? 'Top' : 'Left', second = st.stacked ? 'Bottom' : 'Right';
  settingsBody.innerHTML = `
    <div class="st-section">Appearance</div>
    ${row('Theme', '', seg('theme', st.dark ? 'dark' : 'light', [['light', 'Light'], ['dark', 'Dark']]))}
    ${row('Sidebar', '', seg('sidebar', st.sidebarRight ? 'right' : 'left', [['left', 'Left'], ['right', 'Right']]))}
    ${row('Editor and preview', '', seg('split', st.stacked ? 'vertical' : 'horizontal', [['horizontal', 'Side by side'], ['vertical', 'Stacked']]))}
    ${row('Editor', 'the preview takes the other side', seg('editor', st.editorSecond ? 'second' : 'first', [['first', first], ['second', second]]))}
    ${row('Colours', '', link('edit-theme', 'Edit theme…'))}
    <div class="st-section">Editor</div>
    ${row('Vim keybindings', 'Normal / Insert / Visual mode', sw('vim', st.vim))}
    ${row('Block editor', 'click a paragraph to edit it in the preview', sw('block', st.block))}
    ${row('Auto-save', 'writes changes 2 s after typing stops', sw('autosave', st.autosave))}
    ${row('Scroll sync', 'editor and preview scroll together', sw('scrollsync', st.scrollsync))}
    <div class="st-section">Keys and files</div>
    ${row('Keyboard shortcuts', '', link('edit-keybindings', 'Change…'))}
    ${row('Templates and journal', '', link('open-templates-settings', 'Folders…'))}
    ${row('Git & GPG', 'identity, commit signing, vault encryption', link('open-git-gpg', 'Open…'))}`;
}

function openSettings() {
  closeAllDropdowns();
  settingsReturnFocus = document.activeElement;
  renderSettings();
  settingsPopup.classList.add('show');
  const firstCtl = settingsBody.querySelector('button');
  if (firstCtl) firstCtl.focus();
}

function closeSettings(restoreFocus = true) {
  if (!settingsPopup.classList.contains('show')) return;
  settingsPopup.classList.remove('show');
  if (restoreFocus && settingsReturnFocus && settingsReturnFocus.focus) settingsReturnFocus.focus();
}

function isSettingsOpen() { return settingsPopup.classList.contains('show'); }

settingsBody.addEventListener('click', (e) => {
  const segBtn = e.target.closest('.st-seg button');
  const swBtn = e.target.closest('.st-switch');
  const lnk = e.target.closest('.st-link');
  if (segBtn) {
    const key = segBtn.closest('.st-seg').dataset.key, v = segBtn.dataset.v;
    if (key === 'theme') applyTheme(v === 'dark');
    else if (key === 'sidebar') applySidebarSide(v === 'right');
    else if (key === 'split') window.__layout.setDirection(v);
    else if (key === 'editor') window.__layout.setSwapped(v === 'second');
  } else if (swBtn) {
    const key = swBtn.dataset.key, st = settingsState();
    if (key === 'vim') applyVim(!st.vim);
    else if (key === 'block') applyBlockMode(!st.block);
    else if (key === 'autosave') applyAutoSave(!st.autosave);
    else if (key === 'scrollsync') applyScrollSync(!st.scrollsync);
  } else if (lnk) {
    closeSettings(false);          // the next dialog takes over
    handleDropdownAction(lnk.dataset.act);
    return;
  } else return;
  const focusKey = (segBtn || swBtn).closest('[data-key]').dataset.key;
  renderSettings();
  const again = settingsBody.querySelector(`[data-key="${focusKey}"]` + (segBtn ? ' button.on' : ''));
  if (again) again.focus();
});

// ← → move between the options of a segmented control, like radio buttons.
settingsBody.addEventListener('keydown', (e) => {
  const b = e.target.closest('.st-seg button');
  if (!b || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
  e.preventDefault();
  const sib = e.key === 'ArrowRight' ? b.nextElementSibling : b.previousElementSibling;
  if (sib) sib.click();
});

settingsPopup.addEventListener('mousedown', (e) => { if (e.target === settingsPopup) closeSettings(); });
document.getElementById('st-close').addEventListener('click', () => closeSettings());
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && isSettingsOpen() && !TS.list) { e.preventDefault(); e.stopPropagation(); closeSettings(); }
}, true);

/* ═══════════════════════════════════════════════════════════════
   COMPACT TOOLBAR
   In a narrow window (a tiled window manager like Sway gives half or a
   quarter of the screen) the toolbar first drops the button labels —
   icons keep their tooltips — then the file name pill, then the zoom
   buttons (Ctrl+= / Ctrl+- still work). Only if even that is too wide
   does it scroll sideways.
   ═══════════════════════════════════════════════════════════════ */
(function compactToolbar() {
  const bar = document.getElementById('toolbar');
  if (!bar || typeof ResizeObserver === 'undefined') return;
  // Buttons whose label is their only name get it as a tooltip.
  for (const b of bar.querySelectorAll('.tool-btn')) {
    const label = b.textContent.trim();
    if (label && !b.title) b.title = label;
  }
  const levels = ['tb-compact', 'tb-compact-2', 'tb-compact-3'];
  const fit = () => {
    bar.classList.remove(...levels);
    for (const cls of levels) {
      if (bar.scrollWidth <= bar.clientWidth + 1) break;
      bar.classList.add(cls);
    }
  };
  new ResizeObserver(fit).observe(bar);
  window.addEventListener('resize', fit);
  fit();
})();

/* ═══════════════════════════════════════════════════════════════
   THEMED SELECTS
   The list of a native <select> is drawn by the toolkit, not the page —
   in WebKitGTK (Tauri on Linux) always as a light GTK menu, whatever the
   app theme. So every single-choice <select> opens this list instead:
   themed with the app's colours, placed inside the window, keyboard
   operable (↑ ↓ Home End PgUp PgDn, letters, Enter, Esc, Tab). It sets
   the select's value and fires input + change, so code that listens to
   the select keeps working. The closed select stays as it is.
   ═══════════════════════════════════════════════════════════════ */
const TS = { sel: null, list: null, active: -1, typed: '', typedAt: 0 };

function tsUsable(sel) {
  return sel && sel.tagName === 'SELECT' && !sel.multiple && !(sel.size > 1) && !sel.disabled && sel.dataset.native === undefined;
}

function tsOpen(sel) {
  tsClose(false);
  const opts = [...sel.options];
  if (!opts.length) return;
  const list = document.createElement('div');
  list.className = 'ts-list';
  list.setAttribute('role', 'listbox');
  list.innerHTML = opts.map((o, i) => {
    const grp = o.parentElement && o.parentElement.tagName === 'OPTGROUP' ? o.parentElement.label : '';
    const head = grp && (i === 0 || opts[i - 1].parentElement !== o.parentElement) ? `<div class="ts-group">${escapeHtml(grp)}</div>` : '';
    return head + `<div class="ts-item${o.disabled ? ' disabled' : ''}${i === sel.selectedIndex ? ' selected' : ''}" role="option" data-i="${i}">${escapeHtml(o.textContent)}</div>`;
  }).join('');
  const r = sel.getBoundingClientRect();
  list.style.minWidth = Math.round(r.width) + 'px';
  const cs = getComputedStyle(sel);
  list.style.fontSize = cs.fontSize;
  document.body.appendChild(list);
  TS.sel = sel; TS.list = list; TS.active = Math.max(0, sel.selectedIndex);
  placePopup(list, r, { gap: 3 });
  tsMark(true);
  sel.classList.add('ts-open');
  list.addEventListener('mousedown', (e) => e.preventDefault());          // keep the focus on the select
  list.addEventListener('mousemove', (e) => {
    const it = e.target.closest('.ts-item:not(.disabled)');
    if (it && +it.dataset.i !== TS.active) { TS.active = +it.dataset.i; tsMark(false); }
  });
  list.addEventListener('click', (e) => {
    const it = e.target.closest('.ts-item:not(.disabled)');
    if (it) tsPick(+it.dataset.i);
  });
}

function tsMark(scroll) {
  if (!TS.list) return;
  for (const it of TS.list.querySelectorAll('.ts-item')) it.classList.toggle('active', +it.dataset.i === TS.active);
  const a = TS.list.querySelector('.ts-item.active');
  if (a && scroll) a.scrollIntoView({ block: 'nearest' });
}

function tsStep(d) {
  const opts = TS.sel.options;
  let i = TS.active;
  for (let n = 0; n < opts.length; n++) {
    i = Math.max(0, Math.min(opts.length - 1, i + d));
    if (!opts[i].disabled) break;
    if (i === 0 || i === opts.length - 1) break;
  }
  if (!opts[i].disabled) { TS.active = i; tsMark(true); }
}

function tsPick(i) {
  const sel = TS.sel;
  if (!sel) return;
  tsClose(true);
  if (i !== sel.selectedIndex && sel.options[i] && !sel.options[i].disabled) {
    sel.selectedIndex = i;
    sel.dispatchEvent(new Event('input', { bubbles: true }));
    sel.dispatchEvent(new Event('change', { bubbles: true }));
  }
}

function tsClose(refocus) {
  if (TS.list) TS.list.remove();
  if (TS.sel) { TS.sel.classList.remove('ts-open'); if (refocus) TS.sel.focus(); }
  TS.sel = null; TS.list = null; TS.active = -1;
}

document.addEventListener('mousedown', (e) => {
  if (TS.list && !TS.list.contains(e.target) && e.target !== TS.sel) tsClose(false);
  const sel = e.target.closest && e.target.closest('select');
  if (!tsUsable(sel) || e.button !== 0) return;
  e.preventDefault();                       // no native (GTK) list
  if (TS.sel === sel) { tsClose(true); return; }
  sel.focus({ preventScroll: true });       // focus() would scroll a half-hidden select — and that scroll closed the list
  tsOpen(sel);
}, true);

// Window capture: runs before the editors' own key handlers, so Esc / Enter in
// the list never reach the drawing or diagram editor behind it.
window.addEventListener('keydown', (e) => {
  const t = e.target;
  if (TS.list && t === TS.sel) {
    const k = e.key;
    const stop = () => { e.preventDefault(); e.stopImmediatePropagation(); };
    if (k === 'ArrowDown') { stop(); tsStep(1); }
    else if (k === 'ArrowUp') { stop(); tsStep(-1); }
    else if (k === 'Home') { stop(); TS.active = -1; tsStep(1); }
    else if (k === 'End') { stop(); TS.active = TS.sel.options.length; tsStep(-1); }
    else if (k === 'PageDown') { stop(); tsStep(8); }
    else if (k === 'PageUp') { stop(); tsStep(-8); }
    else if (k === 'Enter' || k === ' ') { stop(); tsPick(TS.active); }
    else if (k === 'Escape') { stop(); tsClose(true); }
    else if (k === 'Tab') { tsPick(TS.active); }
    else if (k.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      stop();
      const now = Date.now();
      TS.typed = (now - TS.typedAt < 800 ? TS.typed : '') + k.toLowerCase();
      TS.typedAt = now;
      const opts = [...TS.sel.options];
      const hit = opts.findIndex((o) => !o.disabled && o.textContent.trim().toLowerCase().startsWith(TS.typed));
      if (hit >= 0) { TS.active = hit; tsMark(true); }
    }
    return;
  }
  // Keys that open the native list open the themed one instead.
  if (tsUsable(t) && (e.key === ' ' || e.key === 'Enter' || e.key === 'F4' || (e.altKey && (e.key === 'ArrowDown' || e.key === 'ArrowUp')))) {
    e.preventDefault(); e.stopImmediatePropagation();
    tsOpen(t);
  }
}, true);

// Scrolling moves the list along with its select; once the select is
// scrolled away (or covered), the list closes. Closing on every scroll
// also closed it right after opening when a scroll was still under way
// (touchpad momentum, a click that scrolled the select into view).
document.addEventListener('scroll', (e) => {
  if (!TS.list || TS.list.contains(e.target)) return;
  const r = TS.sel.getBoundingClientRect();
  const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  const hit = r.width && cy > 0 && cy < innerHeight ? document.elementFromPoint(cx, cy) : null;
  if (!hit || (hit !== TS.sel && !TS.sel.contains(hit))) { tsClose(false); return; }
  placePopup(TS.list, r, { gap: 3 });
}, true);
window.addEventListener('resize', () => tsClose(false));
window.addEventListener('blur', () => tsClose(false));
document.addEventListener('focusout', (e) => { if (TS.list && e.target === TS.sel) setTimeout(() => { if (TS.sel && document.activeElement !== TS.sel) tsClose(false); }, 0); });

/* ═══════════════════════════════════════════════════════════════
   BUTTONS

   "Open Folder" now lives inside the vault dropdown (33-vaults.js),
   not as a standalone toolbar button. The `on` helper guards each
   lookup so a missing button doesn't abort the rest of this file.
   ═══════════════════════════════════════════════════════════════ */
function on(id, event, handler) {
  const el = document.getElementById(id);
  if (el) el.addEventListener(event, handler);
}

on('saveBtn', 'click', saveFile);
on('settingsBtn', 'click', () => (isSettingsOpen() ? closeSettings() : openSettings()));

on('newFileBtn', 'click', () => {
  if (!currentRepoPath) {
    newFile();
    return;
  }
  newFileInFolder({
    abs: activeFolderAbs || currentRepoPath,
    path: activeFolderRel || '',
  });
});
on('newFolderBtn', 'click', () => {
  if (!currentRepoPath) {
    showToast('Open a folder first to create folders', 'info');
    return;
  }
  newFolderInFolder({
    abs: activeFolderAbs || currentRepoPath,
    path: activeFolderRel || '',
  });
});

on('fileSearchBtn', 'click', () => showSearch('files'));
on('lineSearchBtn', 'click', () => showSearch('lines'));
on('zoomInBtn', 'click', zoomIn);
on('zoomOutBtn', 'click', zoomOut);
on('zoomFitBtn', 'click', zoomFit);
on('zoomLabel', 'click', zoomReset);

on('git-init-btn', 'click', gitInit);
on('git-clone-btn', 'click', gitClone);
on('git-commit-btn', 'click', () => gitCommitAll()); // defined later, in 44-git-gpg.js
on('git-push-btn', 'click', gitPush);
on('git-pull-btn', 'click', gitPull);
on('git-fetch-btn', 'click', gitFetch);
on('git-remote-btn', 'click', setRemote);
on('git-branch-display', 'click', switchBranch);
on('git-token-btn', 'click', setGitToken);
on('git-gpg-btn', 'click', () => showGitGpgDialog()); // 44-git-gpg.js

// Buttons inside the "no file open" overlay.
on('nfb-new', 'click', () => newFile());
on('nfb-open', 'click', () => openFolder());
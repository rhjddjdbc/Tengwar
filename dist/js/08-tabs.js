"use strict";

/* ═══════════════════════════════════════════════════════════════
   TABS
   ═══════════════════════════════════════════════════════════════ */
// Every tab belongs to the vault that was open when it was created (`vault`),
// so switching vaults can put away one vault's tabs and bring back the other's.
// The welcome tab belongs to no vault and is never crash-recovered.
function createTab({ name, path = null, entry = null, content = '', welcome = false }) {
  const id = 'tab-' + (++tabCounter);
  tabs.set(id, {
    id, name, path, entry, content: normalizeEol(content || ''), modified: false, cursor: 0,
    vault: welcome ? null : (currentRepoPath || null), welcome,
  });
  return id;
}

/* ── Empty-state overlay ─────────────────────────────────────── */

function updateNoFileBanner() {
  const banner = document.getElementById('no-file-banner');
  if (!banner) return;
  const hasTab = activeTabId !== null && tabs.has(activeTabId);
  banner.hidden = hasTab;
  const wrap = document.getElementById('editor-wrap');
  const blk = document.getElementById('block-editor');
  if (wrap) wrap.style.visibility = hasTab ? '' : 'hidden';
  if (blk && !blockModeEnabled) blk.style.display = 'none';
}

function renderTabsBar() {
  tabsBar.innerHTML = '';
  for (const [id, tab] of tabs) {
    const el = document.createElement('button');
    el.className = 'tab' + (id === activeTabId ? ' active' : '') + (tab.modified ? ' modified' : '');
    el.dataset.id = id;
    el.innerHTML = `<span class="tab-name">${escapeHtml(tab.name)}</span><span class="tab-close" data-close="${id}">${ICON_X}</span>`;
    el.addEventListener('click', (e) => {
      if (e.target.closest('[data-close]')) { e.stopPropagation(); closeTab(id); }
      else switchToTab(id);
    });
    tabsBar.appendChild(el);
  }
  saveSession();
  updateNoFileBanner();
}

function updateTabUI(id) {
  const tab = tabs.get(id); if (!tab) return;
  const el = tabsBar.querySelector(`.tab[data-id="${id}"]`); if (!el) return;
  el.classList.toggle('active', id === activeTabId);
  el.classList.toggle('modified', tab.modified);
  const nameEl = el.querySelector('.tab-name');
  if (nameEl) nameEl.textContent = tab.name;
}

function refreshActiveTab() {
  if (!tabsBar) return;
  tabsBar.querySelectorAll('.tab').forEach(el => {
    el.classList.toggle('active', el.dataset.id === activeTabId);
  });
}

function updateActiveTreeItem() {
  fileTree.querySelectorAll('.tree-item.active').forEach(el => el.classList.remove('active'));
  if (!activeTabId) return;
  const tab = tabs.get(activeTabId);
  if (!tab || !tab.path) return;
  const el = fileTree.querySelector(`.tree-item[data-path="${CSS.escape(tab.path)}"]`);
  if (el) el.classList.add('active');
}

async function switchToTab(id) {
  const r = await switchToTabNow(id);
  await runAfterHooks('switchToTab', r, [id]);
  return r;
}

/** Re-reads every open file-backed tab from disk, discarding the in-memory
 *  copy. Used after unlocking an encrypted vault, where the cached content is
 *  the "file is encrypted" error rather than the real text. switchToTab does
 *  the re-read when a tab's content is empty, so we just clear it. */
async function reloadOpenTabsFromDisk() {
  const active = activeTabId;
  for (const [, tab] of tabs) {
    if (tab.entry) { tab.content = ''; tab.modified = false; }
  }
  if (active && tabs.has(active)) {
    activeTabId = null; // so switchToTab doesn't early-return or store stale text
    await switchToTab(active);
    renderTabsBar();
  }
}

/** Writes the editor's text and cursor back into the active tab object. */
async function storeActiveTabContent() {
  const cur = activeTabId ? tabs.get(activeTabId) : null;
  if (!cur) return;
  await vimQueue;
  try {
    const snap = vimEnabled ? await invoke('vim_snapshot') : { text: editorTA.value };
    cur.content = snap.text;
  } catch (e) { cur.content = editorTA.value; }
  cur.cursor = editorTA.selectionStart;
}

async function switchToTabNow(id) {
  if (id === activeTabId) {
    updateActiveTreeItem();
    return;
  }
  await storeActiveTabContent();
  activeTabId = id;
  const tab = tabs.get(id);
  if (!tab) { renderTabsBar(); return; }
  let text = tab.content;
  if (!text && tab.entry) {
    try { text = normalizeEol(await tab.entry.getText()); tab.content = text; }
    catch (e) { showToast('Load failed: ' + e, 'error'); text = ''; }
  }
  await vimQueue;
  const snap = await invoke('vim_load_text', { text: text || '' });
  applySnapshot(snap, { scroll: false });
  updateHighlight();
  if (tab.cursor > 0 && tab.cursor <= (text || '').length) {
    editorTA.selectionStart = editorTA.selectionEnd = tab.cursor;
  }
  ensureCaretVisible(editorTA.selectionStart);
  currentFileLabel.textContent = tab.path || tab.name;
  currentFileLabel.classList.remove('saved', 'modified');
  currentFileLabel.classList.add(tab.modified ? 'modified' : 'saved');
  updateActiveTreeItem();
  updateTabUI(id);
  if (typeof resetUndoHistory === 'function') resetUndoHistory(text || '');
  refreshActiveTab();
  render(true);
  if (blockModeEnabled) await enterBlockMode();
  updateStatusbar();
  saveSession();
  updateNoFileBanner();
}

async function closeTab(id) {
  const tab = tabs.get(id);
  if (!tab) return;
  if (tab.modified) {
    const ok = confirm(`"${tab.name}" has unsaved changes. Close anyway?`);
    if (!ok) return;
  }
  const wasActive = (id === activeTabId);
  tabs.delete(id);
  // Closed (changes discarded or saved): nothing to recover any more.
  if (typeof snapshotForRecovery === 'function') snapshotForRecovery();
  if (wasActive) {
    const ids = Array.from(tabs.keys());
    if (ids.length > 0) { activeTabId = null; await switchToTab(ids[ids.length - 1]); }
    else await showNoTab();
  }
  renderTabsBar();
  saveSession();
  updateNoFileBanner();
}

/** Empty editor, no active tab (after the last tab closed or in a vault without tabs). */
async function showNoTab() {
  activeTabId = null;
  await vimQueue;
  await invoke('vim_load_text', { text: '' });
  editorTA.value = '';
  if (typeof resetUndoHistory === 'function') resetUndoHistory('');
  _lastHighlightedText = null;
  updateHighlight();
  lastAppliedCursor = 0;
  currentFileLabel.textContent = '– no file –';
  currentFileLabel.classList.remove('saved', 'modified');
  updateActiveTreeItem();
  render(true);
  if (blockModeEnabled) await enterBlockMode();
  updateStatusbar();
  updateNoFileBanner();
}

function markTabModified() {
  if (!activeTabId) return;
  const tab = tabs.get(activeTabId);
  if (!tab || tab.modified) return;
  tab.modified = true;
  updateTabUI(activeTabId);
  currentFileLabel.classList.add('modified');
  currentFileLabel.classList.remove('saved');
}

/* ═══════════════════════════════════════════════════════════════
   SESSION RESTORE
   ═══════════════════════════════════════════════════════════════ */
function saveSession() {
  if (vaultSwitching) return;   // the tab list is in flux; enterVault() saves at the end
  try {
    const openTabs = Array.from(tabs.values())
      .filter(t => t.path && t.vault === (currentRepoPath || null))
      .map(t => ({ path: t.path, name: t.name }));
    const active = activeTabId ? tabs.get(activeTabId) : null;
    const session = {
      folder: currentRepoPath,
      openTabs,
      activePath: active && active.path ? active.path : null,
      zoom: previewZoom,
    };
    localStorage.setItem('tengwar-session', JSON.stringify(session));
    if (currentRepoPath) saveVaultTabs(currentRepoPath, session.openTabs.map(t => t.path), session.activePath);
  } catch (e) { /* ignore */ }
}

function loadSession() {
  try { return JSON.parse(localStorage.getItem('tengwar-session') || '{}'); }
  catch (e) { return {}; }
}

/* ═══════════════════════════════════════════════════════════════
   TABS PER VAULT
   Switching vaults puts the old vault's tabs away — in memory, with
   unsaved changes, cursor and all — and brings back the new vault's
   tabs: the ones put away earlier in this session, or else the files
   that were open there last time (`tengwar-vault-tabs`). The welcome
   tab and other untouched tabs without a vault are closed; a draft
   with changes moves along into the new vault.
   ═══════════════════════════════════════════════════════════════ */
const VAULT_TABS_KEY = 'tengwar-vault-tabs';
const vaultStash = new Map();   // vault path → { tabs: [tab objects], active: tab id }
let vaultSwitching = false;

function loadVaultTabsAll() {
  try {
    const all = JSON.parse(localStorage.getItem(VAULT_TABS_KEY) || '{}');
    return all && typeof all === 'object' && !Array.isArray(all) ? all : {};
  } catch (e) { return {}; }
}

function saveVaultTabs(vault, paths, active) {
  try {
    const all = loadVaultTabsAll();
    all[vault] = { tabs: paths, active: active || null, at: Date.now() };
    const keep = Object.entries(all).sort((a, b) => (b[1].at || 0) - (a[1].at || 0)).slice(0, 30);
    localStorage.setItem(VAULT_TABS_KEY, JSON.stringify(Object.fromEntries(keep)));
  } catch (e) { /* ignore */ }
}

/** Files that were open in `vault` last time (falls back to the old single-vault session). */
function savedVaultTabs(vault) {
  const v = loadVaultTabsAll()[vault];
  if (v && Array.isArray(v.tabs)) return { tabs: v.tabs, active: v.active || null };
  const s = loadSession();
  if (s.folder === vault && Array.isArray(s.openTabs)) {
    return { tabs: s.openTabs.map(t => t.path).filter(Boolean), active: s.activePath || null };
  }
  return { tabs: [], active: null };
}

/** Before loading another vault: put the current tabs away. */
async function leaveVault(next) {
  vaultSwitching = true;
  await storeActiveTabContent();
  const prev = currentRepoPath || null;
  if (prev) {
    const own = [...tabs.values()].filter(t => t.vault === prev && t.path);
    const active = activeTabId ? tabs.get(activeTabId) : null;
    saveVaultTabs(prev, own.map(t => t.path), active && active.vault === prev ? active.path : null);
  }
  for (const t of [...tabs.values()]) {
    if (t.vault && t.vault !== next) {
      const stash = vaultStash.get(t.vault) || { tabs: [], active: null };
      stash.tabs.push(t);
      if (t.id === activeTabId) stash.active = t.id;
      vaultStash.set(t.vault, stash);
      tabs.delete(t.id);
    } else if (!t.vault && !t.modified) {
      tabs.delete(t.id);           // welcome tab, empty drafts
    }
  }
  activeTabId = null;
}

/** After the new vault's files are listed: bring its tabs back. */
async function enterVault(dir) {
  try {
    let activeId = null;
    for (const t of tabs.values()) if (!t.vault) t.vault = dir;   // drafts with changes move along
    const stash = vaultStash.get(dir);
    if (stash) {
      vaultStash.delete(dir);
      for (const t of stash.tabs) tabs.set(t.id, t);
      if (stash.active && tabs.has(stash.active)) activeId = stash.active;
    } else {
      const saved = savedVaultTabs(dir);
      for (const p of saved.tabs) {
        if ([...tabs.values()].some(t => t.path === p)) continue;
        const entry = allFiles.find(f => f.path === p);
        if (!entry) continue;
        try {
          const text = await entry.getText();
          const id = createTab({ name: entry.name, path: entry.path, entry, content: text });
          if (p === saved.active) activeId = id;
        } catch (_) { /* file unreadable: skip it */ }
      }
    }
    vaultSwitching = false;
    renderTabsBar();
    const ids = [...tabs.keys()];
    if (ids.length) await switchToTab(activeId || ids[ids.length - 1]);
    else await showNoTab();
  } finally {
    vaultSwitching = false;
    saveSession();
  }
}

/* ═══════════════════════════════════════════════════════════════
   AUTO-SAVE
   ═══════════════════════════════════════════════════════════════ */
function scheduleAutoSave() {
  if (!autoSaveEnabled || !activeTabId) return;
  clearTimeout(autoSaveTimer);
  autoSaveTimer = setTimeout(performAutoSave, 2000);
}

async function performAutoSave() {
  if (!activeTabId) return;
  const tab = tabs.get(activeTabId);
  if (!tab || !tab.modified || !tab.entry) return;
  try {
    statusAutosave.classList.add('saving');
    await vimQueue;
    const snap = vimEnabled ? await invoke('vim_snapshot') : { text: editorTA.value };
    await tab.entry.saveText(snap.text);
    if (vimEnabled) { try { await invoke('vim_mark_saved'); } catch (_) {} }
    tab.content = snap.text;
    tab.modified = false;
    updateTabUI(activeTabId);
    currentFileLabel.classList.add('saved');
    currentFileLabel.classList.remove('modified');
    // Saved: drop the crash-recovery copy (it came back on the next start before).
    if (typeof snapshotForRecovery === 'function') snapshotForRecovery();
  } catch (e) { console.error('[auto-save] failed', e); }
  finally { statusAutosave.classList.remove('saving'); }
}
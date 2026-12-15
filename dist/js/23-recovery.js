"use strict";

/* ═══════════════════════════════════════════════════════════════
   CRASH RECOVERY

   Every 5 s (and right after a save or a closed tab) the text of every
   tab with unsaved changes is copied to localStorage, together with
   its vault. The copies are kept in sync with the tabs: a tab that is
   saved — by Ctrl+S, auto-save or Save As — or closed (its changes
   discarded) loses its copy at once. The welcome tab is never copied.

   What is left at the next start is what was really lost. It is
   offered per vault — when that vault is open — and only if the text
   differs from the file on disk. "Restore" reopens the files with the
   recovered text as unsaved changes, so Ctrl+S writes them back to
   the same files.
   ═══════════════════════════════════════════════════════════════ */
const RECOVERY_KEY = 'tengwar-recovery';
const RECOVERY_MAX_AGE = 7 * 24 * 60 * 60 * 1000;
const RECOVERY_MAX_ENTRIES = 30;

const recoveryOwn = new Set();       // keys written by this session
let recoveryPending = new Map();     // key → entry, left over from the last run
let recoveryShown = [];              // [key, entry] pairs in the banner
let recoveryCheckedFor;              // vault the banner was last offered for

function readRecoveryStore() {
  try {
    const s = JSON.parse(localStorage.getItem(RECOVERY_KEY) || '{}');
    return s && typeof s === 'object' && !Array.isArray(s) ? s : {};
  } catch (e) { return {}; }
}

function writeRecoveryStore(store) {
  try {
    const now = Date.now();
    const keep = Object.entries(store)
      .filter(([, v]) => v && typeof v.content === 'string' && v.timestamp && now - v.timestamp < RECOVERY_MAX_AGE)
      .sort((a, b) => b[1].timestamp - a[1].timestamp)
      .slice(0, RECOVERY_MAX_ENTRIES);
    localStorage.setItem(RECOVERY_KEY, JSON.stringify(Object.fromEntries(keep)));
  } catch (e) { /* storage full or unavailable: recovery is best effort */ }
}

/** Vault + file, or vault + a session-unique id for a file that was never saved. */
function recoveryKeyFor(tab) {
  if (!tab.path && !tab.recoveryId) tab.recoveryId = 'untitled-' + Date.now().toString(36) + '-' + tab.id;
  return (tab.vault || '') + '|' + (tab.path || tab.recoveryId);
}

/** Every tab of this session, including those of vaults that are put away. */
function recoveryTabs() {
  const out = [...tabs.values()];
  if (typeof vaultStash !== 'undefined') for (const s of vaultStash.values()) out.push(...s.tabs);
  return out;
}

function snapshotForRecovery() {
  try {
    const store = readRecoveryStore();
    const live = new Set();
    for (const t of recoveryTabs()) {
      if (t.welcome || !t.modified) continue;
      const content = t.id === activeTabId ? editorTA.value : t.content;
      if (typeof content !== 'string') continue;
      const key = recoveryKeyFor(t);
      live.add(key);
      recoveryOwn.add(key);
      if (!store[key] || store[key].content !== content) {
        store[key] = { vault: t.vault || null, path: t.path || null, name: t.name, content, timestamp: Date.now() };
      } else {
        store[key].timestamp = Date.now();
      }
    }
    // Saved, closed or no longer changed: this session's copy goes.
    for (const key of [...recoveryOwn]) {
      if (live.has(key)) continue;
      delete store[key];
      recoveryOwn.delete(key);
      recoveryPending.delete(key);
    }
    writeRecoveryStore(store);
  } catch (e) { /* best effort */ }
}

/** Kept for callers from before: drop the copy of `path` in the open vault. */
function clearRecoveryFor(path) {
  dropRecovery([(currentRepoPath || '') + '|' + path]);
}

function dropRecovery(keys) {
  const store = readRecoveryStore();
  for (const k of keys) { delete store[k]; recoveryPending.delete(k); }
  writeRecoveryStore(store);
}

setInterval(snapshotForRecovery, 5000);
window.addEventListener('beforeunload', snapshotForRecovery);

// What the last run left behind — read before this session writes anything.
(function loadPendingRecovery() {
  const now = Date.now();
  for (const [k, v] of Object.entries(readRecoveryStore())) {
    if (v && typeof v.content === 'string' && v.timestamp && now - v.timestamp < RECOVERY_MAX_AGE) recoveryPending.set(k, v);
  }
})();

/* ── Banner ──────────────────────────────────────────────────── */
const recoveryBanner = document.getElementById('recovery-banner');
const rbText = document.getElementById('rb-text');
let recoveryHideTimer = null;

function showRecoveryBanner(list) {
  recoveryShown = list;
  const names = list.map(([, e]) => e.name || (e.path || '').split('/').pop() || 'untitled.md');
  rbText.textContent = list.length === 1
    ? `Unsaved changes from last time in "${names[0]}"`
    : `Unsaved changes from last time in ${list.length} files: ` +
      names.slice(0, 3).join(', ') + (list.length > 3 ? ', …' : '');
  recoveryBanner.classList.add('show');
  clearTimeout(recoveryHideTimer);
  recoveryHideTimer = setTimeout(() => recoveryBanner.classList.remove('show'), 60000);
}

function hideRecoveryBanner() {
  recoveryBanner.classList.remove('show');
  recoveryShown = [];
}

/**
 * Offers what the last run left for the open vault (and drafts that belong to
 * no vault). Called at startup and after every vault switch — not when the
 * same folder is only reloaded.
 */
async function checkRecovery() {
  const vault = currentRepoPath || null;
  if (recoveryCheckedFor === vault) return;
  recoveryCheckedFor = vault;
  const list = [], obsolete = [];
  for (const [key, e] of recoveryPending) {
    if (recoveryOwn.has(key)) continue;                     // being edited right now
    if (e.vault && e.vault !== vault) continue;             // other vault: offered there
    if (e.path && vault) {
      const f = allFiles.find(x => x.path === e.path);
      if (f) {
        try { if ((await f.getText()) === e.content) { obsolete.push(key); continue; } } catch (_) {}
      }
    }
    list.push([key, e]);
  }
  if (obsolete.length) dropRecovery(obsolete);              // the file already has this text
  if (list.length) showRecoveryBanner(list);
  else hideRecoveryBanner();
}
afterHook('loadFolder', () => checkRecovery());

async function restoreRecovered(list) {
  await storeActiveTabContent();
  let last = null, n = 0, skipped = 0;
  for (const [key, e] of list) {
    let tab = e.path ? [...tabs.values()].find(t => t.path === e.path && (t.vault || null) === (e.vault || null)) : null;
    if (tab && tab.modified) { skipped++; continue; }       // newer changes in this session win
    if (!tab) {
      const entry = e.path ? allFiles.find(f => f.path === e.path) : null;
      const id = createTab({ name: entry ? entry.name : (e.name || 'untitled.md'), path: entry ? entry.path : null, entry, content: e.content });
      tab = tabs.get(id);
    } else {
      tab.content = e.content;
    }
    tab.modified = true;
    last = tab.id;
    n++;
  }
  dropRecovery(list.map(([k]) => k));
  renderTabsBar();
  if (last) {
    activeTabId = null;              // reload the editor even if `last` was active
    await switchToTab(last);
  }
  for (const t of tabs.values()) updateTabUI(t.id);
  snapshotForRecovery();
  showToast(n ? `Restored ${n} file${n === 1 ? '' : 's'} — Ctrl+S saves` + (skipped ? ` (${skipped} skipped: edited now)` : '')
              : 'Nothing restored — those files are being edited', n ? 'info' : 'error');
}

document.getElementById('rb-close').addEventListener('click', () => recoveryBanner.classList.remove('show'));
document.getElementById('rb-dismiss').addEventListener('click', () => {
  dropRecovery(recoveryShown.map(([k]) => k));
  hideRecoveryBanner();
  showToast('Recovery data discarded', 'info');
});
document.getElementById('rb-view').addEventListener('click', async () => {
  const list = recoveryShown;
  hideRecoveryBanner();
  if (list.length) await restoreRecovered(list);
});

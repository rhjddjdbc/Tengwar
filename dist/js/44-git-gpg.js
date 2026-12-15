"use strict";

/* ═══════════════════════════════════════════════════════════════
   GIT & GPG — identity, commit signing, vault encryption
   ═══════════════════════════════════════════════════════════════ */

/** Runs `fn(passphrase)`; if GPG reports a missing or wrong passphrase, asks
 *  for one (password field) and retries once per attempt. Returns fn's value,
 *  or null if the user cancels the prompt. */
async function withGpgPassphrase(fn) {
  let passphrase = null;
  let tries = 0;
  for (;;) {
    try {
      return await fn(passphrase);
    } catch (e) {
      const msg = String(e);
      const needs = msg.startsWith('gpg:need-passphrase') || msg.startsWith('gpg:bad-passphrase');
      if (!needs || tries >= 3) throw e;
      tries++;
      const label = msg.startsWith('gpg:bad-passphrase')
        ? 'Wrong passphrase — try again:'
        : 'Passphrase of your GPG key:';
      passphrase = await new Promise((resolve) =>
        showInputModal('GPG passphrase', label, '', resolve, true));
      if (passphrase === null) return null; // cancelled
    }
  }
}

/** Strips the "gpg:kind:" / "git:kind:" prefix the backend uses for routing,
 *  leaving a human message for a toast. */
function cleanGitError(e) {
  return String(e).replace(/^(gpg|git|encrypted):[a-z-]*:\s*/i, '').replace(/^(gpg|encrypted):\s*/i, '');
}

/* ── the commit button now signs when the vault asks it to ─────────── */
async function gitCommitAll() {
  if (!currentRepoPath) return;
  const msg = document.getElementById('git-commit-msg').value.trim();
  if (!msg) { showToast('Commit message required', 'error'); return; }
  try {
    await invoke('git_stage_all', { path: currentRepoPath });
    const res = await withGpgPassphrase((passphrase) =>
      invoke('git_commit_signed', { path: currentRepoPath, message: msg, passphrase }));
    if (res === null) { showToast('Commit cancelled', 'info'); return; }
    showToast(res.signed ? `Committed and signed: ${res.short}` : `Committed: ${res.short}`);
    document.getElementById('git-commit-msg').value = '';
    await refreshGitStatus();
  } catch (e) {
    showToast(cleanGitError(e), 'error');
  }
}

/* ── the Git & GPG dialog ──────────────────────────────────────────── */
const GG = { overlay: null, body: null };

function gitGpgEl() {
  if (GG.overlay) return;
  const o = document.createElement('div');
  o.id = 'gg-overlay';
  o.className = 'modal-overlay';
  o.innerHTML = `<div class="modal-content gg-modal" id="gg-content"></div>`;
  document.body.appendChild(o);
  o.addEventListener('mousedown', (e) => { if (e.target === o) closeGitGpg(); });
  GG.overlay = o;
  GG.body = o.querySelector('#gg-content');
}

function closeGitGpg() { if (GG.overlay) GG.overlay.classList.remove('show'); }

// Esc closes the dialog — but not when it closed the passphrase prompt on
// top of it (that handler marks the event with preventDefault).
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || e.defaultPrevented) return;
  if (!GG.overlay || !GG.overlay.classList.contains('show')) return;
  const prompt = document.getElementById('modal-overlay');
  if (prompt && prompt.classList.contains('show')) return;
  e.preventDefault();
  closeGitGpg();
});

async function showGitGpgDialog() {
  if (!currentRepoPath) { showToast('Open a folder first', 'error'); return; }
  gitGpgEl();
  GG.overlay.classList.add('show');
  await renderGitGpg();
}

async function renderGitGpg() {
  GG.body.innerHTML = `<h3>Git &amp; GPG</h3><p style="color:var(--fg-2);font-size:12px;">Loading…</p>`;
  let id, crypt, keys;
  try {
    [id, crypt, keys] = await Promise.all([
      invoke('git_identity', { path: currentRepoPath }),
      invoke('git_crypt_state', { path: currentRepoPath }).catch(() => null),
      invoke('gpg_secret_keys', { path: currentRepoPath }).catch(() => []),
    ]);
  } catch (e) {
    GG.body.innerHTML = `<h3>Git &amp; GPG</h3><p class="gg-err">${escapeHtml(cleanGitError(e))}</p>
      <div class="modal-actions"><button class="btn-cancel" id="gg-close">Close</button></div>`;
    document.getElementById('gg-close').onclick = closeGitGpg;
    return;
  }

  const keyOpt = (k, sel) =>
    `<option value="${escapeHtml(k.fingerprint)}"${sel ? ' selected' : ''}>${escapeHtml((k.uids[0] || k.fingerprint) + '  ·  ' + k.fingerprint.slice(-8))}</option>`;
  const signKeys = keys.filter((k) => k.can_sign && k.usable);
  const encKeys = keys.filter((k) => k.can_encrypt && k.usable);

  // ── identity ──
  const scopeNote = id.scope && id.scope !== 'vault'
    ? `<span class="gg-badge" title="From the ${id.scope} git config">${id.scope}</span>` : '';
  let html = `<h3>Git &amp; GPG</h3>
    <div class="gg-sec">
      <div class="gg-sec-h">Identity ${scopeNote}</div>
      <label class="gg-l">Name</label>
      <input id="gg-name" value="${escapeHtml(id.name || '')}" placeholder="Your name">
      <label class="gg-l">Email</label>
      <input id="gg-email" value="${escapeHtml(id.email || '')}" placeholder="you@example.org">
      <div class="gg-row"><button class="btn-primary gg-sm" id="gg-save-id">Save identity</button></div>
    </div>`;

  // ── signing ──
  html += `<div class="gg-sec">
      <div class="gg-sec-h">Commit signing</div>
      <label class="gg-switch"><input type="checkbox" id="gg-sign"${id.sign ? ' checked' : ''}> Sign commits with GPG</label>`;
  if (signKeys.length) {
    html += `<label class="gg-l">Key</label>
      <select id="gg-sign-key">${signKeys.map((k) => keyOpt(k, id.signing_key && (k.fingerprint === id.signing_key || k.fingerprint.endsWith(id.signing_key)))).join('')}</select>`;
  } else {
    html += `<p class="gg-hint">No secret GPG key that can sign was found. Create one with <code>gpg --full-generate-key</code>.</p>`;
  }
  if (id.format && id.format !== 'openpgp') {
    html += `<p class="gg-hint gg-warn">gpg.format is “${escapeHtml(id.format)}”. Tengwar signs with OpenPGP only; saving sets it to openpgp.</p>`;
  }
  html += `<div class="gg-row"><button class="btn-primary gg-sm" id="gg-save-sign">Save signing</button></div></div>`;

  // ── encryption ──
  html += `<div class="gg-sec"><div class="gg-sec-h">Vault encryption <span class="gg-badge" title="Compatible with git-crypt">git-crypt</span></div>`;
  if (!crypt || !crypt.repo) {
    html += `<p class="gg-hint">Not a git repository.</p>`;
  } else if (!crypt.enabled) {
    html += `<p class="gg-hint">Not set up. Files stay plain text in your folder and are encrypted in every commit.</p>`;
    if (encKeys.length) {
      html += `<label class="gg-l">Who can decrypt (GPG keys)</label>
        <div class="gg-checks">${encKeys.map((k, i) =>
          `<label class="gg-check"><input type="checkbox" class="gg-rcpt" value="${escapeHtml(k.fingerprint)}"${i === 0 ? ' checked' : ''}> ${escapeHtml((k.uids[0] || k.fingerprint))}</label>`).join('')}</div>
        <label class="gg-l">What to encrypt</label>
        <label class="gg-switch"><input type="radio" name="gg-scope" value="all" checked> The whole vault</label>
        <label class="gg-switch"><input type="radio" name="gg-scope" value="md"> Markdown files only (.md)</label>
        <p class="gg-hint gg-warn">Commits made before stay unencrypted — encryption starts with the next commit.</p>
        <div class="gg-row"><button class="btn-primary gg-sm" id="gg-enable">Turn on encryption</button></div>`;
    } else {
      html += `<p class="gg-hint">No secret GPG key that can encrypt was found.</p>`;
    }
  } else {
    const state = crypt.unlocked
      ? `<span class="gg-ok">unlocked</span>`
      : `<span class="gg-locked">locked</span>`;
    html += `<p class="gg-hint">Status: ${state} · ${crypt.encrypted_files} encrypted file(s)${crypt.locked_files ? `, ${crypt.locked_files} locked right now` : ''}.</p>`;
    if (crypt.users.length) {
      html += `<label class="gg-l">Access</label><div class="gg-users">${crypt.users.map((u) =>
        `<div class="gg-user"><span>${escapeHtml(u.uid || u.fingerprint)}</span><span class="gg-fpr">${escapeHtml(u.fingerprint.slice(-8))}${u.mine ? ' · you' : ''}</span></div>`).join('')}</div>`;
    }
    if (crypt.unlocked) {
      html += `<div class="gg-row"><button class="btn-primary gg-sm" id="gg-lock">Lock</button></div>`;
      const addable = encKeys.filter((k) => !crypt.users.some((u) => u.fingerprint === k.fingerprint));
      if (addable.length) {
        html += `<label class="gg-l">Give another key access</label>
          <select id="gg-add-key">${addable.map((k) => keyOpt(k)).join('')}</select>
          <div class="gg-row"><button class="btn-cancel gg-sm" id="gg-add">Add key</button></div>`;
      }
    } else {
      html += `<div class="gg-row"><button class="btn-primary gg-sm" id="gg-unlock">Unlock</button></div>`;
    }
    if (!crypt.cli) {
      html += `<p class="gg-hint"><code>git-crypt</code> is not installed. Tengwar encrypts and decrypts by itself; the git command line needs git-crypt for this vault.</p>`;
    }
  }
  html += `</div>
    <div class="modal-actions"><button class="btn-cancel" id="gg-close">Close</button></div>`;
  GG.body.innerHTML = html;

  // ── wiring ──
  // A handler throws SKIP when it already reported its own outcome (e.g. the
  // user cancelled) and act() should neither re-render-as-success nor toast.
  const SKIP = Symbol('skip');
  const act = async (fn) => {
    try { await fn(); } catch (e) { if (e !== SKIP) showToast(cleanGitError(e), 'error'); return; }
    try { await renderGitGpg(); await refreshGitStatus(); } catch (_) {}
  };
  document.getElementById('gg-close').onclick = closeGitGpg;
  document.getElementById('gg-save-id').onclick = () => act(async () => {
    await invoke('git_set_identity', {
      path: currentRepoPath,
      name: document.getElementById('gg-name').value,
      email: document.getElementById('gg-email').value,
    });
    showToast('Identity saved');
  });
  document.getElementById('gg-save-sign').onclick = () => act(async () => {
    const sel = document.getElementById('gg-sign-key');
    await invoke('git_set_signing', {
      path: currentRepoPath,
      sign: document.getElementById('gg-sign').checked,
      key: sel ? sel.value : null,
    });
    showToast('Signing saved');
  });
  const enableBtn = document.getElementById('gg-enable');
  if (enableBtn) enableBtn.onclick = () => act(async () => {
    const recipients = [...document.querySelectorAll('.gg-rcpt:checked')].map((c) => c.value);
    if (!recipients.length) { showToast('Choose at least one key', 'error'); throw SKIP; }
    const whole = document.querySelector('input[name="gg-scope"]:checked').value === 'all';
    await invoke('git_crypt_enable', { path: currentRepoPath, recipients, wholeVault: whole });
    showToast('Encryption is on — commit to record it');
  });
  const unlockBtn = document.getElementById('gg-unlock');
  if (unlockBtn) unlockBtn.onclick = () => act(async () => {
    const n = await withGpgPassphrase((passphrase) =>
      invoke('git_crypt_unlock', { path: currentRepoPath, passphrase }));
    if (n === null) { showToast('Cancelled', 'info'); throw SKIP; }
    showToast(`Unlocked — ${n} file(s) decrypted`);
    if (typeof reloadOpenTabsFromDisk === 'function') await reloadOpenTabsFromDisk();
  });
  const lockBtn = document.getElementById('gg-lock');
  if (lockBtn) lockBtn.onclick = () => act(async () => {
    const n = await invoke('git_crypt_lock', { path: currentRepoPath });
    showToast(`Locked — ${n} file(s) encrypted`);
  });
  const addBtn = document.getElementById('gg-add');
  if (addBtn) addBtn.onclick = () => act(async () => {
    const fingerprint = document.getElementById('gg-add-key').value;
    await invoke('git_crypt_add_user', { path: currentRepoPath, fingerprint });
    showToast('Key added — commit to record it');
  });
}

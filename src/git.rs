use crate::gitcrypt::{self, Filter};
use crate::gpg::Gpg;
use git2::{build::RepoBuilder, ConfigLevel, Cred, FetchOptions, PushOptions, RemoteCallbacks, Repository, Signature};
use serde::Serialize;
use std::path::Path;

#[derive(Serialize)]
pub struct GitFileStatus { pub path: String, pub status: String }

#[derive(Serialize)]
pub struct GitStatusResult { pub branch: String, pub files: Vec<GitFileStatus>, pub changed: usize }

#[derive(Serialize)]
pub struct RemoteInfo { pub name: String, pub url: String }

pub fn open(path: &str) -> Result<Repository, String> {
    // Try exact folder first — if it's a repo, use it
    match Repository::open(path) {
        Ok(repo) => return Ok(repo),
        Err(_) => {}
    }
    // Fall back to walking up the tree — handles subfolders of a repo
    Repository::discover(path)
        .map_err(|e| format!("No git repository found at or above {}: {}", path, e))
}

/// Who commits: `user.name` / `user.email` from the merged git config.
fn identity(repo: &Repository) -> Result<Signature<'static>, String> {
    repo.signature().map_err(|_| {
        "git:identity: Tell git who you are first — set your name and email in Git & GPG settings".to_string()
    })
}

fn scope_name(level: ConfigLevel) -> &'static str {
    match level {
        ConfigLevel::Global | ConfigLevel::XDG => "global",
        ConfigLevel::System | ConfigLevel::ProgramData => "system",
        _ => "vault",
    }
}

/// Identity and signing settings, with where each value comes from.
#[derive(Serialize)]
pub struct GitIdentity {
    pub name: Option<String>,
    pub email: Option<String>,
    /// "vault", "global" or "system" — where name/email are set.
    pub scope: Option<String>,
    pub sign: bool,
    pub signing_key: Option<String>,
    pub format: String,
}

#[tauri::command]
pub fn git_identity(path: String) -> Result<GitIdentity, String> {
    let repo = open(&path)?;
    let cfg = repo.config().map_err(|e| format!("Config: {e}"))?;
    let entry = |k: &str| {
        cfg.get_entry(k)
            .ok()
            .and_then(|e| e.value().map(|v| (v.to_string(), scope_name(e.level()))))
    };
    let name = entry("user.name");
    let email = entry("user.email");
    Ok(GitIdentity {
        scope: name.as_ref().or(email.as_ref()).map(|(_, s)| s.to_string()),
        name: name.map(|(v, _)| v),
        email: email.map(|(v, _)| v),
        sign: cfg.get_bool("commit.gpgsign").unwrap_or(false),
        signing_key: entry("user.signingkey").map(|(v, _)| v).filter(|v| !v.trim().is_empty()),
        format: cfg.get_string("gpg.format").unwrap_or_else(|_| "openpgp".into()),
    })
}

fn check_ident(what: &str, v: &str) -> Result<String, String> {
    let v = v.trim();
    if v.is_empty() {
        return Err(format!("{what} is empty"));
    }
    if v.contains(['<', '>', '\n', '\r', '\0']) {
        return Err(format!("{what} must not contain < > or line breaks"));
    }
    Ok(v.to_string())
}

/// Writes `user.name` / `user.email` to this vault's own config.
#[tauri::command]
pub fn git_set_identity(path: String, name: String, email: String) -> Result<(), String> {
    let repo = open(&path)?;
    let name = check_ident("Name", &name)?;
    let email = check_ident("Email", &email)?;
    let mut cfg = repo
        .config()
        .and_then(|c| c.open_level(ConfigLevel::Local))
        .map_err(|e| format!("Config: {e}"))?;
    cfg.set_str("user.name", &name).map_err(|e| format!("user.name: {e}"))?;
    cfg.set_str("user.email", &email).map_err(|e| format!("user.email: {e}"))?;
    Ok(())
}

/// Sets `commit.gpgsign` and, when a key is given, `user.signingkey` for this
/// vault. gpg.format is forced to openpgp so Tengwar can sign.
#[tauri::command]
pub fn git_set_signing(path: String, sign: bool, key: Option<String>) -> Result<(), String> {
    let repo = open(&path)?;
    let mut cfg = repo
        .config()
        .and_then(|c| c.open_level(ConfigLevel::Local))
        .map_err(|e| format!("Config: {e}"))?;
    cfg.set_bool("commit.gpgsign", sign).map_err(|e| format!("commit.gpgsign: {e}"))?;
    if let Some(k) = key {
        let k = k.trim();
        if k.is_empty() {
            let _ = cfg.remove("user.signingkey");
        } else {
            cfg.set_str("user.signingkey", k).map_err(|e| format!("user.signingkey: {e}"))?;
            cfg.set_str("gpg.format", "openpgp").map_err(|e| format!("gpg.format: {e}"))?;
        }
    }
    Ok(())
}

/// The user's secret GPG keys, for the signing-key chooser.
#[tauri::command]
pub fn gpg_secret_keys(path: Option<String>) -> Result<Vec<crate::gpg::GpgKey>, String> {
    let repo = path.as_deref().and_then(|p| open(p).ok());
    let gpg = Gpg::for_repo(repo.as_ref());
    gpg.list_keys(true).map_err(|e| e.message())
}

#[tauri::command]
pub fn git_init(path: String) -> Result<(), String> {
    let p = Path::new(&path);
    if p.join(".git").exists() { return Ok(()); }
    Repository::init_opts(p, git2::RepositoryInitOptions::new().initial_head("main"))
        .map_err(|e| format!("Init: {e}"))?;
    Ok(())
}

#[tauri::command]
pub fn git_current_branch(path: String) -> Result<String, String> {
    let repo = open(&path)?;
    let branch = repo
        .head()
        .ok()
        .and_then(|h| h.shorthand().map(String::from))
        .unwrap_or_else(|| "no repo".to_string());
    Ok(branch)
}

#[tauri::command]
pub fn git_status(path: String) -> Result<GitStatusResult, String> {
    let repo = open(&path)?;
    let branch = repo.head().ok()
        .and_then(|h| h.shorthand().map(String::from))
        .unwrap_or_else(|| "detached".into());

    let mut opts = git2::StatusOptions::new();
    opts.include_untracked(true).recurse_untracked_dirs(true).include_ignored(false);
    let statuses = repo.statuses(Some(&mut opts)).map_err(|e| format!("Status: {e}"))?;

    let mut files = Vec::new();
    for entry in statuses.iter() {
        let p = entry.path().unwrap_or("").to_string();
        let s = entry.status();
        let code = if s.contains(git2::Status::WT_NEW) { "U" }
            else if s.contains(git2::Status::INDEX_NEW) { "A" }
            else if s.contains(git2::Status::WT_DELETED) || s.contains(git2::Status::INDEX_DELETED) { "D" }
            else if s.contains(git2::Status::INDEX_MODIFIED) { "S" }
            else { "M" };
        files.push(GitFileStatus { path: p, status: code.into() });
    }
    let changed = files.len();
    Ok(GitStatusResult { branch, files, changed })
}

#[tauri::command]
pub fn git_stage_all(path: String) -> Result<usize, String> {
    let repo = open(&path)?;

    // Which tracked/new files have a filter? libgit2 never runs external
    // filter drivers, so staging one would silently store the raw working
    // file — for git-crypt that means plaintext. We encrypt git-crypt paths
    // ourselves and refuse any other filter rather than leak its input.
    let mut opts = git2::StatusOptions::new();
    opts.include_untracked(true).recurse_untracked_dirs(true).include_ignored(false);
    let statuses = repo.statuses(Some(&mut opts)).map_err(|e| format!("Status: {e}"))?;
    let changed: Vec<String> = statuses.iter().filter_map(|e| e.path().map(String::from)).collect();

    let mut external: Vec<String> = Vec::new();
    let mut encrypted: Vec<String> = Vec::new();
    for p in &changed {
        match gitcrypt::filter_for(&repo, Path::new(p)) {
            Filter::External(name) => external.push(format!("{p} (filter {name})")),
            Filter::GitCrypt => encrypted.push(p.clone()),
            Filter::None => {}
        }
    }
    if !external.is_empty() {
        return Err(format!(
            "git:external-filter: Tengwar can't run git's filter for: {}. \
             Stage and commit these with the git command line.",
            external.join(", ")
        ));
    }

    let key = gitcrypt::load_key(&repo)?;
    let mut index = repo.index().map_err(|e| format!("Index: {e}"))?;
    index
        .add_all(["*"].iter(), git2::IndexAddOption::DEFAULT, None)
        .map_err(|e| format!("add_all: {e}"))?;

    if let Ok(head) = repo.head() {
        if let Ok(tree) = head.peel_to_tree() {
            let mut to_remove: Vec<String> = Vec::new();
            tree.walk(git2::TreeWalkMode::PreOrder, |root, entry| {
                if let Some(name) = entry.name() {
                    let full = format!("{root}{name}");
                    if !Path::new(&path).join(&full).exists() { to_remove.push(full); }
                }
                git2::TreeWalkResult::Ok
            }).ok();
            for f in to_remove { let _ = index.remove_path(Path::new(&f)); }
        }
    }

    // Replace the plaintext blobs add_all just wrote for encrypted paths with
    // their ciphertext. With the vault locked (no key) this refuses — the
    // leak is stopped before anything is written.
    for p in &encrypted {
        if Path::new(&path).join(p).exists() {
            gitcrypt::stage_encrypted(&repo, &mut index, p, key.as_ref())?;
        }
    }

    index.write().map_err(|e| format!("write: {e}"))?;
    Ok(index.len())
}

/// Refuses to finish a commit that would store an encrypted path as plain
/// text (a locked vault, or a file staged by something other than Tengwar).
fn plaintext_guard(repo: &Repository) -> Result<(), String> {
    let index = repo.index().map_err(|e| format!("Index: {e}"))?;
    let mut leaked: Vec<String> = Vec::new();
    for e in index.iter() {
        if e.mode & 0o170000 != 0o100000 {
            continue;
        }
        let rel = String::from_utf8_lossy(&e.path).to_string();
        if gitcrypt::filter_for(repo, Path::new(&rel)) != Filter::GitCrypt {
            continue;
        }
        let is_cipher = repo
            .find_blob(e.id)
            .map(|b| gitcrypt::is_encrypted(b.content()))
            .unwrap_or(false);
        if !is_cipher {
            leaked.push(rel);
        }
    }
    if leaked.is_empty() {
        Ok(())
    } else {
        Err(format!(
            "git:plaintext: refusing to commit — these encrypted files are staged in plain text: {}. \
             Unlock the vault and stage again in Tengwar.",
            leaked.iter().take(5).cloned().collect::<Vec<_>>().join(", ")
        ))
    }
}

#[tauri::command]
pub fn git_commit(path: String, message: String, name: String, email: String) -> Result<String, String> {
    let repo = open(&path)?;
    plaintext_guard(&repo)?;
    let mut index = repo.index().map_err(|e| format!("Index: {e}"))?;
    let tree_id = index.write_tree().map_err(|e| format!("write_tree: {e}"))?;
    let tree = repo.find_tree(tree_id).map_err(|e| format!("find_tree: {e}"))?;
    let sig = Signature::now(&name, &email).map_err(|e| format!("Signature: {e}"))?;
    let parent = repo.head().ok().and_then(|h| h.peel_to_commit().ok());
    let parents: Vec<&git2::Commit> = parent.iter().collect();
    let oid = repo.commit(Some("HEAD"), &sig, &sig, &message, &tree, &parents)
        .map_err(|e| format!("Commit: {e}"))?;
    Ok(oid.to_string())
}

/// What a commit produced, for the toast the UI shows.
#[derive(Debug, Serialize)]
pub struct CommitOutcome {
    pub oid: String,
    pub short: String,
    pub signed: bool,
    /// The key gpg signed with (fingerprint or key id), when signed.
    pub key: Option<String>,
}

/// Signing settings read from the merged git config.
struct SignConfig {
    enabled: bool,
    /// `user.signingkey`; empty means gpg picks the key for the committer.
    key: String,
    format: String,
}

fn sign_config(repo: &Repository) -> SignConfig {
    let cfg = repo.config().ok();
    let get = |k: &str| cfg.as_ref().and_then(|c| c.get_string(k).ok());
    SignConfig {
        enabled: cfg.as_ref().and_then(|c| c.get_bool("commit.gpgsign").ok()).unwrap_or(false),
        key: get("user.signingkey").unwrap_or_default().trim().to_string(),
        format: get("gpg.format").unwrap_or_else(|| "openpgp".into()),
    }
}

/// Moves the branch HEAD points at (or detached HEAD) to `oid`. `commit_signed`
/// only writes the object; unlike `commit`, it updates no reference.
fn move_head(repo: &Repository, oid: git2::Oid, first_line: &str) -> Result<(), String> {
    let log = format!("commit: {first_line}");
    let head = repo.find_reference("HEAD").map_err(|e| format!("HEAD: {e}"))?;
    if head.kind() == Some(git2::ReferenceType::Symbolic) {
        let target = head
            .symbolic_target()
            .ok_or_else(|| "HEAD has no target".to_string())?
            .to_string();
        repo.reference(&target, oid, true, &log).map_err(|e| format!("update {target}: {e}"))?;
    } else {
        repo.set_head_detached(oid).map_err(|e| format!("set_head: {e}"))?;
    }
    Ok(())
}

/// Commits using the vault's identity (`user.name` / `user.email`), signed
/// with GPG when `commit.gpgsign` is on. Async so the pinentry window doesn't
/// block the UI. `passphrase` is only used on a retry after a loopback prompt.
#[tauri::command(async)]
pub fn git_commit_signed(path: String, message: String, passphrase: Option<String>) -> Result<CommitOutcome, String> {
    let repo = open(&path)?;
    plaintext_guard(&repo)?;
    let sig = crate::git::identity(&repo)?;

    let mut index = repo.index().map_err(|e| format!("Index: {e}"))?;
    let tree_id = index.write_tree().map_err(|e| format!("write_tree: {e}"))?;
    let tree = repo.find_tree(tree_id).map_err(|e| format!("find_tree: {e}"))?;
    let parent = repo.head().ok().and_then(|h| h.peel_to_commit().ok());
    let parents: Vec<&git2::Commit> = parent.iter().collect();
    let first_line = message.lines().next().unwrap_or("").to_string();

    let sc = sign_config(&repo);
    if !sc.enabled {
        let oid = repo
            .commit(Some("HEAD"), &sig, &sig, &message, &tree, &parents)
            .map_err(|e| format!("Commit: {e}"))?;
        return Ok(CommitOutcome { short: oid.to_string()[..7].into(), oid: oid.to_string(), signed: false, key: None });
    }
    if sc.format != "openpgp" {
        return Err(format!(
            "git:format: Tengwar signs with GPG/OpenPGP, but gpg.format is \"{}\". \
             Set it to openpgp, or sign with the git command line.",
            sc.format
        ));
    }

    let buffer = repo
        .commit_create_buffer(&sig, &sig, &message, &tree, &parents)
        .map_err(|e| format!("commit buffer: {e}"))?;
    let content = std::str::from_utf8(&buffer).map_err(|_| "commit content is not UTF-8".to_string())?;

    // The key: user.signingkey, else gpg's own choice for "Name <email>".
    let key = if !sc.key.is_empty() {
        sc.key.clone()
    } else {
        format!("{} <{}>", sig.name().unwrap_or(""), sig.email().unwrap_or(""))
    };

    let gpg = Gpg::for_repo(Some(&repo));
    let signature = gpg.sign_detached(&key, content.as_bytes(), passphrase.as_deref())?;
    let oid = repo
        .commit_signed(content, &signature, Some("gpgsig"))
        .map_err(|e| format!("signed commit: {e}"))?;
    move_head(&repo, oid, &first_line)?;
    Ok(CommitOutcome { short: oid.to_string()[..7].into(), oid: oid.to_string(), signed: true, key: Some(key) })
}

/* ── vault encryption (git-crypt compatible) ───────────────────────── */

#[tauri::command(async)]
pub fn git_crypt_state(path: String) -> Result<crate::gitcrypt::CryptState, String> {
    let repo = open(&path)?;
    let gpg = Gpg::for_repo(Some(&repo));
    gitcrypt::state(&repo, Some(&gpg))
}

#[tauri::command(async)]
pub fn git_crypt_enable(path: String, recipients: Vec<String>, whole_vault: bool) -> Result<(), String> {
    let repo = open(&path)?;
    let gpg = Gpg::for_repo(Some(&repo));
    let scope = if whole_vault { gitcrypt::Scope::All } else { gitcrypt::Scope::Markdown };
    // The user picked these fingerprints explicitly, so don't demand web-of-trust.
    gitcrypt::enable(&repo, &gpg, &recipients, scope, true)
}

#[tauri::command(async)]
pub fn git_crypt_unlock(path: String, passphrase: Option<String>) -> Result<usize, String> {
    let repo = open(&path)?;
    let gpg = Gpg::for_repo(Some(&repo));
    gitcrypt::unlock(&repo, &gpg, passphrase.as_deref())
}

#[tauri::command(async)]
pub fn git_crypt_lock(path: String) -> Result<usize, String> {
    let repo = open(&path)?;
    gitcrypt::lock(&repo)
}

#[tauri::command(async)]
pub fn git_crypt_add_user(path: String, fingerprint: String) -> Result<String, String> {
    let repo = open(&path)?;
    let gpg = Gpg::for_repo(Some(&repo));
    gitcrypt::add_user(&repo, &gpg, &fingerprint, true)
}

/// Whether HEAD is signed, and by whom.
#[tauri::command(async)]
pub fn git_verify_head(path: String) -> Result<crate::gpg::Verification, String> {
    let repo = open(&path)?;
    let head = repo.head().map_err(|e| format!("No commits yet: {e}"))?;
    let commit = head.peel_to_commit().map_err(|e| format!("HEAD: {e}"))?;
    let (sig, content) = repo
        .extract_signature(&commit.id(), Some("gpgsig"))
        .map_err(|_| "git:unsigned: HEAD is not signed".to_string())?;
    let sig = std::str::from_utf8(&sig).map_err(|_| "signature is not text".to_string())?;
    let gpg = Gpg::for_repo(Some(&repo));
    gpg.verify(sig, &content).map_err(|e| e.message())
}

#[tauri::command]
pub fn git_set_remote(path: String, url: String) -> Result<(), String> {
    let repo = open(&path)?;
    let _ = repo.remote_delete("origin");
    repo.remote("origin", &url).map_err(|e| format!("Remote: {e}"))?;
    Ok(())
}

#[tauri::command]
pub fn git_remotes(path: String) -> Result<Vec<RemoteInfo>, String> {
    let repo = open(&path)?;
    let mut out = Vec::new();
    if let Ok(remotes) = repo.remotes() {
        for name in remotes.iter().flatten() {
            if let Ok(r) = repo.find_remote(name) {
                out.push(RemoteInfo { name: name.into(), url: r.url().unwrap_or("").into() });
            }
        }
    }
    Ok(out)
}

fn callbacks(token: Option<String>) -> RemoteCallbacks<'static> {
    let mut cb = RemoteCallbacks::new();
    cb.credentials(move |_u, _us, _a| {
        if let Some(ref t) = token { Cred::userpass_plaintext("git", t) } else { Cred::default() }
    });
    cb
}

fn fetch_opts(token: Option<String>) -> FetchOptions<'static> {
    let mut fo = FetchOptions::new();
    fo.remote_callbacks(callbacks(token));
    fo
}

#[tauri::command]
pub fn git_clone(url: String, target: String, token: Option<String>) -> Result<(), String> {
    let mut builder = RepoBuilder::new();
    builder.fetch_options(fetch_opts(token));
    builder.clone(&url, Path::new(&target)).map_err(|e| format!("Clone: {e}"))?;
    Ok(())
}

#[tauri::command]
pub fn git_fetch(path: String, token: Option<String>) -> Result<(), String> {
    let repo = open(&path)?;
    let mut remote = repo.find_remote("origin").map_err(|e| format!("Remote: {e}"))?;
    let mut fo = fetch_opts(token);
    remote.fetch(&[] as &[&str], Some(&mut fo), None).map_err(|e| format!("Fetch: {e}"))?;
    Ok(())
}

/// Are there uncommitted changes to tracked files? (Untracked files are safe
/// to keep across a checkout, so they don't count.)
fn is_dirty(repo: &Repository) -> Result<bool, String> {
    let mut opts = git2::StatusOptions::new();
    opts.include_untracked(false).include_ignored(false);
    let statuses = repo.statuses(Some(&mut opts)).map_err(|e| format!("Status: {e}"))?;
    Ok(statuses.iter().any(|e| {
        e.status().intersects(
            git2::Status::INDEX_NEW | git2::Status::INDEX_MODIFIED | git2::Status::INDEX_DELETED
                | git2::Status::INDEX_RENAMED | git2::Status::INDEX_TYPECHANGE
                | git2::Status::WT_MODIFIED | git2::Status::WT_DELETED
                | git2::Status::WT_RENAMED | git2::Status::WT_TYPECHANGE,
        )
    }))
}

/// Decrypts encrypted working files after a checkout, when the vault is
/// unlocked. libgit2 writes the stored (ciphertext) blobs to disk and runs no
/// smudge filter, so Tengwar does it.
fn smudge_after_checkout(repo: &Repository) -> Result<(), String> {
    if let Some(key) = gitcrypt::load_key(repo)? {
        gitcrypt::smudge_worktree(repo, &key)?;
    }
    Ok(())
}

#[tauri::command]
pub fn git_pull(path: String, token: Option<String>) -> Result<(), String> {
    git_fetch(path.clone(), token)?;
    let repo = open(&path)?;
    let head = repo.head().map_err(|e| format!("HEAD: {e}"))?;
    let branch = head.shorthand().unwrap_or("main").to_string();
    let fetch_head = repo
        .find_reference("FETCH_HEAD")
        .map_err(|e| format!("FETCH_HEAD: {e}"))?;
    let fetch_commit = repo
        .reference_to_annotated_commit(&fetch_head)
        .map_err(|e| format!("annotated: {e}"))?;
    let (analysis, _) = repo
        .merge_analysis(&[&fetch_commit])
        .map_err(|e| format!("analysis: {e}"))?;

    if analysis.is_fast_forward() {
        // The fast-forward checkout below is forced, so it would discard
        // uncommitted work. Refuse instead of silently losing it.
        if is_dirty(&repo)? {
            return Err("git:dirty: You have uncommitted changes — commit or discard them before pulling".into());
        }
        let refname = format!("refs/heads/{branch}");
        let mut r = repo
            .find_reference(&refname)
            .map_err(|e| format!("find_reference({refname}): {e}"))?;
        r.set_target(fetch_commit.id(), "Fast-forward")
            .map_err(|e| format!("set_target: {e}"))?;
        repo.set_head(&refname)
            .map_err(|e| format!("set_head: {e}"))?;
        repo.checkout_head(Some(git2::build::CheckoutBuilder::default().force()))
            .map_err(|e| format!("checkout: {e}"))?;
        smudge_after_checkout(&repo)?;
        Ok(())
    } else if analysis.is_up_to_date() {
        Ok(())
    } else {
        Err("Local branch has diverged from remote — merge or rebase required".into())
    }
}

#[tauri::command]
pub fn git_push(path: String, token: Option<String>) -> Result<(), String> {
    let repo = open(&path)?;
    let mut remote = repo.find_remote("origin").map_err(|e| format!("Remote: {e}"))?;
    let head = repo.head().map_err(|e| format!("HEAD: {e}"))?;
    let branch = head.shorthand().unwrap_or("main").to_string();
    let refspec = format!("refs/heads/{branch}:refs/heads/{branch}");
    let mut po = PushOptions::new();
    po.remote_callbacks(callbacks(token));
    remote.push(&[&refspec], Some(&mut po)).map_err(|e| format!("Push: {e}"))?;
    Ok(())
}

#[tauri::command]
pub fn git_list_branches(path: String) -> Result<Vec<String>, String> {
    let repo = open(&path)?;
    let branches = repo.branches(Some(git2::BranchType::Local)).map_err(|e| format!("branches: {e}"))?;
    let mut out = Vec::new();
    for b in branches.flatten() {
        if let Some(name) = b.0.name().ok().flatten() { out.push(name.into()); }
    }
    Ok(out)
}

#[tauri::command]
pub fn git_checkout(path: String, branch: String) -> Result<(), String> {
    let repo = open(&path)?;
    if is_dirty(&repo)? {
        return Err("git:dirty: You have uncommitted changes — commit or discard them before switching branches".into());
    }
    let refname = format!("refs/heads/{branch}");
    let obj = repo.revparse_single(&refname).map_err(|e| format!("revparse: {e}"))?;
    repo.checkout_tree(&obj, Some(git2::build::CheckoutBuilder::default().safe()))
        .map_err(|e| format!("checkout_tree: {e}"))?;
    repo.set_head(&refname).map_err(|e| format!("set_head: {e}"))?;
    smudge_after_checkout(&repo)?;
    Ok(())
}

#[tauri::command]
pub fn git_diff(path: String, staged: bool, file: Option<String>) -> Result<String, String> {
    let repo = open(&path)?;
    let key = gitcrypt::load_key(&repo)?;
    let mut opts = git2::DiffOptions::new();
    if let Some(f) = &file {
        opts.pathspec(f);
    }
    opts.context_lines(3);

    let head_tree = repo.head().ok().and_then(|h| h.peel_to_tree().ok());
    let diff = if staged {
        repo.diff_tree_to_index(head_tree.as_ref(), None, Some(&mut opts))
    } else {
        repo.diff_index_to_workdir(None, Some(&mut opts))
    }
    .map_err(|e| format!("Diff: {e}"))?;

    // With no encryption, the plain patch is fine. Otherwise rebuild the patch
    // of each encrypted path from decrypted content, so the user reads their
    // notes and not ciphertext.
    if key.is_none() {
        return patch_text(&diff);
    }
    let key = key.unwrap();
    let index = repo.index().map_err(|e| format!("Index: {e}"))?;

    let mut out = String::new();
    for (idx, delta) in diff.deltas().enumerate() {
        let rel = delta
            .new_file()
            .path()
            .or_else(|| delta.old_file().path())
            .map(|p| p.to_path_buf());
        let encrypted = rel
            .as_ref()
            .map_or(false, |r| gitcrypt::filter_for(&repo, r) == Filter::GitCrypt);

        if encrypted {
            if let Some(r) = &rel {
                append_decrypted_patch(&repo, &key, &index, head_tree.as_ref(), r, staged, &path, &mut out)?;
                continue;
            }
        }
        if let Ok(Some(mut patch)) = git2::Patch::from_diff(&diff, idx) {
            if let Ok(buf) = patch.to_buf() {
                out.push_str(&String::from_utf8_lossy(&buf));
            }
        }
    }
    if out.is_empty() {
        out.push_str("(no changes)");
    }
    Ok(out)
}

/// Appends a unified patch for one encrypted path, built from decrypted
/// content on both sides.
#[allow(clippy::too_many_arguments)]
fn append_decrypted_patch(
    repo: &Repository,
    key: &gitcrypt::KeyFile,
    index: &git2::Index,
    head_tree: Option<&git2::Tree>,
    rel: &Path,
    staged: bool,
    root: &str,
    out: &mut String,
) -> Result<(), String> {
    let plain = |data: Vec<u8>| gitcrypt::textconv(Some(key), &data);
    let from_tree = |t: Option<&git2::Tree>| -> Vec<u8> {
        t.and_then(|t| t.get_path(rel).ok())
            .and_then(|e| e.to_object(repo).ok())
            .and_then(|o| o.peel_to_blob().ok())
            .map(|b| plain(b.content().to_vec()))
            .unwrap_or_default()
    };
    let from_index = || -> Vec<u8> {
        index
            .get_path(rel, 0)
            .and_then(|e| repo.find_blob(e.id).ok())
            .map(|b| plain(b.content().to_vec()))
            .unwrap_or_default()
    };

    let (old, new) = if staged {
        (from_tree(head_tree), from_index())
    } else {
        let wd = std::fs::read(Path::new(root).join(rel)).map(plain).unwrap_or_default();
        (from_index(), wd)
    };
    if old == new {
        return Ok(());
    }
    let mut opts = git2::DiffOptions::new();
    opts.context_lines(3);
    let patch = git2::Patch::from_buffers(&old, Some(rel), &new, Some(rel), Some(&mut opts))
        .map_err(|e| format!("Diff {}: {e}", rel.display()))?;
    let mut patch = patch;
    if let Ok(buf) = patch.to_buf() {
        out.push_str(&String::from_utf8_lossy(&buf));
    }
    Ok(())
}

#[tauri::command]
pub fn git_diff_stats(path: String) -> Result<Vec<(String, usize, usize)>, String> {
    let repo = open(&path)?;
    let diff = repo
        .diff_index_to_workdir(None, None)
        .map_err(|e| format!("Diff: {e}"))?;

    let mut out = Vec::new();
    for (idx, delta) in diff.deltas().enumerate() {
        let p = delta
            .new_file()
            .path()
            .or_else(|| delta.old_file().path())
            .map(|p| p.to_string_lossy().to_string())
            .unwrap_or_default();

        let (mut ins, mut del) = (0usize, 0usize);
        if let Ok(Some(patch)) = git2::Patch::from_diff(&diff, idx) {
            if let Ok((_, additions, deletions)) = patch.line_stats() {
                ins = additions;
                del = deletions;
            }
        }
        out.push((p, ins, del));
    }
    Ok(out)
}

#[tauri::command]
pub fn git_diff_last(path: String) -> Result<String, String> {
    let repo = open(&path)?;
    let head = repo.head().map_err(|e| format!("No commits yet: {e}"))?;
    let head_commit = head.peel_to_commit().map_err(|e| format!("HEAD commit: {e}"))?;
    let head_tree = head_commit.tree().map_err(|e| format!("HEAD tree: {e}"))?;

    let parent_tree = match head_commit.parent(0) {
        Ok(parent) => Some(parent.tree().map_err(|e| format!("Parent tree: {e}"))?),
        Err(_) => None,
    };

    let mut opts = git2::DiffOptions::new();
    opts.context_lines(3);

    let diff = repo
        .diff_tree_to_tree(parent_tree.as_ref(), Some(&head_tree), Some(&mut opts))
        .map_err(|e| format!("Diff: {e}"))?;

    patch_text(&diff)
}

/// A diff as unified patch text (`+`/`-`/` ` prefixes, file and hunk
/// headers as git prints them), or "(no changes)".
fn patch_text(diff: &git2::Diff) -> Result<String, String> {
    let mut out = String::new();
    diff.print(git2::DiffFormat::Patch, |_delta, _hunk, line| {
        if matches!(line.origin(), '+' | '-' | ' ' | '=' | '>' | '<') {
            out.push(line.origin());
        }
        out.push_str(std::str::from_utf8(line.content()).unwrap_or(""));
        true
    })
    .map_err(|e| format!("Diff print: {e}"))?;
    if out.is_empty() {
        out.push_str("(no changes)");
    }
    Ok(out)
}
#[cfg(test)]
mod tests {
    use super::*;

    fn temp_repo(name: &str) -> String {
        let dir = std::env::temp_dir().join(format!("tengwar-git-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.to_string_lossy().to_string();
        git_init(path.clone()).unwrap();
        path
    }

    #[test]
    fn diffs_print_as_patches() {
        let path = temp_repo("diff");
        let file = Path::new(&path).join("a.md");
        std::fs::write(&file, "one\n").unwrap();
        git_stage_all(path.clone()).unwrap();
        git_commit(path.clone(), "first".into(), "T".into(), "t@example.invalid".into()).unwrap();

        // Clean work tree.
        assert_eq!(git_diff(path.clone(), false, None).unwrap(), "(no changes)");

        // Unstaged change: header lines without prefix, content lines with one.
        std::fs::write(&file, "one\ntwo\n").unwrap();
        let d = git_diff(path.clone(), false, None).unwrap();
        assert!(d.starts_with("diff --git a/a.md b/a.md\n"), "{d}");
        assert!(d.contains("\n@@ ") && d.contains("\n one\n+two\n"), "{d}");

        // Staged: same patch against HEAD; the last commit adds "one".
        git_stage_all(path.clone()).unwrap();
        assert!(git_diff(path.clone(), true, None).unwrap().contains("\n+two\n"));
        assert!(git_diff(path.clone(), false, None).unwrap() == "(no changes)");
        let last = git_diff_last(path.clone()).unwrap();
        assert!(last.contains("new file mode") && last.contains("\n+one\n"), "{last}");

        let _ = std::fs::remove_dir_all(&path);
    }
}

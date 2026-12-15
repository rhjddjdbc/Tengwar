//! End-to-end: GPG-signed commits and git-crypt-compatible vault encryption,
//! driven through the real Tauri commands and checked against the `git` and
//! `git-crypt` command lines.
//!
//! These spawn `gpg`, so they share one throwaway GNUPGHOME and run as a
//! single test (cargo would otherwise race on the GNUPGHOME env var). When a
//! tool is missing the test skips rather than fails.

use std::path::{Path, PathBuf};
use std::process::Command;
use tengwar::git;
use tengwar::gitcrypt;

struct Tmp(PathBuf);
impl Drop for Tmp {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn have(cmd: &str) -> bool {
    Command::new(cmd).arg("--version").output().map(|o| o.status.success()).unwrap_or(false)
}

fn git(dir: &Path, args: &[&str]) -> std::process::Output {
    Command::new("git").args(args).current_dir(dir).output().unwrap()
}

/// A GNUPGHOME with one signing/encryption key and no passphrase.
fn make_key(home: &Path) -> String {
    std::fs::create_dir_all(home).unwrap();
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(home, std::fs::Permissions::from_mode(0o700)).unwrap();
    }
    let script = "%no-protection\nKey-Type: eddsa\nKey-Curve: ed25519\nKey-Usage: sign\n\
                  Subkey-Type: ecdh\nSubkey-Curve: cv25519\nSubkey-Usage: encrypt\n\
                  Name-Real: Tengwar Test\nName-Email: test@example.invalid\nExpire-Date: 0\n%commit\n";
    let sp = home.join("gen");
    std::fs::write(&sp, script).unwrap();
    let out = Command::new("gpg")
        .args(["--batch", "--gen-key", sp.to_str().unwrap()])
        .env("GNUPGHOME", home)
        .output()
        .unwrap();
    assert!(out.status.success(), "gen-key: {}", String::from_utf8_lossy(&out.stderr));
    let keys = Command::new("gpg")
        .args(["--with-colons", "--fingerprint", "--list-secret-keys"])
        .env("GNUPGHOME", home)
        .output()
        .unwrap();
    String::from_utf8_lossy(&keys.stdout)
        .lines()
        .skip_while(|l| !l.starts_with("sec"))
        .find_map(|l| l.strip_prefix("fpr").map(|_| l.split(':').nth(9).unwrap().to_string()))
        .expect("fingerprint")
}

#[test]
fn signed_commits_and_encrypted_vault() {
    if !(have("gpg") && have("git") && have("git-crypt")) {
        eprintln!("skipping: gpg/git/git-crypt not all present");
        return;
    }
    let base = std::env::temp_dir().join(format!("tengwar-e2e-{}", std::process::id()));
    let _clean = Tmp(base.clone());
    let _ = std::fs::remove_dir_all(&base);
    let home = base.join("gnupg");
    let fpr = make_key(&home);
    // The commands spawn gpg, which reads GNUPGHOME from the environment.
    std::env::set_var("GNUPGHOME", &home);

    let repo = base.join("vault");
    std::fs::create_dir_all(&repo).unwrap();
    let p = repo.to_str().unwrap().to_string();
    git::git_init(p.clone()).unwrap();
    git::git_set_identity(p.clone(), "Tengwar Test".into(), "test@example.invalid".into()).unwrap();

    let id = git::git_identity(p.clone()).unwrap();
    assert_eq!(id.email.as_deref(), Some("test@example.invalid"));
    assert_eq!(id.scope.as_deref(), Some("vault"));

    // Turn encryption on for our key, whole vault.
    git::git_crypt_enable(p.clone(), vec![fpr.clone()], true).unwrap();
    let st = gitcrypt::state(&git::open(&p).unwrap(), None).unwrap();
    assert!(st.enabled && st.unlocked, "enabled and unlocked after setup");

    // A note, then a signed commit.
    let note = repo.join("notes.md");
    std::fs::write(&note, "# Secret\n\npatient data\n").unwrap();
    git::git_set_signing(p.clone(), true, Some(fpr.clone())).unwrap();
    git::git_stage_all(p.clone()).unwrap();
    let out = git::git_commit_signed(p.clone(), "first".into(), None).unwrap();
    assert!(out.signed, "commit is signed");

    // git itself verifies the signature.
    let v = git(&repo, &["verify-commit", "HEAD"]);
    assert!(v.status.success(), "git verify-commit: {}", String::from_utf8_lossy(&v.stderr));
    // Our own verification agrees.
    assert_eq!(git::git_verify_head(p.clone()).unwrap().status, "good");

    // The stored blob is ciphertext; git-crypt format.
    let blob = git(&repo, &["cat-file", "blob", "HEAD:notes.md"]).stdout;
    assert!(gitcrypt::is_encrypted(&blob), "committed note is encrypted");

    // Fail-closed: lock, then a plaintext stage of an encrypted path is refused.
    std::fs::write(&note, "# Secret\n\nmore\n").unwrap();
    git::git_stage_all(p.clone()).unwrap();
    git::git_commit_signed(p.clone(), "second".into(), None).unwrap();
    let locked = git::git_crypt_lock(p.clone()).unwrap();
    assert!(locked >= 1, "locking rewrote the working file");
    // Working file is now ciphertext and read_text_file says so.
    assert!(gitcrypt::is_encrypted(&std::fs::read(&note).unwrap()));
    let err = tengwar::fs_ops::read_text_file(note.to_str().unwrap().to_string()).unwrap_err();
    assert!(err.starts_with("encrypted:"), "{err}");
    // Staging while locked must refuse rather than commit plaintext.
    std::fs::write(&note, "leak\n").unwrap();
    assert!(git::git_stage_all(p.clone()).unwrap_err().contains("locked"));
    std::fs::remove_file(&note).ok();
    git(&repo, &["checkout", "--", "notes.md"]);

    // Unlock with GPG brings the plaintext of HEAD (the second commit) back.
    let n = git::git_crypt_unlock(p.clone(), None).unwrap();
    assert!(n >= 1);
    let back = std::fs::read_to_string(&note).unwrap();
    assert!(back.contains("more") && !gitcrypt::is_encrypted(back.as_bytes()), "{back}");

    // The git-crypt command line unlocks the very same vault.
    let fresh = base.join("clone");
    assert!(git(&base, &["clone", "-q", repo.to_str().unwrap(), fresh.to_str().unwrap()]).status.success());
    let exported = base.join("key");
    // Export the symmetric key and unlock the clone with it (no GPG needed).
    assert!(Command::new("git-crypt")
        .args(["export-key", exported.to_str().unwrap()])
        .current_dir(&repo)
        .output()
        .unwrap()
        .status
        .success());
    let ul = Command::new("git-crypt")
        .args(["unlock", exported.to_str().unwrap()])
        .current_dir(&fresh)
        .output()
        .unwrap();
    assert!(ul.status.success(), "git-crypt unlock: {}", String::from_utf8_lossy(&ul.stderr));
    assert!(std::fs::read_to_string(fresh.join("notes.md")).unwrap().contains("more"),
        "git-crypt decrypted a vault Tengwar encrypted");

    // External filter we can't run → refuse staging rather than leak its input.
    std::fs::write(repo.join(".gitattributes"),
        "*.md filter=git-crypt diff=git-crypt\n*.bin filter=lfs diff=lfs\n").unwrap();
    git(&repo, &["config", "filter.lfs.required", "true"]);
    std::fs::write(repo.join("big.bin"), "x").unwrap();
    let e = git::git_stage_all(p.clone()).unwrap_err();
    assert!(e.contains("external-filter") && e.contains("lfs"), "{e}");
    std::fs::remove_file(repo.join("big.bin")).ok();

    passphrase_signing(&base);
    std::env::remove_var("GNUPGHOME");
}

/// A passphrase-protected key: wrong passphrase is reported, the right one
/// signs through loopback pinentry.
fn passphrase_signing(base: &Path) {
    let home = base.join("gnupg-pw");
    std::fs::create_dir_all(&home).unwrap();
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&home, std::fs::Permissions::from_mode(0o700)).unwrap();
    }
    let script = "Key-Type: eddsa\nKey-Curve: ed25519\nKey-Usage: sign\n\
                  Name-Real: PW\nName-Email: pw@example.invalid\nExpire-Date: 0\nPassphrase: secret\n%commit\n";
    std::fs::write(home.join("gen"), script).unwrap();
    assert!(Command::new("gpg")
        .args(["--batch", "--pinentry-mode", "loopback", "--gen-key", home.join("gen").to_str().unwrap()])
        .env("GNUPGHOME", &home)
        .output()
        .unwrap()
        .status
        .success());
    // Clear any cached passphrase from key generation.
    let _ = Command::new("gpg-connect-agent").arg("reloadagent").arg("/bye").env("GNUPGHOME", &home).output();
    std::env::set_var("GNUPGHOME", &home);

    let repo = base.join("pwvault");
    std::fs::create_dir_all(&repo).unwrap();
    let p = repo.to_str().unwrap().to_string();
    git::git_init(p.clone()).unwrap();
    git::git_set_identity(p.clone(), "PW".into(), "pw@example.invalid".into()).unwrap();
    git::git_set_signing(p.clone(), true, Some("pw@example.invalid".into())).unwrap();
    std::fs::write(repo.join("a.md"), "hi\n").unwrap();
    git::git_stage_all(p.clone()).unwrap();

    // Wrong passphrase is reported as such.
    let bad = git::git_commit_signed(p.clone(), "x".into(), Some("wrong".into())).unwrap_err();
    assert!(bad.starts_with("gpg:bad-passphrase"), "{bad}");
    // Correct passphrase signs.
    let ok = git::git_commit_signed(p.clone(), "x".into(), Some("secret".into())).unwrap();
    assert!(ok.signed);
    assert_eq!(git::git_verify_head(p.clone()).unwrap().status, "good");
}

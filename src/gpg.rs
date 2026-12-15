//! The user's GnuPG, called the way git calls it.
//!
//! Tengwar never touches private keys: signing and decryption run in the
//! user's `gpg` (`gpg.program` from the git config, else `gpg`), so keyrings,
//! smartcards (YubiKey) and gpg-agent's passphrase cache work as usual.
//!
//! The passphrase normally comes from gpg-agent's own pinentry window. When
//! there is no usable pinentry (a terminal pinentry and no terminal), gpg
//! fails with "no tty"; the error then starts with `gpg:need-passphrase:` and
//! the app asks itself and retries with `--pinentry-mode loopback`. The
//! passphrase goes to gpg on stdin; it is never logged or written to disk.
//! Every call runs with `--batch --no-tty`, so gpg never waits on a terminal.

use serde::Serialize;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

/// What went wrong, in a form the frontend can act on (see [`GpgError::message`]).
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum GpgError {
    /// gpg could not be started.
    NotInstalled(String),
    /// gpg needs a passphrase and had no way to ask for it.
    NeedPassphrase,
    BadPassphrase,
    /// The user closed the pinentry window.
    Cancelled,
    /// None of the user's secret keys fits.
    NoSecretKey(String),
    Failed(String),
}

impl GpgError {
    /// `gpg:<kind>: <text>` — the prefix tells the frontend what to do.
    pub fn message(&self) -> String {
        match self {
            GpgError::NotInstalled(p) => {
                format!("gpg:missing: GnuPG ({p}) was not found — install GnuPG or set gpg.program")
            }
            GpgError::NeedPassphrase => "gpg:need-passphrase: GnuPG needs the passphrase of your key".into(),
            GpgError::BadPassphrase => "gpg:bad-passphrase: Wrong passphrase".into(),
            GpgError::Cancelled => "gpg:cancelled: Cancelled".into(),
            GpgError::NoSecretKey(k) => format!("gpg:no-secret-key: {k}"),
            GpgError::Failed(m) => format!("gpg:failed: {m}"),
        }
    }
}

impl From<GpgError> for String {
    fn from(e: GpgError) -> String {
        e.message()
    }
}

/// One key from `gpg --list-keys` / `--list-secret-keys`.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct GpgKey {
    /// Fingerprint of the primary key (40 hex digits for v4 keys).
    pub fingerprint: String,
    /// Long key ID (last 16 hex digits).
    pub keyid: String,
    pub uids: Vec<String>,
    pub can_sign: bool,
    pub can_encrypt: bool,
    /// Not expired, revoked or disabled.
    pub usable: bool,
    pub secret: bool,
}

/// Result of checking a signature.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct Verification {
    /// "good", "bad", "expired-key", "revoked-key", "unknown-key" or "error".
    pub status: String,
    /// Fingerprint (or key ID) of the signing key.
    pub key: Option<String>,
    /// User ID gpg reported for the signer.
    pub signer: Option<String>,
}

struct Output {
    ok: bool,
    stdout: Vec<u8>,
    status: Vec<String>,
    stderr: String,
}

/// A private temporary directory (0700 on Unix), removed when dropped. Only
/// non-secret data goes in here (data to sign, signatures to verify).
struct TempDir(PathBuf);

impl TempDir {
    fn new() -> Result<Self, GpgError> {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let dir = std::env::temp_dir().join(format!("tengwar-gpg-{}-{nanos}", std::process::id()));
        let mut builder = std::fs::DirBuilder::new();
        #[cfg(unix)]
        {
            use std::os::unix::fs::DirBuilderExt;
            builder.mode(0o700);
        }
        builder.create(&dir).map_err(|e| GpgError::Failed(format!("temp dir: {e}")))?;
        Ok(TempDir(dir))
    }
    fn file(&self, name: &str, data: &[u8]) -> Result<PathBuf, GpgError> {
        let p = self.0.join(name);
        std::fs::write(&p, data).map_err(|e| GpgError::Failed(format!("temp file: {e}")))?;
        Ok(p)
    }
}

impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

#[derive(Debug, Clone)]
pub struct Gpg {
    pub program: String,
}

impl Gpg {
    pub fn new(program: impl Into<String>) -> Self {
        Gpg { program: program.into() }
    }

    /// `gpg.openpgp.program` / `gpg.program` from the repository's (else the
    /// global) git config, like git; `gpg` when neither is set.
    pub fn for_repo(repo: Option<&git2::Repository>) -> Self {
        let cfg = repo
            .and_then(|r| r.config().ok())
            .or_else(|| git2::Config::open_default().ok());
        let program = cfg
            .and_then(|c| {
                c.get_string("gpg.openpgp.program")
                    .or_else(|_| c.get_string("gpg.program"))
                    .ok()
            })
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| "gpg".to_string());
        Gpg { program }
    }

    /// Runs gpg. `input` goes to stdin — unless a passphrase is given: then
    /// stdin carries the passphrase (loopback pinentry) and `input` must be
    /// passed as a file argument by the caller.
    fn run(&self, args: &[&str], input: Option<&[u8]>, passphrase: Option<&str>) -> Result<Output, GpgError> {
        let mut cmd = Command::new(&self.program);
        cmd.args(["--batch", "--no-tty", "--status-fd=2"]);
        if passphrase.is_some() {
            cmd.args(["--pinentry-mode", "loopback", "--passphrase-fd", "0"]);
        }
        cmd.args(args)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        let mut child = cmd.spawn().map_err(|e| {
            if e.kind() == std::io::ErrorKind::NotFound {
                GpgError::NotInstalled(self.program.clone())
            } else {
                GpgError::Failed(format!("could not start {}: {e}", self.program))
            }
        })?;
        let mut stdin_data: Vec<u8> = Vec::new();
        if let Some(p) = passphrase {
            stdin_data.extend_from_slice(p.as_bytes());
            stdin_data.push(b'\n');
        } else if let Some(i) = input {
            stdin_data.extend_from_slice(i);
        }
        // Feed stdin from another thread: gpg may fill the stdout pipe before
        // it has read all of its input.
        let mut stdin = child.stdin.take().expect("piped stdin");
        let writer = std::thread::spawn(move || {
            let _ = stdin.write_all(&stdin_data);
            for b in stdin_data.iter_mut() {
                *b = 0;
            }
        });
        let out = child
            .wait_with_output()
            .map_err(|e| GpgError::Failed(format!("{} failed: {e}", self.program)))?;
        let _ = writer.join();
        let stderr = String::from_utf8_lossy(&out.stderr).to_string();
        let status = stderr
            .lines()
            .filter_map(|l| l.strip_prefix("[GNUPG:] "))
            .map(|l| l.to_string())
            .collect();
        Ok(Output { ok: out.status.success(), stdout: out.stdout, status, stderr })
    }

    /// GnuPG's version string ("gpg (GnuPG) 2.4.4"), or why it isn't usable.
    pub fn version(&self) -> Result<String, GpgError> {
        let out = Command::new(&self.program)
            .arg("--version")
            .stdin(Stdio::null())
            .output()
            .map_err(|e| {
                if e.kind() == std::io::ErrorKind::NotFound {
                    GpgError::NotInstalled(self.program.clone())
                } else {
                    GpgError::Failed(e.to_string())
                }
            })?;
        Ok(String::from_utf8_lossy(&out.stdout).lines().next().unwrap_or("").to_string())
    }

    /// Detached, ASCII-armoured signature — `gpg -bsau <key>`, like git.
    pub fn sign_detached(&self, key: &str, data: &[u8], passphrase: Option<&str>) -> Result<String, GpgError> {
        let tmp;
        let file;
        let mut args: Vec<&str> = vec!["-bsau", key, "-o", "-"];
        let input = if passphrase.is_some() {
            tmp = TempDir::new()?;
            file = tmp.file("commit.txt", data)?;
            args.push(file.to_str().ok_or_else(|| GpgError::Failed("temp path".into()))?);
            None
        } else {
            Some(data)
        };
        let out = self.run(&args, input, passphrase)?;
        if out.ok && out.status.iter().any(|l| l.starts_with("SIG_CREATED ")) {
            return String::from_utf8(out.stdout).map_err(|_| GpgError::Failed("signature is not text".into()));
        }
        Err(classify(&out, key))
    }

    /// Encrypts `data` to the key with this fingerprint (binary output, like
    /// git-crypt). `trust`: the user picked this exact key, don't require it to
    /// be certified in the web of trust (`--trust-model always`).
    pub fn encrypt(&self, fingerprint: &str, data: &[u8], trust: bool) -> Result<Vec<u8>, GpgError> {
        let recipient = format!("0x{fingerprint}");
        let mut args: Vec<&str> = vec!["--yes", "-o", "-", "-r", &recipient];
        if trust {
            args.extend(["--trust-model", "always"]);
        }
        args.push("-e");
        let out = self.run(&args, Some(data), None)?;
        if out.ok && !out.stdout.is_empty() {
            return Ok(out.stdout);
        }
        Err(classify(&out, fingerprint))
    }

    /// Decrypts a GPG file.
    pub fn decrypt_file(&self, path: &Path, passphrase: Option<&str>) -> Result<Vec<u8>, GpgError> {
        let p = path.to_str().ok_or_else(|| GpgError::Failed("path is not UTF-8".into()))?;
        let out = self.run(&["-q", "-d", p], None, passphrase)?;
        if out.ok && out.status.iter().any(|l| l.starts_with("DECRYPTION_OKAY") || l.starts_with("PLAINTEXT")) {
            return Ok(out.stdout);
        }
        Err(classify(&out, &path.display().to_string()))
    }

    /// Checks a detached signature of `data`.
    pub fn verify(&self, signature: &str, data: &[u8]) -> Result<Verification, GpgError> {
        let tmp = TempDir::new()?;
        let sig = tmp.file("sig.asc", signature.as_bytes())?;
        let sig = sig.to_str().ok_or_else(|| GpgError::Failed("temp path".into()))?;
        let out = self.run(&["--verify", sig, "-"], Some(data), None)?;
        Ok(parse_verification(&out.status))
    }

    /// Keys in the keyring; `secret`: only those with a secret key.
    pub fn list_keys(&self, secret: bool) -> Result<Vec<GpgKey>, GpgError> {
        let list = if secret { "--list-secret-keys" } else { "--list-keys" };
        let out = self.run(&["--with-colons", "--fixed-list-mode", list], None, None)?;
        if !out.ok && out.stdout.is_empty() {
            // An empty or missing keyring is not an error.
            if out.stderr.contains("No public key") || out.stderr.trim().is_empty() || out.stderr.contains("keybox") {
                return Ok(Vec::new());
            }
            return Err(GpgError::Failed(last_message(&out.stderr)));
        }
        Ok(parse_key_list(&String::from_utf8_lossy(&out.stdout), secret))
    }
}

/// Parses `gpg --with-colons --fixed-list-mode` key listings.
pub fn parse_key_list(text: &str, secret: bool) -> Vec<GpgKey> {
    let mut keys: Vec<GpgKey> = Vec::new();
    // Inside a primary key record until its first subkey: its fpr / uid lines.
    let mut in_primary = false;
    for line in text.lines() {
        let f: Vec<&str> = line.split(':').collect();
        match f.first().copied() {
            Some("pub") | Some("sec") => {
                let validity = f.get(1).copied().unwrap_or("");
                let caps = f.get(11).copied().unwrap_or("");
                keys.push(GpgKey {
                    fingerprint: String::new(),
                    keyid: f.get(4).copied().unwrap_or("").to_string(),
                    uids: Vec::new(),
                    // Upper-case letters: usable capabilities of the whole key, subkeys included.
                    can_sign: caps.contains('S'),
                    can_encrypt: caps.contains('E'),
                    usable: !matches!(validity, "e" | "r" | "d" | "i" | "n") && !caps.contains('D'),
                    secret,
                });
                in_primary = true;
            }
            Some("sub") | Some("ssb") => in_primary = false,
            Some("fpr") if in_primary => {
                if let Some(k) = keys.last_mut() {
                    if k.fingerprint.is_empty() {
                        k.fingerprint = f.get(9).copied().unwrap_or("").to_string();
                    }
                }
            }
            Some("uid") if in_primary => {
                let validity = f.get(1).copied().unwrap_or("");
                if validity != "r" {
                    if let Some(k) = keys.last_mut() {
                        k.uids.push(unescape_colons(f.get(9).copied().unwrap_or("")));
                    }
                }
            }
            _ => {}
        }
    }
    keys.retain(|k| !k.fingerprint.is_empty());
    keys
}

/// Undoes the `\xHH` escapes of colon listings (`:` becomes `\x3a`).
fn unescape_colons(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'\\' && i + 3 < b.len() && b[i + 1] == b'x' {
            if let Ok(v) = u8::from_str_radix(std::str::from_utf8(&b[i + 2..i + 4]).unwrap_or(""), 16) {
                out.push(v);
                i += 4;
                continue;
            }
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).to_string()
}

fn parse_verification(status: &[String]) -> Verification {
    let mut v = Verification { status: "error".into(), key: None, signer: None };
    for l in status {
        let mut parts = l.splitn(3, ' ');
        let kw = parts.next().unwrap_or("");
        let a = parts.next().map(|s| s.to_string());
        let rest = parts.next().map(|s| s.to_string());
        match kw {
            "GOODSIG" => { v.status = "good".into(); v.key = a; v.signer = rest; }
            "BADSIG" => { v.status = "bad".into(); v.key = a; v.signer = rest; }
            "EXPKEYSIG" => { v.status = "expired-key".into(); v.key = a; v.signer = rest; }
            "REVKEYSIG" => { v.status = "revoked-key".into(); v.key = a; v.signer = rest; }
            "ERRSIG" | "NO_PUBKEY" if v.status == "error" => { v.status = "unknown-key".into(); v.key = a; }
            "VALIDSIG" => { if let Some(fpr) = a { v.key = Some(fpr); } }
            _ => {}
        }
    }
    v
}

/// The last `gpg: …` message, for errors without a known code.
fn last_message(stderr: &str) -> String {
    stderr
        .lines()
        .filter(|l| !l.starts_with("[GNUPG:]"))
        .filter_map(|l| l.strip_prefix("gpg: ").or(Some(l)))
        .map(str::trim)
        .filter(|l| !l.is_empty())
        .last()
        .unwrap_or("gpg failed")
        .to_string()
}

/// Turns gpg's status codes into a [`GpgError`]. The numeric codes are
/// libgpg-error codes (source in the high byte, code in the low 16 bits).
fn classify(out: &Output, what: &str) -> GpgError {
    const BAD_PASSPHRASE: u32 = 11;
    const NO_SECKEY: u32 = 17;
    const NO_PIN_ENTRY: u32 = 85;
    const CANCELED: u32 = 99;
    const NO_PASSPHRASE: u32 = 177;
    const FULLY_CANCELED: u32 = 198;
    const ENOTTY: u32 = 32870;
    let mut codes: Vec<u32> = Vec::new();
    let mut bad = false;
    let mut missing = false;
    for l in &out.status {
        let mut parts = l.split(' ');
        match parts.next() {
            Some("FAILURE") | Some("ERROR") => {
                if let Some(c) = parts.nth(1).and_then(|c| c.parse::<u32>().ok()) {
                    codes.push(c & 0xFFFF);
                }
            }
            Some("BAD_PASSPHRASE") => bad = true,
            Some("MISSING_PASSPHRASE") => missing = true,
            _ => {}
        }
    }
    if bad || codes.contains(&BAD_PASSPHRASE) {
        GpgError::BadPassphrase
    } else if codes.contains(&CANCELED) || codes.contains(&FULLY_CANCELED) {
        GpgError::Cancelled
    } else if missing || codes.iter().any(|c| matches!(*c, NO_PIN_ENTRY | NO_PASSPHRASE | ENOTTY)) {
        GpgError::NeedPassphrase
    } else if codes.contains(&NO_SECKEY) {
        GpgError::NoSecretKey(format!("no secret key for {what}"))
    } else {
        GpgError::Failed(last_message(&out.stderr))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const LISTING: &str = "\
sec:u:255:22:5DB5806C8E7029FF:1794743792:::u:::scESC:::+::ed25519:::0:
fpr:::::::::B2AB592AD3D205C5AC6DB12B5DB5806C8E7029FF:
grp:::::::::23DF67CDC8CE80E7303AEB25819B9755E6E4DE9F:
uid:u::::1794743792::76BD::Alice \\x3a Admin <alice@example.org>::::::::::0:
uid:r::::1794743792::76BE::Old <old@example.org>::::::::::0:
ssb:u:255:18:5C8EA4DECBED15AB:1794743792::::::e:::+::cv25519::
fpr:::::::::5904D6E86D67C56DEA59913D5C8EA4DECBED15AB:
sec:e:255:22:7C2F2B5D72E259F5:1794743792:::u:::sc:::+::ed25519:::0:
fpr:::::::::177691267325DAE9A1BEFF4E7C2F2B5D72E259F5:
uid:e::::1794743792::CE9C::Bob <bob@example.org>::::::::::0:
";

    #[test]
    fn key_listing_takes_primary_fingerprints_and_live_uids() {
        let keys = parse_key_list(LISTING, true);
        assert_eq!(keys.len(), 2);
        assert_eq!(keys[0].fingerprint, "B2AB592AD3D205C5AC6DB12B5DB5806C8E7029FF");
        assert_eq!(keys[0].keyid, "5DB5806C8E7029FF");
        assert_eq!(keys[0].uids, vec!["Alice : Admin <alice@example.org>"]);
        assert!(keys[0].can_sign && keys[0].can_encrypt && keys[0].usable && keys[0].secret);
        assert!(!keys[1].usable, "expired key");
        assert!(!keys[1].can_encrypt);
    }

    fn out(status: &[&str]) -> Output {
        Output { ok: false, stdout: vec![], status: status.iter().map(|s| s.to_string()).collect(), stderr: String::new() }
    }

    #[test]
    fn error_codes_are_classified() {
        assert_eq!(classify(&out(&["PINENTRY_LAUNCHED 1 curses", "FAILURE sign 83918950"]), "k"), GpgError::NeedPassphrase);
        assert_eq!(classify(&out(&["FAILURE sign 67109041"]), "k"), GpgError::NeedPassphrase);
        assert_eq!(classify(&out(&["FAILURE sign 67108875"]), "k"), GpgError::BadPassphrase);
        assert_eq!(classify(&out(&["FAILURE sign 83886179"]), "k"), GpgError::Cancelled);
        // "no tty" also produces NO_SECKEY — the code decides, not that line.
        assert_eq!(classify(&out(&["NO_SECKEY F99D", "ERROR pkdecrypt_failed 83918950"]), "k"), GpgError::NeedPassphrase);
        assert!(matches!(classify(&out(&["NO_SECKEY 5C8E", "ERROR pkdecrypt_failed 33554449"]), "k"), GpgError::NoSecretKey(_)));
        assert!(GpgError::NeedPassphrase.message().starts_with("gpg:need-passphrase:"));
    }

    #[test]
    fn verification_status() {
        let s = |v: &[&str]| v.iter().map(|x| x.to_string()).collect::<Vec<_>>();
        let v = parse_verification(&s(&["NEWSIG", "GOODSIG 5DB5806C8E7029FF Alice <alice@example.org>", "VALIDSIG B2AB592AD3D205C5AC6DB12B5DB5806C8E7029FF 2026-11-15 x"]));
        assert_eq!(v.status, "good");
        assert_eq!(v.key.as_deref(), Some("B2AB592AD3D205C5AC6DB12B5DB5806C8E7029FF"));
        assert_eq!(v.signer.as_deref(), Some("Alice <alice@example.org>"));
        assert_eq!(parse_verification(&s(&["ERRSIG 5DB5 22 10 00 0 9", "NO_PUBKEY 5DB5"])).status, "unknown-key");
        assert_eq!(parse_verification(&s(&["BADSIG 5DB5 Alice"])).status, "bad");
    }
}

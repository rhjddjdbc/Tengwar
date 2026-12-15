//! The shortcut tables in `dist/welcome.md` and in the README must agree
//! with the defaults in `dist/js/10-keybindings.js`.
//!
//! welcome.md is the first file a new user sees; it once listed
//! `Ctrl+Shift+S` as "Toggle auto-save" while that combo was Save As.
//! This test catches that kind of drift: every documented combo has to be
//! a default binding whose label shares a word with the documented
//! action, and every default binding has to appear in the README.

use std::collections::{BTreeMap, BTreeSet};
use std::path::Path;

fn read(rel: &str) -> String {
    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join(rel);
    std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("{}: {e}", path.display()))
}

/// The value of `key: '…'` / `key: "…"` in one line of the keybindings table.
fn js_field(line: &str, key: &str) -> Option<String> {
    let at = line.find(&format!("{key}: "))? + key.len() + 2;
    let rest = &line[at..];
    let quote = rest.chars().next().filter(|c| *c == '\'' || *c == '"')?;
    let mut out = String::new();
    let mut chars = rest[1..].chars();
    while let Some(c) = chars.next() {
        match c {
            '\\' => out.push(chars.next()?),
            c if c == quote => return Some(out),
            c => out.push(c),
        }
    }
    None
}

/// Default combo → label, from the KEYBINDINGS array.
fn default_bindings() -> BTreeMap<String, String> {
    let src = read("dist/js/10-keybindings.js");
    let mut map = BTreeMap::new();
    for line in src.lines().filter(|l| l.contains("def: ") && l.contains("label: ")) {
        let (Some(label), Some(def)) = (js_field(line, "label"), js_field(line, "def")) else {
            continue;
        };
        if !def.is_empty() {
            assert!(map.insert(def.clone(), label).is_none(), "{def} is bound twice");
        }
    }
    assert!(map.len() > 20, "could not read the keybindings table");
    map
}

fn normalize(combo: &str) -> String {
    combo.trim().to_lowercase().replace(' ', "")
}

/// Rows of the Markdown tables whose first cell holds `shortcuts`:
/// (every combo in the cell, action text).
fn shortcut_rows(md: &str) -> Vec<(Vec<String>, String)> {
    let mut rows = Vec::new();
    for line in md.lines().filter(|l| l.starts_with("| `")) {
        let cells: Vec<&str> = line.trim().trim_matches('|').split('|').map(str::trim).collect();
        if cells.len() < 2 {
            continue;
        }
        let mut combos = Vec::new();
        for part in cells[0].split('`').skip(1).step_by(2) {
            combos.extend(part.split(" / ").map(normalize));
        }
        rows.push((combos, cells[1].to_string()));
    }
    rows
}

/// Words that carry meaning ("toggle", "the", "current" … don't).
fn words(s: &str) -> BTreeSet<String> {
    const STOP: &[&str] = &[
        "a", "an", "the", "in", "of", "or", "at", "to", "from", "and", "as", "on", "off", "toggle",
        "current", "one", "with", "it",
    ];
    s.to_lowercase()
        .split(|c: char| !(c.is_alphanumeric() || c == '-' || c == '\''))
        .filter(|w| !w.is_empty() && !STOP.contains(w))
        .map(|w| w.trim_end_matches("'s").to_string())
        .collect()
}

/// Combos that are not in the rebindable table on purpose.
const NOT_REBINDABLE: &[&str] = &[
    ":",            // Vim command line, handled by the Vim key handler
    "ctrl+z",       // native textarea undo / redo
    "ctrl+y",
    "ctrl+shift+z",
];

fn check_rows(name: &str, md: &str, bindings: &BTreeMap<String, String>) -> BTreeSet<String> {
    let mut seen = BTreeSet::new();
    let mut errors = Vec::new();
    for (combos, action) in shortcut_rows(md) {
        for combo in combos {
            if NOT_REBINDABLE.contains(&combo.as_str()) {
                continue;
            }
            match bindings.get(&combo) {
                None => errors.push(format!("{name}: `{combo}` (\"{action}\") is not a default binding")),
                Some(label) => {
                    if words(label).is_disjoint(&words(&action)) {
                        errors.push(format!(
                            "{name}: `{combo}` is documented as \"{action}\" but is bound to \"{label}\""
                        ));
                    }
                    seen.insert(combo);
                }
            }
        }
    }
    assert!(errors.is_empty(), "\n{}", errors.join("\n"));
    seen
}

#[test]
fn welcome_md_shortcuts_match_the_bindings() {
    let bindings = default_bindings();
    let welcome = read("dist/welcome.md");
    let seen = check_rows("welcome.md", &welcome, &bindings);
    assert!(seen.len() >= 8, "welcome.md shortcut table not found");
}

#[test]
fn readme_lists_every_default_binding_correctly() {
    let bindings = default_bindings();
    let readme = read("README.md");
    // Only the global section: the drawing editor, table editor and
    // presentation have their own keys further down.
    let start = readme.find("## Keyboard shortcuts").expect("README: '## Keyboard shortcuts' missing");
    let end = readme[start..].find("### Vim mode").map_or(readme.len(), |i| start + i);
    let seen = check_rows("README", &readme[start..end], &bindings);
    let missing: Vec<_> = bindings
        .iter()
        .filter(|(combo, _)| !seen.contains(*combo))
        .map(|(combo, label)| format!("`{combo}` ({label})"))
        .collect();
    assert!(missing.is_empty(), "README does not list: {}", missing.join(", "));
}

#[test]
fn word_matching_catches_the_old_welcome_mistake() {
    assert!(words("Save As…").is_disjoint(&words("Toggle auto-save")));
    assert!(!words("Toggle Auto-Save").is_disjoint(&words("Toggle auto-save")));
    assert!(!words("Find Files").is_disjoint(&words("Fuzzy-find files")));
    assert!(!words("Today's Note").is_disjoint(&words("Today's note")));
}

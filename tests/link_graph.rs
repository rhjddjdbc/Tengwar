//! Integration tests for the wikilink extractor used by the graph view.

use std::collections::{HashMap, HashSet};
use tengwar::link_graph::{build_link_graph, extract_wikilinks};

#[test]
fn plain_links() {
    assert_eq!(
        extract_wikilinks("see [[A]] and [[B]]"),
        vec!["A", "B"]
    );
}

#[test]
fn display_alias_uses_target() {
    assert_eq!(
        extract_wikilinks("[[target|Display Text]]"),
        vec!["target"]
    );
}

#[test]
fn unterminated_link_ignored() {
    assert!(extract_wikilinks("[[oops").is_empty());
}

#[test]
fn unterminated_link_does_not_swallow_the_next_line() {
    // A link never spans lines (same rule as the preview and backlinks):
    // an open `[[` must not run on to the `]]` of a later link.
    assert_eq!(extract_wikilinks("[[open\nsee [[B]]"), vec!["B"]);
    assert_eq!(extract_wikilinks("[[A\nB]] [[C]]"), vec!["C"]);
}

#[test]
fn empty_target_ignored() {
    assert!(extract_wikilinks("[[]] and [[   ]]").is_empty());
}

#[test]
fn unicode_target() {
    assert_eq!(
        extract_wikilinks("[[日本語のノート]]"),
        vec!["日本語のノート"]
    );
}

#[test]
fn multiple_per_line() {
    assert_eq!(
        extract_wikilinks("[[A]] [[B]] [[C]]"),
        vec!["A", "B", "C"]
    );
}

#[test]
fn nested_brackets_ignored() {
    // The extractor stops at the first `]]` — everything after is
    // treated as ordinary text. No panic, no crash.
    let out = extract_wikilinks("[[A]]]]");
    assert_eq!(out, vec!["A"]);
}
fn temp_vault(name: &str, files: &[(&str, &str)]) -> std::path::PathBuf {
    let dir = std::env::temp_dir().join(format!("tengwar-graph-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    for (rel, text) in files {
        let path = dir.join(rel);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, text).unwrap();
    }
    dir
}

#[test]
fn groups_follow_top_level_folders() {
    // "Web"/"Datenbanken" (3 and 11 characters) and "Security"/"Projekte"
    // (both 8) used to share a colour: the group came from the name length.
    let dir = temp_vault(
        "groups",
        &[
            ("Start.md", "[[Ownership]] [[Missing]]"),
            ("Web/HTML.md", "[[CSS]]"),
            ("Web/CSS.md", ""),
            ("Datenbanken/SQL.md", ""),
            ("Security/XSS.md", ""),
            ("Projekte/Tengwar.md", ""),
            ("Rust/Deep/Ownership.md", ""),
        ],
    );
    let graph = build_link_graph(dir.to_string_lossy().to_string()).unwrap();
    let group: HashMap<String, usize> = graph.nodes.iter().map(|n| (n.label.clone(), n.group)).collect();
    assert_eq!(group["Start"], 0, "notes in the vault root share group 0");
    assert_eq!(group["Missing"], 0, "unresolved links belong to no folder");
    assert_eq!(group["HTML"], group["CSS"], "same folder, same group");
    let folders = [group["HTML"], group["SQL"], group["XSS"], group["Tengwar"], group["Ownership"]];
    let distinct: HashSet<_> = folders.iter().collect();
    assert_eq!(distinct.len(), folders.len(), "every folder gets its own group: {folders:?}");
    assert!(folders.iter().all(|&g| g >= 1));
    let _ = std::fs::remove_dir_all(&dir);
}

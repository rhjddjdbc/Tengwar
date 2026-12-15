//! The editor is a transparent `<textarea>` (real caret, real input) over a
//! `<pre>` with the coloured text. The syntax tokens (`.tok-*`) style that
//! `<pre>` only, so they must never change how wide a character is or how
//! tall a line is — otherwise the visible text drifts away from the caret
//! and typing lands somewhere else. Inline code once had `padding: 0 3px`:
//! 6 px of drift per code span.
//!
//! Font weight and style are allowed: `02-highlight.js` measures whether the
//! font's bold/italic faces have the regular width and switches to
//! width-neutral emphasis when they don't.

use std::path::Path;

/// Properties that can move characters or change line heights.
fn changes_layout(prop: &str) -> bool {
    let p = prop.trim().to_ascii_lowercase();
    if p.starts_with("border") {
        return p != "border-radius" && !p.ends_with("-radius") && p != "border-color";
    }
    p.starts_with("padding")
        || p.starts_with("margin")
        || p.starts_with("font-size")
        || p == "font"
        || p.starts_with("font-family")
        || p.starts_with("font-stretch")
        || p.starts_with("font-variant")
        || p.starts_with("font-feature")
        || p.starts_with("font-kerning")
        || p.starts_with("letter-spacing")
        || p.starts_with("word-spacing")
        || p.starts_with("text-transform")
        || p.starts_with("text-indent")
        || p == "display"
        || p == "width"
        || p == "min-width"
        || p == "max-width"
        || p == "line-height"
        || p == "vertical-align"
        || p == "position"
        || p == "white-space"
        || p.starts_with("word-break")
        || p.starts_with("overflow-wrap")
        || p == "word-wrap"
        || p == "tab-size"
        || p == "zoom"
        || p == "content"
}

fn strip_comments(css: &str) -> String {
    let mut out = String::with_capacity(css.len());
    let mut rest = css;
    while let Some(i) = rest.find("/*") {
        out.push_str(&rest[..i]);
        match rest[i + 2..].find("*/") {
            Some(j) => rest = &rest[i + 2 + j + 2..],
            None => return out,
        }
    }
    out.push_str(rest);
    out
}

/// (selector, property) pairs of `.tok-*` rules that change layout.
fn offending(css: &str) -> Vec<(String, String)> {
    let css = strip_comments(css);
    let mut bad = Vec::new();
    for block in css.split('}') {
        let Some((sel, body)) = block.split_once('{') else { continue };
        // nested at-rules: keep only the innermost selector
        let sel = sel.rsplit('{').next().unwrap_or(sel).trim();
        if !sel.contains(".tok-") {
            continue;
        }
        if sel.contains("::before") || sel.contains("::after") || sel.contains(":before") || sel.contains(":after") {
            bad.push((sel.to_string(), "::before/::after (adds characters)".into()));
        }
        for decl in body.split(';') {
            if let Some((prop, _)) = decl.split_once(':') {
                if changes_layout(prop) {
                    bad.push((sel.to_string(), prop.trim().to_string()));
                }
            }
        }
    }
    bad
}

#[test]
fn syntax_tokens_never_move_characters() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("dist");
    let mut files: Vec<_> = std::fs::read_dir(root.join("css"))
        .unwrap()
        .flatten()
        .map(|e| e.path())
        .filter(|p| p.extension().map_or(false, |x| x == "css"))
        .collect();
    files.push(root.join("styles.css"));
    let mut problems = Vec::new();
    let mut seen_tokens = 0;
    for f in files {
        let css = std::fs::read_to_string(&f).unwrap();
        seen_tokens += css.matches(".tok-").count();
        for (sel, prop) in offending(&css) {
            problems.push(format!("{}: `{sel}` sets `{prop}`", f.file_name().unwrap().to_string_lossy()));
        }
    }
    assert!(seen_tokens > 10, "no .tok-* rules found — did the CSS move?");
    assert!(problems.is_empty(), "token styles that shift the text under the caret:\n{}", problems.join("\n"));
}

#[test]
fn the_check_catches_padding() {
    let css = ".tok-code { color: red; background: blue; border-radius: 3px; padding: 0 3px; }\n\
               /* .tok-x { margin: 1px } */ .tok-bold { font-weight: 700; }";
    let bad = offending(css);
    assert_eq!(bad, vec![(".tok-code".to_string(), "padding".to_string())]);
}

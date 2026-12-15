//! Integration tests for the Markdown pipeline.

use tengwar::markdown::{html_escape, preprocess_wikilinks, render_markdown};

/* ── Wikilink preprocessing ────────────────────────────────── */

#[test]
fn wikilink_plain() {
    assert_eq!(
        preprocess_wikilinks("see [[Welcome]] for details"),
        "see [Welcome](wiki:Welcome) for details"
    );
}

#[test]
fn wikilink_with_space_in_target() {
    // CommonMark rejects spaces in bare link destinations, so the
    // preprocessor has to wrap the URL in <>.
    assert_eq!(
        preprocess_wikilinks("## [[Big O Notation]]"),
        "## [Big O Notation](<wiki:Big O Notation>)"
    );
}

#[test]
fn wikilink_with_display_alias() {
    assert_eq!(
        preprocess_wikilinks("[[target|Display Text]]"),
        "[Display Text](wiki:target)"
    );
}

#[test]
fn wikilink_inline_code_untouched() {
    let out = preprocess_wikilinks("use `[[NotALink]]` literally");
    assert!(out.contains("`[[NotALink]]`"), "got: {out}");
    assert!(!out.contains("](wiki:"), "inline code was rewritten: {out}");
}

#[test]
fn wikilink_fenced_block_untouched() {
    let src = "```\n[[NotALink]]\n```\n";
    let out = preprocess_wikilinks(src);
    assert!(out.contains("[[NotALink]]"));
    assert!(!out.contains("](wiki:"), "fenced block was rewritten: {out}");
}

#[test]
fn wikilink_tilde_fence_untouched() {
    let out = preprocess_wikilinks("~~~\n[[NotALink]]\n~~~\n");
    assert!(out.contains("[[NotALink]]"));
}

#[test]
fn wikilink_unterminated_ignored() {
    assert_eq!(preprocess_wikilinks("[[oops"), "[[oops");
}

#[test]
fn wikilink_empty_target_ignored() {
    assert_eq!(preprocess_wikilinks("[[]] and [[  ]]"), "[[]] and [[  ]]");
}

/* ── HTML escaping ─────────────────────────────────────────── */

#[test]
fn html_escape_covers_four_chars() {
    assert_eq!(html_escape("<script>"), "&lt;script&gt;");
    assert_eq!(html_escape("a & b"), "a &amp; b");
    assert_eq!(html_escape(r#"say "hi""#), "say &quot;hi&quot;");
}

/* ── Whole pipeline ────────────────────────────────────────── */

#[test]
fn render_heading() {
    let out = render_markdown("# Title".to_string());
    assert!(out.contains("<h1"), "got: {out}");
    assert!(out.contains("Title"));
}

#[test]
fn render_task_list() {
    let out = render_markdown("- [x] done\n- [ ] todo".to_string());
    assert!(out.contains("task-list"), "got: {out}");
    assert!(out.contains(r#"type="checkbox""#));
}

#[test]
fn render_wikilink_roundtrip() {
    let out = render_markdown("see [[Welcome]]".to_string());
    assert!(out.contains(r#"href="wiki:Welcome""#), "got: {out}");
}

#[test]
fn render_wikilink_with_space() {
    let out = render_markdown("## [[Big O Notation]]".to_string());
    // pulldown-cmark percent-encodes the space in the URL per the
    // HTML spec. The frontend must decode it back before resolving
    // against the file list — see 04-preview-interactive.js.
    assert!(
        out.contains(r#"href="wiki:Big%20O%20Notation""#),
        "got: {out}"
    );
}

#[test]
fn render_inline_code_is_not_a_wikilink() {
    let out = render_markdown("use `[[NotALink]]` literally".to_string());
    assert!(out.contains("<code>[[NotALink]]</code>"), "got: {out}");
    assert!(!out.contains("wiki:NotALink"), "inline code became a link: {out}");
}

#[test]
fn render_mermaid_block_emits_placeholder() {
    let out = render_markdown("```mermaid\ngraph TD\nA-->B\n```".to_string());
    assert!(out.contains(r#"class="diagram""#), "got: {out}");
    assert!(out.contains("data-mermaid="));
}
#[test]
fn mermaid_blocks_are_numbered_apart_from_drawings() {
    let html = render_markdown(
        "```mermaid\npie\n  A : 1\n```\n\n```drawing\nrect a 0,0 10x10\n```\n\n```mermaid\npie\n  B : 2\n```\n".to_string(),
    );
    assert!(html.contains(r#"data-diagram-index="0""#), "{html}");
    assert!(html.contains(r#"data-diagram-index="1""#), "{html}");
    assert!(html.contains(r#"data-drawing-index="0""#), "{html}");
    assert!(!html.contains(r#"data-diagram-index="2""#), "{html}");
}

#[test]
fn render_drawing_block_emits_indexed_placeholder() {
    let html = render_markdown("```drawing\nrect a 0,0 10x10\n```\n\ntext\n\n```drawing\n```\n".to_string());
    assert!(html.contains(r#"class="diagram drawing""#));
    assert!(html.contains(r#"data-drawing-index="0""#));
    assert!(html.contains(r#"data-drawing-index="1""#));
    assert!(html.contains("data-mermaid=\"drawing\nrect a 0,0 10x10\n\""));
}

#[test]
fn mermaid_info_string_with_extra_words() {
    let html = render_markdown("```mermaid title=x\ngraph TD\nA-->B\n```\n".to_string());
    assert!(html.contains(r#"class="diagram""#));
}

#[test]
fn drawing_source_is_attribute_escaped() {
    let html = render_markdown("```drawing\nrect a 0,0 10x10 \"<b>&\"\n```\n".to_string());
    assert!(html.contains("&quot;&lt;b&gt;&amp;&quot;"));
}

/* ── Math ──────────────────────────────────────────────────── */

#[test]
fn plain_brackets_in_math_do_not_stretch() {
    // As in LaTeX, only \left … \right grows with its content. Browsers stretch an
    // <mo>(</mo> without attributes to the height of the whole row, so `f(t)` next to
    // an integral got parentheses as tall as the integral.
    let html = render_markdown(r"$$\frac{d}{dx}\left( \int_a^x f(t)\,dt \right) = f(x) + [y] + \{z\}$$".into());
    assert_eq!(html.matches(r#"<mo stretchy="true" form="prefix">(</mo>"#).count(), 1, "{html}");
    assert_eq!(html.matches(r#"<mo stretchy="true" form="postfix">)</mo>"#).count(), 1, "{html}");
    for d in ["(", ")", "[", "]", "{", "}"] {
        assert!(html.contains(&format!(r#"<mo stretchy="false">{d}</mo>"#)), "{d} in {html}");
        assert!(!html.contains(&format!("<mo>{d}</mo>")), "{d} in {html}");
    }
}

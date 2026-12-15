pub(crate) fn esc(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}
pub(crate) fn err(msg: &str) -> String {
    format!(r##"<div class="error">{}</div>"##, esc(msg))
}
pub(crate) fn svg_start(w: f64, h: f64) -> String {
    let styles = r##"<style>
      .d-t { fill: var(--d-fg, #1a2029); }
      .d-tm { fill: var(--d-muted, #6e7a89); }
      .d-ta { fill: var(--d-accent, #5f7de0); }
      .d-ta2 { fill: var(--d-accent2, #d18616); }
      .d-fg { fill: var(--d-fg, #1a2029); }
      .d-b { fill: var(--d-box, #eef3ff); stroke: var(--d-stroke, #c5cdd8); stroke-width: 1.2; }
      .d-b2 { fill: var(--d-box2, #fff4e0); stroke: var(--d-stroke2, #e5d0a8); stroke-width: 1.4; }
      .d-b3 { fill: var(--d-box3, #eafcf0); stroke: var(--d-stroke3, #a8d9b8); stroke-width: 1.4; }
      .d-b4 { fill: var(--d-box4, #f3eaff); stroke: var(--d-stroke, #c5cdd8); stroke-width: 1.4; }
      .d-bg { fill: var(--d-bg, #ffffff); }
      .d-l { stroke: var(--d-accent, #5f7de0); fill: none; stroke-width: 1.6; }
      .d-l2 { stroke: var(--d-accent2, #d18616); fill: none; stroke-width: 1.6; }
      .d-lm { stroke: var(--d-muted, #6e7a89); fill: none; stroke-width: 1; }
      .d-lg { stroke: var(--d-grid, #e6e8eb); fill: none; }
      .d-dash { stroke-dasharray: 6,4; }
      .d-dash-sm { stroke-dasharray: 3,3; }
      .d-thin { stroke-width: 1; }
      .d-thick { stroke-width: 2; }
      .d-bold { font-weight: 600; }
      .d-mono { font-family: 'SFMono-Regular', Consolas, monospace; }
      .d-mark-arrow { fill: var(--d-accent, #5f7de0); }
      .d-mark-arrow2 { fill: var(--d-accent2, #d18616); }
      .d-mark-tri { fill: var(--d-bg, #ffffff); stroke: var(--d-accent, #5f7de0); stroke-width: 1.4; }
      .d-mark-open { fill: var(--d-bg, #ffffff); stroke: var(--d-muted, #6e7a89); stroke-width: 1.4; }
      .d-lbl { fill: var(--d-bg, #ffffff); fill-opacity: 0.92; stroke: none; }
      svg text { fill: var(--d-fg, #1a2029); font-family: Inter, system-ui, sans-serif; }
    </style>"##;
    format!(
        r##"<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="{h}" viewBox="0 0 {w} {h}" style="font-family:Inter,system-ui,sans-serif;background:var(--d-bg, #ffffff);">{styles}"##,
        w = n(w),
        h = n(h)
    )
}
/* ═══════════════════════════════════════════════════════════════
   NUMBERS
   ═══════════════════════════════════════════════════════════════ */

/// Compact coordinate formatting: at most two decimals, no trailing
/// zeros, never "-0". Keeps the generated SVG small and diff-friendly.
pub(crate) fn n(v: f64) -> String {
    if !v.is_finite() {
        return "0".into();
    }
    let r = (v * 100.0).round() / 100.0;
    if r == r.trunc() {
        format!("{}", r as i64)
    } else {
        let s = format!("{:.2}", r);
        s.trim_end_matches('0').trim_end_matches('.').to_string()
    }
}

/* ═══════════════════════════════════════════════════════════════
   TEXT METRICS
   There are no font metrics on the Rust side, so widths are
   estimated from a per-character table that roughly matches common
   sans-serif UI fonts (Inter, Segoe UI, Helvetica). The drawing
   editor (dist/js/40-drawing.js) uses the identical table, so line
   breaks are the same in the editor, the preview and the export.
   ═══════════════════════════════════════════════════════════════ */

/// Width of one character in em.
pub(crate) fn char_em(c: char) -> f64 {
    match c {
        ' ' => 0.28,
        'i' | 'l' | 'j' | '\'' | '.' | ',' | ':' | ';' | '!' | '|' => 0.26,
        'f' | 't' | 'r' | 'I' | '[' | ']' | '(' | ')' | '-' | '/' | '\\' | '`' => 0.36,
        'm' | 'w' => 0.84,
        'M' | 'W' | '@' | '%' => 0.9,
        '0'..='9' => 0.57,
        'A'..='Z' => 0.68,
        'a'..='z' => 0.55,
        '_' | '#' | '$' | '&' | '+' | '<' | '>' | '=' | '~' | '^' | '*' | '"' | '?' => 0.58,
        _ => {
            let u = c as u32;
            let wide = (0x1100..=0x115F).contains(&u)
                || (0x2E80..=0xA4CF).contains(&u)
                || (0xAC00..=0xD7A3).contains(&u)
                || (0xF900..=0xFAFF).contains(&u)
                || (0xFE30..=0xFE4F).contains(&u)
                || (0xFF00..=0xFF60).contains(&u)
                || (0x1F300..=0x1FAFF).contains(&u);
            if wide {
                1.0
            } else if c.is_uppercase() {
                0.68
            } else {
                0.56
            }
        }
    }
}

/// Estimated rendered width of `s` at font size `size` (px).
pub(crate) fn text_width(s: &str, size: f64) -> f64 {
    s.chars().map(char_em).sum::<f64>() * size
}

/// Width of monospace text (`.d-mono`), ~0.6 em per character.
pub(crate) fn mono_width(s: &str, size: f64) -> f64 {
    s.chars().count() as f64 * 0.61 * size
}

/// Splits a label into lines on `\n`, `<br>`, `<br/>` and `<br />`
/// (Mermaid's line-break syntax).
pub(crate) fn split_br(s: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut cur = String::new();
    let lower = s.to_lowercase();
    let bytes = s.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'\n' {
            out.push(std::mem::take(&mut cur));
            i += 1;
            continue;
        }
        if bytes[i] == b'<' {
            let rest = &lower[i..];
            let mut matched = 0;
            for pat in ["<br/>", "<br />", "<br>"] {
                if rest.starts_with(pat) {
                    matched = pat.len();
                    break;
                }
            }
            if matched > 0 {
                out.push(std::mem::take(&mut cur));
                i += matched;
                continue;
            }
        }
        let ch = s[i..].chars().next().unwrap();
        cur.push(ch);
        i += ch.len_utf8();
    }
    out.push(cur);
    out
}

/// Greedy word wrap. Explicit line breaks are kept; words longer than
/// the available width are broken by characters.
pub(crate) fn wrap_text(s: &str, size: f64, max_width: f64) -> Vec<String> {
    let mut lines = Vec::new();
    for para in s.split('\n') {
        if max_width <= 0.0 || text_width(para, size) <= max_width {
            lines.push(para.to_string());
            continue;
        }
        let mut cur = String::new();
        for word in para.split(' ') {
            let candidate = if cur.is_empty() { word.to_string() } else { format!("{cur} {word}") };
            if text_width(&candidate, size) <= max_width {
                cur = candidate;
                continue;
            }
            if !cur.is_empty() {
                lines.push(std::mem::take(&mut cur));
            }
            if text_width(word, size) <= max_width {
                cur = word.to_string();
            } else {
                // Break an over-long word by characters.
                for ch in word.chars() {
                    let mut probe = cur.clone();
                    probe.push(ch);
                    if !cur.is_empty() && text_width(&probe, size) > max_width {
                        lines.push(std::mem::take(&mut cur));
                    }
                    cur.push(ch);
                }
            }
        }
        lines.push(cur);
    }
    lines
}

/// Several `<text>` lines, vertically centred on `cy`.
/// `attrs` is pasted verbatim into each `<text>` element.
pub(crate) fn text_lines(x: f64, cy: f64, lines: &[String], size: f64, attrs: &str) -> String {
    let lh = size * 1.25;
    let total = lh * lines.len() as f64;
    let mut y = cy - total / 2.0 + lh / 2.0 + size * 0.35;
    let mut out = String::new();
    for line in lines {
        out.push_str(&format!(
            r##"<text x="{}" y="{}" font-size="{}" {attrs}>{}</text>"##,
            n(x),
            n(y),
            n(size),
            esc(line)
        ));
        y += lh;
    }
    out
}

/// A label with a background plate, centred on (x, y). Used for edge
/// labels so they stay readable on top of lines.
/// Size of the plate `edge_label` draws (0×0 for no label).
pub(crate) fn edge_label_size(label: &str, size: f64) -> (f64, f64) {
    if label.is_empty() {
        return (0.0, 0.0);
    }
    let lines = split_br(label);
    let w = lines.iter().map(|l| text_width(l, size)).fold(0.0_f64, f64::max) + 10.0;
    (w, lines.len() as f64 * size * 1.25 + 4.0)
}

pub(crate) fn edge_label(x: f64, y: f64, label: &str, size: f64) -> String {
    if label.is_empty() {
        return String::new();
    }
    let lines = split_br(label);
    let (w, h) = edge_label_size(label, size);
    let mut s = format!(
        r##"<rect x="{}" y="{}" width="{}" height="{}" rx="3" class="d-lbl"/>"##,
        n(x - w / 2.0),
        n(y - h / 2.0),
        n(w),
        n(h)
    );
    s.push_str(&text_lines(x, y, &lines, size, r##"text-anchor="middle" class="d-tm""##));
    s
}

/* ═══════════════════════════════════════════════════════════════
   GEOMETRY
   ═══════════════════════════════════════════════════════════════ */

/// Outline used for clipping edges at node boundaries.
#[derive(Clone, Copy, PartialEq, Debug)]
pub(crate) enum Outline {
    Rect,
    Diamond,
    Ellipse,
}

/// Point where the ray from the node centre (cx, cy) toward (tx, ty)
/// leaves the node outline. `hw`/`hh` are the half width/height.
pub(crate) fn boundary_point(
    outline: Outline,
    cx: f64,
    cy: f64,
    hw: f64,
    hh: f64,
    tx: f64,
    ty: f64,
) -> (f64, f64) {
    let dx = tx - cx;
    let dy = ty - cy;
    if dx.abs() < 1e-9 && dy.abs() < 1e-9 {
        return (cx, cy);
    }
    let hw = hw.max(0.5);
    let hh = hh.max(0.5);
    let t = match outline {
        Outline::Rect => {
            let tx_ = if dx.abs() > 1e-9 { hw / dx.abs() } else { f64::INFINITY };
            let ty_ = if dy.abs() > 1e-9 { hh / dy.abs() } else { f64::INFINITY };
            tx_.min(ty_)
        }
        Outline::Diamond => 1.0 / (dx.abs() / hw + dy.abs() / hh),
        Outline::Ellipse => 1.0 / ((dx / hw).powi(2) + (dy / hh).powi(2)).sqrt(),
    };
    (cx + dx * t, cy + dy * t)
}

/// Arrowhead / end decoration at `tip`. `from` is any point on the
/// line before the tip (it fixes the direction). Returns the SVG and
/// the distance by which the line has to be shortened so the stroke
/// does not poke through a filled head.
///
/// `kind`: arrow | open | triangle | diamond | odiamond | circle |
///         ocircle | cross. `fill`/`stroke` are CSS colours.
pub(crate) fn end_marker(
    tip: (f64, f64),
    from: (f64, f64),
    kind: &str,
    size: f64,
    fill: &str,
    stroke: &str,
) -> (String, f64) {
    let (dx, dy) = (tip.0 - from.0, tip.1 - from.1);
    let len = (dx * dx + dy * dy).sqrt();
    if len < 1e-9 || kind.is_empty() || kind == "none" {
        return (String::new(), 0.0);
    }
    let (ux, uy) = (dx / len, dy / len);
    let (px, py) = (-uy, ux);
    let l = size;
    let w = size * 0.5;
    let pt = |along: f64, side: f64| (tip.0 - ux * along + px * side, tip.1 - uy * along + py * side);
    let poly = |pts: &[(f64, f64)], f: &str| {
        let p: Vec<String> = pts.iter().map(|(x, y)| format!("{},{}", n(*x), n(*y))).collect();
        format!(
            r##"<polygon points="{}" style="fill:{f};stroke:{stroke};stroke-width:1.2;stroke-linejoin:round"/>"##,
            p.join(" ")
        )
    };
    match kind {
        "arrow" => (poly(&[tip, pt(l, w), pt(l * 0.8, 0.0), pt(l, -w)], stroke), l * 0.8),
        "triangle" => (poly(&[tip, pt(l * 1.1, w * 1.1), pt(l * 1.1, -w * 1.1)], fill), l * 1.1),
        "open" => {
            let a = pt(l, w);
            let b = pt(l, -w);
            (
                format!(
                    r##"<polyline points="{},{} {},{} {},{}" style="fill:none;stroke:{stroke};stroke-width:1.5;stroke-linejoin:round;stroke-linecap:round"/>"##,
                    n(a.0), n(a.1), n(tip.0), n(tip.1), n(b.0), n(b.1)
                ),
                0.0,
            )
        }
        "diamond" | "odiamond" => {
            let f = if kind == "diamond" { stroke } else { fill };
            (poly(&[tip, pt(l * 0.9, w * 0.9), pt(l * 1.8, 0.0), pt(l * 0.9, -w * 0.9)], f), l * 1.8)
        }
        "circle" | "ocircle" => {
            let r = size * 0.38;
            let c = pt(r, 0.0);
            let f = if kind == "circle" { stroke } else { fill };
            (
                format!(
                    r##"<circle cx="{}" cy="{}" r="{}" style="fill:{f};stroke:{stroke};stroke-width:1.2"/>"##,
                    n(c.0), n(c.1), n(r)
                ),
                r * 2.0,
            )
        }
        "cross" => {
            let c = pt(size * 0.5, 0.0);
            let r = size * 0.4;
            (
                format!(
                    r##"<path d="M{},{} L{},{} M{},{} L{},{}" style="fill:none;stroke:{stroke};stroke-width:1.8;stroke-linecap:round"/>"##,
                    n(c.0 - r), n(c.1 - r), n(c.0 + r), n(c.1 + r),
                    n(c.0 - r), n(c.1 + r), n(c.0 + r), n(c.1 - r)
                ),
                0.0,
            )
        }
        _ => (String::new(), 0.0),
    }
}

/// Moves `p` toward `q` by `d` (used to shorten a line for a marker).
pub(crate) fn pull_back(p: (f64, f64), q: (f64, f64), d: f64) -> (f64, f64) {
    let (dx, dy) = (q.0 - p.0, q.1 - p.1);
    let len = (dx * dx + dy * dy).sqrt();
    if len < 1e-9 || d <= 0.0 {
        return p;
    }
    let t = (d / len).min(0.95);
    (p.0 + dx * t, p.1 + dy * t)
}

/// SVG path through `pts`. With `smooth`, consecutive segments are
/// joined by quadratic curves at the interior points (like Mermaid's
/// rounded edges); otherwise a plain polyline.
pub(crate) fn path_through(pts: &[(f64, f64)], smooth: bool) -> String {
    if pts.is_empty() {
        return String::new();
    }
    let mut d = format!("M{},{}", n(pts[0].0), n(pts[0].1));
    if pts.len() == 1 {
        return d;
    }
    if !smooth || pts.len() == 2 {
        for p in &pts[1..] {
            d.push_str(&format!(" L{},{}", n(p.0), n(p.1)));
        }
        return d;
    }
    for i in 1..pts.len() - 1 {
        let (p0, p1, p2) = (pts[i - 1], pts[i], pts[i + 1]);
        let r = 18.0_f64;
        let a = pull_back(p1, p0, r.min(dist(p0, p1) / 2.0));
        let b = pull_back(p1, p2, r.min(dist(p1, p2) / 2.0));
        d.push_str(&format!(
            " L{},{} Q{},{} {},{}",
            n(a.0), n(a.1), n(p1.0), n(p1.1), n(b.0), n(b.1)
        ));
    }
    let last = pts[pts.len() - 1];
    d.push_str(&format!(" L{},{}", n(last.0), n(last.1)));
    d
}

pub(crate) fn dist(a: (f64, f64), b: (f64, f64)) -> f64 {
    ((a.0 - b.0).powi(2) + (a.1 - b.1).powi(2)).sqrt()
}

/// Point at the middle (by length) of a polyline.
pub(crate) fn polyline_mid(pts: &[(f64, f64)]) -> (f64, f64) {
    if pts.is_empty() {
        return (0.0, 0.0);
    }
    if pts.len() == 1 {
        return pts[0];
    }
    let total: f64 = pts.windows(2).map(|w| dist(w[0], w[1])).sum();
    let mut acc = 0.0;
    for w in pts.windows(2) {
        let l = dist(w[0], w[1]);
        if acc + l >= total / 2.0 && l > 1e-9 {
            let t = (total / 2.0 - acc) / l;
            return (w[0].0 + (w[1].0 - w[0].0) * t, w[0].1 + (w[1].1 - w[0].1) * t);
        }
        acc += l;
    }
    pts[pts.len() - 1]
}

/* ═══════════════════════════════════════════════════════════════
   PARSING HELPERS
   ═══════════════════════════════════════════════════════════════ */

/// Strips one pair of surrounding double quotes.
pub(crate) fn unquote(s: &str) -> String {
    let t = s.trim();
    if t.len() >= 2 && t.starts_with('"') && t.ends_with('"') {
        t[1..t.len() - 1].to_string()
    } else {
        t.to_string()
    }
}

/// Splits on `sep` outside of double quotes and (), [], {} nesting.
pub(crate) fn split_outside(s: &str, sep: char) -> Vec<String> {
    let mut parts = Vec::new();
    let mut cur = String::new();
    let mut in_q = false;
    let mut depth: i32 = 0;
    for c in s.chars() {
        if c == '"' {
            in_q = !in_q;
        } else if !in_q {
            match c {
                '(' | '[' | '{' => depth += 1,
                ')' | ']' | '}' => depth -= 1,
                _ => {}
            }
            if c == sep && depth <= 0 {
                parts.push(std::mem::take(&mut cur));
                continue;
            }
        }
        cur.push(c);
    }
    parts.push(cur);
    parts
}

/// Value of `key: value` / `key: "quoted value"` options such as
/// `commit id: "Fix bug" tag: "v1.0"`. Returns None if absent.
pub(crate) fn option_value(line: &str, key: &str) -> Option<String> {
    let needle = format!("{key}:");
    let mut search = 0;
    while let Some(pos) = line[search..].find(&needle) {
        let abs = search + pos;
        // Must start a token (not be the tail of another key).
        let ok_start = abs == 0 || !line[..abs].ends_with(|c: char| c.is_alphanumeric() || c == '_');
        if ok_start {
            let rest = line[abs + needle.len()..].trim_start();
            if let Some(stripped) = rest.strip_prefix('"') {
                let end = stripped.find('"').unwrap_or(stripped.len());
                return Some(stripped[..end].to_string());
            }
            let end = rest.find(char::is_whitespace).unwrap_or(rest.len());
            return Some(rest[..end].trim_end_matches(',').to_string());
        }
        search = abs + needle.len();
    }
    None
}

/// Keeps only characters that are safe inside an inline CSS value
/// (colours, lengths, simple functions). Prevents style injection
/// from user supplied `style` / `classDef` lines.
pub(crate) fn css_safe(v: &str) -> String {
    v.chars()
        .filter(|c| c.is_ascii_alphanumeric() || matches!(c, '#' | '.' | ',' | '%' | '(' | ')' | ' ' | '-' | '_'))
        .collect::<String>()
        .trim()
        .to_string()
}

/// Mermaid style list (`fill:#f9f,stroke:#333,stroke-width:4px,color:red`)
/// → (shape css, text css).
pub(crate) fn mermaid_style(spec: &str) -> (String, String) {
    let mut shape = String::new();
    let mut text = String::new();
    for part in spec.split([',', ';']) {
        let Some((k, v)) = part.split_once(':') else { continue };
        let k = k.trim().to_lowercase();
        let v = css_safe(v);
        if v.is_empty() {
            continue;
        }
        match k.as_str() {
            "fill" | "stroke" | "stroke-width" | "stroke-dasharray" | "opacity" | "fill-opacity" | "stroke-opacity" => {
                shape.push_str(&format!("{k}:{v};"));
            }
            "color" => text.push_str(&format!("fill:{v};")),
            "font-weight" | "font-style" | "font-size" => text.push_str(&format!("{k}:{v};")),
            _ => {}
        }
    }
    (shape, text)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn number_format() {
        assert_eq!(n(1.0), "1");
        assert_eq!(n(1.5), "1.5");
        assert_eq!(n(1.234), "1.23");
        assert_eq!(n(-0.001), "0");
        assert_eq!(n(10.10), "10.1");
    }

    #[test]
    fn br_split() {
        assert_eq!(split_br("a<br>b<BR/>c<br />d"), vec!["a", "b", "c", "d"]);
        assert_eq!(split_br("x"), vec!["x"]);
    }

    #[test]
    fn wrap_respects_width() {
        let lines = wrap_text("one two three four five six", 14.0, 60.0);
        assert!(lines.len() > 1);
        for l in &lines {
            assert!(text_width(l, 14.0) <= 60.0 || !l.contains(' '));
        }
    }

    #[test]
    fn options() {
        assert_eq!(option_value(r#"commit id: "Fix bug" tag: "v1""#, "id").as_deref(), Some("Fix bug"));
        assert_eq!(option_value(r#"commit id: "Fix bug" tag: "v1""#, "tag").as_deref(), Some("v1"));
        assert_eq!(option_value("branch dev order: 2", "order").as_deref(), Some("2"));
        assert_eq!(option_value("commit", "id"), None);
    }

    #[test]
    fn css_is_sanitised() {
        let (s, t) = mermaid_style("fill:#f9f,stroke:#333;color:red</style><x");
        assert_eq!(s, "fill:#f9f;stroke:#333;");
        assert_eq!(t, "fill:redstylex;");
    }

    #[test]
    fn boundary() {
        let (x, y) = boundary_point(Outline::Rect, 0.0, 0.0, 10.0, 5.0, 100.0, 0.0);
        assert!((x - 10.0).abs() < 1e-9 && y.abs() < 1e-9);
        let (x, y) = boundary_point(Outline::Diamond, 0.0, 0.0, 10.0, 10.0, 10.0, 10.0);
        assert!((x - 5.0).abs() < 1e-9 && (y - 5.0).abs() < 1e-9);
    }
}

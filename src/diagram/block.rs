//! Block diagram (`block-beta`): a grid of blocks with column spans,
//! `space`, nested `block:id:span … end` groups and arrows.

use std::collections::HashMap;

use super::common::{
    boundary_point, edge_label, end_marker, err, esc, n, pull_back, svg_start, text_lines, text_width, unquote,
    wrap_text, Outline,
};

#[derive(Clone, Copy, PartialEq, Debug)]
enum Shape {
    Rect,
    Round,
    Stadium,
    Circle,
    Diamond,
    Hexagon,
    Cylinder,
    Subroutine,
}

#[derive(Clone, Debug)]
enum Item {
    Block { id: String, span: usize },
    Space { span: usize },
    Group { span: usize, columns: Option<usize>, items: Vec<Item> },
}

#[derive(Default)]
struct Model {
    labels: HashMap<String, (String, Shape)>,
    columns: Option<usize>,
    items: Vec<Item>,
    edges: Vec<(String, String, String, bool)>, // from, to, label, arrow
}

fn tokenize(line: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut cur = String::new();
    let mut depth = 0i32;
    let mut in_q = false;
    for c in line.chars() {
        match c {
            '"' => {
                in_q = !in_q;
                cur.push(c);
            }
            '[' | '(' | '{' if !in_q => {
                depth += 1;
                cur.push(c);
            }
            ']' | ')' | '}' if !in_q => {
                depth -= 1;
                cur.push(c);
            }
            ' ' | '\t' if depth <= 0 && !in_q => {
                if !cur.is_empty() {
                    out.push(std::mem::take(&mut cur));
                }
            }
            _ => cur.push(c),
        }
    }
    if !cur.is_empty() {
        out.push(cur);
    }
    out
}

/// `id["text"]:2` → (id, Some(text, shape), span)
fn parse_block(tok: &str) -> Option<(String, Option<(String, Shape)>, usize)> {
    let (body, span) = match tok.rfind(':') {
        Some(p) if tok[p + 1..].chars().all(|c| c.is_ascii_digit()) && p + 1 < tok.len() => {
            (&tok[..p], tok[p + 1..].parse().unwrap_or(1))
        }
        _ => (tok, 1),
    };
    let id_end = body.find(|c: char| !(c.is_alphanumeric() || c == '_' || c == '-' || c == '.')).unwrap_or(body.len());
    let id = &body[..id_end];
    if id.is_empty() {
        return None;
    }
    let rest = &body[id_end..];
    const SHAPES: &[(&str, &str, Shape)] = &[
        ("((", "))", Shape::Circle),
        ("([", "])", Shape::Stadium),
        ("[[", "]]", Shape::Subroutine),
        ("[(", ")]", Shape::Cylinder),
        ("{{", "}}", Shape::Hexagon),
        ("[", "]", Shape::Rect),
        ("(", ")", Shape::Round),
        ("{", "}", Shape::Diamond),
    ];
    for (o, c, s) in SHAPES {
        if rest.starts_with(o) && rest.ends_with(c) && rest.len() >= o.len() + c.len() {
            return Some((id.to_string(), Some((unquote(&rest[o.len()..rest.len() - c.len()]), *s)), span.max(1)));
        }
    }
    if rest.is_empty() {
        Some((id.to_string(), None, span.max(1)))
    } else {
        None
    }
}

fn parse(lines: &[&str]) -> Model {
    let mut m = Model::default();
    // Stack of (items, columns, span) under construction.
    let mut stack: Vec<(Vec<Item>, Option<usize>, usize)> = vec![(Vec::new(), None, 1)];
    for raw in lines {
        let line = raw.trim();
        if line.is_empty() {
            continue;
        }
        if line == "end" {
            if stack.len() > 1 {
                let (items, cols, span) = stack.pop().unwrap();
                stack.last_mut().unwrap().0.push(Item::Group { span, columns: cols, items });
            }
            continue;
        }
        if let Some(c) = line.strip_prefix("columns ") {
            if let Ok(v) = c.trim().parse::<usize>() {
                stack.last_mut().unwrap().1 = Some(v.max(1));
            }
            continue;
        }
        if let Some(rest) = line.strip_prefix("block") {
            if rest.is_empty() || rest.starts_with(':') {
                let mut parts = rest.trim_start_matches(':').split(':');
                let _id = parts.next();
                let span = parts.next().and_then(|s| s.parse().ok()).unwrap_or(1);
                stack.push((Vec::new(), None, span));
                continue;
            }
        }
        if line.starts_with("classDef ") || line.starts_with("class ") || line.starts_with("style ") {
            continue;
        }
        // Edges: `a --> b`, `a -- "label" --> b`, `a --- b`.
        if line.contains("--") {
            let (from, rest) = match line.find("--") {
                Some(p) => (line[..p].trim(), &line[p..]),
                None => continue,
            };
            let mut label = String::new();
            let mut rest = rest.trim_start_matches('-');
            if rest.trim_start().starts_with('"') {
                let r = rest.trim_start();
                let end = r[1..].find('"').map(|e| e + 1).unwrap_or(r.len() - 1);
                label = r[1..end].to_string();
                rest = r[end + 1..].trim_start().trim_start_matches('-');
            }
            let arrow = rest.starts_with('>');
            let to = rest.trim_start_matches('>').trim();
            for side in [from, to] {
                for tok in tokenize(side) {
                    if let Some((id, def, _)) = parse_block(&tok) {
                        if let Some(d) = def {
                            m.labels.insert(id.clone(), d);
                        }
                        let exists = |items: &Vec<Item>| -> bool {
                            fn walk(items: &[Item], id: &str) -> bool {
                                items.iter().any(|it| match it {
                                    Item::Block { id: i, .. } => i == id,
                                    Item::Group { items, .. } => walk(items, id),
                                    _ => false,
                                })
                            }
                            walk(items, &id)
                        };
                        if !stack.iter().any(|s| exists(&s.0)) {
                            stack.last_mut().unwrap().0.push(Item::Block { id, span: 1 });
                        }
                    }
                }
            }
            let fid = tokenize(from).last().and_then(|t| parse_block(t)).map(|b| b.0);
            let tid = tokenize(to).first().and_then(|t| parse_block(t)).map(|b| b.0);
            if let (Some(f), Some(t)) = (fid, tid) {
                m.edges.push((f, t, label, arrow));
            }
            continue;
        }
        for tok in tokenize(line) {
            if tok == "space" || tok.starts_with("space:") {
                let span = tok.strip_prefix("space:").and_then(|s| s.parse().ok()).unwrap_or(1);
                stack.last_mut().unwrap().0.push(Item::Space { span });
                continue;
            }
            if let Some((id, def, span)) = parse_block(&tok) {
                if let Some(d) = def {
                    m.labels.insert(id.clone(), d);
                }
                stack.last_mut().unwrap().0.push(Item::Block { id, span });
            }
        }
    }
    while stack.len() > 1 {
        let (items, cols, span) = stack.pop().unwrap();
        stack.last_mut().unwrap().0.push(Item::Group { span, columns: cols, items });
    }
    let (items, cols, _) = stack.pop().unwrap();
    m.items = items;
    m.columns = cols;
    m
}

const GAP: f64 = 14.0;
const LINE: &str = "var(--d-accent, #5f7de0)";
const BG: &str = "var(--d-bg, #ffffff)";

fn span_of(it: &Item) -> usize {
    match it {
        Item::Block { span, .. } | Item::Space { span } | Item::Group { span, .. } => *span,
    }
}

/// Places `items` into a grid of `cols` columns of width `cell` inside
/// a box starting at (x, y). Returns the used height.
#[allow(clippy::too_many_arguments)]
fn place(
    m: &Model,
    items: &[Item],
    cols: usize,
    x: f64,
    y: f64,
    width: f64,
    out: &mut Vec<(String, f64, f64, f64, f64)>,
    groups: &mut Vec<(f64, f64, f64, f64)>,
    min_h: f64,
) -> f64 {
    let cols = cols.max(1);
    let cell = (width - GAP * (cols as f64 - 1.0)) / cols as f64;
    let mut col = 0usize;
    let mut cy = y;
    let mut row_h: f64 = 0.0;
    let mut row: Vec<(usize, f64)> = Vec::new(); // pending (out index, desired h) for vertical centering
    for it in items {
        let span = span_of(it).min(cols);
        if col + span > cols {
            cy += row_h + GAP;
            col = 0;
            row_h = 0.0;
            row.clear();
        }
        let ix = x + col as f64 * (cell + GAP);
        let w = cell * span as f64 + GAP * (span as f64 - 1.0);
        match it {
            Item::Block { id, .. } => {
                let (label, shape) = m.labels.get(id).cloned().unwrap_or_else(|| (id.clone(), Shape::Rect));
                let lines = wrap_text(&label, 13.0, w - 16.0);
                let mut h = (lines.len() as f64 * 16.0 + 26.0).max(min_h);
                if shape == Shape::Circle || shape == Shape::Diamond {
                    h = h.max(w.min(90.0));
                }
                out.push((id.clone(), ix, cy, w, h));
                row.push((out.len() - 1, h));
                row_h = row_h.max(h);
            }
            Item::Space { .. } => {}
            Item::Group { items, columns, .. } => {
                let inner_cols = columns.unwrap_or_else(|| items.iter().map(span_of).sum::<usize>().max(1));
                let gi = groups.len();
                groups.push((ix, cy, w, 0.0));
                let h = place(m, items, inner_cols, ix + 10.0, cy + 10.0, w - 20.0, out, groups, min_h) + 20.0;
                groups[gi].3 = h;
                row_h = row_h.max(h);
            }
        }
        col += span;
    }
    // Stretch blocks of a row to the row height.
    let _ = row;
    cy + row_h - y
}

pub(crate) fn render_block(lines: &[&str]) -> String {
    let m = parse(lines);
    if m.items.is_empty() {
        return err("No blocks found.");
    }
    let cols = m.columns.unwrap_or_else(|| m.items.iter().map(span_of).sum::<usize>().max(1));
    let max_label = m.labels.values().map(|(l, _)| text_width(l, 13.0)).fold(60.0_f64, f64::max).min(220.0);
    let cell = max_label + 36.0;
    let width = cols as f64 * cell + (cols as f64 - 1.0) * GAP;
    let pad = 24.0;
    let mut out = Vec::new();
    let mut groups = Vec::new();
    let h = place(&m, &m.items, cols, pad, pad, width, &mut out, &mut groups, 48.0);
    let mut svg = svg_start(width + pad * 2.0, h + pad * 2.0);
    for g in &groups {
        svg.push_str(&format!(
            r##"<rect x="{}" y="{}" width="{}" height="{}" rx="8" class="d-b4" style="fill-opacity:0.35"/>"##,
            n(g.0), n(g.1), n(g.2), n(g.3)
        ));
    }
    let pos: HashMap<&str, (f64, f64, f64, f64)> = out.iter().map(|(id, x, y, w, h)| (id.as_str(), (*x, *y, *w, *h))).collect();
    let mut labels = String::new();
    for (f, t, label, arrow) in &m.edges {
        let (Some(a), Some(b)) = (pos.get(f.as_str()), pos.get(t.as_str())) else { continue };
        let ca = (a.0 + a.2 / 2.0, a.1 + a.3 / 2.0);
        let cb = (b.0 + b.2 / 2.0, b.1 + b.3 / 2.0);
        let pa = boundary_point(Outline::Rect, ca.0, ca.1, a.2 / 2.0, a.3 / 2.0, cb.0, cb.1);
        let pb = boundary_point(Outline::Rect, cb.0, cb.1, b.2 / 2.0, b.3 / 2.0, ca.0, ca.1);
        let (mk, inset) = if *arrow { end_marker(pb, pa, "arrow", 10.0, BG, LINE) } else { (String::new(), 0.0) };
        let e = pull_back(pb, pa, inset);
        svg.push_str(&format!(r##"<line x1="{}" y1="{}" x2="{}" y2="{}" class="d-l"/>"##, n(pa.0), n(pa.1), n(e.0), n(e.1)));
        svg.push_str(&mk);
        labels.push_str(&edge_label((pa.0 + pb.0) / 2.0, (pa.1 + pb.1) / 2.0, label, 11.0));
    }
    for (id, x, y, w, h) in &out {
        let (label, shape) = m.labels.get(id).cloned().unwrap_or_else(|| (id.clone(), Shape::Rect));
        let (cx, cy) = (x + w / 2.0, y + h / 2.0);
        match shape {
            Shape::Circle => {
                let r = w.min(*h) / 2.0;
                svg.push_str(&format!(r##"<circle cx="{}" cy="{}" r="{}" class="d-b3"/>"##, n(cx), n(cy), n(r)));
            }
            Shape::Diamond => svg.push_str(&format!(
                r##"<polygon points="{},{} {},{} {},{} {},{}" class="d-b2"/>"##,
                n(cx), n(*y), n(x + w), n(cy), n(cx), n(y + h), n(*x), n(cy)
            )),
            Shape::Hexagon => {
                let i = (h / 2.0).min(w / 4.0);
                svg.push_str(&format!(
                    r##"<polygon points="{},{} {},{} {},{} {},{} {},{} {},{}" class="d-b"/>"##,
                    n(*x), n(cy), n(x + i), n(*y), n(x + w - i), n(*y), n(x + w), n(cy), n(x + w - i), n(y + h), n(x + i), n(y + h)
                ));
            }
            Shape::Cylinder => {
                let ry = 7.0;
                svg.push_str(&format!(
                    r##"<path d="M{x0},{t} A{rx},{ry} 0 0 0 {x1},{t} L{x1},{b} A{rx},{ry} 0 0 1 {x0},{b} Z" class="d-b"/><ellipse cx="{c}" cy="{t}" rx="{rx}" ry="{ry}" class="d-b"/>"##,
                    x0 = n(*x), x1 = n(x + w), t = n(y + ry), b = n(y + h - ry), rx = n(w / 2.0), ry = n(ry), c = n(cx)
                ));
            }
            Shape::Stadium | Shape::Round => {
                let rx = if shape == Shape::Stadium { h / 2.0 } else { 14.0 };
                svg.push_str(&format!(r##"<rect x="{}" y="{}" width="{}" height="{}" rx="{}" class="d-b3"/>"##, n(*x), n(*y), n(*w), n(*h), n(rx)));
            }
            Shape::Subroutine => {
                svg.push_str(&format!(r##"<rect x="{}" y="{}" width="{}" height="{}" rx="3" class="d-b"/>"##, n(*x), n(*y), n(*w), n(*h)));
                svg.push_str(&format!(
                    r##"<path d="M{a},{t} L{a},{b} M{c},{t} L{c},{b}" class="d-lm"/>"##,
                    a = n(x + 8.0), c = n(x + w - 8.0), t = n(*y), b = n(y + h)
                ));
            }
            Shape::Rect => svg.push_str(&format!(r##"<rect x="{}" y="{}" width="{}" height="{}" rx="6" class="d-b"/>"##, n(*x), n(*y), n(*w), n(*h))),
        }
        let lines = wrap_text(&label, 13.0, w - 16.0);
        svg.push_str(&text_lines(cx, cy, &lines, 13.0, r##"text-anchor="middle" font-weight="500" class="d-t""##));
    }
    svg.push_str(&labels);
    svg.push_str("</svg>");
    let _ = esc;
    svg
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn nested_groups_and_no_end_block() {
        let m = parse(&["columns 3", "a[\"A\"] b[\"B\"] c[\"C\"]", "block:group1:2", "d e", "end", "a --> b"]);
        assert_eq!(m.items.len(), 4, "{:?}", m.items);
        assert!(matches!(m.items[3], Item::Group { span: 2, .. }));
        assert_eq!(m.edges.len(), 1);
        let svg = render_block(&["columns 3", "a b c", "block:g:2", "d e", "end", "a --> b"]);
        assert!(!svg.contains(">end<"));
    }

    #[test]
    fn spans_and_space() {
        let m = parse(&["columns 3", "a:2 space b[\"Wide\"]:3"]);
        assert_eq!(m.items.len(), 3);
        assert!(matches!(m.items[0], Item::Block { span: 2, .. }));
        assert!(matches!(m.items[1], Item::Space { span: 1 }));
    }

    #[test]
    fn edges_do_not_duplicate_blocks() {
        let m = parse(&["a b", "a --> b", "b -- \"go\" --> c"]);
        assert_eq!(m.items.len(), 3);
        assert_eq!(m.edges[1].2, "go");
    }
}

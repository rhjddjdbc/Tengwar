//! Mind map renderer: the root sits in the middle, its branches are
//! split between the right and the left side, every branch has its
//! own colour.

use super::common::{err, n, split_br, svg_start, text_lines, text_width, wrap_text};
use super::pie::PALETTE;

#[derive(Clone, Copy, PartialEq, Debug)]
enum Shape {
    Default,
    Square,
    Rounded,
    Circle,
    Bang,
    Cloud,
    Hexagon,
}

#[derive(Clone, Debug)]
struct Node {
    text: String,
    shape: Shape,
    children: Vec<Node>,
}

/// `id[text]`, `id(text)`, `id((text))`, `id))text((`, `id)text(`,
/// `id{{text}}` or plain text.
fn parse_node(raw: &str) -> (String, Shape) {
    let s = raw.trim();
    const DELIMS: &[(&str, &str, Shape)] = &[
        ("((", "))", Shape::Circle),
        ("))", "((", Shape::Bang),
        ("{{", "}}", Shape::Hexagon),
        ("[", "]", Shape::Square),
        ("(", ")", Shape::Rounded),
        (")", "(", Shape::Cloud),
    ];
    let id_end = s.find(|c: char| !(c.is_alphanumeric() || c == '_' || c == '-')).unwrap_or(s.len());
    let rest = &s[id_end..];
    for (open, close, shape) in DELIMS {
        if rest.starts_with(open) && rest.ends_with(close) && rest.len() >= open.len() + close.len() {
            let inner = &rest[open.len()..rest.len() - close.len()];
            return (clean(inner), *shape);
        }
    }
    (clean(s), Shape::Default)
}

fn clean(s: &str) -> String {
    let t = s.trim().trim_matches('"');
    let t = t.strip_prefix('`').and_then(|x| x.strip_suffix('`')).unwrap_or(t);
    t.trim().to_string()
}

fn parse(lines: &[&str]) -> Option<Node> {
    let mut items: Vec<(usize, String, Shape)> = Vec::new();
    for raw in lines {
        let t = raw.trim();
        if t.is_empty() || t.starts_with("::icon(") || t.starts_with(":::") {
            continue;
        }
        let indent = raw.chars().take_while(|c| c.is_whitespace()).count();
        let t = match t.find(":::") {
            Some(p) => &t[..p],
            None => t,
        };
        let (text, shape) = parse_node(t);
        items.push((indent, text, shape));
    }
    if items.is_empty() {
        return None;
    }
    // Build the tree from indentation.
    fn build(items: &[(usize, String, Shape)], i: &mut usize, indent: usize) -> Vec<Node> {
        let mut out = Vec::new();
        while *i < items.len() && items[*i].0 >= indent {
            let (ind, text, shape) = items[*i].clone();
            *i += 1;
            let children = if *i < items.len() && items[*i].0 > ind { build(items, i, items[*i].0) } else { Vec::new() };
            out.push(Node { text, shape, children });
            if *i < items.len() && items[*i].0 < indent {
                break;
            }
        }
        out
    }
    let mut i = 0;
    let first = items[0].0;
    let mut roots = build(&items, &mut i, first);
    while i < items.len() {
        // Dedented garbage: attach as further roots.
        let ind = items[i].0;
        roots.extend(build(&items, &mut i, ind));
    }
    if roots.len() == 1 {
        roots.pop()
    } else {
        Some(Node { text: "Mindmap".into(), shape: Shape::Circle, children: roots })
    }
}

struct Laid {
    text: Vec<String>,
    shape: Shape,
    depth: usize,
    color: usize,
    x: f64,
    y: f64,
    w: f64,
    h: f64,
    parent: Option<usize>,
}

fn size(text: &[String], shape: Shape, depth: usize) -> (f64, f64) {
    let font = if depth == 0 { 16.0 } else { 13.0 };
    let tw = text.iter().map(|l| text_width(l, font)).fold(0.0_f64, f64::max);
    let th = text.len() as f64 * font * 1.25;
    match shape {
        Shape::Circle => {
            let d = (tw + 30.0).max(th + 30.0).max(64.0);
            (d, d)
        }
        Shape::Cloud | Shape::Bang => (tw + 44.0, th + 30.0),
        Shape::Hexagon => (tw + 46.0, th + 20.0),
        _ => (tw + 26.0, th + 16.0),
    }
}

pub(crate) fn render_mindmap(lines: &[&str]) -> String {
    let Some(root) = parse(lines) else { return err("No mindmap detected.") };
    let mut laid: Vec<Laid> = Vec::new();
    let col_gap = 46.0;
    let row_gap = 12.0;

    fn flatten(nd: &Node, depth: usize, color: usize, parent: Option<usize>, out: &mut Vec<Laid>, side: &mut Vec<Vec<usize>>) -> usize {
        let mut text = Vec::new();
        for l in split_br(&nd.text) {
            text.extend(wrap_text(&l, if depth == 0 { 16.0 } else { 13.0 }, 220.0));
        }
        let (w, h) = size(&text, nd.shape, depth);
        let me = out.len();
        out.push(Laid { text, shape: nd.shape, depth, color, x: 0.0, y: 0.0, w, h, parent });
        let kids: Vec<usize> = nd.children.iter().enumerate().map(|(i, c)| {
            let col = if depth == 0 { i } else { color };
            flatten(c, depth + 1, col, Some(me), out, side)
        }).collect();
        while side.len() <= me {
            side.push(Vec::new());
        }
        side[me] = kids;
        me
    }
    let mut children: Vec<Vec<usize>> = Vec::new();
    flatten(&root, 0, 0, None, &mut laid, &mut children);
    while children.len() < laid.len() {
        children.push(Vec::new());
    }

    // Subtree heights.
    fn subtree_h(i: usize, laid: &[Laid], ch: &[Vec<usize>], gap: f64) -> f64 {
        if ch[i].is_empty() {
            return laid[i].h;
        }
        let kids: f64 = ch[i].iter().map(|&c| subtree_h(c, laid, ch, gap)).sum::<f64>() + gap * (ch[i].len() - 1) as f64;
        kids.max(laid[i].h)
    }
    // Split root children into right / left halves by height.
    let root_kids = children[0].clone();
    let heights: Vec<f64> = root_kids.iter().map(|&c| subtree_h(c, &laid, &children, row_gap)).collect();
    let total: f64 = heights.iter().sum();
    let mut right = Vec::new();
    let mut left = Vec::new();
    let mut acc = 0.0;
    for (k, &c) in root_kids.iter().enumerate() {
        if root_kids.len() > 1 && acc + heights[k] / 2.0 > total / 2.0 {
            left.push(c);
        } else {
            right.push(c);
        }
        acc += heights[k];
    }
    // Column widths per depth and side.
    let max_depth = laid.iter().map(|l| l.depth).max().unwrap_or(0);
    fn mark(i: usize, side: i32, ch: &[Vec<usize>], out: &mut Vec<i32>) {
        out[i] = side;
        for &c in &ch[i] {
            mark(c, side, ch, out);
        }
    }
    let mut sides = vec![0i32; laid.len()];
    for &c in &right {
        mark(c, 1, &children, &mut sides);
    }
    for &c in &left {
        mark(c, -1, &children, &mut sides);
    }
    let mut col_w = vec![[0.0f64; 2]; max_depth + 1];
    for (i, l) in laid.iter().enumerate() {
        let s = if sides[i] < 0 { 0 } else { 1 };
        col_w[l.depth][s] = col_w[l.depth][s].max(l.w);
    }
    // Near edge of each depth column (distance from the root centre),
    // per side. Nodes are aligned to that edge, so short labels hug
    // their parent instead of floating in a wide column.
    let root_w = laid[0].w;
    let col_edge = |depth: usize, side: i32| -> f64 {
        let s = if side < 0 { 0 } else { 1 };
        let mut x = root_w / 2.0;
        for d in 1..depth {
            x += col_gap + col_w[d][s];
        }
        x + col_gap
    };
    fn place(i: usize, top: f64, laid: &mut Vec<Laid>, ch: &[Vec<usize>], gap: f64, sides: &[i32], col_edge: &dyn Fn(usize, i32) -> f64) -> f64 {
        let h = subtree_h(i, laid, ch, gap);
        let depth = laid[i].depth;
        let side = sides[i];
        let w = laid[i].w;
        let mut y = top + (h - subtree_h_kids(i, laid, ch, gap)) / 2.0;
        let kids = ch[i].clone();
        let mut ys = Vec::new();
        for c in kids {
            let ch_h = subtree_h(c, laid, ch, gap);
            let cy = place(c, y, laid, ch, gap, sides, col_edge);
            ys.push(cy);
            y += ch_h + gap;
        }
        let cy = if ys.is_empty() { top + h / 2.0 } else { (ys[0] + ys[ys.len() - 1]) / 2.0 };
        let edge = col_edge(depth, side);
        laid[i].x = if side < 0 { -(edge + w / 2.0) } else { edge + w / 2.0 };
        laid[i].y = cy;
        cy
    }
    fn subtree_h_kids(i: usize, laid: &[Laid], ch: &[Vec<usize>], gap: f64) -> f64 {
        if ch[i].is_empty() {
            return laid[i].h;
        }
        ch[i].iter().map(|&c| subtree_h(c, laid, ch, gap)).sum::<f64>() + gap * (ch[i].len() - 1) as f64
    }
    let side_h = |list: &[usize], laid: &[Laid]| -> f64 {
        if list.is_empty() {
            return 0.0;
        }
        list.iter().map(|&c| subtree_h(c, laid, &children, row_gap)).sum::<f64>() + row_gap * (list.len() - 1) as f64
    };
    let hr = side_h(&right, &laid);
    let hl = side_h(&left, &laid);
    let total_h = hr.max(hl).max(laid[0].h);
    let mut y = (total_h - hr) / 2.0;
    let mut ry = Vec::new();
    for &c in &right {
        let hh = subtree_h(c, &laid, &children, row_gap);
        ry.push(place(c, y, &mut laid, &children, row_gap, &sides, &col_edge));
        y += hh + row_gap;
    }
    let mut y = (total_h - hl) / 2.0;
    for &c in &left {
        let hh = subtree_h(c, &laid, &children, row_gap);
        place(c, y, &mut laid, &children, row_gap, &sides, &col_edge);
        y += hh + row_gap;
    }
    laid[0].x = 0.0;
    laid[0].y = total_h / 2.0;

    let min_x = laid.iter().map(|l| l.x - l.w / 2.0).fold(f64::INFINITY, f64::min);
    let max_x = laid.iter().map(|l| l.x + l.w / 2.0).fold(f64::NEG_INFINITY, f64::max);
    let min_y = laid.iter().map(|l| l.y - l.h / 2.0).fold(f64::INFINITY, f64::min);
    let max_y = laid.iter().map(|l| l.y + l.h / 2.0).fold(f64::NEG_INFINITY, f64::max);
    let pad = 24.0;
    let (ox, oy) = (pad - min_x, pad - min_y);
    let w = max_x - min_x + pad * 2.0;
    let h = max_y - min_y + pad * 2.0;

    let mut svg = svg_start(w, h);
    svg.push_str(&format!(r##"<g transform="translate({},{})">"##, n(ox), n(oy)));
    for l in laid.iter() {
        let Some(p) = l.parent else { continue };
        let par = &laid[p];
        let s = if l.x < par.x { -1.0 } else { 1.0 };
        let (x1, y1) = (par.x + s * par.w / 2.0 * if par.depth == 0 { 0.6 } else { 1.0 }, par.y);
        let (x2, y2) = (l.x - s * l.w / 2.0, l.y);
        let mx = (x1 + x2) / 2.0;
        let color = PALETTE[l.color % PALETTE.len()];
        let sw = (3.2 - l.depth as f64 * 0.6).max(1.2);
        svg.push_str(&format!(
            r##"<path d="M{},{} C{},{} {},{} {},{}" style="fill:none;stroke:{color};stroke-width:{};stroke-opacity:0.75"/>"##,
            n(x1), n(y1), n(mx), n(y1), n(mx), n(y2), n(x2), n(y2), n(sw)
        ));
    }
    for l in &laid {
        let (x, y, w_, h_) = (l.x - l.w / 2.0, l.y - l.h / 2.0, l.w, l.h);
        let color = PALETTE[l.color % PALETTE.len()];
        let style = if l.depth == 0 {
            "fill:var(--d-box4, #f3eaff);stroke:var(--d-accent, #5f7de0);stroke-width:2".to_string()
        } else {
            format!("fill:var(--d-bg, #ffffff);stroke:{color};stroke-width:1.6")
        };
        match l.shape {
            Shape::Circle => svg.push_str(&format!(r##"<circle cx="{}" cy="{}" r="{}" style="{style}"/>"##, n(l.x), n(l.y), n(w_ / 2.0))),
            Shape::Hexagon => {
                let i = 14.0;
                svg.push_str(&format!(
                    r##"<polygon points="{},{} {},{} {},{} {},{} {},{} {},{}" style="{style}"/>"##,
                    n(x), n(l.y), n(x + i), n(y), n(x + w_ - i), n(y), n(x + w_), n(l.y), n(x + w_ - i), n(y + h_), n(x + i), n(y + h_)
                ));
            }
            Shape::Cloud => svg.push_str(&cloud(l.x, l.y, w_, h_, &style)),
            Shape::Bang => svg.push_str(&bang(l.x, l.y, w_, h_, &style)),
            Shape::Rounded => svg.push_str(&format!(
                r##"<rect x="{}" y="{}" width="{}" height="{}" rx="{}" style="{style}"/>"##,
                n(x), n(y), n(w_), n(h_), n(h_ / 2.0)
            )),
            Shape::Square => svg.push_str(&format!(r##"<rect x="{}" y="{}" width="{}" height="{}" style="{style}"/>"##, n(x), n(y), n(w_), n(h_))),
            Shape::Default => {
                if l.depth == 0 {
                    svg.push_str(&format!(r##"<rect x="{}" y="{}" width="{}" height="{}" rx="10" style="{style}"/>"##, n(x), n(y), n(w_), n(h_)));
                } else {
                    // Default nodes: just a coloured underline, like Mermaid.
                    svg.push_str(&format!(
                        r##"<rect x="{}" y="{}" width="{}" height="{}" rx="6" style="fill:var(--d-bg, #ffffff);fill-opacity:0.6;stroke:none"/>"##,
                        n(x), n(y), n(w_), n(h_)
                    ));
                    svg.push_str(&format!(
                        r##"<line x1="{}" y1="{}" x2="{}" y2="{}" style="stroke:{color};stroke-width:2.2;stroke-linecap:round"/>"##,
                        n(x + 2.0), n(y + h_), n(x + w_ - 2.0), n(y + h_)
                    ));
                }
            }
        }
        let font = if l.depth == 0 { 16.0 } else { 13.0 };
        let weight = if l.depth <= 1 { "600" } else { "500" };
        svg.push_str(&text_lines(l.x, l.y, &l.text, font, &format!(r##"text-anchor="middle" font-weight="{weight}" class="d-t""##)));
    }
    let _ = ry;
    svg.push_str("</g></svg>");
    svg
}

fn cloud(cx: f64, cy: f64, w: f64, h: f64, style: &str) -> String {
    let (rx, ry) = (w / 2.0, h / 2.0);
    let bumps = 8;
    let mut d = String::new();
    for i in 0..=bumps {
        let a = i as f64 / bumps as f64 * std::f64::consts::TAU;
        let (x, y) = (cx + rx * a.cos(), cy + ry * a.sin());
        if i == 0 {
            d.push_str(&format!("M{},{}", n(x), n(y)));
        } else {
            let am = (i as f64 - 0.5) / bumps as f64 * std::f64::consts::TAU;
            let (qx, qy) = (cx + rx * 1.28 * am.cos(), cy + ry * 1.32 * am.sin());
            d.push_str(&format!(" Q{},{} {},{}", n(qx), n(qy), n(x), n(y)));
        }
    }
    format!(r##"<path d="{d} Z" style="{style}"/>"##)
}

fn bang(cx: f64, cy: f64, w: f64, h: f64, style: &str) -> String {
    let (rx, ry) = (w / 2.0, h / 2.0);
    let spikes = 12;
    let mut pts = Vec::new();
    for i in 0..spikes * 2 {
        let a = i as f64 / (spikes * 2) as f64 * std::f64::consts::TAU;
        let r = if i % 2 == 0 { 1.12 } else { 0.86 };
        pts.push(format!("{},{}", n(cx + rx * r * a.cos()), n(cy + ry * r * a.sin())));
    }
    format!(r##"<polygon points="{}" style="{style}"/>"##, pts.join(" "))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn shapes_and_icons() {
        let root = parse(&["root((mindmap))", "  Tools", "    id)I am a cloud(", "    id2{{hexagon}}", "    ::icon(fa fa-book)", "    a))bang((", "    b[square]"]).unwrap();
        assert_eq!(root.text, "mindmap");
        assert_eq!(root.shape, Shape::Circle);
        let tools = &root.children[0];
        let shapes: Vec<Shape> = tools.children.iter().map(|c| c.shape).collect();
        assert_eq!(shapes, vec![Shape::Cloud, Shape::Hexagon, Shape::Bang, Shape::Square]);
        assert_eq!(tools.children[0].text, "I am a cloud");
    }

    #[test]
    fn labels_with_pipes_survive() {
        let svg = render_mindmap(&["root", "  a | b"]);
        assert!(svg.contains("a | b"));
    }
}

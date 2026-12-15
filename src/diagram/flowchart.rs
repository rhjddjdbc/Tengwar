//! Flowchart / graph renderer.
//!
//! Supports the Mermaid flowchart syntax that is used in practice:
//! all common node shapes, `-->`, `---`, `-.->`, `==>`, `~~~`, `--o`,
//! `--x`, `<-->`, both label styles (`-->|text|` and `-- text -->`),
//! chaining (`A --> B --> C`), `&` (`A & B --> C`), subgraphs (also as
//! edge endpoints), `direction`, `style`, `classDef`, `class`, `:::cls`
//! and `linkStyle`. Layout is layered and honours TD/TB/BT/LR/RL.

use std::collections::HashMap;

use super::common::{Outline, boundary_point, css_safe, edge_label, edge_label_size, end_marker, err, esc, mermaid_style, n, path_through, polyline_mid, pull_back, split_br, svg_start, text_lines, text_width, wrap_text};
use super::layout::{layered, Dir, LEdge, LNode, Opts};

#[derive(Clone, Copy, PartialEq, Debug)]
enum Shape {
    Rect,
    Round,
    Stadium,
    Subroutine,
    Cylinder,
    Circle,
    DoubleCircle,
    Asym,
    Diamond,
    Hexagon,
    Parallelogram,
    ParallelogramAlt,
    Trapezoid,
    TrapezoidAlt,
}

#[derive(Clone, Copy, PartialEq, Debug)]
enum LineKind {
    Solid,
    Dotted,
    Thick,
    Invisible,
}

#[derive(Clone, Copy, PartialEq, Debug)]
enum Head {
    None,
    Arrow,
    Circle,
    Cross,
}

#[derive(Clone, Debug)]
struct Node {
    id: String,
    label: String,
    shape: Shape,
    group: Option<usize>,
    classes: Vec<String>,
}

#[derive(Clone, Debug)]
struct Edge {
    from: String,
    to: String,
    label: String,
    line: LineKind,
    start: Head,
    end: Head,
}

#[derive(Clone, Debug)]
struct Subgraph {
    id: String,
    label: String,
    parent: Option<usize>,
}

#[derive(Default)]
struct Graph {
    nodes: Vec<Node>,
    index: HashMap<String, usize>,
    edges: Vec<Edge>,
    subgraphs: Vec<Subgraph>,
    class_defs: HashMap<String, String>,
    styles: HashMap<String, String>,
    link_styles: HashMap<usize, String>,
    node_classes: HashMap<String, Vec<String>>,
    default_link_style: Option<String>,
    dir: Option<Dir>,
}

pub(crate) fn render_flowchart(header: &str, lines: &[&str]) -> String {
    let g = match parse(header, lines) {
        Some(g) => g,
        None => return err("No flowchart detected."),
    };
    render(&g)
}

/* ═══════════════════════════════════════════════════════════════
   PARSER
   ═══════════════════════════════════════════════════════════════ */

fn parse(header: &str, lines: &[&str]) -> Option<Graph> {
    let mut g = Graph::default();
    if let Some(d) = header.split_whitespace().next() {
        let d = d.trim_end_matches(';');
        if matches!(d.to_uppercase().as_str(), "TD" | "TB" | "BT" | "LR" | "RL") {
            g.dir = Some(Dir::parse(d));
        }
    }
    let mut sg_stack: Vec<usize> = Vec::new();

    for raw in lines {
        for stmt in split_statements(raw) {
            let line = stmt.trim();
            if line.is_empty() || line.starts_with("%%") {
                continue;
            }
            if line == "end" || line.starts_with("end ") {
                sg_stack.pop();
                continue;
            }
            if let Some(rest) = strip_kw(line, "subgraph") {
                let (id, label) = parse_subgraph_title(rest, g.subgraphs.len());
                g.subgraphs.push(Subgraph { id, label, parent: sg_stack.last().copied() });
                sg_stack.push(g.subgraphs.len() - 1);
                continue;
            }
            if let Some(rest) = strip_kw(line, "direction") {
                if sg_stack.is_empty() {
                    g.dir = Some(Dir::parse(rest));
                }
                continue;
            }
            if let Some(rest) = strip_kw(line, "classDef") {
                if let Some((names, style)) = rest.trim().split_once(char::is_whitespace) {
                    for name in names.split(',') {
                        g.class_defs.insert(name.trim().to_string(), style.trim().to_string());
                    }
                }
                continue;
            }
            if let Some(rest) = strip_kw(line, "class") {
                let rest = rest.trim();
                if let Some((ids, cls)) = rest.rsplit_once(char::is_whitespace) {
                    for id in ids.split(',') {
                        let id = id.trim();
                        if id.is_empty() {
                            continue;
                        }
                        g.node_classes.entry(id.to_string()).or_default().push(cls.trim().to_string());
                    }
                }
                continue;
            }
            if let Some(rest) = strip_kw(line, "style") {
                if let Some((id, style)) = rest.trim().split_once(char::is_whitespace) {
                    g.styles.insert(id.trim().to_string(), style.trim().to_string());
                }
                continue;
            }
            if let Some(rest) = strip_kw(line, "linkStyle") {
                if let Some((which, style)) = rest.trim().split_once(char::is_whitespace) {
                    if which == "default" {
                        g.default_link_style = Some(style.trim().to_string());
                    } else {
                        for i in which.split(',') {
                            if let Ok(i) = i.trim().parse::<usize>() {
                                g.link_styles.insert(i, style.trim().to_string());
                            }
                        }
                    }
                }
                continue;
            }
            if strip_kw(line, "click").is_some() {
                continue;
            }
            parse_chain(&mut g, line, &sg_stack);
        }
    }
    if g.nodes.is_empty() {
        return None;
    }
    Some(g)
}

fn strip_kw<'a>(line: &'a str, kw: &str) -> Option<&'a str> {
    let rest = line.strip_prefix(kw)?;
    if rest.is_empty() || rest.starts_with(char::is_whitespace) {
        Some(rest)
    } else {
        None
    }
}

/// Splits a line on `;` that are not inside quotes or brackets.
fn split_statements(line: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut cur = String::new();
    let mut in_q = false;
    let mut depth = 0i32;
    for c in line.chars() {
        match c {
            '"' => in_q = !in_q,
            '[' | '(' | '{' if !in_q => depth += 1,
            ']' | ')' | '}' if !in_q => depth -= 1,
            ';' if !in_q && depth <= 0 => {
                out.push(std::mem::take(&mut cur));
                continue;
            }
            _ => {}
        }
        cur.push(c);
    }
    out.push(cur);
    out
}

fn parse_subgraph_title(rest: &str, idx: usize) -> (String, String) {
    let rest = rest.trim();
    if rest.is_empty() {
        return (format!("__sg{idx}"), String::new());
    }
    if rest.starts_with('"') {
        let label = clean_label(&super::common::unquote(rest));
        return (format!("__sg{idx}"), label);
    }
    if let Some(b) = rest.find('[') {
        let id = rest[..b].trim().to_string();
        let inner = rest[b + 1..].trim_end().trim_end_matches(']');
        let label = clean_label(&super::common::unquote(inner));
        if !id.is_empty() {
            return (id, label);
        }
    }
    (rest.to_string(), clean_label(rest))
}

/// Resolves Mermaid entity codes and markdown-string backticks.
fn clean_label(s: &str) -> String {
    let mut t = s.trim().to_string();
    if t.len() >= 2 && t.starts_with('`') && t.ends_with('`') {
        t = t[1..t.len() - 1].to_string();
    }
    if !t.contains('#') {
        return t;
    }
    let mut out = String::new();
    let mut rest = t.as_str();
    while let Some(p) = rest.find('#') {
        out.push_str(&rest[..p]);
        let tail = &rest[p + 1..];
        if let Some(semi) = tail.find(';') {
            let code = &tail[..semi];
            let rep = match code {
                "quot" => Some('"'),
                "lt" => Some('<'),
                "gt" => Some('>'),
                "amp" => Some('&'),
                "nbsp" => Some(' '),
                _ => code.parse::<u32>().ok().and_then(char::from_u32),
            };
            if let Some(c) = rep {
                out.push(c);
                rest = &tail[semi + 1..];
                continue;
            }
        }
        out.push('#');
        rest = tail;
    }
    out.push_str(rest);
    out
}

fn ensure_node(g: &mut Graph, id: &str, def: Option<(String, Shape)>, sg_stack: &[usize]) -> usize {
    let cur_sg = sg_stack.last().copied();
    if let Some(&i) = g.index.get(id) {
        if let Some((label, shape)) = def {
            g.nodes[i].label = label;
            g.nodes[i].shape = shape;
        }
        // A node referenced inside a (deeper) subgraph moves into it.
        if let Some(sg) = cur_sg {
            let should_move = match g.nodes[i].group {
                None => true,
                Some(cur) => cur != sg && is_ancestor(&g.subgraphs, cur, sg),
            };
            if should_move {
                g.nodes[i].group = Some(sg);
            }
        }
        return i;
    }
    let (label, shape) = def.unwrap_or_else(|| (id.to_string(), Shape::Rect));
    g.nodes.push(Node { id: id.to_string(), label, shape, group: cur_sg, classes: Vec::new() });
    g.index.insert(id.to_string(), g.nodes.len() - 1);
    g.nodes.len() - 1
}

fn is_ancestor(sgs: &[Subgraph], anc: usize, mut of: usize) -> bool {
    let mut guard = 0;
    while let Some(p) = sgs[of].parent {
        if p == anc {
            return true;
        }
        of = p;
        guard += 1;
        if guard > 64 {
            break;
        }
    }
    false
}

struct Cursor {
    c: Vec<char>,
    i: usize,
}

impl Cursor {
    fn peek(&self) -> Option<char> {
        self.c.get(self.i).copied()
    }
    fn at(&self, k: usize) -> Option<char> {
        self.c.get(self.i + k).copied()
    }
    fn skip_ws(&mut self) {
        while self.peek().map_or(false, char::is_whitespace) {
            self.i += 1;
        }
    }
    fn starts_with(&self, s: &str) -> bool {
        s.chars().enumerate().all(|(k, ch)| self.at(k) == Some(ch))
    }
    fn rest(&self) -> String {
        self.c[self.i.min(self.c.len())..].iter().collect()
    }
}

struct NodeSpec {
    id: String,
    def: Option<(String, Shape)>,
    class: Option<String>,
}

fn parse_chain(g: &mut Graph, line: &str, sg_stack: &[usize]) {
    let mut cur = Cursor { c: line.chars().collect(), i: 0 };
    let mut groups: Vec<Vec<NodeSpec>> = Vec::new();
    let mut ops: Vec<(LineKind, Head, Head, String)> = Vec::new();
    loop {
        cur.skip_ws();
        let mut group = Vec::new();
        loop {
            let Some(spec) = parse_node(&mut cur) else { break };
            group.push(spec);
            cur.skip_ws();
            if cur.peek() == Some('&') {
                cur.i += 1;
                cur.skip_ws();
                continue;
            }
            break;
        }
        if group.is_empty() {
            break;
        }
        groups.push(group);
        cur.skip_ws();
        if cur.peek().is_none() {
            break;
        }
        match parse_edge(&mut cur) {
            Some(op) => ops.push(op),
            None => break,
        }
    }
    if ops.len() >= groups.len() {
        ops.truncate(groups.len().saturating_sub(1));
    }
    let mut ids: Vec<Vec<String>> = Vec::new();
    for group in groups {
        let mut v = Vec::new();
        for spec in group {
            let i = ensure_node(g, &spec.id, spec.def, sg_stack);
            if let Some(c) = spec.class {
                g.nodes[i].classes.push(c);
            }
            v.push(spec.id);
        }
        ids.push(v);
    }
    for (k, (line_kind, start, end, label)) in ops.into_iter().enumerate() {
        for a in &ids[k] {
            for b in &ids[k + 1] {
                g.edges.push(Edge {
                    from: a.clone(),
                    to: b.clone(),
                    label: label.clone(),
                    line: line_kind,
                    start,
                    end,
                });
            }
        }
    }
}

fn is_id_char(c: char) -> bool {
    c.is_alphanumeric() || c == '_' || c == '.'
}

fn parse_node(cur: &mut Cursor) -> Option<NodeSpec> {
    let start = cur.i;
    while let Some(c) = cur.peek() {
        if is_id_char(c) {
            cur.i += 1;
        } else if c == '-' {
            // Hyphens are part of the id unless they start an edge.
            match cur.at(1) {
                Some(n) if is_id_char(n) => cur.i += 1,
                _ => break,
            }
        } else {
            break;
        }
    }
    let id: String = cur.c[start..cur.i].iter().collect();
    if id.is_empty() {
        return None;
    }
    let def = parse_shape(cur);
    let mut class = None;
    if cur.starts_with(":::") {
        cur.i += 3;
        let s = cur.i;
        while cur.peek().map_or(false, |c| c.is_alphanumeric() || c == '_' || c == '-') {
            cur.i += 1;
        }
        class = Some(cur.c[s..cur.i].iter().collect());
    }
    Some(NodeSpec { id, def, class })
}

fn parse_shape(cur: &mut Cursor) -> Option<(String, Shape)> {
    const OPENERS: &[(&str, &[(&str, Shape)])] = &[
        ("(((", &[(")))", Shape::DoubleCircle)]),
        ("((", &[("))", Shape::Circle)]),
        ("([", &[("])", Shape::Stadium)]),
        ("[[", &[("]]", Shape::Subroutine)]),
        ("[(", &[(")]", Shape::Cylinder)]),
        ("[/", &[("/]", Shape::Parallelogram), ("\\]", Shape::Trapezoid)]),
        ("[\\", &[("\\]", Shape::ParallelogramAlt), ("/]", Shape::TrapezoidAlt)]),
        ("{{", &[("}}", Shape::Hexagon)]),
        ("[", &[("]", Shape::Rect)]),
        ("(", &[(")", Shape::Round)]),
        ("{", &[("}", Shape::Diamond)]),
        (">", &[("]", Shape::Asym)]),
    ];
    for (open, closers) in OPENERS {
        if !cur.starts_with(open) {
            continue;
        }
        let save = cur.i;
        cur.i += open.chars().count();
        // Quoted label: everything up to the closing quote.
        let mut text = String::new();
        let quoted = cur.peek() == Some('"');
        if quoted {
            cur.i += 1;
            while let Some(c) = cur.peek() {
                cur.i += 1;
                if c == '"' {
                    break;
                }
                text.push(c);
            }
        }
        // Find the earliest closer.
        let mut best: Option<(usize, usize, Shape)> = None; // (pos, len, shape)
        for (close, shape) in closers.iter() {
            let hay: String = cur.rest();
            if let Some(p) = hay.find(close) {
                let p_chars = hay[..p].chars().count();
                if best.map_or(true, |b| p_chars < b.0) {
                    best = Some((p_chars, close.chars().count(), *shape));
                }
            }
        }
        match best {
            Some((p, len, shape)) => {
                if !quoted {
                    text = cur.c[cur.i..cur.i + p].iter().collect();
                }
                cur.i += p + len;
                return Some((clean_label(&text), shape));
            }
            None => {
                cur.i = save;
                return None;
            }
        }
    }
    None
}

/// Parses one edge operator (with optional label) at the cursor.
fn parse_edge(cur: &mut Cursor) -> Option<(LineKind, Head, Head, String)> {
    let save = cur.i;
    let mut start = Head::None;
    match cur.peek() {
        Some('<') => {
            start = Head::Arrow;
            cur.i += 1;
        }
        Some('o') | Some('x') if matches!(cur.at(1), Some('-') | Some('=') | Some('.')) => {
            start = if cur.peek() == Some('o') { Head::Circle } else { Head::Cross };
            cur.i += 1;
        }
        _ => {}
    }
    let (line, body_len) = lex_body(cur)?;
    let mut end = lex_head(cur);

    // `-- text -->` style labels.
    let mut label = String::new();
    if end == Head::None && body_len == 2 && cur.peek().map_or(false, char::is_whitespace) {
        let rest = cur.rest();
        let closers: &[&str] = match line {
            LineKind::Solid => &["-->", "---", "--o", "--x"],
            LineKind::Thick => &["==>", "===", "==o", "==x"],
            LineKind::Dotted => &[".->", ".-"],
            LineKind::Invisible => &[],
        };
        let mut best: Option<(usize, &str)> = None;
        for c in closers {
            if let Some(p) = rest.find(c) {
                if best.map_or(true, |(bp, _)| p < bp) {
                    best = Some((p, c));
                }
            }
        }
        if let Some((p, c)) = best {
            label = rest[..p].trim().to_string();
            let skip = rest[..p].chars().count() + c.chars().count();
            cur.i += skip;
            // Extend over extra body chars (`-- text ---->`).
            while matches!(cur.peek(), Some('-') | Some('=') | Some('.')) {
                cur.i += 1;
            }
            end = match c.chars().last() {
                Some('>') => Head::Arrow,
                Some('o') => Head::Circle,
                Some('x') => Head::Cross,
                _ => lex_head(cur),
            };
        }
    }

    cur.skip_ws();
    if cur.peek() == Some('|') {
        cur.i += 1;
        let s = cur.i;
        while cur.peek().map_or(false, |c| c != '|') {
            cur.i += 1;
        }
        let text: String = cur.c[s..cur.i].iter().collect();
        if cur.peek() == Some('|') {
            cur.i += 1;
        }
        label = super::common::unquote(&text);
    }
    if cur.i == save {
        return None;
    }
    Some((line, start, end, clean_label(&label)))
}

fn lex_body(cur: &mut Cursor) -> Option<(LineKind, usize)> {
    let s = cur.i;
    match cur.peek()? {
        '~' => {
            while cur.peek() == Some('~') {
                cur.i += 1;
            }
            if cur.i - s >= 3 {
                Some((LineKind::Invisible, cur.i - s))
            } else {
                cur.i = s;
                None
            }
        }
        '=' => {
            while cur.peek() == Some('=') {
                cur.i += 1;
            }
            if cur.i - s >= 2 || cur.peek() == Some('>') {
                Some((LineKind::Thick, cur.i - s))
            } else {
                cur.i = s;
                None
            }
        }
        '-' => {
            cur.i += 1;
            if cur.peek() == Some('.') {
                while cur.peek() == Some('.') {
                    cur.i += 1;
                }
                if cur.peek() == Some('-') {
                    cur.i += 1;
                }
                return Some((LineKind::Dotted, cur.i - s));
            }
            while cur.peek() == Some('-') {
                cur.i += 1;
            }
            if cur.i - s >= 2 || cur.peek() == Some('>') {
                Some((LineKind::Solid, cur.i - s))
            } else {
                cur.i = s;
                None
            }
        }
        _ => None,
    }
}

fn lex_head(cur: &mut Cursor) -> Head {
    match cur.peek() {
        Some('>') => {
            cur.i += 1;
            Head::Arrow
        }
        Some(c @ ('o' | 'x')) if cur.at(1).map_or(true, |n| n.is_whitespace() || n == '|') => {
            cur.i += 1;
            if c == 'o' {
                Head::Circle
            } else {
                Head::Cross
            }
        }
        _ => Head::None,
    }
}

/* ═══════════════════════════════════════════════════════════════
   RENDERER
   ═══════════════════════════════════════════════════════════════ */

const FONT: f64 = 14.0;
const WRAP: f64 = 220.0;
const LINE_COLOR: &str = "var(--d-accent, #5f7de0)";
const BG: &str = "var(--d-bg, #ffffff)";

struct Placed {
    cx: f64,
    cy: f64,
    w: f64,
    h: f64,
    lines: Vec<String>,
}

fn node_size(shape: Shape, lines: &[String]) -> (f64, f64) {
    let tw = lines.iter().map(|l| text_width(l, FONT)).fold(0.0_f64, f64::max);
    let th = lines.len() as f64 * FONT * 1.25;
    let (w, h) = ((tw + 32.0).max(70.0), (th + 20.0).max(42.0));
    match shape {
        Shape::Circle => {
            let d = (tw + 28.0).max(h).max(50.0);
            (d, d)
        }
        Shape::DoubleCircle => {
            let d = (tw + 36.0).max(h).max(58.0);
            (d, d)
        }
        Shape::Diamond => ((tw * 1.35 + 36.0).max(80.0), (th * 1.6 + 28.0).max(56.0)),
        Shape::Hexagon => (w + 24.0, h),
        Shape::Stadium => (w + h * 0.4, h),
        Shape::Subroutine => (w + 16.0, h),
        Shape::Cylinder => (w, h + 16.0),
        Shape::Asym => (w + 14.0, h),
        Shape::Parallelogram | Shape::ParallelogramAlt | Shape::Trapezoid | Shape::TrapezoidAlt => (w + h * 0.6, h),
        _ => (w, h),
    }
}

fn outline_of(shape: Shape) -> Outline {
    match shape {
        Shape::Diamond => Outline::Diamond,
        Shape::Circle | Shape::DoubleCircle => Outline::Ellipse,
        _ => Outline::Rect,
    }
}

fn shape_class(shape: Shape) -> &'static str {
    match shape {
        Shape::Diamond => "d-b2",
        Shape::Round | Shape::Stadium | Shape::Circle | Shape::DoubleCircle => "d-b3",
        _ => "d-b",
    }
}

fn pts_attr(pts: &[(f64, f64)]) -> String {
    pts.iter().map(|(x, y)| format!("{},{}", n(*x), n(*y))).collect::<Vec<_>>().join(" ")
}

fn draw_shape(shape: Shape, p: &Placed, style: &str) -> String {
    let (x, y, w, h) = (p.cx - p.w / 2.0, p.cy - p.h / 2.0, p.w, p.h);
    let cls = shape_class(shape);
    let st = if style.is_empty() { String::new() } else { format!(r#" style="{style}""#) };
    match shape {
        Shape::Rect => format!(
            r##"<rect x="{}" y="{}" width="{}" height="{}" rx="5" class="{cls}"{st}/>"##,
            n(x), n(y), n(w), n(h)
        ),
        Shape::Round => format!(
            r##"<rect x="{}" y="{}" width="{}" height="{}" rx="14" class="{cls}"{st}/>"##,
            n(x), n(y), n(w), n(h)
        ),
        Shape::Stadium => format!(
            r##"<rect x="{}" y="{}" width="{}" height="{}" rx="{}" class="{cls}"{st}/>"##,
            n(x), n(y), n(w), n(h), n(h / 2.0)
        ),
        Shape::Subroutine => format!(
            r##"<rect x="{}" y="{}" width="{}" height="{}" rx="3" class="{cls}"{st}/><line x1="{}" y1="{}" x2="{}" y2="{}" class="{cls}"{st}/><line x1="{}" y1="{}" x2="{}" y2="{}" class="{cls}"{st}/>"##,
            n(x), n(y), n(w), n(h),
            n(x + 8.0), n(y), n(x + 8.0), n(y + h),
            n(x + w - 8.0), n(y), n(x + w - 8.0), n(y + h)
        ),
        Shape::Cylinder => {
            let ry = 7.0;
            format!(
                r##"<path d="M{x0},{t} A{rx},{ry} 0 0 0 {x1},{t} L{x1},{b} A{rx},{ry} 0 0 1 {x0},{b} Z" class="{cls}"{st}/><ellipse cx="{cx}" cy="{t}" rx="{rx}" ry="{ry}" class="{cls}"{st}/>"##,
                x0 = n(x), x1 = n(x + w), t = n(y + ry), b = n(y + h - ry), rx = n(w / 2.0), ry = n(ry), cx = n(p.cx)
            )
        }
        Shape::Circle => format!(
            r##"<circle cx="{}" cy="{}" r="{}" class="{cls}"{st}/>"##,
            n(p.cx), n(p.cy), n(w / 2.0)
        ),
        Shape::DoubleCircle => format!(
            r##"<circle cx="{c}" cy="{d}" r="{}" class="{cls}"{st}/><circle cx="{c}" cy="{d}" r="{}" class="{cls}"{st}/>"##,
            n(w / 2.0), n(w / 2.0 - 5.0), c = n(p.cx), d = n(p.cy)
        ),
        Shape::Asym => format!(
            r##"<polygon points="{}" class="{cls}"{st}/>"##,
            pts_attr(&[(x, y), (x + w, y), (x + w, y + h), (x, y + h), (x + 14.0, y + h / 2.0)])
        ),
        Shape::Diamond => format!(
            r##"<polygon points="{}" class="{cls}"{st}/>"##,
            pts_attr(&[(p.cx, y), (x + w, p.cy), (p.cx, y + h), (x, p.cy)])
        ),
        Shape::Hexagon => {
            let i = (h / 2.0).min(w / 4.0);
            format!(
                r##"<polygon points="{}" class="{cls}"{st}/>"##,
                pts_attr(&[(x, p.cy), (x + i, y), (x + w - i, y), (x + w, p.cy), (x + w - i, y + h), (x + i, y + h)])
            )
        }
        Shape::Parallelogram | Shape::ParallelogramAlt | Shape::Trapezoid | Shape::TrapezoidAlt => {
            let s = h * 0.3;
            let pts = match shape {
                Shape::Parallelogram => [(x + s, y), (x + w, y), (x + w - s, y + h), (x, y + h)],
                Shape::ParallelogramAlt => [(x, y), (x + w - s, y), (x + w, y + h), (x + s, y + h)],
                Shape::Trapezoid => [(x + s, y), (x + w - s, y), (x + w, y + h), (x, y + h)],
                _ => [(x, y), (x + w, y), (x + w - s, y + h), (x + s, y + h)],
            };
            format!(r##"<polygon points="{}" class="{cls}"{st}/>"##, pts_attr(&pts))
        }
    }
}

fn head_kind(h: Head) -> &'static str {
    match h {
        Head::None => "",
        Head::Arrow => "arrow",
        Head::Circle => "ocircle",
        Head::Cross => "cross",
    }
}

fn render(g: &Graph) -> String {
    let dir = g.dir.unwrap_or(Dir::TB);

    // Text + size per node.
    let placed_lines: Vec<Vec<String>> = g
        .nodes
        .iter()
        .map(|nd| {
            let mut out = Vec::new();
            for l in split_br(&nd.label) {
                out.extend(wrap_text(&l, FONT, WRAP));
            }
            out
        })
        .collect();
    let sizes: Vec<(f64, f64)> = g.nodes.iter().zip(&placed_lines).map(|(nd, l)| node_size(nd.shape, l)).collect();

    // Edges whose endpoint is a subgraph id attach to a member node.
    let sg_index: HashMap<&str, usize> = g.subgraphs.iter().enumerate().map(|(i, s)| (s.id.as_str(), i)).collect();
    let members_of = |sg: usize| -> Vec<usize> {
        (0..g.nodes.len())
            .filter(|&i| {
                let mut cur = g.nodes[i].group;
                let mut guard = 0;
                while let Some(c) = cur {
                    if c == sg {
                        return true;
                    }
                    cur = g.subgraphs[c].parent;
                    guard += 1;
                    if guard > 64 {
                        break;
                    }
                }
                false
            })
            .collect()
    };
    // Node ids that are really subgraph references (no own shape).
    let mut cluster_ref: HashMap<usize, usize> = HashMap::new();
    for (i, nd) in g.nodes.iter().enumerate() {
        if let Some(&sg) = sg_index.get(nd.id.as_str()) {
            if !members_of(sg).is_empty() && nd.label == nd.id && nd.shape == Shape::Rect {
                cluster_ref.insert(i, sg);
            }
        }
    }
    let real: Vec<usize> = (0..g.nodes.len()).filter(|i| !cluster_ref.contains_key(i)).collect();
    let lidx: HashMap<usize, usize> = real.iter().enumerate().map(|(k, &i)| (i, k)).collect();
    let resolve = |id: &str| -> Option<(usize, Option<usize>)> {
        let &i = g.index.get(id)?;
        if let Some(&sg) = cluster_ref.get(&i) {
            let m = members_of(sg);
            let rep = m.into_iter().find(|x| lidx.contains_key(x))?;
            return Some((lidx[&rep], Some(sg)));
        }
        Some((*lidx.get(&i)?, None))
    };

    let lnodes: Vec<LNode> = real
        .iter()
        .map(|&i| LNode { w: sizes[i].0, h: sizes[i].1, group: g.nodes[i].group, pin: None })
        .collect();
    let mut ledges: Vec<LEdge> = Vec::new();
    let mut edge_ends: Vec<Option<((usize, Option<usize>), (usize, Option<usize>))>> = Vec::new();
    for e in &g.edges {
        match (resolve(&e.from), resolve(&e.to)) {
            (Some(a), Some(b)) => {
                ledges.push(LEdge::labelled(a.0, b.0, edge_label_size(&e.label, 12.0)));
                edge_ends.push(Some((a, b)));
            }
            _ => edge_ends.push(None),
        }
    }

    let has_labels = g.edges.iter().any(|e| !e.label.is_empty());
    let max_label_w = g.edges.iter().map(|e| text_width(&e.label, 12.0)).fold(0.0_f64, f64::max);
    let mut opts = Opts::new(dir);
    opts.node_sep = 36.0;
    opts.rank_sep = if dir.horizontal() {
        (max_label_w + 40.0).clamp(56.0, 220.0)
    } else if has_labels {
        64.0
    } else {
        52.0
    };
    if !g.subgraphs.is_empty() {
        opts.rank_sep = opts.rank_sep.max(66.0);
        opts.group_pad = 28.0;
        opts.group_parent = g.subgraphs.iter().map(|s| s.parent).collect();
        opts.frame_pad = 14.0;
        opts.frame_title = 22.0;
    }
    let lay = layered(&lnodes, &ledges, &opts);

    let mut placed: HashMap<usize, Placed> = HashMap::new();
    for (k, &i) in real.iter().enumerate() {
        placed.insert(
            i,
            Placed { cx: lay.x[k], cy: lay.y[k], w: sizes[i].0, h: sizes[i].1, lines: placed_lines[i].clone() },
        );
    }

    // Subgraph frames, deepest first so parents include children.
    let depth = |mut s: usize| {
        let mut d = 0;
        while let Some(p) = g.subgraphs[s].parent {
            d += 1;
            s = p;
            if d > 64 {
                break;
            }
        }
        d
    };
    let mut sg_order: Vec<usize> = (0..g.subgraphs.len()).collect();
    sg_order.sort_by_key(|&s| std::cmp::Reverse(depth(s)));
    let mut frames: HashMap<usize, (f64, f64, f64, f64)> = HashMap::new();
    for &s in &sg_order {
        let mut b = (f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY);
        for (&i, p) in &placed {
            if g.nodes[i].group == Some(s) {
                b.0 = b.0.min(p.cx - p.w / 2.0);
                b.1 = b.1.min(p.cy - p.h / 2.0);
                b.2 = b.2.max(p.cx + p.w / 2.0);
                b.3 = b.3.max(p.cy + p.h / 2.0);
            }
        }
        for (c, f) in &frames {
            if g.subgraphs[*c].parent == Some(s) {
                b.0 = b.0.min(f.0);
                b.1 = b.1.min(f.1);
                b.2 = b.2.max(f.2);
                b.3 = b.3.max(f.3);
            }
        }
        if !b.0.is_finite() {
            continue;
        }
        let title_h = if g.subgraphs[s].label.is_empty() { 0.0 } else { 22.0 };
        let pad = 14.0;
        let mut f = (b.0 - pad, b.1 - pad - title_h, b.2 + pad, b.3 + pad);
        let tw = text_width(&g.subgraphs[s].label, 12.0) + 24.0;
        if f.2 - f.0 < tw {
            let grow = (tw - (f.2 - f.0)) / 2.0;
            f.0 -= grow;
            f.2 += grow;
        }
        frames.insert(s, f);
    }

    // Edges.
    let mut edge_svg = String::new();
    let mut label_svg = String::new();
    let mut extent = (f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY);
    let mut grow = |x: f64, y: f64| {
        extent.0 = extent.0.min(x);
        extent.1 = extent.1.min(y);
        extent.2 = extent.2.max(x);
        extent.3 = extent.3.max(y);
    };
    for p in placed.values() {
        grow(p.cx - p.w / 2.0, p.cy - p.h / 2.0);
        grow(p.cx + p.w / 2.0, p.cy + p.h / 2.0);
    }
    for f in frames.values() {
        grow(f.0, f.1);
        grow(f.2, f.3);
    }
    let mut li = 0usize;
    for (ei, e) in g.edges.iter().enumerate() {
        let Some((a, b)) = edge_ends[ei] else { continue };
        let pts_raw = lay.edges[li].clone();
        li += 1;
        if e.line == LineKind::Invisible || pts_raw.len() < 2 {
            continue;
        }
        let mut pts = pts_raw;
        let clip = |end: (usize, Option<usize>), toward: (f64, f64)| -> (f64, f64) {
            if let Some(sg) = end.1 {
                if let Some(f) = frames.get(&sg) {
                    let (cx, cy) = ((f.0 + f.2) / 2.0, (f.1 + f.3) / 2.0);
                    return boundary_point(Outline::Rect, cx, cy, (f.2 - f.0) / 2.0, (f.3 - f.1) / 2.0, toward.0, toward.1);
                }
            }
            let i = real[end.0];
            let p = &placed[&i];
            boundary_point(outline_of(g.nodes[i].shape), p.cx, p.cy, p.w / 2.0, p.h / 2.0, toward.0, toward.1)
        };
        let self_loop = a.0 == b.0 && a.1 == b.1;
        if !self_loop {
            let k = pts.len();
            pts[0] = clip(a, pts[1]);
            pts[k - 1] = clip(b, pts[k - 2]);
        }
        let mut style = g.default_link_style.as_deref().map(|s| mermaid_style(s).0).unwrap_or_default();
        if let Some(s) = g.link_styles.get(&ei) {
            style.push_str(&mermaid_style(s).0);
        }
        let stroke = style
            .split(';')
            .find_map(|d| d.strip_prefix("stroke:"))
            .map(|s| s.to_string())
            .unwrap_or_else(|| LINE_COLOR.to_string());
        let k = pts.len();
        let (end_svg, end_in) = end_marker(pts[k - 1], pts[k - 2], head_kind(e.end), 10.0, BG, &stroke);
        let (start_svg, start_in) = end_marker(pts[0], pts[1], head_kind(e.start), 10.0, BG, &stroke);
        let mut line_pts = pts.clone();
        line_pts[k - 1] = pull_back(pts[k - 1], pts[k - 2], end_in);
        line_pts[0] = pull_back(pts[0], pts[1], start_in);
        let mut cls = String::from("d-l");
        match e.line {
            LineKind::Dotted => cls.push_str(" d-dash-sm"),
            LineKind::Thick => cls.push_str(" d-thick"),
            _ => {}
        }
        let thick = if e.line == LineKind::Thick { "stroke-width:3;" } else { "" };
        edge_svg.push_str(&format!(
            r##"<path d="{}" class="{cls}" style="{thick}{}"/>"##,
            path_through(&line_pts, true),
            esc(&style)
        ));
        edge_svg.push_str(&end_svg);
        edge_svg.push_str(&start_svg);
        for p in &pts {
            grow(p.0, p.1);
        }
        if !e.label.is_empty() {
            let (mx, my) = polyline_mid(&pts);
            label_svg.push_str(&edge_label(mx, my, &e.label, 12.0));
            let lw = text_width(&e.label, 12.0) / 2.0 + 6.0;
            grow(mx - lw, my - 10.0);
            grow(mx + lw, my + 10.0);
        }
    }

    let pad = 20.0;
    let (ox, oy) = (pad - extent.0, pad - extent.1);
    let w = extent.2 - extent.0 + pad * 2.0;
    let h = extent.3 - extent.1 + pad * 2.0;

    let mut svg = svg_start(w, h);
    svg.push_str(&format!(r##"<g transform="translate({},{})">"##, n(ox), n(oy)));

    // Frames: outermost first.
    let mut frame_order: Vec<usize> = frames.keys().copied().collect();
    frame_order.sort_by_key(|&s| (depth(s), s));
    for s in frame_order {
        let f = frames[&s];
        let style = g.styles.get(&g.subgraphs[s].id).map(|st| mermaid_style(st).0).unwrap_or_default();
        svg.push_str(&format!(
            r##"<rect x="{}" y="{}" width="{}" height="{}" rx="10" class="d-b4" style="fill-opacity:0.45;{}"/>"##,
            n(f.0), n(f.1), n(f.2 - f.0), n(f.3 - f.1), esc(&style)
        ));
        if !g.subgraphs[s].label.is_empty() {
            svg.push_str(&format!(
                r##"<text x="{}" y="{}" text-anchor="middle" font-size="12" font-weight="600" class="d-tm">{}</text>"##,
                n((f.0 + f.2) / 2.0), n(f.1 + 17.0), esc(&g.subgraphs[s].label)
            ));
        }
    }
    svg.push_str(&edge_svg);

    for &i in &real {
        let nd = &g.nodes[i];
        let p = &placed[&i];
        let mut shape_css = String::new();
        let mut text_css = String::new();
        let mut classes = nd.classes.clone();
        if let Some(extra) = g.node_classes.get(&nd.id) {
            classes.extend(extra.iter().cloned());
        }
        for c in &classes {
            if let Some(def) = g.class_defs.get(c) {
                let (s, t) = mermaid_style(def);
                shape_css.push_str(&s);
                text_css.push_str(&t);
            }
        }
        if let Some(def) = g.class_defs.get("default") {
            if classes.is_empty() {
                let (s, t) = mermaid_style(def);
                shape_css.push_str(&s);
                text_css.push_str(&t);
            }
        }
        if let Some(st) = g.styles.get(&nd.id) {
            let (s, t) = mermaid_style(st);
            shape_css.push_str(&s);
            text_css.push_str(&t);
        }
        svg.push_str(&draw_shape(nd.shape, p, &esc(&css_safe_decl(&shape_css))));
        let attrs = if text_css.is_empty() {
            r##"text-anchor="middle" font-weight="500" class="d-t""##.to_string()
        } else {
            format!(r##"text-anchor="middle" font-weight="500" class="d-t" style="{}""##, esc(&css_safe_decl(&text_css)))
        };
        let cy = if nd.shape == Shape::Cylinder { p.cy + 4.0 } else { p.cy };
        svg.push_str(&text_lines(p.cx, cy, &p.lines, FONT, &attrs));
    }
    svg.push_str(&label_svg);
    svg.push_str("</g></svg>");
    svg
}

/// Keeps `key:value;` declarations whose value survived sanitising.
fn css_safe_decl(s: &str) -> String {
    s.split(';')
        .filter_map(|d| {
            let (k, v) = d.split_once(':')?;
            let v = css_safe(v);
            if v.is_empty() {
                None
            } else {
                Some(format!("{}:{}", k.trim(), v))
            }
        })
        .collect::<Vec<_>>()
        .join(";")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn g(src: &str) -> Graph {
        let mut it = src.lines();
        let header = it.next().unwrap();
        let rest: Vec<&str> = it.collect();
        let h = header.split_once(' ').map(|x| x.1).unwrap_or("");
        parse(h, &rest).unwrap()
    }

    #[test]
    fn labelled_edges_keep_targets() {
        let gr = g("flowchart TD\nA[Start] --> B{OK?}\nB -->|yes| C[Done]\nB -->|no| D[Retry]");
        assert_eq!(gr.nodes.len(), 4);
        assert_eq!(gr.edges.len(), 3);
        assert_eq!(gr.edges[1].label, "yes");
        assert_eq!(gr.nodes[gr.index["C"]].label, "Done");
    }

    #[test]
    fn text_label_syntax_has_no_phantom_node() {
        let gr = g("graph LR\nC -- maybe --> D\nE == big ==> F\nG -. dotted .-> H");
        assert_eq!(gr.nodes.len(), 6);
        assert_eq!(gr.edges[0].label, "maybe");
        assert_eq!(gr.edges[1].line, LineKind::Thick);
        assert_eq!(gr.edges[2].line, LineKind::Dotted);
        assert_eq!(gr.edges[2].label, "dotted");
        assert_eq!(gr.dir, Some(Dir::LR));
    }

    #[test]
    fn later_definition_sets_label() {
        let gr = g("flowchart TD\nA --> B\nB[Nice label]");
        assert_eq!(gr.nodes[gr.index["B"]].label, "Nice label");
    }

    #[test]
    fn ampersand_and_chains() {
        let gr = g("flowchart TD\nA & B --> C --> D & E");
        assert_eq!(gr.edges.len(), 4);
    }

    #[test]
    fn shapes() {
        let gr = g("flowchart TD\na([s]) --> b[[r]] --> c[(db)] --> d((c)) --> e>a] --> f{{h}} --> g[/p/] --> h[\\t/]");
        let shapes: Vec<Shape> = gr.nodes.iter().map(|n| n.shape).collect();
        assert_eq!(
            shapes,
            vec![
                Shape::Stadium,
                Shape::Subroutine,
                Shape::Cylinder,
                Shape::Circle,
                Shape::Asym,
                Shape::Hexagon,
                Shape::Parallelogram,
                Shape::TrapezoidAlt
            ]
        );
    }

    #[test]
    fn heads() {
        let gr = g("flowchart TD\nA <--> B\nB --o C\nC --x D\nD --- E");
        assert_eq!((gr.edges[0].start, gr.edges[0].end), (Head::Arrow, Head::Arrow));
        assert_eq!(gr.edges[1].end, Head::Circle);
        assert_eq!(gr.edges[2].end, Head::Cross);
        assert_eq!(gr.edges[3].end, Head::None);
    }

    #[test]
    fn hyphenated_ids_and_semicolons() {
        let gr = g("graph TD\nmy-node --> other;other-->x");
        assert!(gr.index.contains_key("my-node"));
        assert_eq!(gr.edges.len(), 2);
    }

    #[test]
    fn subgraph_membership() {
        let gr = g("flowchart TB\nc1-->a2\nsubgraph one [First]\na1-->a2\nend");
        assert_eq!(gr.subgraphs[0].label, "First");
        assert_eq!(gr.nodes[gr.index["a2"]].group, Some(0));
        assert_eq!(gr.nodes[gr.index["c1"]].group, None);
    }

    #[test]
    fn style_is_inline_and_sanitised() {
        let svg = render_flowchart("TD", &["A --> B", "style A fill:#f9f,stroke:#333,stroke-width:4px"]);
        assert!(svg.contains("fill:#f9f"));
        assert!(svg.contains("stroke-width:4px"));
        assert!(!svg.contains("fill:inherit"));
    }

    #[test]
    fn quoted_labels_and_entities() {
        let gr = g("flowchart TD\nA[\"Hello (world) #quot;x#quot;\"] --> B");
        assert_eq!(gr.nodes[0].label, "Hello (world) \"x\"");
    }
}

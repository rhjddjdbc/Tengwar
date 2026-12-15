//! Drawings — a draw.io-like format stored as plain text inside a
//! ```` ```drawing ```` block, one element per line:
//!
//! ```text
//! rect     s1 40,40 160x60 "Client" radius=8
//! cylinder s2 360,30 120x80 "Database" fill=#eafcf0 stroke=#16a34a
//! arrow    e1 s1 -> s2.w "SQL" route=orthogonal
//! pen      p1 10,200 30,210 60,205 stroke=#e5534b sw=3
//! ```
//!
//! * shapes: `rect ellipse diamond triangle hexagon parallelogram
//!   cylinder document note cloud actor text` — `<kind> <id> x,y WxH ["text"]`
//! * symbols from the library (`server router resistor and-gate …`, see
//!   `symbols.rs`) — written exactly like shapes
//! * connectors: `arrow` / `line` — `<kind> <id> <from> -> <to> ["label"]`,
//!   an end is a shape id, `id.n|e|s|w` (fixed side) or `x,y`
//! * freehand: `pen <id> x,y x,y …`
//! * `canvas bg=#ffffff` sets the background
//!
//! Attributes: `fill stroke sw dash(dashed|dotted) opacity radius color
//! size bold italic align(left|center|right) valign(top|middle|bottom)`,
//! connectors also `route(straight|orthogonal|curved) start end via`.
//! Colours left out follow the theme.
//!
//! The editor in `dist/js/40-drawing.js` implements the same geometry
//! (same constants, same algorithms) so a drawing looks identical in
//! the editor, the preview and the exports.

use std::collections::HashMap;

use super::common::{end_marker, esc, n, polyline_mid, text_width};
use super::symbols::{self, symbol, Label};

type Pt = (f64, f64);

pub const SHAPE_KINDS: &[&str] = &[
    "rect", "ellipse", "diamond", "triangle", "hexagon", "parallelogram", "cylinder", "document", "note", "cloud",
    "actor", "text",
];
pub const HEADS: &[&str] = &["none", "arrow", "open", "triangle", "diamond", "odiamond", "circle", "ocircle", "cross"];

const DEF_FILL: &str = "var(--d-box, #eef3ff)";
const DEF_STROKE: &str = "var(--d-accent, #5f7de0)";
const DEF_TEXT: &str = "var(--d-fg, #1a2029)";
const DEF_EDGE: &str = "var(--d-fg, #1a2029)";
const DEF_BG: &str = "var(--d-bg, #ffffff)";
const NOTE_FILL: &str = "var(--d-box2, #fff4e0)";
const NOTE_STROKE: &str = "var(--d-accent2, #d18616)";
const PAD: f64 = 16.0;
const ORTHO_STUB: f64 = 18.0;

#[derive(Clone, Debug, Default)]
pub struct Attrs(pub HashMap<String, String>);

impl Attrs {
    fn get(&self, k: &str) -> Option<&str> {
        self.0.get(k).map(|s| s.as_str())
    }
    fn num(&self, k: &str) -> Option<f64> {
        self.get(k).and_then(|v| v.parse::<f64>().ok()).filter(|v| v.is_finite())
    }
    fn flag(&self, k: &str) -> bool {
        matches!(self.get(k), Some("1") | Some("true") | Some("yes"))
    }
    fn color(&self, k: &str) -> Option<String> {
        self.get(k).filter(|c| valid_color(c)).map(|c| c.to_string())
    }
}

/// `#rgb`, `#rrggbb`, `#rrggbbaa`, a plain CSS colour name or `none`.
pub fn valid_color(c: &str) -> bool {
    if let Some(hex) = c.strip_prefix('#') {
        return matches!(hex.len(), 3 | 4 | 6 | 8) && hex.chars().all(|ch| ch.is_ascii_hexdigit());
    }
    !c.is_empty() && c.len() <= 24 && c.chars().all(|ch| ch.is_ascii_alphabetic())
}

#[derive(Clone, Debug)]
pub struct Shape {
    pub kind: String,
    pub id: String,
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
    pub text: String,
    pub attrs: Attrs,
}

#[derive(Clone, Debug)]
pub enum End {
    Free(f64, f64),
    Node(String, Option<char>),
}

#[derive(Clone, Debug)]
pub struct Edge {
    pub kind: String,
    pub id: String,
    pub from: End,
    pub to: End,
    pub text: String,
    pub via: Vec<Pt>,
    pub attrs: Attrs,
}

#[derive(Clone, Debug)]
pub struct Pen {
    pub id: String,
    pub pts: Vec<Pt>,
    pub attrs: Attrs,
}

#[derive(Clone, Debug)]
pub enum Item {
    Shape(Shape),
    Edge(Edge),
    Pen(Pen),
}

#[derive(Clone, Debug, Default)]
pub struct Drawing {
    pub canvas: Attrs,
    pub items: Vec<Item>,
}

/* ═══════════════════════════════════════════════════════════════
   PARSER
   ═══════════════════════════════════════════════════════════════ */

#[derive(Debug, PartialEq)]
pub(super) enum Tok {
    Word(String),
    Str(String),
    Kv(String, String),
}

fn read_quoted(chars: &[char], i: &mut usize) -> String {
    // chars[*i] == '"'
    *i += 1;
    let mut s = String::new();
    while *i < chars.len() {
        let c = chars[*i];
        *i += 1;
        match c {
            '"' => break,
            '\\' if *i < chars.len() => {
                let e = chars[*i];
                *i += 1;
                s.push(match e {
                    'n' => '\n',
                    't' => '\t',
                    other => other,
                });
            }
            _ => s.push(c),
        }
    }
    s
}

fn is_key(k: &str) -> bool {
    !k.is_empty() && k.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
}

pub(super) fn tokenize(line: &str) -> Vec<Tok> {
    let chars: Vec<char> = line.chars().collect();
    let mut out = Vec::new();
    let mut i = 0;
    while i < chars.len() {
        let c = chars[i];
        if c.is_whitespace() {
            i += 1;
            continue;
        }
        if c == '"' {
            out.push(Tok::Str(read_quoted(&chars, &mut i)));
            continue;
        }
        let start = i;
        let mut quoted_kv: Option<(String, String)> = None;
        while i < chars.len() && !chars[i].is_whitespace() {
            if chars[i] == '=' && chars.get(i + 1) == Some(&'"') {
                let key: String = chars[start..i].iter().collect();
                i += 1;
                let v = read_quoted(&chars, &mut i);
                quoted_kv = Some((key, v));
                break;
            }
            i += 1;
        }
        if let Some((k, v)) = quoted_kv {
            out.push(Tok::Kv(k, v));
            continue;
        }
        let word: String = chars[start..i].iter().collect();
        if let Some((k, v)) = word.split_once('=') {
            if is_key(k) {
                out.push(Tok::Kv(k.to_string(), v.to_string()));
                continue;
            }
        }
        out.push(Tok::Word(word));
    }
    out
}

pub(super) fn parse_pt(s: &str) -> Option<Pt> {
    let (a, b) = s.split_once(',')?;
    let x = a.trim().parse::<f64>().ok()?;
    let y = b.trim().parse::<f64>().ok()?;
    if x.is_finite() && y.is_finite() {
        Some((x, y))
    } else {
        None
    }
}

fn parse_size(s: &str) -> Option<Pt> {
    let (a, b) = s.split_once('x')?;
    let w = a.parse::<f64>().ok()?;
    let h = b.parse::<f64>().ok()?;
    if w.is_finite() && h.is_finite() {
        Some((w.max(1.0), h.max(1.0)))
    } else {
        None
    }
}

/// A built-in shape or a symbol of the library.
pub fn is_shape_kind(kind: &str) -> bool {
    SHAPE_KINDS.contains(&kind) || symbol(kind).is_some()
}

pub fn is_ident(s: &str) -> bool {
    let mut it = s.chars();
    matches!(it.next(), Some(c) if c.is_ascii_alphabetic() || c == '_')
        && s.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
}

fn parse_end(s: &str) -> Option<End> {
    if let Some(p) = parse_pt(s) {
        return Some(End::Free(p.0, p.1));
    }
    if let Some((id, side)) = s.rsplit_once('.') {
        if is_ident(id) && matches!(side, "n" | "e" | "s" | "w") {
            return Some(End::Node(id.to_string(), side.chars().next()));
        }
    }
    if is_ident(s) {
        return Some(End::Node(s.to_string(), None));
    }
    None
}

pub fn parse(lines: &[&str]) -> Drawing {
    let mut d = Drawing::default();
    let mut auto = 0;
    let mut seen: HashMap<String, usize> = HashMap::new();
    for raw in lines {
        let line = raw.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        let toks = tokenize(line);
        let Some(Tok::Word(kind)) = toks.first() else { continue };
        let kind = kind.to_lowercase();
        let mut rest: &[Tok] = &toks[1..];
        let mut attrs = Attrs::default();
        for t in rest {
            if let Tok::Kv(k, v) = t {
                attrs.0.insert(k.clone(), v.clone());
            }
        }
        if kind == "canvas" {
            d.canvas = attrs;
            continue;
        }
        // Optional id.
        let mut id = match rest.first() {
            Some(Tok::Word(w)) if is_ident(w) && parse_pt(w).is_none() && parse_size(w).is_none() && w != "->" => {
                rest = &rest[1..];
                w.clone()
            }
            _ => String::new(),
        };
        if id.is_empty() || seen.contains_key(&id) {
            loop {
                auto += 1;
                let cand = format!("_{kind}{auto}");
                if !seen.contains_key(&cand) {
                    id = cand;
                    break;
                }
            }
        }
        let text = rest.iter().find_map(|t| if let Tok::Str(s) = t { Some(s.clone()) } else { None }).unwrap_or_default();
        let words: Vec<&str> = rest.iter().filter_map(|t| if let Tok::Word(w) = t { Some(w.as_str()) } else { None }).collect();
        let item = if is_shape_kind(&kind) {
            let pos = words.iter().find_map(|w| parse_pt(w)).unwrap_or((0.0, 0.0));
            let size = words
                .iter()
                .find_map(|w| parse_size(w))
                .unwrap_or_else(|| symbol(&kind).map(|s| s.size).unwrap_or((120.0, 60.0)));
            Item::Shape(Shape { kind: kind.clone(), id: id.clone(), x: pos.0, y: pos.1, w: size.0, h: size.1, text, attrs })
        } else if kind == "arrow" || kind == "line" {
            let Some(arrow) = words.iter().position(|w| *w == "->") else { continue };
            if arrow == 0 || arrow + 1 >= words.len() {
                continue;
            }
            let (Some(from), Some(to)) = (parse_end(words[arrow - 1]), parse_end(words[arrow + 1])) else { continue };
            let via = attrs.get("via").map(|v| v.split(';').filter_map(parse_pt).collect()).unwrap_or_default();
            Item::Edge(Edge { kind: kind.clone(), id: id.clone(), from, to, text, via, attrs })
        } else if kind == "pen" {
            let pts: Vec<Pt> = words.iter().filter_map(|w| parse_pt(w)).collect();
            if pts.is_empty() {
                continue;
            }
            Item::Pen(Pen { id: id.clone(), pts, attrs })
        } else {
            continue;
        };
        seen.insert(id, d.items.len());
        d.items.push(item);
    }
    d
}

/* ═══════════════════════════════════════════════════════════════
   GEOMETRY (mirrored in 40-drawing.js)
   ═══════════════════════════════════════════════════════════════ */

fn shape_poly(s: &Shape) -> Vec<Pt> {
    let (x, y, w, h) = (s.x, s.y, s.w, s.h);
    let (cx, cy) = (x + w / 2.0, y + h / 2.0);
    let round = symbol(&s.kind).map_or(false, |m| m.ellipse);
    match s.kind.as_str() {
        _ if round => (0..64)
            .map(|i| {
                let a = i as f64 / 64.0 * std::f64::consts::TAU;
                (cx + w / 2.0 * a.cos(), cy + h / 2.0 * a.sin())
            })
            .collect(),
        "ellipse" | "cloud" => {
            let (rx, ry) = if s.kind == "cloud" { (w / 2.0 * 0.94, h / 2.0 * 0.88) } else { (w / 2.0, h / 2.0) };
            (0..64)
                .map(|i| {
                    let a = i as f64 / 64.0 * std::f64::consts::TAU;
                    (cx + rx * a.cos(), cy + ry * a.sin())
                })
                .collect()
        }
        "diamond" => vec![(cx, y), (x + w, cy), (cx, y + h), (x, cy)],
        "triangle" => vec![(cx, y), (x + w, y + h), (x, y + h)],
        "hexagon" => {
            let i = (w * 0.2).min(h / 2.0);
            vec![(x + i, y), (x + w - i, y), (x + w, cy), (x + w - i, y + h), (x + i, y + h), (x, cy)]
        }
        "parallelogram" => {
            let s_ = (w * 0.2).min(h);
            vec![(x + s_, y), (x + w, y), (x + w - s_, y + h), (x, y + h)]
        }
        _ => vec![(x, y), (x + w, y), (x + w, y + h), (x, y + h)],
    }
}

fn center(s: &Shape) -> Pt {
    (s.x + s.w / 2.0, s.y + s.h / 2.0)
}

fn cross(a: Pt, b: Pt) -> f64 {
    a.0 * b.1 - a.1 * b.0
}

/// Where the ray from `c` toward `t` leaves the polygon.
fn ray_hit(poly: &[Pt], c: Pt, t: Pt) -> Pt {
    let d = (t.0 - c.0, t.1 - c.1);
    if d.0.abs() < 1e-9 && d.1.abs() < 1e-9 {
        return c;
    }
    let mut best: Option<f64> = None;
    for i in 0..poly.len() {
        let a = poly[i];
        let b = poly[(i + 1) % poly.len()];
        let e = (b.0 - a.0, b.1 - a.1);
        let denom = cross(d, e);
        if denom.abs() < 1e-12 {
            continue;
        }
        let ac = (a.0 - c.0, a.1 - c.1);
        let u = cross(ac, e) / denom;
        let v = cross(ac, d) / denom;
        if u >= 0.0 && v >= -1e-9 && v <= 1.0 + 1e-9 && best.map_or(true, |bu| u < bu) {
            best = Some(u);
        }
    }
    match best {
        Some(u) => (c.0 + d.0 * u, c.1 + d.1 * u),
        None => c,
    }
}

fn side_vec(side: char) -> Pt {
    match side {
        'n' => (0.0, -1.0),
        'e' => (1.0, 0.0),
        's' => (0.0, 1.0),
        _ => (-1.0, 0.0),
    }
}

fn port(s: &Shape, side: char) -> Pt {
    let c = center(s);
    let v = side_vec(side);
    let far = s.w + s.h + 10.0;
    ray_hit(&shape_poly(s), c, (c.0 + v.0 * far, c.1 + v.1 * far))
}

fn auto_side(from: Pt, toward: Pt) -> char {
    let (dx, dy) = (toward.0 - from.0, toward.1 - from.1);
    if dx.abs() >= dy.abs() {
        if dx >= 0.0 {
            'e'
        } else {
            'w'
        }
    } else if dy >= 0.0 {
        's'
    } else {
        'n'
    }
}

fn dot(a: Pt, b: Pt) -> f64 {
    a.0 * b.0 + a.1 * b.1
}

fn simplify(pts: Vec<Pt>) -> Vec<Pt> {
    let mut out: Vec<Pt> = Vec::new();
    for p in pts {
        if let Some(l) = out.last() {
            if (l.0 - p.0).abs() < 0.01 && (l.1 - p.1).abs() < 0.01 {
                continue;
            }
        }
        out.push(p);
    }
    let mut i = 1;
    while i + 1 < out.len() {
        let (a, b, c) = (out[i - 1], out[i], out[i + 1]);
        if cross((b.0 - a.0, b.1 - a.1), (c.0 - b.0, c.1 - b.1)).abs() < 1e-6 {
            out.remove(i);
        } else {
            i += 1;
        }
    }
    out
}

/// Orthogonal route from p1 (leaving in direction d1) to p2 (whose
/// outward direction is d2).
fn ortho(p1: Pt, d1: Pt, p2: Pt, d2: Pt) -> Vec<Pt> {
    let s = ORTHO_STUB;
    let horiz = |d: Pt| d.0 != 0.0;
    if horiz(d1) != horiz(d2) {
        let corner = if horiz(d1) { (p2.0, p1.1) } else { (p1.0, p2.1) };
        if dot((corner.0 - p1.0, corner.1 - p1.1), d1) >= s && dot((corner.0 - p2.0, corner.1 - p2.1), d2) >= s {
            return simplify(vec![p1, corner, p2]);
        }
    }
    if horiz(d1) == horiz(d2) && dot(d1, d2) < 0.0 {
        if horiz(d1) {
            let mx = (p1.0 + p2.0) / 2.0;
            if (mx - p1.0) * d1.0 >= s && (mx - p2.0) * d2.0 >= s {
                return simplify(vec![p1, (mx, p1.1), (mx, p2.1), p2]);
            }
        } else {
            let my = (p1.1 + p2.1) / 2.0;
            if (my - p1.1) * d1.1 >= s && (my - p2.1) * d2.1 >= s {
                return simplify(vec![p1, (p1.0, my), (p2.0, my), p2]);
            }
        }
    }
    if horiz(d1) == horiz(d2) && dot(d1, d2) > 0.0 {
        if horiz(d1) {
            let ex = if d1.0 > 0.0 { p1.0.max(p2.0) + s } else { p1.0.min(p2.0) - s };
            return simplify(vec![p1, (ex, p1.1), (ex, p2.1), p2]);
        }
        let ey = if d1.1 > 0.0 { p1.1.max(p2.1) + s } else { p1.1.min(p2.1) - s };
        return simplify(vec![p1, (p1.0, ey), (p2.0, ey), p2]);
    }
    let a = (p1.0 + d1.0 * s, p1.1 + d1.1 * s);
    let b = (p2.0 + d2.0 * s, p2.1 + d2.1 * s);
    let pts = if horiz(d1) {
        if horiz(d2) {
            let my = (a.1 + b.1) / 2.0;
            vec![p1, a, (a.0, my), (b.0, my), b, p2]
        } else {
            vec![p1, a, (a.0, b.1), b, p2]
        }
    } else if !horiz(d2) {
        let mx = (a.0 + b.0) / 2.0;
        vec![p1, a, (mx, a.1), (mx, b.1), b, p2]
    } else {
        vec![p1, a, (b.0, a.1), b, p2]
    };
    simplify(pts)
}

/// Resolved geometry of a connector.
pub struct EdgeGeom {
    /// Polyline (straight / orthogonal) or the bezier sampling (curved).
    pub line: Vec<Pt>,
    /// SVG path data of the connector line (already shortened for heads).
    pub d: String,
    pub start_tip: (Pt, Pt),
    pub end_tip: (Pt, Pt),
}

fn unit(a: Pt, b: Pt) -> Pt {
    let (dx, dy) = (b.0 - a.0, b.1 - a.1);
    let l = (dx * dx + dy * dy).sqrt();
    if l < 1e-9 {
        (0.0, 0.0)
    } else {
        (dx / l, dy / l)
    }
}

fn shift(p: Pt, dir: Pt, d: f64) -> Pt {
    (p.0 + dir.0 * d, p.1 + dir.1 * d)
}

fn cubic(p0: Pt, c1: Pt, c2: Pt, p1: Pt, t: f64) -> Pt {
    let u = 1.0 - t;
    let a = u * u * u;
    let b = 3.0 * u * u * t;
    let c = 3.0 * u * t * t;
    let d = t * t * t;
    (a * p0.0 + b * c1.0 + c * c2.0 + d * p1.0, a * p0.1 + b * c1.1 + c * c2.1 + d * p1.1)
}

pub fn head_size(sw: f64) -> f64 {
    9.0 + sw * 1.5
}

/// `start_inset` / `end_inset`: how much to shorten the line at the ends.
pub fn edge_geom(e: &Edge, shapes: &HashMap<&str, &Shape>, start_inset: f64, end_inset: f64) -> Option<EdgeGeom> {
    let route = e.attrs.get("route").unwrap_or("straight");
    let shape_of = |end: &End| -> Option<(&Shape, Option<char>)> {
        match end {
            End::Node(id, side) => shapes.get(id.as_str()).map(|s| (*s, *side)),
            End::Free(..) => None,
        }
    };
    let reference = |end: &End| -> Option<Pt> {
        match end {
            End::Free(x, y) => Some((*x, *y)),
            End::Node(id, side) => {
                let s = shapes.get(id.as_str())?;
                Some(match side {
                    Some(sd) => port(s, *sd),
                    None => center(s),
                })
            }
        }
    };
    let rf = reference(&e.from)?;
    let rt = reference(&e.to)?;
    let aim_start = e.via.first().copied().unwrap_or(rt);
    let aim_end = e.via.last().copied().unwrap_or(rf);

    // Self loop on one shape without waypoints.
    if let (Some((a, _)), Some((b, _))) = (shape_of(&e.from), shape_of(&e.to)) {
        if a.id == b.id && e.via.is_empty() {
            let (x, cy, w, h) = (a.x, a.y + a.h / 2.0, a.w, a.h);
            let pts = vec![(x + w, cy - h / 4.0), (x + w + 30.0, cy - h / 4.0), (x + w + 30.0, cy + h / 4.0), (x + w, cy + h / 4.0)];
            return Some(finish_polyline(pts, 8.0, start_inset, end_inset));
        }
    }

    let resolve = |end: &End, aim: Pt| -> (Pt, char) {
        match shape_of(end) {
            Some((s, Some(side))) => (port(s, side), side),
            Some((s, None)) => {
                let c = center(s);
                let side = auto_side(c, aim);
                if route == "orthogonal" {
                    (port(s, side), side)
                } else {
                    (ray_hit(&shape_poly(s), c, aim), side)
                }
            }
            None => {
                let p = match end {
                    End::Free(x, y) => (*x, *y),
                    _ => (0.0, 0.0),
                };
                (p, auto_side(p, aim))
            }
        }
    };
    let (p1, s1) = resolve(&e.from, aim_start);
    let (p2, s2) = resolve(&e.to, aim_end);

    match route {
        "orthogonal" => {
            let pts = ortho(p1, side_vec(s1), p2, side_vec(s2));
            Some(finish_polyline(pts, 8.0, start_inset, end_inset))
        }
        "curved" => {
            let mut segs: Vec<(Pt, Pt, Pt, Pt)> = Vec::new();
            if e.via.is_empty() {
                let k = (((p2.0 - p1.0).powi(2) + (p2.1 - p1.1).powi(2)).sqrt() * 0.4).clamp(20.0, 160.0);
                let c1 = shift(p1, side_vec(s1), k);
                let c2 = shift(p2, side_vec(s2), k);
                segs.push((p1, c1, c2, p2));
            } else {
                let mut pts = vec![p1];
                pts.extend(e.via.iter().copied());
                pts.push(p2);
                let m = pts.len();
                for i in 0..m - 1 {
                    let p0 = pts[if i == 0 { 0 } else { i - 1 }];
                    let a = pts[i];
                    let b = pts[i + 1];
                    let p3 = pts[(i + 2).min(m - 1)];
                    let c1 = (a.0 + (b.0 - p0.0) / 6.0, a.1 + (b.1 - p0.1) / 6.0);
                    let c2 = (b.0 - (p3.0 - a.0) / 6.0, b.1 - (p3.1 - a.1) / 6.0);
                    segs.push((a, c1, c2, b));
                }
            }
            let mut line = Vec::new();
            for (k, s) in segs.iter().enumerate() {
                for i in 0..=16 {
                    if k > 0 && i == 0 {
                        continue;
                    }
                    line.push(cubic(s.0, s.1, s.2, s.3, i as f64 / 16.0));
                }
            }
            // Tangents at both ends.
            let first = segs[0];
            let last = segs[segs.len() - 1];
            let t0 = if super::common::dist(first.0, first.1) > 1e-6 { first.1 } else { first.2 };
            let t1 = if super::common::dist(last.3, last.2) > 1e-6 { last.2 } else { last.1 };
            let start_dir = unit(first.0, t0);
            let end_dir = unit(last.3, t1);
            let mut segs2 = segs.clone();
            segs2[0].0 = shift(first.0, start_dir, start_inset);
            let li = segs2.len() - 1;
            segs2[li].3 = shift(last.3, end_dir, end_inset);
            let mut d = format!("M{},{}", n(segs2[0].0 .0), n(segs2[0].0 .1));
            for s in &segs2 {
                d.push_str(&format!(" C{},{} {},{} {},{}", n(s.1 .0), n(s.1 .1), n(s.2 .0), n(s.2 .1), n(s.3 .0), n(s.3 .1)));
            }
            Some(EdgeGeom { line, d, start_tip: (first.0, t0), end_tip: (last.3, t1) })
        }
        _ => {
            let mut pts = vec![p1];
            pts.extend(e.via.iter().copied());
            pts.push(p2);
            Some(finish_polyline(simplify_dupes(pts), 0.0, start_inset, end_inset))
        }
    }
}

fn simplify_dupes(pts: Vec<Pt>) -> Vec<Pt> {
    let mut out: Vec<Pt> = Vec::new();
    for p in pts {
        if out.last().map_or(true, |l: &Pt| (l.0 - p.0).abs() > 0.01 || (l.1 - p.1).abs() > 0.01) {
            out.push(p);
        }
    }
    if out.len() == 1 {
        out.push(out[0]);
    }
    out
}

/// Polyline → path with optionally rounded corners; ends shortened.
fn finish_polyline(pts: Vec<Pt>, radius: f64, start_inset: f64, end_inset: f64) -> EdgeGeom {
    let k = pts.len();
    let start_tip = (pts[0], pts[1.min(k - 1)]);
    let end_tip = (pts[k - 1], pts[k.saturating_sub(2)]);
    let mut p = pts.clone();
    if k >= 2 {
        let u0 = unit(pts[0], pts[1]);
        p[0] = shift(pts[0], u0, start_inset.min(super::common::dist(pts[0], pts[1]) * 0.9));
        let u1 = unit(pts[k - 1], pts[k - 2]);
        p[k - 1] = shift(pts[k - 1], u1, end_inset.min(super::common::dist(pts[k - 1], pts[k - 2]) * 0.9));
    }
    let mut d = format!("M{},{}", n(p[0].0), n(p[0].1));
    for i in 1..k {
        if radius > 0.0 && i + 1 < k {
            let (a, b, c) = (p[i - 1], p[i], p[i + 1]);
            let r = radius.min(super::common::dist(a, b) / 2.0).min(super::common::dist(b, c) / 2.0);
            let q1 = shift(b, unit(b, a), r);
            let q2 = shift(b, unit(b, c), r);
            d.push_str(&format!(" L{},{} Q{},{} {},{}", n(q1.0), n(q1.1), n(b.0), n(b.1), n(q2.0), n(q2.1)));
        } else {
            d.push_str(&format!(" L{},{}", n(p[i].0), n(p[i].1)));
        }
    }
    EdgeGeom { line: pts, d, start_tip, end_tip }
}

/* ═══════════════════════════════════════════════════════════════
   TEXT
   ═══════════════════════════════════════════════════════════════ */

/// Width estimate used for wrapping (bold text runs slightly wider).
fn tw(s: &str, size: f64, bold: bool) -> f64 {
    text_width(s, size) * if bold { 1.06 } else { 1.0 }
}

pub fn wrap(text: &str, size: f64, width: f64, bold: bool) -> Vec<String> {
    let mut lines = Vec::new();
    for para in text.split('\n') {
        if width <= 0.0 || tw(para, size, bold) <= width {
            lines.push(para.to_string());
            continue;
        }
        let mut cur = String::new();
        for word in para.split(' ') {
            let cand = if cur.is_empty() { word.to_string() } else { format!("{cur} {word}") };
            if tw(&cand, size, bold) <= width {
                cur = cand;
                continue;
            }
            if !cur.is_empty() {
                lines.push(std::mem::take(&mut cur));
            }
            if tw(word, size, bold) <= width {
                cur = word.to_string();
            } else {
                for ch in word.chars() {
                    let mut probe = cur.clone();
                    probe.push(ch);
                    if !cur.is_empty() && tw(&probe, size, bold) > width {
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

/// Text area of a shape: (x, y, w, h).
fn text_area(s: &Shape) -> (f64, f64, f64, f64) {
    let (x, y, w, h) = (s.x, s.y, s.w, s.h);
    if let Some(m) = symbol(&s.kind) {
        return symbols::text_area(m, x, y, w, h);
    }
    match s.kind.as_str() {
        "ellipse" | "cloud" => (x + w * 0.15, y + h * 0.15, w * 0.7, h * 0.7),
        "diamond" => (x + w * 0.22, y + h * 0.22, w * 0.56, h * 0.56),
        "triangle" => (x + w * 0.25, y + h * 0.4, w * 0.5, h * 0.55),
        "hexagon" => {
            let i = (w * 0.2).min(h / 2.0);
            (x + i, y + 4.0, w - 2.0 * i, h - 8.0)
        }
        "parallelogram" => {
            let sk = (w * 0.2).min(h);
            (x + sk / 2.0 + 4.0, y + 4.0, w - sk - 8.0, h - 8.0)
        }
        "cylinder" => {
            let ry = (h / 4.0).min(12.0);
            (x + 6.0, y + ry * 2.0 + 2.0, w - 12.0, h - ry * 2.0 - 8.0)
        }
        "document" => {
            let a = (h * 0.1).min(10.0);
            (x + 6.0, y + 6.0, w - 12.0, h - 12.0 - a)
        }
        "actor" => (x - 40.0, y + h + 6.0, w + 80.0, 0.0),
        _ => (x + 6.0, y + 6.0, w - 12.0, h - 12.0),
    }
}

struct TextOpts<'a> {
    size: f64,
    color: &'a str,
    bold: bool,
    italic: bool,
    align: &'a str,
    valign: &'a str,
}

fn text_svg(text: &str, area: (f64, f64, f64, f64), o: &TextOpts, actor: bool) -> (String, (f64, f64, f64, f64)) {
    if text.is_empty() {
        return (String::new(), (area.0, area.1, area.0, area.1));
    }
    let lines = wrap(text, o.size, area.2.max(10.0), o.bold);
    let lh = o.size * 1.25;
    let block = lines.len() as f64 * lh;
    let by = if actor {
        area.1
    } else {
        match o.valign {
            "top" => area.1,
            "bottom" => area.1 + area.3 - block,
            _ => area.1 + (area.3 - block) / 2.0,
        }
    };
    let (ax, anchor) = match o.align {
        "left" => (area.0, "start"),
        "right" => (area.0 + area.2, "end"),
        _ => (area.0 + area.2 / 2.0, "middle"),
    };
    let mut style = format!("fill:{}", o.color);
    if o.bold {
        style.push_str(";font-weight:600");
    }
    if o.italic {
        style.push_str(";font-style:italic");
    }
    let mut out = String::new();
    let mut maxw: f64 = 0.0;
    for (i, l) in lines.iter().enumerate() {
        let y = by + i as f64 * lh + lh / 2.0 + o.size * 0.35;
        maxw = maxw.max(tw(l, o.size, o.bold));
        out.push_str(&format!(
            r##"<text x="{}" y="{}" font-size="{}" text-anchor="{anchor}" style="{style}">{}</text>"##,
            n(ax),
            n(y),
            n(o.size),
            esc(l)
        ));
    }
    let x0 = match anchor {
        "start" => ax,
        "end" => ax - maxw,
        _ => ax - maxw / 2.0,
    };
    (out, (x0, by, x0 + maxw, by + block))
}

/* ═══════════════════════════════════════════════════════════════
   RENDERER
   ═══════════════════════════════════════════════════════════════ */

fn dash_css(a: &Attrs, sw: f64) -> String {
    match a.get("dash") {
        Some("dashed") | Some("1") | Some("true") => format!(";stroke-dasharray:{},{}", n(sw * 4.0), n(sw * 3.0)),
        Some("dotted") => format!(";stroke-dasharray:{},{};stroke-linecap:round", n(sw * 0.1), n(sw * 2.4)),
        _ => String::new(),
    }
}

/// Whether the text of a shape sits under it (actor, icon symbols).
fn label_below(kind: &str) -> bool {
    kind == "actor" || symbol(kind).map_or(false, |m| m.text == Label::Below)
}

fn shape_defaults(kind: &str) -> (&'static str, &'static str) {
    if symbol(kind).map_or(false, |m| m.line_style) {
        return (DEF_BG, DEF_TEXT);
    }
    match kind {
        "note" => (NOTE_FILL, NOTE_STROKE),
        "text" => ("none", "none"),
        "actor" => (DEF_FILL, DEF_TEXT),
        _ => (DEF_FILL, DEF_STROKE),
    }
}

fn pts_attr(p: &[Pt]) -> String {
    p.iter().map(|(x, y)| format!("{},{}", n(*x), n(*y))).collect::<Vec<_>>().join(" ")
}

pub struct Extent {
    pub x0: f64,
    pub y0: f64,
    pub x1: f64,
    pub y1: f64,
}

impl Extent {
    fn new() -> Self {
        Extent { x0: f64::INFINITY, y0: f64::INFINITY, x1: f64::NEG_INFINITY, y1: f64::NEG_INFINITY }
    }
    fn add(&mut self, x: f64, y: f64) {
        self.x0 = self.x0.min(x);
        self.y0 = self.y0.min(y);
        self.x1 = self.x1.max(x);
        self.y1 = self.y1.max(y);
    }
    fn add_box(&mut self, b: (f64, f64, f64, f64)) {
        if b.2 > b.0 || b.3 > b.1 {
            self.add(b.0, b.1);
            self.add(b.2, b.3);
        }
    }
}

fn shape_svg(s: &Shape, ext: &mut Extent) -> String {
    let (df, ds) = shape_defaults(&s.kind);
    let fill = s.attrs.color("fill").unwrap_or_else(|| df.to_string());
    let stroke = s.attrs.color("stroke").unwrap_or_else(|| ds.to_string());
    let sw = s.attrs.num("sw").unwrap_or(1.5).clamp(0.0, 40.0);
    let style = format!("fill:{fill};stroke:{stroke};stroke-width:{}{}", n(sw), dash_css(&s.attrs, sw));
    let line_style = format!("fill:none;stroke:{stroke};stroke-width:{}{};stroke-linecap:round;stroke-linejoin:round", n(sw), dash_css(&s.attrs, sw));
    let (x, y, w, h) = (s.x, s.y, s.w, s.h);
    let (cx, cy) = (x + w / 2.0, y + h / 2.0);
    let mut out = String::new();
    match s.kind.as_str() {
        "rect" | "text" => {
            let r = s.attrs.num("radius").unwrap_or(0.0).clamp(0.0, w.min(h) / 2.0);
            out.push_str(&format!(
                r##"<rect x="{}" y="{}" width="{}" height="{}" rx="{}" style="{style}"/>"##,
                n(x), n(y), n(w), n(h), n(r)
            ));
        }
        "ellipse" => out.push_str(&format!(
            r##"<ellipse cx="{}" cy="{}" rx="{}" ry="{}" style="{style}"/>"##,
            n(cx), n(cy), n(w / 2.0), n(h / 2.0)
        )),
        "diamond" | "triangle" | "hexagon" | "parallelogram" => {
            out.push_str(&format!(r##"<polygon points="{}" style="{style}"/>"##, pts_attr(&shape_poly(s))));
        }
        "cylinder" => {
            let ry = (h / 4.0).min(12.0);
            out.push_str(&format!(
                r##"<path d="M{x0},{t} A{rx},{ry} 0 0 0 {x1},{t} L{x1},{b} A{rx},{ry} 0 0 1 {x0},{b} Z" style="{style}"/><ellipse cx="{cx}" cy="{t}" rx="{rx}" ry="{ry}" style="{style}"/>"##,
                x0 = n(x), x1 = n(x + w), t = n(y + ry), b = n(y + h - ry), rx = n(w / 2.0), ry = n(ry), cx = n(cx)
            ));
        }
        "document" => {
            let a = (h * 0.1).min(10.0);
            out.push_str(&format!(
                r##"<path d="M{},{} L{},{} L{},{} C{},{} {},{} {},{} Z" style="{style}"/>"##,
                n(x), n(y), n(x + w), n(y), n(x + w), n(y + h - a),
                n(x + w * 0.75), n(y + h - a * 3.0), n(x + w * 0.25), n(y + h + a), n(x), n(y + h - a)
            ));
        }
        "note" => {
            let f = 16.0_f64.min(w * 0.25).min(h * 0.25);
            out.push_str(&format!(
                r##"<path d="M{},{} L{},{} L{},{} L{},{} L{},{} Z" style="{style}"/><path d="M{},{} L{},{} L{},{}" style="{line_style}"/>"##,
                n(x), n(y), n(x + w - f), n(y), n(x + w), n(y + f), n(x + w), n(y + h), n(x), n(y + h),
                n(x + w - f), n(y), n(x + w - f), n(y + f), n(x + w), n(y + f)
            ));
        }
        "cloud" => {
            const C: [(f64, f64); 19] = [
                (0.25, 0.25),
                (0.05, 0.25), (0.0, 0.5), (0.16, 0.55),
                (0.0, 0.6), (0.04, 0.9), (0.31, 0.8),
                (0.4, 1.0), (0.7, 1.0), (0.8, 0.8),
                (1.0, 0.8), (1.0, 0.6), (0.875, 0.5),
                (1.0, 0.3), (0.8, 0.1), (0.625, 0.2),
                (0.5, 0.05), (0.3, 0.05), (0.25, 0.25),
            ];
            let p = |i: usize| (x + C[i].0 * w, y + C[i].1 * h);
            let mut d = format!("M{},{}", n(p(0).0), n(p(0).1));
            for k in 0..6 {
                let i = 1 + k * 3;
                d.push_str(&format!(
                    " C{},{} {},{} {},{}",
                    n(p(i).0), n(p(i).1), n(p(i + 1).0), n(p(i + 1).1), n(p(i + 2).0), n(p(i + 2).1)
                ));
            }
            d.push_str(" Z");
            out.push_str(&format!(r##"<path d="{d}" style="{style}"/>"##));
        }
        "actor" => {
            let r = (w * 0.25).min(h * 0.12);
            out.push_str(&format!(r##"<circle cx="{}" cy="{}" r="{}" style="{style}"/>"##, n(cx), n(y + r), n(r)));
            out.push_str(&format!(
                r##"<path d="M{c},{a} L{c},{b} M{l},{arm} L{rr},{arm} M{c},{b} L{l},{ft} M{c},{b} L{rr},{ft}" style="{line_style}"/>"##,
                c = n(cx), a = n(y + 2.0 * r), b = n(y + h * 0.65), l = n(x), rr = n(x + w), arm = n(y + h * 0.35), ft = n(y + h)
            ));
        }
        kind => {
            if let Some(m) = symbol(kind) {
                let dash = dash_css(&s.attrs, sw);
                out.push_str(&symbols::render(m, x, y, w, h, &symbols::Paint { fill: &fill, stroke: &stroke, sw, dash: &dash }));
            }
        }
    }
    ext.add(x, y);
    ext.add(x + w, y + h);
    let o = TextOpts {
        size: s.attrs.num("size").unwrap_or(14.0).clamp(4.0, 200.0),
        color: &s.attrs.color("color").unwrap_or_else(|| DEF_TEXT.to_string()),
        bold: s.attrs.flag("bold"),
        italic: s.attrs.flag("italic"),
        align: s.attrs.get("align").unwrap_or("center"),
        valign: s.attrs.get("valign").unwrap_or("middle"),
    };
    let below = label_below(&s.kind);
    let (t, tb) = text_svg(&s.text, text_area(s), &o, below);
    if below {
        ext.add_box(tb);
    }
    out.push_str(&t);
    out
}

fn edge_svg(e: &Edge, shapes: &HashMap<&str, &Shape>, bg: &str, ext: &mut Extent) -> String {
    let stroke = e.attrs.color("stroke").unwrap_or_else(|| DEF_EDGE.to_string());
    let sw = e.attrs.num("sw").unwrap_or(1.5).clamp(0.2, 40.0);
    let default_end = if e.kind == "arrow" { "arrow" } else { "none" };
    let head = |k: &str, def: &'static str| -> String {
        match e.attrs.get(k) {
            Some(h) if HEADS.contains(&h) => h.to_string(),
            _ => def.to_string(),
        }
    };
    let sh = head("start", "none");
    let eh = head("end", default_end);
    let size = head_size(sw);
    // Insets depend on the heads: compute markers on a probe geometry first.
    let Some(probe) = edge_geom(e, shapes, 0.0, 0.0) else { return String::new() };
    let (sm, si) = end_marker(probe.start_tip.0, probe.start_tip.1, &sh, size, bg, &stroke);
    let (em, ei) = end_marker(probe.end_tip.0, probe.end_tip.1, &eh, size, bg, &stroke);
    let Some(g) = edge_geom(e, shapes, si, ei) else { return String::new() };
    let mut out = format!(
        r##"<path d="{}" style="fill:none;stroke:{stroke};stroke-width:{}{};stroke-linejoin:round;stroke-linecap:round"/>"##,
        g.d,
        n(sw),
        dash_css(&e.attrs, sw)
    );
    out.push_str(&sm);
    out.push_str(&em);
    for p in &probe.line {
        ext.add(p.0 - size / 2.0, p.1 - size / 2.0);
        ext.add(p.0 + size / 2.0, p.1 + size / 2.0);
    }
    if !e.text.is_empty() {
        let fs = e.attrs.num("size").unwrap_or(12.0).clamp(4.0, 200.0);
        let color = e.attrs.color("color").unwrap_or_else(|| DEF_TEXT.to_string());
        let bold = e.attrs.flag("bold");
        let lines = wrap(&e.text, fs, 240.0, bold);
        let lh = fs * 1.25;
        let lw = lines.iter().map(|l| tw(l, fs, bold)).fold(0.0_f64, f64::max) + 8.0;
        let bh = lines.len() as f64 * lh + 4.0;
        let (mx, my) = polyline_mid(&probe.line);
        out.push_str(&format!(
            r##"<rect x="{}" y="{}" width="{}" height="{}" rx="3" style="fill:{bg};fill-opacity:0.9;stroke:none"/>"##,
            n(mx - lw / 2.0), n(my - bh / 2.0), n(lw), n(bh)
        ));
        let o = TextOpts { size: fs, color: &color, bold, italic: e.attrs.flag("italic"), align: "center", valign: "middle" };
        let (t, _) = text_svg(&e.text, (mx - 120.0, my - bh / 2.0 + 2.0, 240.0, bh - 4.0), &o, false);
        out.push_str(&t);
        ext.add(mx - lw / 2.0, my - bh / 2.0);
        ext.add(mx + lw / 2.0, my + bh / 2.0);
    }
    out
}

fn pen_svg(p: &Pen, ext: &mut Extent) -> String {
    let stroke = p.attrs.color("stroke").unwrap_or_else(|| DEF_EDGE.to_string());
    let sw = p.attrs.num("sw").unwrap_or(2.0).clamp(0.2, 60.0);
    let pts = &p.pts;
    let mut d = format!("M{},{}", n(pts[0].0), n(pts[0].1));
    if pts.len() == 1 {
        d.push_str(&format!(" L{},{}", n(pts[0].0), n(pts[0].1)));
    } else if pts.len() == 2 {
        d.push_str(&format!(" L{},{}", n(pts[1].0), n(pts[1].1)));
    } else {
        for i in 1..pts.len() - 1 {
            let m = ((pts[i].0 + pts[i + 1].0) / 2.0, (pts[i].1 + pts[i + 1].1) / 2.0);
            d.push_str(&format!(" Q{},{} {},{}", n(pts[i].0), n(pts[i].1), n(m.0), n(m.1)));
        }
        let l = pts[pts.len() - 1];
        d.push_str(&format!(" L{},{}", n(l.0), n(l.1)));
    }
    for q in pts {
        ext.add(q.0 - sw, q.1 - sw);
        ext.add(q.0 + sw, q.1 + sw);
    }
    format!(
        r##"<path d="{d}" style="fill:none;stroke:{stroke};stroke-width:{}{};stroke-linecap:round;stroke-linejoin:round"/>"##,
        n(sw),
        dash_css(&p.attrs, sw)
    )
}

/// Renders the inner SVG markup (one `<g data-id>` per element) and the
/// content extent.
pub fn render_items(d: &Drawing) -> (String, Extent) {
    let bg = d.canvas.color("bg").unwrap_or_else(|| DEF_BG.to_string());
    let shapes: HashMap<&str, &Shape> = d
        .items
        .iter()
        .filter_map(|i| if let Item::Shape(s) = i { Some((s.id.as_str(), s)) } else { None })
        .collect();
    let mut ext = Extent::new();
    let mut body = String::new();
    for item in &d.items {
        let (id, opacity, inner) = match item {
            Item::Shape(s) => (&s.id, s.attrs.num("opacity"), shape_svg(s, &mut ext)),
            Item::Edge(e) => (&e.id, e.attrs.num("opacity"), edge_svg(e, &shapes, &bg, &mut ext)),
            Item::Pen(p) => (&p.id, p.attrs.num("opacity"), pen_svg(p, &mut ext)),
        };
        if inner.is_empty() {
            continue;
        }
        let op = match opacity {
            Some(o) if o < 1.0 => format!(r#" style="opacity:{}""#, n(o.clamp(0.0, 1.0))),
            _ => String::new(),
        };
        body.push_str(&format!(r##"<g data-id="{}"{op}>{inner}</g>"##, esc(id)));
    }
    (body, ext)
}

pub fn render_drawing(lines: &[&str]) -> String {
    let d = parse(lines);
    let bg = d.canvas.color("bg").unwrap_or_else(|| DEF_BG.to_string());
    let (body, ext) = render_items(&d);
    if body.is_empty() || !ext.x0.is_finite() {
        return format!(
            r##"<svg xmlns="http://www.w3.org/2000/svg" width="260" height="70" viewBox="0 0 260 70" class="drawing-svg drawing-empty" style="font-family:Inter,system-ui,sans-serif;background:{bg}"><rect x="1" y="1" width="258" height="68" rx="8" style="fill:none;stroke:var(--d-muted, #6e7a89);stroke-dasharray:5,4"/><text x="130" y="40" font-size="13" text-anchor="middle" style="fill:var(--d-muted, #6e7a89)">Empty drawing — double-click to edit</text></svg>"##
        );
    }
    let (x0, y0) = (ext.x0 - PAD, ext.y0 - PAD);
    let (w, h) = (ext.x1 - ext.x0 + PAD * 2.0, ext.y1 - ext.y0 + PAD * 2.0);
    format!(
        r##"<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="{h}" viewBox="{x0} {y0} {w} {h}" class="drawing-svg" style="font-family:Inter,system-ui,sans-serif;background:{bg}">{body}</svg>"##,
        w = n(w),
        h = n(h),
        x0 = n(x0),
        y0 = n(y0)
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    fn lines(s: &str) -> Vec<&str> {
        s.lines().collect()
    }

    #[test]
    fn tokenizer() {
        let t = tokenize(r#"rect s1 10,20 100x50 "Hello \"you\"\nthere" fill=#fff font="Comic Sans" bold=1"#);
        assert_eq!(t[0], Tok::Word("rect".into()));
        assert_eq!(t[4], Tok::Str("Hello \"you\"\nthere".into()));
        assert_eq!(t[5], Tok::Kv("fill".into(), "#fff".into()));
        assert_eq!(t[6], Tok::Kv("font".into(), "Comic Sans".into()));
        assert_eq!(t[7], Tok::Kv("bold".into(), "1".into()));
    }

    #[test]
    fn parse_all_kinds() {
        let d = parse(&lines(
            "canvas bg=#fafafa\n# a comment\nrect s1 0,0 100x50 \"A\"\nellipse s2 200,0 80x80\narrow e1 s1 -> s2.w \"go\" route=orthogonal\nline l1 10,10 -> 50,50\npen p1 1,1 2,2 3,5\nbogus x y\n",
        ));
        assert_eq!(d.canvas.get("bg"), Some("#fafafa"));
        assert_eq!(d.items.len(), 5);
        match &d.items[2] {
            Item::Edge(e) => {
                assert!(matches!(&e.to, End::Node(id, Some('w')) if id == "s2"));
                assert_eq!(e.text, "go");
            }
            _ => panic!(),
        }
    }

    #[test]
    fn duplicate_or_missing_ids_get_unique_ones() {
        let d = parse(&lines("rect a 0,0 10x10\nrect a 20,0 10x10\nrect 40,0 10x10"));
        let ids: Vec<String> = d.items.iter().map(|i| if let Item::Shape(s) = i { s.id.clone() } else { String::new() }).collect();
        assert_eq!(ids[0], "a");
        assert_ne!(ids[1], "a");
        assert_ne!(ids[2], ids[1]);
    }

    #[test]
    fn colours_are_validated() {
        let svg = render_drawing(&lines("rect s1 0,0 10x10 fill=red;stroke:url(x)"));
        assert!(!svg.contains("url("));
        assert!(svg.contains("var(--d-box"));
    }

    #[test]
    fn text_is_escaped() {
        let svg = render_drawing(&lines("rect s1 0,0 100x40 \"<script>&\""));
        assert!(svg.contains("&lt;script&gt;&amp;"));
    }

    #[test]
    fn arrows_stop_at_the_outline() {
        let svg = render_drawing(&lines("rect a 0,0 100x50\nrect b 300,0 100x50\narrow e a -> b"));
        // straight edge from a's right side (x=100) toward b's left (x=300), shortened at the end
        assert!(svg.contains("M100,25 L"), "{svg}");
        assert!(svg.contains("<polygon"), "arrow head");
    }

    #[test]
    fn orthogonal_routes_are_axis_aligned() {
        let d = parse(&lines("rect a 0,0 100x50\nrect b 300,200 100x50\narrow e a -> b route=orthogonal"));
        let shapes: HashMap<&str, &Shape> = d.items.iter().filter_map(|i| if let Item::Shape(s) = i { Some((s.id.as_str(), s)) } else { None }).collect();
        let Item::Edge(e) = &d.items[2] else { panic!() };
        let g = edge_geom(e, &shapes, 0.0, 0.0).unwrap();
        for w in g.line.windows(2) {
            assert!((w[0].0 - w[1].0).abs() < 1e-6 || (w[0].1 - w[1].1).abs() < 1e-6, "{:?}", g.line);
        }
        assert_eq!(g.line.first().copied(), Some((100.0, 25.0)));
        assert_eq!(g.line.last().copied(), Some((300.0, 225.0)));
    }

    #[test]
    fn viewbox_covers_content() {
        let svg = render_drawing(&lines("rect a -50,-20 100x40"));
        assert!(svg.contains("viewBox=\"-66 -36 132 72\""), "{svg}");
    }

    #[test]
    fn empty_drawing_has_a_placeholder() {
        assert!(render_drawing(&[]).contains("Empty drawing"));
    }

    #[test]
    fn every_kind_renders() {
        for k in SHAPE_KINDS {
            let src = format!("{k} s 0,0 120x80 \"Label\"");
            let svg = render_drawing(&[src.as_str()]);
            assert!(svg.contains(">Label<"), "{k}");
        }
        for m in &symbols::library().symbols {
            let src = format!("{} s 0,0 \"Label\"", m.name);
            let svg = render_drawing(&[src.as_str()]);
            assert!(svg.contains(">Label<"), "{}", m.name);
            assert!(svg.matches("<g data-id").count() == 1, "{}", m.name);
        }
        for r in ["straight", "orthogonal", "curved"] {
            let src = format!("rect a 0,0 50x50\nrect b 200,100 50x50\narrow e a -> b \"x\" route={r} start=diamond end=triangle via=120,20");
            let svg = render_drawing(&lines(&src));
            assert!(svg.contains(">x<"), "{r}");
        }
    }
}

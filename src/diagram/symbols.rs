//! Symbol library for drawings — `router r1 40,40 56x40 "Edge"`.
//!
//! The definitions live in `dist/js/39-drawing-symbols.js` (plain data
//! between two markers). The editor reads that file at run time and this
//! module embeds it at compile time, so the editor, the preview and the
//! exports draw every symbol from the same source. The geometry below
//! mirrors `symbolSVG` in `dist/js/40-drawing.js` step by step (same order
//! of floating-point operations, same number formatting), which keeps the
//! two renderers byte-identical.

use std::collections::HashMap;
use std::sync::OnceLock;

use super::common::{esc, n};
use super::drawing::{parse_pt, tokenize, Tok};

type Pt = (f64, f64);

const SOURCE: &str = include_str!("../../dist/js/39-drawing-symbols.js");

/// One drawing part of a symbol, in the coordinates of its W×H box.
#[derive(Clone, Debug)]
pub enum Prim {
    Rect(f64, f64, f64, f64, f64),
    Ellipse(f64, f64, f64, f64),
    Line(f64, f64, f64, f64),
    Poly(Vec<Pt>),
    Pline(Vec<Pt>),
    Path(Vec<(char, Vec<f64>)>),
    Text(f64, f64, f64, String),
}

/// Where the element's text goes.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Label {
    Below,
    Inside,
    Area(f64, f64, f64, f64),
}

#[derive(Clone, Debug)]
pub struct Symbol {
    pub name: String,
    pub label: String,
    pub category: String,
    pub vw: f64,
    pub vh: f64,
    /// Size of a new element.
    pub size: Pt,
    pub text: Label,
    /// Connectors stop at an ellipse instead of the bounding box.
    pub ellipse: bool,
    /// Schematic look: no fill, lines in the text colour.
    pub line_style: bool,
    /// Keeps its proportions when resized (the editor's concern).
    pub fixed: bool,
    pub tags: String,
    /// (paint, part): 'F' fill + outline, 'S' outline only, 'D' filled with the line colour, 'T' text.
    pub parts: Vec<(char, Prim)>,
}

pub struct Library {
    pub symbols: Vec<Symbol>,
    pub categories: Vec<(String, String)>,
    index: HashMap<String, usize>,
}

pub fn library() -> &'static Library {
    static LIB: OnceLock<Library> = OnceLock::new();
    LIB.get_or_init(|| parse_library(SOURCE))
}

pub fn symbol(name: &str) -> Option<&'static Symbol> {
    let lib = library();
    lib.index.get(name).map(|&i| &lib.symbols[i])
}

/* ── parsing ─────────────────────────────────────────────────── */

fn parse_wh(s: &str) -> Option<Pt> {
    let (a, b) = s.split_once('x')?;
    let (w, h) = (a.parse::<f64>().ok()?, b.parse::<f64>().ok()?);
    (w.is_finite() && h.is_finite() && w > 0.0 && h > 0.0).then_some((w, h))
}

pub fn parse_library(src: &str) -> Library {
    const BEGIN: &str = "@@BEGIN SYMBOLS@@";
    let body = match (src.find(BEGIN), src.find("@@END SYMBOLS@@")) {
        (Some(a), Some(b)) if b > a => &src[a + BEGIN.len()..b],
        _ => "",
    };
    let mut symbols: Vec<Symbol> = Vec::new();
    let mut categories = Vec::new();
    for raw in body.lines() {
        let line = raw.trim();
        if line.is_empty() || line.starts_with("//") {
            continue;
        }
        if let Some(rest) = line.strip_prefix("#category ") {
            let t = tokenize(rest);
            if let (Some(Tok::Word(id)), Some(Tok::Str(name))) = (t.first(), t.get(1)) {
                categories.push((id.clone(), name.clone()));
            }
            continue;
        }
        if line.starts_with('#') {
            continue;
        }
        if let Some(head) = line.strip_prefix('@') {
            if let Some(s) = parse_head(head) {
                symbols.push(s);
            }
            continue;
        }
        if let Some(sym) = symbols.last_mut() {
            if let Some(p) = parse_part(line) {
                sym.parts.push(p);
            }
        }
    }
    let mut index = HashMap::new();
    for (i, s) in symbols.iter().enumerate() {
        index.entry(s.name.clone()).or_insert(i);
    }
    Library { symbols, categories, index }
}

fn parse_head(head: &str) -> Option<Symbol> {
    let t = tokenize(head);
    let name = match t.first()? {
        Tok::Word(w) => w.to_lowercase(),
        _ => return None,
    };
    let label = t.iter().find_map(|x| if let Tok::Str(s) = x { Some(s.clone()) } else { None }).unwrap_or_else(|| name.clone());
    let words: Vec<&str> = t.iter().skip(1).filter_map(|x| if let Tok::Word(w) = x { Some(w.as_str()) } else { None }).collect();
    let category = words.first()?.to_string();
    let (vw, vh) = parse_wh(words.get(1)?)?;
    let kv = |k: &str| t.iter().find_map(|x| match x {
        Tok::Kv(a, b) if a == k => Some(b.as_str()),
        _ => None,
    });
    let text = match kv("text") {
        Some("below") => Label::Below,
        None | Some("inside") => Label::Inside,
        Some(v) => {
            let p: Vec<f64> = v.split(',').filter_map(|x| x.trim().parse::<f64>().ok()).collect();
            if p.len() == 4 {
                Label::Area(p[0], p[1], p[2], p[3])
            } else {
                Label::Inside
            }
        }
    };
    Some(Symbol {
        name,
        label,
        category,
        vw,
        vh,
        size: kv("size").and_then(parse_wh).unwrap_or((vw, vh)),
        text,
        ellipse: kv("outline") == Some("ellipse"),
        line_style: kv("style") == Some("line"),
        fixed: kv("aspect") == Some("fixed"),
        tags: kv("tags").unwrap_or("").to_string(),
        parts: Vec::new(),
    })
}

fn parse_part(line: &str) -> Option<(char, Prim)> {
    let t = tokenize(line);
    let paint = match t.first()? {
        Tok::Word(w) if w.chars().count() == 1 => w.chars().next()?,
        _ => return None,
    };
    let words: Vec<&str> = t.iter().skip(1).filter_map(|x| if let Tok::Word(w) = x { Some(w.as_str()) } else { None }).collect();
    let nums = |from: usize, k: usize| -> Option<Vec<f64>> {
        let v: Vec<f64> = words.get(from..)?.iter().map(|w| w.parse::<f64>().ok().filter(|x| x.is_finite())).collect::<Option<Vec<_>>>()?;
        (v.len() >= k).then_some(v)
    };
    if paint == 'T' {
        let v = nums(0, 3)?;
        let s = t.iter().find_map(|x| if let Tok::Str(s) = x { Some(s.clone()) } else { None })?;
        return Some(('T', Prim::Text(v[0], v[1], v[2], s)));
    }
    if !matches!(paint, 'F' | 'S' | 'D') {
        return None;
    }
    let prim = match *words.first()? {
        "rect" => {
            let v = nums(1, 4)?;
            Prim::Rect(v[0], v[1], v[2], v[3], v.get(4).copied().unwrap_or(0.0))
        }
        "ellipse" => {
            let v = nums(1, 4)?;
            Prim::Ellipse(v[0], v[1], v[2], v[3])
        }
        "circle" => {
            let v = nums(1, 3)?;
            Prim::Ellipse(v[0], v[1], v[2], v[2])
        }
        "line" => {
            let v = nums(1, 4)?;
            Prim::Line(v[0], v[1], v[2], v[3])
        }
        "poly" | "pline" => {
            let pts: Vec<Pt> = words[1..].iter().filter_map(|w| parse_pt(w)).collect();
            if words[0] == "poly" {
                (pts.len() >= 3).then_some(Prim::Poly(pts))?
            } else {
                (pts.len() >= 2).then_some(Prim::Pline(pts))?
            }
        }
        "path" => {
            let segs = parse_path(&words[1..].join(" "));
            (!segs.is_empty()).then_some(Prim::Path(segs))?
        }
        _ => return None,
    };
    Some((paint, prim))
}

/// SVG path data → commands with their numbers (same tokens as the JS regex
/// `/[MmLlHhVvCcSsQqTtAaZz]|[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g`).
pub fn parse_path(d: &str) -> Vec<(char, Vec<f64>)> {
    let b: Vec<char> = d.chars().collect();
    let mut out: Vec<(char, Vec<f64>)> = Vec::new();
    let mut i = 0;
    while i < b.len() {
        let c = b[i];
        if "MmLlHhVvCcSsQqTtAaZz".contains(c) {
            out.push((c, Vec::new()));
            i += 1;
            continue;
        }
        let start = i;
        let mut j = i;
        if j < b.len() && (b[j] == '-' || b[j] == '+') {
            j += 1;
        }
        let digits_from = j;
        while j < b.len() && b[j].is_ascii_digit() {
            j += 1;
        }
        let int_digits = j > digits_from;
        let mut ok = int_digits;
        if j < b.len() && b[j] == '.' {
            let k = j + 1;
            let mut m = k;
            while m < b.len() && b[m].is_ascii_digit() {
                m += 1;
            }
            if int_digits || m > k {
                j = m;
                ok = true;
            }
        }
        if !ok {
            i += 1;
            continue;
        }
        if j < b.len() && (b[j] == 'e' || b[j] == 'E') {
            let mut k = j + 1;
            if k < b.len() && (b[k] == '-' || b[k] == '+') {
                k += 1;
            }
            let ds = k;
            while k < b.len() && b[k].is_ascii_digit() {
                k += 1;
            }
            if k > ds {
                j = k;
            }
        }
        let text: String = b[start..j].iter().collect();
        if let (Ok(v), Some(last)) = (text.parse::<f64>(), out.last_mut()) {
            last.1.push(v);
        }
        i = j;
    }
    out
}

/* ── rendering ───────────────────────────────────────────────── */

pub struct Paint<'a> {
    pub fill: &'a str,
    pub stroke: &'a str,
    pub sw: f64,
    pub dash: &'a str,
}

fn path_d(segs: &[(char, Vec<f64>)], x: f64, y: f64, sx: f64, sy: f64) -> String {
    let mut out = String::new();
    for (cmd, args) in segs {
        let rel = cmd.is_ascii_lowercase();
        let up = cmd.to_ascii_uppercase();
        let per = match up {
            'M' | 'L' | 'T' => 2,
            'H' | 'V' => 1,
            'C' => 6,
            'S' | 'Q' => 4,
            'A' => 7,
            _ => 0,
        };
        if !out.is_empty() {
            out.push(' ');
        }
        out.push(*cmd);
        if per == 0 {
            continue;
        }
        let ax = |v: f64| if rel { v * sx } else { x + v * sx };
        let ay = |v: f64| if rel { v * sy } else { y + v * sy };
        let vals: Vec<String> = args
            .iter()
            .enumerate()
            .map(|(i, &v)| {
                let k = i % per;
                n(match up {
                    'H' => ax(v),
                    'V' => ay(v),
                    'A' => match k {
                        0 => v * sx,
                        1 => v * sy,
                        2..=4 => v,
                        5 => ax(v),
                        _ => ay(v),
                    },
                    _ => {
                        if k % 2 == 0 {
                            ax(v)
                        } else {
                            ay(v)
                        }
                    }
                })
            })
            .collect();
        out.push_str(&vals.join(" "));
    }
    out
}

/// The symbol stretched into the box x, y, w, h (strokes keep their width).
pub fn render(sym: &Symbol, x: f64, y: f64, w: f64, h: f64, p: &Paint) -> String {
    let sx = w / sym.vw;
    let sy = h / sym.vh;
    let k = sx.min(sy);
    let px = |v: f64| x + v * sx;
    let py = |v: f64| y + v * sy;
    let fill_style = format!("fill:{};stroke:{};stroke-width:{}{};stroke-linejoin:round", p.fill, p.stroke, n(p.sw), p.dash);
    let line_style = format!("fill:none;stroke:{};stroke-width:{}{};stroke-linecap:round;stroke-linejoin:round", p.stroke, n(p.sw), p.dash);
    let dark_style = format!("fill:{};stroke:none", p.stroke);
    let mut out = String::new();
    for (paint, prim) in &sym.parts {
        let st = match paint {
            'F' => &fill_style,
            'S' => &line_style,
            _ => &dark_style,
        };
        match prim {
            Prim::Rect(a, b, c, d, r) => {
                let (ww, hh) = (c * sx, d * sy);
                let rr = (r * k).min(ww / 2.0).min(hh / 2.0).max(0.0);
                out.push_str(&format!(
                    r##"<rect x="{}" y="{}" width="{}" height="{}" rx="{}" style="{st}"/>"##,
                    n(px(*a)), n(py(*b)), n(ww), n(hh), n(rr)
                ));
            }
            Prim::Ellipse(cx, cy, rx, ry) => out.push_str(&format!(
                r##"<ellipse cx="{}" cy="{}" rx="{}" ry="{}" style="{st}"/>"##,
                n(px(*cx)), n(py(*cy)), n(rx * sx), n(ry * sy)
            )),
            Prim::Line(a, b, c, d) => out.push_str(&format!(
                r##"<path d="M{},{} L{},{}" style="{st}"/>"##,
                n(px(*a)), n(py(*b)), n(px(*c)), n(py(*d))
            )),
            Prim::Poly(ps) => {
                let pts: Vec<String> = ps.iter().map(|(a, b)| format!("{},{}", n(px(*a)), n(py(*b)))).collect();
                out.push_str(&format!(r##"<polygon points="{}" style="{st}"/>"##, pts.join(" ")));
            }
            Prim::Pline(ps) => {
                let pts: Vec<String> = ps.iter().map(|(a, b)| format!("{},{}", n(px(*a)), n(py(*b)))).collect();
                out.push_str(&format!(r##"<path d="M{}" style="{st}"/>"##, pts.join(" L")));
            }
            Prim::Path(segs) => out.push_str(&format!(r##"<path d="{}" style="{st}"/>"##, path_d(segs, x, y, sx, sy))),
            Prim::Text(tx, ty, size, s) => {
                let fs = size * k;
                out.push_str(&format!(
                    r##"<text x="{}" y="{}" font-size="{}" text-anchor="middle" style="fill:{};font-weight:600">{}</text>"##,
                    n(px(*tx)), n(py(*ty) + fs * 0.35), n(fs), p.stroke, esc(s)
                ));
            }
        }
    }
    out
}

/// Text area of an element drawn as `sym` (x, y, w, h).
pub fn text_area(sym: &Symbol, x: f64, y: f64, w: f64, h: f64) -> (f64, f64, f64, f64) {
    match sym.text {
        Label::Below => (x - 40.0, y + h + 6.0, w + 80.0, 0.0),
        Label::Inside => (x + 6.0, y + 6.0, w - 12.0, h - 12.0),
        Label::Area(a, b, c, d) => {
            let sx = w / sym.vw;
            let sy = h / sym.vh;
            (x + a * sx, y + b * sy, c * sx, d * sy)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn library_parses_completely() {
        let lib = library();
        let body = &SOURCE[SOURCE.find("@@BEGIN").unwrap()..SOURCE.find("@@END").unwrap()];
        let heads = body.lines().filter(|l| l.starts_with('@') && !l.contains("@@")).count();
        assert_eq!(lib.symbols.len(), heads, "every @ line is a symbol");
        assert!(lib.symbols.len() >= 100, "{}", lib.symbols.len());
        assert_eq!(lib.categories.len(), 6);
        let parts = body.lines().filter(|l| l.starts_with("  ")).count();
        assert_eq!(lib.symbols.iter().map(|s| s.parts.len()).sum::<usize>(), parts, "every part line parses");
    }

    #[test]
    fn names_are_unique_and_free() {
        let lib = library();
        let mut seen = std::collections::HashSet::new();
        for s in &lib.symbols {
            assert!(seen.insert(s.name.clone()), "duplicate {}", s.name);
            assert!(super::super::drawing::is_ident(&s.name), "{}", s.name);
            assert!(!super::super::drawing::SHAPE_KINDS.contains(&s.name.as_str()), "{} is a shape", s.name);
            assert!(!["canvas", "arrow", "line", "pen"].contains(&s.name.as_str()), "{} is a keyword", s.name);
            assert!(lib.categories.iter().any(|(c, _)| *c == s.category), "{}: category {}", s.name, s.category);
            assert!(!s.parts.is_empty(), "{} has no parts", s.name);
        }
    }

    #[test]
    fn parts_stay_in_their_box_and_paths_are_portable() {
        for s in &library().symbols {
            let inside = |x: f64, y: f64| x >= -0.5 && y >= -0.5 && x <= s.vw + 0.5 && y <= s.vh + 0.5;
            for (_, p) in &s.parts {
                match p {
                    Prim::Rect(a, b, c, d, _) => assert!(inside(*a, *b) && inside(a + c, b + d), "{}", s.name),
                    Prim::Ellipse(cx, cy, rx, ry) => assert!(inside(cx - rx, cy - ry) && inside(cx + rx, cy + ry), "{}", s.name),
                    Prim::Line(a, b, c, d) => assert!(inside(*a, *b) && inside(*c, *d), "{}", s.name),
                    Prim::Poly(ps) | Prim::Pline(ps) => assert!(ps.iter().all(|(x, y)| inside(*x, *y)), "{}", s.name),
                    Prim::Text(x, y, _, _) => assert!(inside(*x, *y), "{}", s.name),
                    Prim::Path(segs) => {
                        assert_eq!(segs[0].0, 'M', "{}: a path starts with an absolute M", s.name);
                        for (c, args) in segs {
                            if c.to_ascii_uppercase() == 'A' {
                                assert!(args.chunks(7).all(|a| a.len() == 7 && a[2] == 0.0), "{}: arcs must not be rotated", s.name);
                            }
                        }
                    }
                }
            }
        }
    }

    #[test]
    fn schematic_leads_meet_the_connection_points() {
        // Connectors attach at the middle of a side, so a wire that reaches an edge must end there
        // (gate inputs and IC pins are several on one side by design).
        for s in library().symbols.iter().filter(|s| s.category == "electric") {
            let many = s.name.ends_with("gate") || s.name.ends_with("-iec") || s.name == "ic";
            for (_, p) in &s.parts {
                let ends: Vec<Pt> = match p {
                    Prim::Line(a, b, c, d) => vec![(*a, *b), (*c, *d)],
                    Prim::Pline(ps) => ps.clone(),
                    _ => continue,
                };
                for (x, y) in ends {
                    let mid_y = (y - s.vh / 2.0).abs() < 0.01;
                    let mid_x = (x - s.vw / 2.0).abs() < 0.01;
                    if x <= 0.01 && !many {
                        assert!(mid_y, "{}: left wire at y={y}", s.name);
                    }
                    if x >= s.vw - 0.01 && s.name != "ic" {
                        assert!(mid_y, "{}: right wire at y={y}", s.name);
                    }
                    if y <= 0.01 {
                        assert!(mid_x, "{}: top wire at x={x}", s.name);
                    }
                    if y >= s.vh - 0.01 {
                        assert!(mid_x, "{}: bottom wire at x={x}", s.name);
                    }
                }
            }
        }
    }

    #[test]
    fn stretching_scales_the_parts() {
        let r = symbol("resistor").unwrap();
        let p = Paint { fill: "#fff", stroke: "#000", sw: 1.5, dash: "" };
        let one = render(r, 0.0, 0.0, 80.0, 24.0, &p);
        let two = render(r, 10.0, 10.0, 160.0, 48.0, &p);
        assert!(one.contains(r#"<rect x="20" y="4" width="40" height="16""#), "{one}");
        assert!(two.contains(r#"<rect x="50" y="18" width="80" height="32""#), "{two}");
        assert!(two.contains("M10,34 L50,34"), "lead scaled and moved: {two}");
    }

    #[test]
    fn path_tokens_match_the_editor() {
        let p = parse_path("M2 13L2,27 A26 10 0 0 0 54 27l-1.5.5h.25Z");
        let cmds: Vec<char> = p.iter().map(|x| x.0).collect();
        assert_eq!(cmds, vec!['M', 'L', 'A', 'l', 'h', 'Z']);
        assert_eq!(p[3].1, vec![-1.5, 0.5]);
        assert_eq!(p[4].1, vec![0.25]);
        let s = symbol("router").unwrap();
        let svg = render(s, 0.0, 0.0, 112.0, 80.0, &Paint { fill: "a", stroke: "b", sw: 1.0, dash: "" });
        assert!(svg.contains("A52 20 0 0 0 108 54"), "arc radii and end point scale: {svg}");
    }
}

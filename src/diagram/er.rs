//! Entity-relationship diagram renderer with crow's foot notation.

use std::collections::HashMap;

use super::common::{Outline, boundary_point, edge_label, edge_label_size, err, esc, n, path_through, svg_start, text_width, unquote};
use super::layout::{layered, Dir, LEdge, LNode, Opts};

#[derive(Clone, Default, Debug)]
struct Attr {
    ty: String,
    name: String,
    keys: String,
    comment: String,
}

#[derive(Clone, Default, Debug)]
struct Entity {
    label: String,
    attrs: Vec<Attr>,
}

#[derive(Clone, Debug)]
struct Rel {
    a: String,
    b: String,
    card_a: String,
    card_b: String,
    dashed: bool,
    label: String,
}

#[derive(Default)]
struct Model {
    entities: Vec<(String, Entity)>,
    index: HashMap<String, usize>,
    rels: Vec<Rel>,
    dir: Option<Dir>,
}

fn is_name(s: &str) -> bool {
    !s.is_empty() && s.chars().all(|c| c.is_alphanumeric() || c == '_' || c == '-' || c == '.')
}

impl Model {
    fn ensure(&mut self, raw: &str) -> usize {
        let (id, label) = match raw.find('[') {
            Some(b) => (raw[..b].trim().to_string(), Some(unquote(raw[b + 1..].trim_end_matches(']')))),
            None => (raw.trim().to_string(), None),
        };
        let i = match self.index.get(&id) {
            Some(&i) => i,
            None => {
                self.entities.push((id.clone(), Entity { label: id.clone(), attrs: Vec::new() }));
                self.index.insert(id.clone(), self.entities.len() - 1);
                self.entities.len() - 1
            }
        };
        if let Some(l) = label {
            self.entities[i].1.label = l;
        }
        i
    }
}

/// `CUSTOMER ||--o{ ORDER : places`
fn parse_rel(line: &str) -> Option<Rel> {
    let (main, label) = match line.split_once(':') {
        Some((a, b)) => (a.trim(), unquote(b)),
        None => (line.trim(), String::new()),
    };
    let toks: Vec<&str> = main.split_whitespace().collect();
    if toks.len() != 3 {
        return None;
    }
    let op = toks[1];
    let body = op.find("--").or_else(|| op.find(".."))?;
    let (l, r) = (&op[..body], &op[body + 2..]);
    let left_ok = matches!(l, "|o" | "||" | "}o" | "}|");
    let right_ok = matches!(r, "o|" | "||" | "o{" | "|{");
    if !left_ok || !right_ok || !is_name(toks[0].split('[').next()?) || !is_name(toks[2].split('[').next()?) {
        return None;
    }
    Some(Rel {
        a: toks[0].to_string(),
        b: toks[2].to_string(),
        card_a: l.to_string(),
        card_b: r.to_string(),
        dashed: op[body..].starts_with(".."),
        label,
    })
}

fn parse_attr(line: &str) -> Attr {
    // type name [PK, FK] ["comment"]
    let (main, comment) = match line.find('"') {
        Some(q) => (&line[..q], unquote(&line[q..])),
        None => (line, String::new()),
    };
    let toks: Vec<&str> = main.split_whitespace().collect();
    let ty = toks.first().copied().unwrap_or("").to_string();
    let name = toks.get(1).copied().unwrap_or("").to_string();
    let keys = toks.get(2..).map(|k| k.join(" ")).unwrap_or_default().replace(' ', "");
    Attr { ty, name, keys: keys.replace(',', ", "), comment }
}

fn parse(lines: &[&str]) -> Model {
    let mut m = Model::default();
    let mut current: Option<usize> = None;
    for raw in lines {
        let line = raw.trim();
        if line.is_empty() {
            continue;
        }
        if let Some(c) = current {
            if line == "}" {
                current = None;
            } else {
                let a = parse_attr(line);
                m.entities[c].1.attrs.push(a);
            }
            continue;
        }
        if let Some(d) = line.strip_prefix("direction ") {
            m.dir = Some(Dir::parse(d));
            continue;
        }
        if let Some(head) = line.strip_suffix('{') {
            let head = head.trim();
            if is_name(head.split('[').next().unwrap_or("")) {
                current = Some(m.ensure(head));
                continue;
            }
        }
        if let Some(r) = parse_rel(line) {
            m.ensure(&r.a);
            m.ensure(&r.b);
            let a = r.a.split('[').next().unwrap_or("").to_string();
            let b = r.b.split('[').next().unwrap_or("").to_string();
            m.rels.push(Rel { a, b, ..r });
            continue;
        }
        if is_name(line.split('[').next().unwrap_or("")) {
            m.ensure(line);
        }
    }
    m
}

const LINE: &str = "var(--d-accent2, #d18616)";

pub(crate) fn render_er(lines: &[&str]) -> String {
    let m = parse(lines);
    if m.entities.is_empty() {
        return err("No entities found.");
    }
    render(&m)
}

struct Cols {
    ty: f64,
    name: f64,
    keys: f64,
    comment: f64,
}

fn render(m: &Model) -> String {
    let f = 12.0;
    let row_h = 22.0;
    let header_h = 34.0;
    let mut cols: Vec<Cols> = Vec::new();
    let mut sizes: Vec<(f64, f64)> = Vec::new();
    for (_, e) in &m.entities {
        let c = Cols {
            ty: e.attrs.iter().map(|a| super::common::mono_width(&a.ty, f)).fold(0.0_f64, f64::max),
            name: e.attrs.iter().map(|a| super::common::mono_width(&a.name, f)).fold(0.0_f64, f64::max),
            keys: e.attrs.iter().map(|a| text_width(&a.keys, f - 1.0)).fold(0.0_f64, f64::max),
            comment: e.attrs.iter().map(|a| text_width(&a.comment, f - 1.0)).fold(0.0_f64, f64::max),
        };
        let mut w = 16.0 + c.ty + 14.0 + c.name;
        if c.keys > 0.0 {
            w += 14.0 + c.keys;
        }
        if c.comment > 0.0 {
            w += 14.0 + c.comment;
        }
        w += 16.0;
        let w = w.max(text_width(&e.label, 14.0) + 36.0).max(120.0);
        let h = header_h + if e.attrs.is_empty() { 8.0 } else { e.attrs.len() as f64 * row_h + 8.0 };
        cols.push(c);
        sizes.push((w, h));
    }
    let lnodes: Vec<LNode> = sizes.iter().map(|s| LNode::new(s.0, s.1)).collect();
    let ledges: Vec<LEdge> =
        m.rels.iter().map(|r| LEdge::labelled(m.index[&r.a], m.index[&r.b], edge_label_size(&r.label, 11.0))).collect();
    let mut opts = Opts::new(m.dir.unwrap_or(Dir::TB));
    opts.node_sep = 60.0;
    opts.rank_sep = 80.0;
    let lay = layered(&lnodes, &ledges, &opts);

    let mut ext = (f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY);
    let mut grow = |x: f64, y: f64| {
        ext.0 = ext.0.min(x);
        ext.1 = ext.1.min(y);
        ext.2 = ext.2.max(x);
        ext.3 = ext.3.max(y);
    };
    for (k, s) in sizes.iter().enumerate() {
        grow(lay.x[k] - s.0 / 2.0, lay.y[k] - s.1 / 2.0);
        grow(lay.x[k] + s.0 / 2.0, lay.y[k] + s.1 / 2.0);
    }
    let mut rels_svg = String::new();
    let mut labels = String::new();
    for (ri, r) in m.rels.iter().enumerate() {
        let (a, b) = (m.index[&r.a], m.index[&r.b]);
        let mut pts = lay.edges[ri].clone();
        if pts.len() < 2 {
            continue;
        }
        let k = pts.len();
        if a != b {
            pts[0] = boundary_point(Outline::Rect, lay.x[a], lay.y[a], sizes[a].0 / 2.0, sizes[a].1 / 2.0, pts[1].0, pts[1].1);
            pts[k - 1] = boundary_point(Outline::Rect, lay.x[b], lay.y[b], sizes[b].0 / 2.0, sizes[b].1 / 2.0, pts[k - 2].0, pts[k - 2].1);
        }
        let dash = if r.dashed { " d-dash" } else { "" };
        rels_svg.push_str(&format!(r##"<path d="{}" class="d-l2{dash}"/>"##, path_through(&pts, true)));
        rels_svg.push_str(&crow(pts[0], pts[1], &r.card_a));
        rels_svg.push_str(&crow(pts[k - 1], pts[k - 2], &r.card_b));
        for p in &pts {
            grow(p.0, p.1);
        }
        if !r.label.is_empty() {
            let (mx, my) = super::common::polyline_mid(&pts);
            labels.push_str(&edge_label(mx, my, &r.label, 11.0));
        }
    }

    let pad = 20.0;
    let (ox, oy) = (pad - ext.0, pad - ext.1);
    let w = ext.2 - ext.0 + pad * 2.0;
    let h = ext.3 - ext.1 + pad * 2.0;
    let mut svg = svg_start(w, h);
    svg.push_str(&format!(r##"<g transform="translate({},{})">"##, n(ox), n(oy)));
    svg.push_str(&rels_svg);
    for (k, (_, e)) in m.entities.iter().enumerate() {
        let (bw, bh) = sizes[k];
        let (x, y) = (lay.x[k] - bw / 2.0, lay.y[k] - bh / 2.0);
        svg.push_str(&format!(r##"<rect x="{}" y="{}" width="{}" height="{}" rx="6" class="d-b2"/>"##, n(x), n(y), n(bw), n(bh)));
        svg.push_str(&format!(
            r##"<text x="{}" y="{}" text-anchor="middle" font-size="14" font-weight="600" class="d-t">{}</text>"##,
            n(x + bw / 2.0), n(y + 22.0), esc(&e.label)
        ));
        if e.attrs.is_empty() {
            continue;
        }
        svg.push_str(&format!(r##"<line x1="{}" y1="{}" x2="{}" y2="{}" class="d-l2 d-thin"/>"##, n(x), n(y + header_h), n(x + bw), n(y + header_h)));
        let c = &cols[k];
        for (i, a) in e.attrs.iter().enumerate() {
            let ry = y + header_h + 4.0 + i as f64 * row_h;
            if i % 2 == 1 {
                svg.push_str(&format!(
                    r##"<rect x="{}" y="{}" width="{}" height="{}" class="d-bg" style="fill-opacity:0.45"/>"##,
                    n(x + 1.0), n(ry), n(bw - 2.0), n(row_h)
                ));
            }
            let ty = ry + 15.0;
            let mut cx = x + 16.0;
            svg.push_str(&format!(r##"<text x="{}" y="{}" font-size="{}" class="d-tm d-mono">{}</text>"##, n(cx), n(ty), n(f), esc(&a.ty)));
            cx += c.ty + 14.0;
            svg.push_str(&format!(r##"<text x="{}" y="{}" font-size="{}" class="d-t d-mono">{}</text>"##, n(cx), n(ty), n(f), esc(&a.name)));
            cx += c.name + 14.0;
            if c.keys > 0.0 {
                if !a.keys.is_empty() {
                    svg.push_str(&format!(r##"<text x="{}" y="{}" font-size="{}" class="d-ta2 d-bold">{}</text>"##, n(cx), n(ty), n(f - 1.0), esc(&a.keys)));
                }
                cx += c.keys + 14.0;
            }
            if c.comment > 0.0 && !a.comment.is_empty() {
                svg.push_str(&format!(r##"<text x="{}" y="{}" font-size="{}" font-style="italic" class="d-tm">{}</text>"##, n(cx), n(ty), n(f - 1.0), esc(&a.comment)));
            }
        }
    }
    svg.push_str(&labels);
    svg.push_str("</g></svg>");
    svg
}

/// Crow's foot end decoration. `tip` sits on the entity border, `from`
/// is the next point along the relationship line.
fn crow(tip: (f64, f64), from: (f64, f64), card: &str) -> String {
    let (dx, dy) = (from.0 - tip.0, from.1 - tip.1);
    let len = (dx * dx + dy * dy).sqrt();
    if len < 1e-6 {
        return String::new();
    }
    let (ux, uy) = (dx / len, dy / len);
    let (px, py) = (-uy, ux);
    let at = |d: f64, s: f64| (tip.0 + ux * d + px * s, tip.1 + uy * d + py * s);
    let line = |a: (f64, f64), b: (f64, f64)| {
        format!(
            r##"<line x1="{}" y1="{}" x2="{}" y2="{}" style="stroke:{LINE};stroke-width:1.6"/>"##,
            n(a.0), n(a.1), n(b.0), n(b.1)
        )
    };
    let bar = |d: f64| line(at(d, -7.0), at(d, 7.0));
    let circle = |d: f64| {
        let c = at(d, 0.0);
        format!(
            r##"<circle cx="{}" cy="{}" r="5" style="fill:var(--d-bg, #ffffff);stroke:{LINE};stroke-width:1.6"/>"##,
            n(c.0), n(c.1)
        )
    };
    let foot = || {
        let root = at(14.0, 0.0);
        format!("{}{}{}", line(root, at(0.0, -8.0)), line(root, at(0.0, 0.0)), line(root, at(0.0, 8.0)))
    };
    match card {
        "||" => format!("{}{}", bar(8.0), bar(14.0)),
        "|o" | "o|" => format!("{}{}", bar(8.0), circle(20.0)),
        "}|" | "|{" => format!("{}{}", foot(), bar(19.0)),
        "}o" | "o{" => format!("{}{}", foot(), circle(24.0)),
        _ => String::new(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hyphenated_entities_from_the_mermaid_docs() {
        let m = parse(&[
            "CUSTOMER ||--o{ ORDER : places",
            "ORDER ||--|{ LINE-ITEM : contains",
            "CUSTOMER }|..|{ DELIVERY-ADDRESS : uses",
        ]);
        assert_eq!(m.entities.len(), 4);
        assert!(m.rels[2].dashed);
        assert_eq!(m.rels[0].label, "places");
    }

    #[test]
    fn quoted_labels_and_spacing() {
        let m = parse(&["A   ||--o{   B : \"has many\""]);
        assert_eq!(m.rels[0].label, "has many");
    }

    #[test]
    fn attributes() {
        let m = parse(&["CAR {", "string registrationNumber PK", "string make", "int ownerId FK \"the owner\"", "}"]);
        let a = &m.entities[0].1.attrs;
        assert_eq!(a.len(), 3);
        assert_eq!(a[0].keys, "PK");
        assert_eq!(a[2].comment, "the owner");
    }

    #[test]
    fn crow_marks_are_drawn() {
        let svg = render_er(&["A ||--o{ B : x"]);
        assert!(svg.contains("<circle"), "zero-or-many end has a circle");
    }
}

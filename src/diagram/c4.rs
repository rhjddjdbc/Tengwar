//! C4 diagrams (C4Context, C4Container, C4Component, C4Dynamic,
//! C4Deployment). Boundaries nest and are laid out recursively, like
//! Mermaid: shapes in rows of `c4ShapeInRow`, nested boundaries below
//! them in rows of `c4BoundaryInRow`.

use super::common::{
    Outline, boundary_point, edge_label, edge_label_size, end_marker, err, esc, n, pull_back, split_outside, svg_start, text_width, unquote, wrap_text,
};

#[derive(Clone, Debug)]
struct Elem {
    kind: String,
    alias: String,
    label: String,
    techn: String,
    descr: String,
}

#[derive(Clone, Debug)]
struct Bound {
    alias: String,
    label: String,
    typ: String,
    children: Vec<Child>,
}

#[derive(Clone, Copy, Debug)]
enum Child {
    Elem(usize),
    Bound(usize),
}

#[derive(Clone, Debug)]
struct Rel {
    from: String,
    to: String,
    label: String,
    techn: String,
    both: bool,
    back: bool,
}

#[derive(Default)]
struct Model {
    title: String,
    elems: Vec<Elem>,
    bounds: Vec<Bound>,
    root: Vec<Child>,
    rels: Vec<Rel>,
    shape_in_row: usize,
    boundary_in_row: usize,
}

const ELEMENTS: &[&str] = &[
    "Person_Ext", "Person", "SystemDb_Ext", "SystemDb", "SystemQueue_Ext", "SystemQueue", "System_Ext", "System",
    "ContainerDb_Ext", "ContainerDb", "ContainerQueue_Ext", "ContainerQueue", "Container_Ext", "Container",
    "ComponentDb_Ext", "ComponentDb", "ComponentQueue_Ext", "ComponentQueue", "Component_Ext", "Component",
];
const BOUNDARIES: &[&str] = &[
    "Enterprise_Boundary", "System_Boundary", "Container_Boundary", "Boundary", "Deployment_Node", "Node_L", "Node_R", "Node",
];

/// `Name(a, "b", c)` → ("Name", [a, b, c]); named `$args` are dropped.
fn call(line: &str) -> Option<(&str, Vec<String>)> {
    let open = line.find('(')?;
    let close = line.rfind(')')?;
    if close < open {
        return None;
    }
    let name = line[..open].trim();
    let args = split_outside(&line[open + 1..close], ',')
        .into_iter()
        .map(|a| a.trim().to_string())
        .filter(|a| !a.starts_with('$'))
        .map(|a| unquote(&a))
        .collect();
    Some((name, args))
}

fn parse(lines: &[&str]) -> Model {
    let mut m = Model { shape_in_row: 4, boundary_in_row: 2, ..Default::default() };
    let mut stack: Vec<usize> = Vec::new();
    for raw in lines {
        let line = raw.trim();
        if line.is_empty() || line == "{" {
            continue;
        }
        if line == "}" {
            stack.pop();
            continue;
        }
        if let Some(t) = line.strip_prefix("title ") {
            m.title = t.trim().to_string();
            continue;
        }
        let Some((name, args)) = call(line) else { continue };
        let arg = |i: usize| args.get(i).cloned().unwrap_or_default();
        if name == "UpdateLayoutConfig" {
            for part in split_outside(&line[line.find('(').unwrap() + 1..line.rfind(')').unwrap()], ',') {
                if let Some((k, v)) = part.split_once('=') {
                    let v: usize = unquote(v).parse().unwrap_or(0);
                    match k.trim() {
                        "$c4ShapeInRow" if v > 0 => m.shape_in_row = v,
                        "$c4BoundaryInRow" if v > 0 => m.boundary_in_row = v,
                        _ => {}
                    }
                }
            }
            continue;
        }
        if name.starts_with("Rel") || name == "BiRel" {
            if args.len() >= 2 {
                m.rels.push(Rel {
                    from: arg(0),
                    to: arg(1),
                    label: arg(2),
                    techn: arg(3),
                    both: name == "BiRel",
                    back: name.starts_with("Rel_Back"),
                });
            }
            continue;
        }
        let parent_children = |m: &mut Model, stack: &Vec<usize>, child: Child| match stack.last() {
            Some(&b) => m.bounds[b].children.push(child),
            None => m.root.push(child),
        };
        if BOUNDARIES.contains(&name) {
            let typ = match name {
                "Enterprise_Boundary" => "Enterprise".to_string(),
                "System_Boundary" => "System".to_string(),
                "Container_Boundary" => "Container".to_string(),
                "Boundary" => arg(2),
                _ => if arg(2).is_empty() { "Node".to_string() } else { arg(2) },
            };
            m.bounds.push(Bound { alias: arg(0), label: if arg(1).is_empty() { arg(0) } else { arg(1) }, typ, children: Vec::new() });
            let b = m.bounds.len() - 1;
            parent_children(&mut m, &stack, Child::Bound(b));
            if line.trim_end().ends_with('{') {
                stack.push(b);
            }
            continue;
        }
        if ELEMENTS.contains(&name) {
            let (techn, descr) = if name.starts_with("Container") || name.starts_with("Component") { (arg(2), arg(3)) } else { (String::new(), arg(2)) };
            m.elems.push(Elem { kind: name.to_string(), alias: arg(0), label: if arg(1).is_empty() { arg(0) } else { arg(1) }, techn, descr });
            let e = m.elems.len() - 1;
            parent_children(&mut m, &stack, Child::Elem(e));
        }
    }
    m
}

const EW: f64 = 216.0;
const LINE: &str = "var(--d-accent, #5f7de0)";
const BG: &str = "var(--d-bg, #ffffff)";

fn elem_lines(e: &Elem) -> (Vec<String>, Vec<String>) {
    let label = wrap_text(&e.label, 14.0, EW - 24.0);
    let mut body = Vec::new();
    if !e.techn.is_empty() {
        body.push(format!("[{}]", e.techn));
    }
    body.extend(wrap_text(&e.descr, 11.0, EW - 24.0));
    (label, body)
}

fn elem_size(e: &Elem) -> (f64, f64) {
    let (label, body) = elem_lines(e);
    let person = e.kind.starts_with("Person");
    let h = 26.0 + label.len() as f64 * 18.0 + body.len() as f64 * 14.0 + 16.0 + if person { 24.0 } else { 0.0 };
    (EW, h.max(90.0))
}

struct Placed {
    elems: Vec<Option<(f64, f64, f64, f64)>>,
    bounds: Vec<Option<(f64, f64, f64, f64)>>,
}

/// Lays out `children` with the top-left corner at (x, y); returns the size.
/// `gap` = (between columns, between rows).
fn layout(m: &Model, children: &[Child], x: f64, y: f64, gap: (f64, f64), out: &mut Placed) -> (f64, f64) {
    let (gap_x, gap_y) = gap;
    let mut cy = y;
    let mut max_w: f64 = 0.0;
    let elems: Vec<usize> = children.iter().filter_map(|c| if let Child::Elem(e) = c { Some(*e) } else { None }).collect();
    let bounds: Vec<usize> = children.iter().filter_map(|c| if let Child::Bound(b) = c { Some(*b) } else { None }).collect();
    for row in elems.chunks(m.shape_in_row.max(1)) {
        let mut cx = x;
        let mut row_h: f64 = 0.0;
        for &e in row {
            let (w, h) = elem_size(&m.elems[e]);
            out.elems[e] = Some((cx, cy, w, h));
            cx += w + gap_x;
            row_h = row_h.max(h);
        }
        max_w = max_w.max(cx - gap_x - x);
        cy += row_h + gap_y;
    }
    for row in bounds.chunks(m.boundary_in_row.max(1)) {
        let mut cx = x;
        let mut row_h: f64 = 0.0;
        for &b in row {
            let pad = 18.0;
            let title_h = 40.0;
            let (iw, ih) = layout(m, &m.bounds[b].children, cx + pad, cy + title_h, gap, out);
            let tw = text_width(&m.bounds[b].label, 13.0) + pad * 2.0;
            let w = (iw + pad * 2.0).max(tw).max(160.0);
            let h = ih + title_h + pad;
            out.bounds[b] = Some((cx, cy, w, h));
            cx += w + gap_x;
            row_h = row_h.max(h);
        }
        max_w = max_w.max(cx - gap_x - x);
        cy += row_h + gap_y;
    }
    (max_w.max(0.0), (cy - gap_y - y).max(0.0))
}

fn rel_text(r: &Rel) -> String {
    if r.techn.is_empty() { r.label.clone() } else { format!("{}<br>[{}]", r.label, r.techn) }
}

fn overlaps(a: (f64, f64, f64, f64), b: (f64, f64, f64, f64)) -> bool {
    a.0 < b.2 && b.0 < a.2 && a.1 < b.3 && b.1 < a.3
}

pub(crate) fn render_c4(lines: &[&str]) -> String {
    let m = parse(lines);
    if m.elems.is_empty() {
        return err("No C4 elements.");
    }
    let mut placed = Placed { elems: vec![None; m.elems.len()], bounds: vec![None; m.bounds.len()] };
    let title_h = if m.title.is_empty() { 0.0 } else { 40.0 };
    let pad = 24.0;
    // Room between elements for the relationship labels drawn there.
    let widest = m.rels.iter().map(|r| edge_label_size(&rel_text(r), 11.0).0).fold(0.0_f64, f64::max);
    let gap = if m.rels.is_empty() { (30.0, 30.0) } else { ((widest + 24.0).clamp(40.0, 150.0), 56.0) };
    let (cw, ch) = layout(&m, &m.root, pad, pad + title_h, gap, &mut placed);
    let w = (cw + pad * 2.0).max(text_width(&m.title, 16.0) + 40.0);
    let h = ch + pad * 2.0 + title_h;
    let mut svg = svg_start(w, h);
    if !m.title.is_empty() {
        svg.push_str(&format!(
            r##"<text x="{}" y="{}" text-anchor="middle" font-size="16" font-weight="600" class="d-t">{}</text>"##,
            n(w / 2.0), n(pad + 16.0), esc(&m.title)
        ));
    }
    for (b, r) in placed.bounds.iter().enumerate() {
        let Some((x, y, bw, bh)) = *r else { continue };
        svg.push_str(&format!(
            r##"<rect x="{}" y="{}" width="{}" height="{}" rx="8" class="d-b4" style="fill-opacity:0.25;stroke-dasharray:7,4"/>"##,
            n(x), n(y), n(bw), n(bh)
        ));
        svg.push_str(&format!(
            r##"<text x="{}" y="{}" font-size="13" font-weight="700" class="d-t">{}</text>"##,
            n(x + 14.0), n(y + 20.0), esc(&m.bounds[b].label)
        ));
        if !m.bounds[b].typ.is_empty() {
            svg.push_str(&format!(
                r##"<text x="{}" y="{}" font-size="10.5" class="d-tm">[{}]</text>"##,
                n(x + 14.0), n(y + 33.0), esc(&m.bounds[b].typ)
            ));
        }
    }
    let rect_of = |alias: &str| -> Option<(f64, f64, f64, f64)> {
        if let Some(i) = m.elems.iter().position(|e| e.alias == alias) {
            return placed.elems[i];
        }
        let i = m.bounds.iter().position(|b| b.alias == alias)?;
        placed.bounds[i]
    };
    // Labels avoid element boxes, boundary titles and each other: the
    // first free spot along the line, starting in the middle.
    let mut taken: Vec<(f64, f64, f64, f64)> = placed.elems.iter().flatten().map(|&(x, y, w, h)| (x, y, x + w, y + h)).collect();
    for (b, r) in placed.bounds.iter().enumerate() {
        if let Some((x, y, _, _)) = *r {
            taken.push((x, y, x + text_width(&m.bounds[b].label, 13.0) + 28.0, y + 40.0));
        }
    }
    let mut labels = String::new();
    for r in &m.rels {
        let (Some(a), Some(b)) = (rect_of(&r.from), rect_of(&r.to)) else { continue };
        let ca = (a.0 + a.2 / 2.0, a.1 + a.3 / 2.0);
        let cb = (b.0 + b.2 / 2.0, b.1 + b.3 / 2.0);
        let pa = boundary_point(Outline::Rect, ca.0, ca.1, a.2 / 2.0, a.3 / 2.0, cb.0, cb.1);
        let pb = boundary_point(Outline::Rect, cb.0, cb.1, b.2 / 2.0, b.3 / 2.0, ca.0, ca.1);
        let (me, ie) = if !r.back || r.both { end_marker(pb, pa, "arrow", 10.0, BG, LINE) } else { (String::new(), 0.0) };
        let (ms, is) = if r.back || r.both { end_marker(pa, pb, "arrow", 10.0, BG, LINE) } else { (String::new(), 0.0) };
        let (sa, sb) = (pull_back(pa, pb, is), pull_back(pb, pa, ie));
        svg.push_str(&format!(r##"<line x1="{}" y1="{}" x2="{}" y2="{}" class="d-l d-dash"/>"##, n(sa.0), n(sa.1), n(sb.0), n(sb.1)));
        svg.push_str(&me);
        svg.push_str(&ms);
        let text = rel_text(r);
        let (lw, lh) = edge_label_size(&text, 11.0);
        let at = |t: f64| (pa.0 + (pb.0 - pa.0) * t, pa.1 + (pb.1 - pa.1) * t);
        let rect = |c: (f64, f64)| (c.0 - lw / 2.0, c.1 - lh / 2.0, c.0 + lw / 2.0, c.1 + lh / 2.0);
        let spot = [0.5, 0.4, 0.6, 0.3, 0.7, 0.2, 0.8]
            .iter()
            .map(|&t| at(t))
            .find(|&c| taken.iter().all(|&o| !overlaps(rect(c), o)))
            .unwrap_or_else(|| at(0.5));
        if lw > 0.0 {
            taken.push(rect(spot));
        }
        labels.push_str(&edge_label(spot.0, spot.1, &text, 11.0));
    }
    for (i, e) in m.elems.iter().enumerate() {
        let Some((x, y, ew, eh)) = placed.elems[i] else { continue };
        let ext = e.kind.ends_with("_Ext");
        let person = e.kind.starts_with("Person");
        let cls = if ext { "d-b2" } else if person { "d-b4" } else { "d-b" };
        let mut top = y;
        if person {
            svg.push_str(&format!(r##"<circle cx="{}" cy="{}" r="14" class="{cls}"/>"##, n(x + ew / 2.0), n(y + 14.0)));
            top = y + 24.0;
        }
        let bh = eh - (top - y);
        if e.kind.contains("Db") {
            let ry = 8.0;
            svg.push_str(&format!(
                r##"<path d="M{x0},{t} A{rx},{ry} 0 0 0 {x1},{t} L{x1},{b} A{rx},{ry} 0 0 1 {x0},{b} Z" class="{cls}"/><ellipse cx="{cx}" cy="{t}" rx="{rx}" ry="{ry}" class="{cls}"/>"##,
                x0 = n(x), x1 = n(x + ew), t = n(top + ry), b = n(top + bh - ry), rx = n(ew / 2.0), ry = n(ry), cx = n(x + ew / 2.0)
            ));
        } else if e.kind.contains("Queue") {
            let rx = 10.0;
            svg.push_str(&format!(
                r##"<path d="M{l},{y0} L{r},{y0} A{rx},{ry} 0 0 1 {r},{y1} L{l},{y1} A{rx},{ry} 0 0 1 {l},{y0} Z" class="{cls}"/><ellipse cx="{r}" cy="{cy}" rx="{rx}" ry="{ry}" class="{cls}"/>"##,
                l = n(x + rx), r = n(x + ew - rx), y0 = n(top), y1 = n(top + bh), rx = n(rx), ry = n(bh / 2.0), cy = n(top + bh / 2.0)
            ));
        } else {
            let rx = if person { 14.0 } else { 6.0 };
            svg.push_str(&format!(r##"<rect x="{}" y="{}" width="{}" height="{}" rx="{rx}" class="{cls}"/>"##, n(x), n(top), n(ew), n(bh)));
        }
        let (label, body) = elem_lines(e);
        let type_name = e.kind.trim_end_matches("_Ext").replace("Db", " DB").replace("Queue", " Queue");
        let mut ty = top + 20.0;
        svg.push_str(&format!(
            r##"<text x="{}" y="{}" text-anchor="middle" font-size="10" class="d-tm">«{}{}»</text>"##,
            n(x + ew / 2.0), n(ty), esc(&type_name), if ext { " (external)" } else { "" }
        ));
        ty += 20.0;
        for l in &label {
            svg.push_str(&format!(
                r##"<text x="{}" y="{}" text-anchor="middle" font-size="14" font-weight="700" class="d-t">{}</text>"##,
                n(x + ew / 2.0), n(ty), esc(l)
            ));
            ty += 18.0;
        }
        for (k, l) in body.iter().enumerate() {
            let italic = if k == 0 && !e.techn.is_empty() { r#" font-style="italic""# } else { "" };
            svg.push_str(&format!(
                r##"<text x="{}" y="{}" text-anchor="middle" font-size="11"{italic} class="d-tm">{}</text>"##,
                n(x + ew / 2.0), n(ty), esc(l)
            ));
            ty += 14.0;
        }
    }
    svg.push_str(&labels);
    svg.push_str("</svg>");
    svg
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn nested_boundaries_keep_their_elements() {
        let svg = render_c4(&[
            "title System Context",
            "Person(customer, \"Customer\", \"A customer\")",
            "Enterprise_Boundary(b0, \"Bank\") {",
            "  System(banking, \"Internet Banking\", \"Lets customers view accounts\")",
            "  System_Boundary(b1, \"Inner\") {",
            "    SystemDb(db, \"Mainframe\", \"Stores data\")",
            "  }",
            "}",
            "Rel(customer, banking, \"Uses\")",
            "Rel_D(banking, db, \"Reads (cached)\")",
        ]);
        for t in [">Customer<", ">Internet Banking<", ">Mainframe<", ">Bank<", ">Inner<", "Reads (cached)"] {
            assert!(svg.contains(t), "{t} missing");
        }
    }

    #[test]
    fn container_arguments() {
        let m = parse(&["Container(api, \"API\", \"Rust, Axum\", \"Serves JSON\")", "ContainerDb_Ext(db, \"DB\")"]);
        assert_eq!(m.elems[0].techn, "Rust, Axum");
        assert_eq!(m.elems[0].descr, "Serves JSON");
        assert_eq!(m.elems[1].kind, "ContainerDb_Ext");
    }
}

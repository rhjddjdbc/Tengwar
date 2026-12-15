//! Requirement diagram renderer (requirements, elements, relations).

use std::collections::HashMap;

use super::common::{Outline, boundary_point, edge_label, edge_label_size, end_marker, err, esc, n, path_through, pull_back, svg_start, text_width, unquote, wrap_text};
use super::layout::{layered, Dir, LEdge, LNode, Opts};

#[derive(Clone, Debug, Default)]
struct Item {
    kind: String,
    name: String,
    fields: Vec<(String, String)>,
}

const KINDS: &[(&str, &str)] = &[
    ("functionalRequirement", "Functional Requirement"),
    ("performanceRequirement", "Performance Requirement"),
    ("interfaceRequirement", "Interface Requirement"),
    ("physicalRequirement", "Physical Requirement"),
    ("designConstraint", "Design Constraint"),
    ("requirement", "Requirement"),
    ("element", "Element"),
];
const RELS: &[&str] = &["contains", "copies", "derives", "satisfies", "verifies", "refines", "traces"];

fn parse(lines: &[&str]) -> (Vec<Item>, Vec<(String, String, String)>, Option<Dir>) {
    let mut items: Vec<Item> = Vec::new();
    let mut rels = Vec::new();
    let mut current: Option<Item> = None;
    let mut dir = None;
    for raw in lines {
        let line = raw.trim();
        if line.is_empty() {
            continue;
        }
        if let Some(c) = current.as_mut() {
            if line == "}" {
                items.push(current.take().unwrap());
            } else if let Some((k, v)) = line.split_once(':') {
                c.fields.push((k.trim().to_string(), unquote(v)));
            }
            continue;
        }
        if let Some(d) = line.strip_prefix("direction ") {
            dir = Some(Dir::parse(d));
            continue;
        }
        let mut matched = false;
        for (kw, label) in KINDS {
            if let Some(rest) = line.strip_prefix(kw) {
                if !rest.starts_with(char::is_whitespace) {
                    continue;
                }
                let name = unquote(rest.trim().trim_end_matches('{'));
                let item = Item { kind: label.to_string(), name, fields: Vec::new() };
                if rest.trim_end().ends_with('{') {
                    current = Some(item);
                } else {
                    items.push(item);
                }
                matched = true;
                break;
            }
        }
        if matched {
            continue;
        }
        // `a - satisfies -> b` and `b <- satisfies - a`.
        for r in RELS {
            let fwd = format!("- {r} ->");
            let back = format!("<- {r} -");
            if let Some(i) = line.find(&fwd) {
                rels.push((unquote(&line[..i]), unquote(&line[i + fwd.len()..]), r.to_string()));
                break;
            }
            if let Some(i) = line.find(&back) {
                rels.push((unquote(&line[i + back.len()..]), unquote(&line[..i]), r.to_string()));
                break;
            }
        }
    }
    if let Some(c) = current {
        items.push(c);
    }
    (items, rels, dir)
}

const LINE: &str = "var(--d-accent, #5f7de0)";
const BG: &str = "var(--d-bg, #ffffff)";

pub(crate) fn render_requirement(lines: &[&str]) -> String {
    let (mut items, rels, dir) = parse(lines);
    // Relations may reference names that were never declared.
    for (a, b, _) in &rels {
        for nm in [a, b] {
            if !items.iter().any(|i| &i.name == nm) {
                items.push(Item { kind: "Element".into(), name: nm.clone(), fields: Vec::new() });
            }
        }
    }
    if items.is_empty() {
        return err("No requirements.");
    }
    let index: HashMap<&str, usize> = items.iter().enumerate().map(|(i, it)| (it.name.as_str(), i)).collect();
    let bw = 230.0;
    let bodies: Vec<Vec<String>> = items
        .iter()
        .map(|it| {
            let mut out = Vec::new();
            for (k, v) in &it.fields {
                out.extend(wrap_text(&format!("{}: {}", pretty_key(k), v), 11.0, bw - 20.0));
            }
            out
        })
        .collect();
    let sizes: Vec<(f64, f64)> = items
        .iter()
        .zip(&bodies)
        .map(|(it, b)| {
            let w = bw.max(text_width(&it.name, 13.0) + 24.0);
            (w, 52.0 + b.len() as f64 * 15.0 + if b.is_empty() { 0.0 } else { 10.0 })
        })
        .collect();
    let lnodes: Vec<LNode> = sizes.iter().map(|s| LNode::new(s.0, s.1)).collect();
    let ledges: Vec<LEdge> = rels
        .iter()
        .map(|(a, b, kind)| LEdge::labelled(index[a.as_str()], index[b.as_str()], edge_label_size(&format!("«{kind}»"), 11.0)))
        .collect();
    let mut opts = Opts::new(dir.unwrap_or(Dir::TB));
    opts.node_sep = 50.0;
    opts.rank_sep = 70.0;
    let lay = layered(&lnodes, &ledges, &opts);

    let mut ext = (f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY);
    for (k, s) in sizes.iter().enumerate() {
        ext.0 = ext.0.min(lay.x[k] - s.0 / 2.0);
        ext.1 = ext.1.min(lay.y[k] - s.1 / 2.0);
        ext.2 = ext.2.max(lay.x[k] + s.0 / 2.0);
        ext.3 = ext.3.max(lay.y[k] + s.1 / 2.0);
    }
    for pts in &lay.edges {
        for p in pts {
            ext.0 = ext.0.min(p.0);
            ext.2 = ext.2.max(p.0);
        }
    }
    let pad = 20.0;
    let (ox, oy) = (pad - ext.0, pad - ext.1);
    let mut svg = svg_start(ext.2 - ext.0 + pad * 2.0, ext.3 - ext.1 + pad * 2.0);
    svg.push_str(&format!(r##"<g transform="translate({},{})">"##, n(ox), n(oy)));
    let mut labels = String::new();
    for (ri, (a, b, kind)) in rels.iter().enumerate() {
        let (ia, ib) = (index[a.as_str()], index[b.as_str()]);
        let mut pts = lay.edges[ri].clone();
        if pts.len() < 2 || ia == ib {
            continue;
        }
        let k = pts.len();
        pts[0] = boundary_point(Outline::Rect, lay.x[ia], lay.y[ia], sizes[ia].0 / 2.0, sizes[ia].1 / 2.0, pts[1].0, pts[1].1);
        pts[k - 1] = boundary_point(Outline::Rect, lay.x[ib], lay.y[ib], sizes[ib].0 / 2.0, sizes[ib].1 / 2.0, pts[k - 2].0, pts[k - 2].1);
        let (m, inset) = end_marker(pts[k - 1], pts[k - 2], if kind == "contains" { "ocircle" } else { "open" }, 11.0, BG, LINE);
        let mut lp = pts.clone();
        lp[k - 1] = pull_back(pts[k - 1], pts[k - 2], inset);
        svg.push_str(&format!(r##"<path d="{}" class="d-l d-dash"/>"##, path_through(&lp, true)));
        svg.push_str(&m);
        let (mx, my) = super::common::polyline_mid(&pts);
        labels.push_str(&edge_label(mx, my, &format!("«{kind}»"), 11.0));
    }
    for (k, it) in items.iter().enumerate() {
        let (w, h) = sizes[k];
        let (x, y) = (lay.x[k] - w / 2.0, lay.y[k] - h / 2.0);
        let elem = it.kind == "Element";
        let cls = if elem { "d-b3" } else { "d-b" };
        svg.push_str(&format!(r##"<rect x="{}" y="{}" width="{}" height="{}" rx="6" class="{cls}"/>"##, n(x), n(y), n(w), n(h)));
        svg.push_str(&format!(
            r##"<text x="{}" y="{}" text-anchor="middle" font-size="10.5" font-style="italic" class="d-tm">«{}»</text>"##,
            n(x + w / 2.0), n(y + 16.0), esc(&it.kind)
        ));
        svg.push_str(&format!(
            r##"<text x="{}" y="{}" text-anchor="middle" font-size="13" font-weight="700" class="d-t">{}</text>"##,
            n(x + w / 2.0), n(y + 34.0), esc(&it.name)
        ));
        if !bodies[k].is_empty() {
            svg.push_str(&format!(r##"<line x1="{}" y1="{}" x2="{}" y2="{}" class="d-lm" style="stroke-opacity:0.5"/>"##, n(x), n(y + 44.0), n(x + w), n(y + 44.0)));
            for (i, l) in bodies[k].iter().enumerate() {
                svg.push_str(&format!(
                    r##"<text x="{}" y="{}" font-size="11" class="d-t">{}</text>"##,
                    n(x + 10.0), n(y + 60.0 + i as f64 * 15.0), esc(l)
                ));
            }
        }
    }
    svg.push_str(&labels);
    svg.push_str("</g></svg>");
    svg
}

fn pretty_key(k: &str) -> String {
    match k.to_lowercase().as_str() {
        "id" => "Id".into(),
        "text" => "Text".into(),
        "risk" => "Risk".into(),
        "verifymethod" => "Verification".into(),
        "type" => "Type".into(),
        "docref" => "Doc ref".into(),
        _ => k.to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn elements_and_relations() {
        let (items, rels, _) = parse(&[
            "requirement test_req {",
            "id: 1",
            "text: the test text.",
            "risk: high",
            "verifymethod: test",
            "}",
            "element test_entity {",
            "type: simulation",
            "}",
            "test_entity - satisfies -> test_req",
            "test_req <- copies - test_entity",
        ]);
        assert_eq!(items.len(), 2);
        assert_eq!(items[1].kind, "Element");
        assert_eq!(rels[0], ("test_entity".into(), "test_req".into(), "satisfies".into()));
        assert_eq!(rels[1], ("test_entity".into(), "test_req".into(), "copies".into()));
    }

    #[test]
    fn renders_fields() {
        let svg = render_requirement(&["requirement r {", "id: 1", "risk: high", "}"]);
        assert!(svg.contains("Risk: high"));
    }
}

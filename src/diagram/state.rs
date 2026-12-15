//! State diagram renderer (stateDiagram / stateDiagram-v2).

use std::collections::HashMap;

use super::common::{Outline, boundary_point, edge_label, edge_label_size, end_marker, err, esc, mermaid_style, n, path_through, polyline_mid, pull_back, split_br, svg_start, text_lines, text_width, wrap_text};
use super::layout::{layered, Dir, LEdge, LNode, Opts};

#[derive(Clone, Copy, PartialEq, Debug)]
enum Kind {
    Normal,
    Start,
    End,
    Choice,
    Fork,
}

#[derive(Clone, Debug)]
struct State {
    id: String,
    title: String,
    desc: Vec<String>,
    kind: Kind,
    parent: Option<usize>, // composite (group) index
    classes: Vec<String>,
}

#[derive(Clone, Debug)]
struct Composite {
    label: String,
    parent: Option<usize>,
}

#[derive(Default)]
struct Model {
    states: Vec<State>,
    index: HashMap<String, usize>,
    composites: Vec<Composite>,
    comp_index: HashMap<String, usize>,
    trans: Vec<(String, String, String)>,
    notes: Vec<(String, String, i32)>,
    class_defs: HashMap<String, String>,
    dir: Dir,
}

fn scope_key(stack: &[usize]) -> String {
    stack.last().map(|i| i.to_string()).unwrap_or_else(|| "root".into())
}

impl Model {
    fn ensure(&mut self, id: &str, parent: Option<usize>) -> usize {
        if let Some(&i) = self.index.get(id) {
            return i;
        }
        self.states.push(State {
            id: id.to_string(),
            title: id.to_string(),
            desc: Vec::new(),
            kind: Kind::Normal,
            parent,
            classes: Vec::new(),
        });
        self.index.insert(id.to_string(), self.states.len() - 1);
        self.states.len() - 1
    }

    /// Resolves `[*]` to the start/end pseudo state of the current scope.
    fn endpoint(&mut self, raw: &str, stack: &[usize], is_source: bool) -> String {
        let raw = raw.trim();
        let (raw, cls) = match raw.split_once(":::") {
            Some((a, c)) => (a.trim(), Some(c.trim().to_string())),
            None => (raw, None),
        };
        let parent = stack.last().copied();
        if raw == "[*]" {
            let id = format!("[*]{}{}", if is_source { "start" } else { "end" }, scope_key(stack));
            let i = self.ensure(&id, parent);
            self.states[i].kind = if is_source { Kind::Start } else { Kind::End };
            self.states[i].title.clear();
            return id;
        }
        let i = self.ensure(raw, parent);
        if let Some(c) = cls {
            self.states[i].classes.push(c);
        }
        raw.to_string()
    }
}

fn parse(lines: &[&str]) -> Model {
    let mut m = Model { dir: Dir::TB, ..Default::default() };
    let mut stack: Vec<usize> = Vec::new();
    let mut i = 0;
    while i < lines.len() {
        let line = lines[i].trim();
        i += 1;
        if line.is_empty() || line == "--" || line.starts_with("hide ") || line.starts_with("scale ") {
            continue;
        }
        if let Some(d) = line.strip_prefix("direction ") {
            if stack.is_empty() {
                m.dir = Dir::parse(d);
            }
            continue;
        }
        if let Some(rest) = line.strip_prefix("classDef ") {
            if let Some((name, style)) = rest.trim().split_once(char::is_whitespace) {
                m.class_defs.insert(name.to_string(), style.trim().to_string());
            }
            continue;
        }
        if let Some(rest) = line.strip_prefix("class ") {
            if let Some((ids, cls)) = rest.trim().rsplit_once(char::is_whitespace) {
                for id in ids.split(',') {
                    let k = m.ensure(id.trim(), stack.last().copied());
                    m.states[k].classes.push(cls.to_string());
                }
            }
            continue;
        }
        let lower = line.to_lowercase();
        if lower.starts_with("note ") {
            let rest = &line[5..];
            let rl = rest.to_lowercase();
            let (side, after) = if rl.starts_with("left of ") {
                (-1, &rest[8..])
            } else if rl.starts_with("right of ") {
                (1, &rest[9..])
            } else {
                continue;
            };
            if let Some((target, text)) = after.split_once(':') {
                m.notes.push((target.trim().to_string(), text.trim().trim_matches('"').to_string(), side));
            } else {
                // Multi-line note until `end note`.
                let target = after.trim().to_string();
                let mut text = Vec::new();
                while i < lines.len() {
                    let l = lines[i].trim();
                    i += 1;
                    if l.eq_ignore_ascii_case("end note") {
                        break;
                    }
                    text.push(l.to_string());
                }
                m.notes.push((target, text.join("\n"), side));
            }
            continue;
        }
        if line == "}" {
            stack.pop();
            continue;
        }
        if let Some(inner) = line.strip_suffix('{') {
            let inner = inner.trim();
            let inner = inner.strip_prefix("state ").unwrap_or(inner).trim();
            let (id, label) = match inner.split_once(" as ") {
                Some((label, id)) => (id.trim().to_string(), label.trim().trim_matches('"').to_string()),
                None => {
                    // `state "Long name" as Id` earlier gave the state its title.
                    let id = inner.to_string();
                    let label = m.index.get(&id).map(|&k| m.states[k].title.clone())
                        .filter(|t| !t.is_empty())
                        .unwrap_or_else(|| inner.trim_matches('"').to_string());
                    (id, label)
                }
            };
            let parent = stack.last().copied();
            let ci = match m.comp_index.get(&id) {
                Some(&c) => c,
                None => {
                    m.composites.push(Composite { label, parent });
                    m.comp_index.insert(id.clone(), m.composites.len() - 1);
                    m.composites.len() - 1
                }
            };
            stack.push(ci);
            continue;
        }
        if let Some(rest) = line.strip_prefix("state ") {
            let rest = rest.trim();
            if let Some((name, kind)) = rest.split_once("<<") {
                let k = m.ensure(name.trim(), stack.last().copied());
                let kind = kind.trim_end_matches(">>").trim().to_lowercase();
                m.states[k].kind = match kind.as_str() {
                    "choice" => Kind::Choice,
                    "fork" | "join" => Kind::Fork,
                    _ => Kind::Normal,
                };
                continue;
            }
            if let Some((label, id)) = rest.split_once(" as ") {
                let label = label.trim().trim_matches('"').to_string();
                let k = m.ensure(id.trim(), stack.last().copied());
                // …and names the composite state of that id, whichever comes first.
                if let Some(&c) = m.comp_index.get(id.trim()) {
                    m.composites[c].label = label.clone();
                }
                m.states[k].title = label;
                continue;
            }
            m.ensure(rest.trim_matches('"'), stack.last().copied());
            continue;
        }
        if let Some(idx) = line.find("-->") {
            let from = &line[..idx];
            let rest = &line[idx + 3..];
            let (to, label) = match rest.split_once(':') {
                Some((t, l)) => (t, l.trim().to_string()),
                None => (rest, String::new()),
            };
            if from.trim().is_empty() || to.trim().is_empty() {
                continue;
            }
            let f = m.endpoint(from, &stack, true);
            let t = m.endpoint(to, &stack, false);
            m.trans.push((f, t, label));
            continue;
        }
        // `Id : description`
        if let Some((id, desc)) = line.split_once(':') {
            let id = id.trim();
            if !id.is_empty() && !id.contains(char::is_whitespace) {
                let k = m.ensure(id, stack.last().copied());
                m.states[k].desc.push(desc.trim().to_string());
                continue;
            }
        }
        let id = line.trim();
        if !id.contains(char::is_whitespace) {
            m.ensure(id, stack.last().copied());
        }
    }
    // A state id that names a composite is the composite itself.
    m
}

const FONT: f64 = 13.0;
const LINE: &str = "var(--d-accent, #5f7de0)";
const BG: &str = "var(--d-bg, #ffffff)";

pub(crate) fn render_state(lines: &[&str]) -> String {
    let m = parse(lines);
    if m.states.is_empty() && m.composites.is_empty() {
        return err("No states found.");
    }
    render(&m)
}

fn render(m: &Model) -> String {
    // States whose id is a composite are drawn as the composite frame.
    let is_comp_ref = |s: &State| m.comp_index.contains_key(&s.id) && s.kind == Kind::Normal;
    let comp_has_members = |c: usize| -> bool {
        m.states.iter().any(|s| {
            let mut cur = s.parent;
            while let Some(p) = cur {
                if p == c {
                    return !is_comp_ref(s);
                }
                cur = m.composites[p].parent;
            }
            false
        })
    };
    // Real layout nodes (+ notes appended later).
    let mut real: Vec<usize> = Vec::new();
    for (i, s) in m.states.iter().enumerate() {
        if is_comp_ref(s) && comp_has_members(m.comp_index[&s.id]) {
            continue;
        }
        real.push(i);
    }
    // Empty composites become plain states.
    let lidx: HashMap<usize, usize> = real.iter().enumerate().map(|(k, &i)| (i, k)).collect();

    struct Box_ {
        w: f64,
        h: f64,
        lines: Vec<String>,
    }
    let horiz = m.dir.horizontal();
    let mut boxes: Vec<Box_> = Vec::new();
    for &i in &real {
        let s = &m.states[i];
        let (w, h, lines) = match s.kind {
            Kind::Start => (18.0, 18.0, vec![]),
            Kind::End => (22.0, 22.0, vec![]),
            Kind::Choice => (30.0, 30.0, vec![]),
            Kind::Fork => {
                if horiz {
                    (10.0, 70.0, vec![])
                } else {
                    (70.0, 10.0, vec![])
                }
            }
            _ => {
                let title = if s.title == s.id && !s.desc.is_empty() && s.desc.len() == 1 {
                    s.desc[0].clone()
                } else {
                    s.title.clone()
                };
                let mut lines: Vec<String> = Vec::new();
                for l in split_br(&title) {
                    lines.extend(wrap_text(&l, FONT, 200.0));
                }
                if !(s.title == s.id && s.desc.len() == 1) {
                    for d in &s.desc {
                        for l in split_br(d) {
                            lines.extend(wrap_text(&l, FONT - 1.0, 200.0));
                        }
                    }
                }
                let tw = lines.iter().map(|l| text_width(l, FONT)).fold(0.0_f64, f64::max);
                ((tw + 34.0).max(90.0), (lines.len() as f64 * FONT * 1.3 + 22.0).max(40.0), lines)
            }
        };
        boxes.push(Box_ { w, h, lines });
    }
    let mut lnodes: Vec<LNode> = real
        .iter()
        .zip(&boxes)
        .map(|(&i, b)| LNode { w: b.w, h: b.h, group: m.states[i].parent, pin: None })
        .collect();

    // Notes as pinned nodes.
    let mut note_nodes: Vec<(usize, String, usize)> = Vec::new(); // (layout idx, text, target layout idx)
    for (target, text, side) in &m.notes {
        let Some(&si) = m.index.get(target) else { continue };
        let Some(&ti) = lidx.get(&si) else { continue };
        let lines: Vec<String> = split_br(text).iter().flat_map(|l| wrap_text(l, 12.0, 180.0)).collect();
        let w = lines.iter().map(|l| text_width(l, 12.0)).fold(0.0_f64, f64::max) + 24.0;
        let h = lines.len() as f64 * 15.0 + 16.0;
        let k = lnodes.len();
        lnodes.push(LNode { w, h, group: m.states[si].parent, pin: Some((ti, *side)) });
        boxes.push(Box_ { w, h, lines });
        note_nodes.push((k, text.clone(), ti));
    }

    // Transitions → layout edges (composite endpoints use a member).
    let member_of = |c: usize| -> Option<usize> {
        real.iter().position(|&i| {
            let mut cur = m.states[i].parent;
            while let Some(p) = cur {
                if p == c {
                    return true;
                }
                cur = m.composites[p].parent;
            }
            false
        })
    };
    let resolve = |id: &str| -> Option<(usize, Option<usize>)> {
        let &si = m.index.get(id)?;
        if let Some(&k) = lidx.get(&si) {
            return Some((k, None));
        }
        let c = *m.comp_index.get(id)?;
        Some((member_of(c)?, Some(c)))
    };
    let mut ledges: Vec<LEdge> = Vec::new();
    let mut ends: Vec<((usize, Option<usize>), (usize, Option<usize>), String)> = Vec::new();
    for (f, t, l) in &m.trans {
        if let (Some(a), Some(b)) = (resolve(f), resolve(t)) {
            ledges.push(LEdge::labelled(a.0, b.0, edge_label_size(l, 11.0)));
            ends.push((a, b, l.clone()));
        }
    }
    let mut opts = Opts::new(m.dir);
    opts.node_sep = 40.0;
    let max_lbl = ends.iter().map(|e| text_width(&e.2, 11.0)).fold(0.0_f64, f64::max);
    opts.rank_sep = if horiz { (max_lbl + 44.0).clamp(56.0, 220.0) } else { 58.0 };
    if !m.composites.is_empty() {
        opts.rank_sep = opts.rank_sep.max(70.0);
        opts.group_pad = 26.0;
        opts.group_parent = m.composites.iter().map(|c| c.parent).collect();
        opts.frame_pad = 14.0;
        opts.frame_title = 26.0;
    }
    let lay = layered(&lnodes, &ledges, &opts);

    // Composite frames (deepest first).
    let depth = |mut c: usize| {
        let mut d = 0;
        while let Some(p) = m.composites[c].parent {
            c = p;
            d += 1;
            if d > 64 {
                break;
            }
        }
        d
    };
    let mut order: Vec<usize> = (0..m.composites.len()).collect();
    order.sort_by_key(|&c| std::cmp::Reverse(depth(c)));
    let mut frames: HashMap<usize, (f64, f64, f64, f64)> = HashMap::new();
    for &c in &order {
        let mut b = (f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY);
        for (k, nd) in lnodes.iter().enumerate() {
            if nd.group == Some(c) {
                b.0 = b.0.min(lay.x[k] - nd.w / 2.0);
                b.1 = b.1.min(lay.y[k] - nd.h / 2.0);
                b.2 = b.2.max(lay.x[k] + nd.w / 2.0);
                b.3 = b.3.max(lay.y[k] + nd.h / 2.0);
            }
        }
        for (cc, f) in &frames {
            if m.composites[*cc].parent == Some(c) {
                b.0 = b.0.min(f.0);
                b.1 = b.1.min(f.1);
                b.2 = b.2.max(f.2);
                b.3 = b.3.max(f.3);
            }
        }
        if !b.0.is_finite() {
            continue;
        }
        let mut f = (b.0 - 14.0, b.1 - 14.0 - 26.0, b.2 + 14.0, b.3 + 14.0);
        let tw = text_width(&m.composites[c].label, 13.0) + 30.0;
        if f.2 - f.0 < tw {
            let g = (tw - (f.2 - f.0)) / 2.0;
            f.0 -= g;
            f.2 += g;
        }
        frames.insert(c, f);
    }

    let mut ext = (f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY);
    let mut grow = |x: f64, y: f64| {
        ext.0 = ext.0.min(x);
        ext.1 = ext.1.min(y);
        ext.2 = ext.2.max(x);
        ext.3 = ext.3.max(y);
    };
    for (k, nd) in lnodes.iter().enumerate() {
        grow(lay.x[k] - nd.w / 2.0, lay.y[k] - nd.h / 2.0);
        grow(lay.x[k] + nd.w / 2.0, lay.y[k] + nd.h / 2.0);
    }
    for f in frames.values() {
        grow(f.0, f.1);
        grow(f.2, f.3);
    }

    let outline = |k: usize| -> Outline {
        if k >= real.len() {
            return Outline::Rect;
        }
        match m.states[real[k]].kind {
            Kind::Start | Kind::End => Outline::Ellipse,
            Kind::Choice => Outline::Diamond,
            _ => Outline::Rect,
        }
    };
    let mut edge_svg = String::new();
    let mut label_svg = String::new();
    for (ei, (a, b, label)) in ends.iter().enumerate() {
        let mut pts = lay.edges[ei].clone();
        if pts.len() < 2 {
            continue;
        }
        let clip = |end: (usize, Option<usize>), toward: (f64, f64)| -> (f64, f64) {
            if let Some(c) = end.1 {
                if let Some(f) = frames.get(&c) {
                    return boundary_point(Outline::Rect, (f.0 + f.2) / 2.0, (f.1 + f.3) / 2.0, (f.2 - f.0) / 2.0, (f.3 - f.1) / 2.0, toward.0, toward.1);
                }
            }
            let k = end.0;
            boundary_point(outline(k), lay.x[k], lay.y[k], lnodes[k].w / 2.0, lnodes[k].h / 2.0, toward.0, toward.1)
        };
        if !(a.0 == b.0 && a.1 == b.1) {
            let k = pts.len();
            pts[0] = clip(*a, pts[1]);
            pts[k - 1] = clip(*b, pts[k - 2]);
        }
        let k = pts.len();
        let (mk, inset) = end_marker(pts[k - 1], pts[k - 2], "arrow", 10.0, BG, LINE);
        let mut lp = pts.clone();
        lp[k - 1] = pull_back(pts[k - 1], pts[k - 2], inset);
        edge_svg.push_str(&format!(r##"<path d="{}" class="d-l"/>"##, path_through(&lp, true)));
        edge_svg.push_str(&mk);
        for p in &pts {
            grow(p.0, p.1);
        }
        if !label.is_empty() {
            let (mx, my) = polyline_mid(&pts);
            label_svg.push_str(&edge_label(mx, my, label, 11.0));
            let lw = text_width(label, 11.0) / 2.0 + 6.0;
            grow(mx - lw, my - 10.0);
            grow(mx + lw, my + 10.0);
        }
    }
    // Note connectors.
    for (k, _, t) in &note_nodes {
        let (a, b) = ((lay.x[*k], lay.y[*k]), (lay.x[*t], lay.y[*t]));
        let pa = boundary_point(Outline::Rect, a.0, a.1, lnodes[*k].w / 2.0, lnodes[*k].h / 2.0, b.0, b.1);
        let pb = boundary_point(outline(*t), b.0, b.1, lnodes[*t].w / 2.0, lnodes[*t].h / 2.0, a.0, a.1);
        edge_svg.push_str(&format!(
            r##"<line x1="{}" y1="{}" x2="{}" y2="{}" class="d-lm d-dash-sm"/>"##,
            n(pa.0), n(pa.1), n(pb.0), n(pb.1)
        ));
    }

    let pad = 20.0;
    let (ox, oy) = (pad - ext.0, pad - ext.1);
    let w = ext.2 - ext.0 + pad * 2.0;
    let h = ext.3 - ext.1 + pad * 2.0;
    let mut svg = svg_start(w, h);
    svg.push_str(&format!(r##"<g transform="translate({},{})">"##, n(ox), n(oy)));

    let mut forder: Vec<usize> = frames.keys().copied().collect();
    forder.sort_by_key(|&c| (depth(c), c));
    for c in forder {
        let f = frames[&c];
        svg.push_str(&format!(
            r##"<rect x="{}" y="{}" width="{}" height="{}" rx="12" class="d-b4" style="fill-opacity:0.5"/>"##,
            n(f.0), n(f.1), n(f.2 - f.0), n(f.3 - f.1)
        ));
        svg.push_str(&format!(
            r##"<line x1="{}" y1="{}" x2="{}" y2="{}" class="d-lm" style="stroke-opacity:0.5"/>"##,
            n(f.0), n(f.1 + 28.0), n(f.2), n(f.1 + 28.0)
        ));
        svg.push_str(&format!(
            r##"<text x="{}" y="{}" text-anchor="middle" font-size="13" font-weight="600" class="d-t">{}</text>"##,
            n((f.0 + f.2) / 2.0), n(f.1 + 19.0), esc(&m.composites[c].label)
        ));
    }
    svg.push_str(&edge_svg);

    for (k, &i) in real.iter().enumerate() {
        let s = &m.states[i];
        let (cx, cy, bw, bh) = (lay.x[k], lay.y[k], lnodes[k].w, lnodes[k].h);
        let mut css = String::new();
        let mut tcss = String::new();
        for c in &s.classes {
            if let Some(d) = m.class_defs.get(c) {
                let (a, b) = mermaid_style(d);
                css.push_str(&a);
                tcss.push_str(&b);
            }
        }
        let st = if css.is_empty() { String::new() } else { format!(r#" style="{}""#, esc(&css)) };
        match s.kind {
            Kind::Start => svg.push_str(&format!(r##"<circle cx="{}" cy="{}" r="8" class="d-fg"/>"##, n(cx), n(cy))),
            Kind::End => {
                svg.push_str(&format!(r##"<circle cx="{}" cy="{}" r="10" class="d-l" style="fill:var(--d-bg, #ffffff)"/>"##, n(cx), n(cy)));
                svg.push_str(&format!(r##"<circle cx="{}" cy="{}" r="6" class="d-fg"/>"##, n(cx), n(cy)));
            }
            Kind::Choice => svg.push_str(&format!(
                r##"<polygon points="{},{} {},{} {},{} {},{}" class="d-b2"{st}/>"##,
                n(cx), n(cy - bh / 2.0), n(cx + bw / 2.0), n(cy), n(cx), n(cy + bh / 2.0), n(cx - bw / 2.0), n(cy)
            )),
            Kind::Fork => svg.push_str(&format!(
                r##"<rect x="{}" y="{}" width="{}" height="{}" rx="2" class="d-fg"/>"##,
                n(cx - bw / 2.0), n(cy - bh / 2.0), n(bw), n(bh)
            )),
            _ => {
                svg.push_str(&format!(
                    r##"<rect x="{}" y="{}" width="{}" height="{}" rx="12" class="d-b"{st}/>"##,
                    n(cx - bw / 2.0), n(cy - bh / 2.0), n(bw), n(bh)
                ));
                let attrs = if tcss.is_empty() {
                    r##"text-anchor="middle" font-weight="600" class="d-t""##.to_string()
                } else {
                    format!(r##"text-anchor="middle" font-weight="600" class="d-t" style="{}""##, esc(&tcss))
                };
                svg.push_str(&text_lines(cx, cy, &boxes[k].lines, FONT, &attrs));
            }
        }
    }
    for (k, _, _) in &note_nodes {
        let (cx, cy, bw, bh) = (lay.x[*k], lay.y[*k], lnodes[*k].w, lnodes[*k].h);
        svg.push_str(&format!(
            r##"<rect x="{}" y="{}" width="{}" height="{}" rx="4" class="d-b2" stroke-dasharray="4,3"/>"##,
            n(cx - bw / 2.0), n(cy - bh / 2.0), n(bw), n(bh)
        ));
        svg.push_str(&text_lines(cx, cy, &boxes[*k].lines, 12.0, r##"text-anchor="middle" class="d-t""##));
    }
    svg.push_str(&label_svg);
    svg.push_str("</g></svg>");
    svg
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn start_end_are_not_boxes() {
        let m = parse(&["[*] --> Still", "Still --> [*]"]);
        let kinds: Vec<Kind> = m.states.iter().map(|s| s.kind).collect();
        assert!(kinds.contains(&Kind::Start) && kinds.contains(&Kind::End));
        let svg = render(&m);
        assert!(!svg.contains("[*]"));
    }

    #[test]
    fn alias_and_description() {
        let m = parse(&["state \"Long Name\" as LN", "Still --> LN", "Moving : the moving state"]);
        assert_eq!(m.states[m.index["LN"]].title, "Long Name");
        assert_eq!(m.states[m.index["Moving"]].desc, vec!["the moving state"]);
    }

    #[test]
    fn alias_names_a_composite_state_in_either_order() {
        let before = parse(&["state \"Prüfung\" as P", "state P {", "[*] --> A", "}"]);
        assert_eq!(before.composites[before.comp_index["P"]].label, "Prüfung");
        let after = parse(&["state P {", "[*] --> A", "}", "state \"Prüfung\" as P"]);
        assert_eq!(after.composites[after.comp_index["P"]].label, "Prüfung");
    }

    #[test]
    fn composite_transitions_are_drawn() {
        let svg = render_state(&["[*] --> First", "state First {", "[*] --> second", "second --> [*]", "}", "First --> Done"]);
        // 4 transitions, each with an arrow head polygon
        assert!(svg.matches("<polygon").count() >= 4, "{svg}");
        assert!(svg.contains(">First<"));
    }

    #[test]
    fn multiline_note() {
        let m = parse(&["A --> B", "note right of A", "line one", "line two", "end note"]);
        assert_eq!(m.notes[0].1, "line one\nline two");
    }
}

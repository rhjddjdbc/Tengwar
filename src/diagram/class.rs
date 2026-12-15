//! Class diagram renderer.

use std::collections::HashMap;

use super::common::{Outline, boundary_point, edge_label, edge_label_size, end_marker, err, esc, mermaid_style, n, path_through, pull_back, svg_start, text_width};
use super::layout::{layered, Dir, LEdge, LNode, Opts};

#[derive(Clone, Default, Debug)]
struct ClassDef {
    label: String,
    stereotype: Option<String>,
    attrs: Vec<String>,
    methods: Vec<String>,
    group: Option<usize>,
    classes: Vec<String>,
}

#[derive(Clone, Debug)]
struct Rel {
    from: String,
    to: String,
    left: &'static str,
    right: &'static str,
    dashed: bool,
    label: String,
    from_card: String,
    to_card: String,
}

#[derive(Default)]
struct Model {
    classes: Vec<(String, ClassDef)>,
    index: HashMap<String, usize>,
    rels: Vec<Rel>,
    notes: Vec<(Option<String>, String)>,
    namespaces: Vec<String>,
    class_defs: HashMap<String, String>,
    dir: Option<Dir>,
}

/// Mermaid generics: `List~T~` → `List<T>`, nested
/// `Map~K,List~V~~` → `Map<K,List<V>>`. A tilde between two word
/// characters opens a parameter list, any other tilde closes one.
fn display_name(raw: &str) -> String {
    let chars: Vec<char> = raw.chars().collect();
    let word = |c: Option<&char>| c.map_or(false, |c| c.is_alphanumeric() || *c == '_');
    let mut res = String::new();
    let mut open = 0usize;
    for (i, &c) in chars.iter().enumerate() {
        if c != '~' {
            res.push(c);
            continue;
        }
        let prev = if i > 0 { chars.get(i - 1) } else { None };
        if word(prev) && word(chars.get(i + 1)) {
            res.push('<');
            open += 1;
        } else if open > 0 {
            res.push('>');
            open -= 1;
        } else {
            res.push('~');
        }
    }
    res
}

fn is_name_char(c: char) -> bool {
    c.is_alphanumeric() || c == '_' || c == '~' || c == '-' || c == '.' || c == ','
}

impl Model {
    fn ensure(&mut self, raw: &str, group: Option<usize>) -> usize {
        let id: String = raw.split('~').next().unwrap_or(raw).trim().to_string();
        if let Some(&i) = self.index.get(&id) {
            if raw.contains('~') && !self.classes[i].1.label.contains('<') {
                self.classes[i].1.label = display_name(raw);
            }
            if group.is_some() && self.classes[i].1.group.is_none() {
                self.classes[i].1.group = group;
            }
            return i;
        }
        let def = ClassDef { label: display_name(raw.trim()), group, ..Default::default() };
        self.classes.push((id.clone(), def));
        self.index.insert(id, self.classes.len() - 1);
        self.classes.len() - 1
    }

    fn add_member(&mut self, i: usize, member: &str) {
        let m = member.trim();
        if m.is_empty() {
            return;
        }
        if m.starts_with("<<") && m.ends_with(">>") {
            self.classes[i].1.stereotype = Some(m.trim_matches(|c| c == '<' || c == '>').trim().to_string());
            return;
        }
        let m = display_member(m);
        if m.contains('(') {
            self.classes[i].1.methods.push(m);
        } else {
            self.classes[i].1.attrs.push(m);
        }
    }
}

/// Generic markers in members: `List~int~ ids` → `List<int> ids`.
fn display_member(m: &str) -> String {
    if m.contains('~') {
        display_name(m)
    } else {
        m.to_string()
    }
}

const LEFT_MARKS: &[(&str, &str)] = &[("<|", "triangle"), ("*", "diamond"), ("o", "odiamond"), ("<", "open")];
const RIGHT_MARKS: &[(&str, &str)] = &[("|>", "triangle"), ("*", "diamond"), ("o", "odiamond"), (">", "open")];

/// `A "1" <|-- "many" B : label`
fn parse_relation(line: &str) -> Option<Rel> {
    let (main, label) = match line.split_once(" : ").or_else(|| {
        // `A --> B:label` without spaces
        let idx = line.rfind(':')?;
        if line[..idx].contains("--") || line[..idx].contains("..") {
            Some((&line[..idx], &line[idx + 1..]))
        } else {
            None
        }
    }) {
        Some((a, b)) => (a, b.trim().to_string()),
        None => (line, String::new()),
    };
    // Locate the line body (`--` or `..`).
    let bytes = main.as_bytes();
    let mut body = None;
    for i in 0..bytes.len().saturating_sub(1) {
        if (bytes[i] == b'-' && bytes[i + 1] == b'-') || (bytes[i] == b'.' && bytes[i + 1] == b'.') {
            body = Some(i);
            break;
        }
    }
    let b = body?;
    let dashed = bytes[b] == b'.';
    let mut lhs = main[..b].trim_end();
    let mut rhs = main[b + 2..].trim_start();
    let mut left = "";
    for (tok, kind) in LEFT_MARKS {
        if let Some(stripped) = lhs.strip_suffix(tok) {
            // `o` must be separated from the name (`Foo o-- Bar`).
            if *tok == "o" && !stripped.ends_with(char::is_whitespace) && !stripped.ends_with('"') {
                continue;
            }
            lhs = stripped.trim_end();
            left = kind;
            break;
        }
    }
    let mut right = "";
    for (tok, kind) in RIGHT_MARKS {
        if let Some(stripped) = rhs.strip_prefix(tok) {
            if *tok == "o" && !stripped.starts_with(char::is_whitespace) && !stripped.starts_with('"') {
                continue;
            }
            rhs = stripped.trim_start();
            right = kind;
            break;
        }
    }
    let (from, from_card) = split_card_left(lhs);
    let (to, to_card) = split_card_right(rhs);
    let valid = |s: &str| !s.is_empty() && s.chars().all(is_name_char);
    if !valid(&from) || !valid(&to) {
        return None;
    }
    Some(Rel { from, to, left, right, dashed, label, from_card, to_card })
}

fn split_card_left(s: &str) -> (String, String) {
    let s = s.trim();
    if s.ends_with('"') {
        if let Some(start) = s[..s.len() - 1].rfind('"') {
            return (s[..start].trim().to_string(), s[start + 1..s.len() - 1].to_string());
        }
    }
    (s.to_string(), String::new())
}

fn split_card_right(s: &str) -> (String, String) {
    let s = s.trim();
    if let Some(rest) = s.strip_prefix('"') {
        if let Some(end) = rest.find('"') {
            return (rest[end + 1..].trim().to_string(), rest[..end].to_string());
        }
    }
    (s.to_string(), String::new())
}

fn parse(lines: &[&str]) -> Model {
    let mut m = Model::default();
    let mut current: Option<usize> = None;
    let mut ns_stack: Vec<usize> = Vec::new();
    for raw in lines {
        let line = raw.trim();
        if line.is_empty() {
            continue;
        }
        if let Some(c) = current {
            if line == "}" {
                current = None;
            } else {
                m.add_member(c, line);
            }
            continue;
        }
        if line == "}" {
            ns_stack.pop();
            continue;
        }
        let group = ns_stack.last().copied();
        if let Some(d) = line.strip_prefix("direction ") {
            m.dir = Some(Dir::parse(d));
            continue;
        }
        if let Some(rest) = line.strip_prefix("namespace ") {
            m.namespaces.push(rest.trim_end_matches('{').trim().to_string());
            ns_stack.push(m.namespaces.len() - 1);
            continue;
        }
        if let Some(rest) = line.strip_prefix("classDef ") {
            if let Some((name, style)) = rest.trim().split_once(char::is_whitespace) {
                m.class_defs.insert(name.to_string(), style.to_string());
            }
            continue;
        }
        if line.starts_with("cssClass ") || line.starts_with("click ") || line.starts_with("callback ") || line.starts_with("link ") || line.starts_with("style ") {
            continue;
        }
        if let Some(rest) = line.strip_prefix("note for ") {
            if let Some((target, text)) = rest.split_once(char::is_whitespace) {
                m.notes.push((Some(target.trim().to_string()), unescape_note(text)));
            }
            continue;
        }
        if let Some(rest) = line.strip_prefix("note ") {
            m.notes.push((None, unescape_note(rest)));
            continue;
        }
        if line.starts_with("<<") {
            if let Some(end) = line.find(">>") {
                let st = line[2..end].trim().to_string();
                let name = line[end + 2..].trim();
                if !name.is_empty() {
                    let i = m.ensure(name, group);
                    m.classes[i].1.stereotype = Some(st);
                }
            }
            continue;
        }
        if let Some(rest) = line.strip_prefix("class ") {
            let has_body = rest.trim_end().ends_with('{');
            let mut decl = rest.trim_end_matches('{').trim().to_string();
            let mut cls = None;
            if let Some((a, c)) = decl.split_once(":::") {
                cls = Some(c.trim().to_string());
                decl = a.trim().to_string();
            }
            let mut label = None;
            if let Some(b) = decl.find('[') {
                label = Some(decl[b + 1..].trim_end_matches(']').trim().trim_matches('"').to_string());
                decl = decl[..b].trim().to_string();
            }
            if decl.is_empty() || !decl.chars().all(is_name_char) {
                continue;
            }
            let i = m.ensure(&decl, group);
            if let Some(l) = label {
                m.classes[i].1.label = l;
            }
            if let Some(c) = cls {
                m.classes[i].1.classes.push(c);
            }
            if has_body {
                current = Some(i);
            }
            // `class A { +x }` on one line
            if let Some(body) = rest.split_once('{').map(|x| x.1) {
                if let Some(inner) = body.strip_suffix('}') {
                    for mem in inner.split(';') {
                        m.add_member(i, mem);
                    }
                    current = None;
                }
            }
            continue;
        }
        if let Some(rel) = parse_relation(line) {
            m.ensure(&rel.from, group);
            m.ensure(&rel.to, group);
            let from = rel.from.split('~').next().unwrap_or("").to_string();
            let to = rel.to.split('~').next().unwrap_or("").to_string();
            m.rels.push(Rel { from, to, ..rel });
            continue;
        }
        // `Animal : +int age`
        if let Some((name, member)) = line.split_once(':') {
            let name = name.trim();
            if !name.is_empty() && name.chars().all(is_name_char) {
                let i = m.ensure(name, group);
                m.add_member(i, member);
            }
        }
    }
    m
}

fn unescape_note(s: &str) -> String {
    s.trim().trim_matches('"').replace("\\n", "\n")
}

const LINE: &str = "var(--d-accent, #5f7de0)";
const BG: &str = "var(--d-bg, #ffffff)";

pub(crate) fn render_class(lines: &[&str]) -> String {
    let m = parse(lines);
    if m.classes.is_empty() {
        return err("No classes found.");
    }
    render(&m)
}

fn render(m: &Model) -> String {
    let header_font = 14.0;
    let member_font = 12.0;
    let attr_h = 18.0;
    let sizes: Vec<(f64, f64, f64)> = m
        .classes
        .iter()
        .map(|(_, c)| {
            let mut w = text_width(&c.label, header_font) + 30.0;
            if let Some(s) = &c.stereotype {
                w = w.max(text_width(s, 11.0) + 40.0);
            }
            for a in c.attrs.iter().chain(&c.methods) {
                w = w.max(super::common::mono_width(a, member_font) + 28.0);
            }
            let header_h = if c.stereotype.is_some() { 46.0 } else { 34.0 };
            let mut h = header_h;
            h += (c.attrs.len() as f64 * attr_h + 12.0).max(14.0);
            h += (c.methods.len() as f64 * attr_h + 12.0).max(14.0);
            (w.max(130.0), h, header_h)
        })
        .collect();
    let mut lnodes: Vec<LNode> =
        m.classes.iter().zip(&sizes).map(|((_, c), s)| LNode { w: s.0, h: s.1, group: c.group, pin: None }).collect();
    // Notes become pinned nodes beside their class.
    let mut note_nodes: Vec<(usize, Vec<String>, Option<usize>)> = Vec::new();
    for (target, text) in &m.notes {
        let lines: Vec<String> = text.split('\n').map(|s| s.to_string()).collect();
        let w = lines.iter().map(|l| text_width(l, 12.0)).fold(0.0_f64, f64::max) + 24.0;
        let h = lines.len() as f64 * 15.0 + 16.0;
        let anchor = target.as_ref().and_then(|t| m.index.get(t).copied());
        let k = lnodes.len();
        lnodes.push(LNode { w, h, group: None, pin: anchor.map(|a| (a, 1)) });
        note_nodes.push((k, lines, anchor));
    }
    // Hierarchical relations put the marked side on top.
    let mut ledges = Vec::new();
    for r in &m.rels {
        let (a, b) = (m.index[&r.from], m.index[&r.to]);
        let hier = |k: &str| matches!(k, "triangle" | "diamond" | "odiamond");
        let lbl = edge_label_size(&r.label, 11.0);
        if hier(r.right) && !hier(r.left) {
            ledges.push(LEdge::labelled(b, a, lbl));
        } else {
            ledges.push(LEdge::labelled(a, b, lbl));
        }
    }
    let mut opts = Opts::new(m.dir.unwrap_or(Dir::TB));
    opts.node_sep = 50.0;
    opts.rank_sep = 70.0;
    if !m.namespaces.is_empty() {
        opts.group_pad = 26.0;
        opts.group_parent = vec![None; m.namespaces.len()];
        opts.frame_pad = 14.0;
        opts.frame_title = 22.0;
    }
    let lay = layered(&lnodes, &ledges, &opts);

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
    // Namespace frames.
    let mut frames: Vec<Option<(f64, f64, f64, f64)>> = vec![None; m.namespaces.len()];
    for (g, frame) in frames.iter_mut().enumerate() {
        let mut b = (f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY);
        for (k, (_, c)) in m.classes.iter().enumerate() {
            if c.group == Some(g) {
                b.0 = b.0.min(lay.x[k] - sizes[k].0 / 2.0);
                b.1 = b.1.min(lay.y[k] - sizes[k].1 / 2.0);
                b.2 = b.2.max(lay.x[k] + sizes[k].0 / 2.0);
                b.3 = b.3.max(lay.y[k] + sizes[k].1 / 2.0);
            }
        }
        if b.0.is_finite() {
            *frame = Some((b.0 - 14.0, b.1 - 36.0, b.2 + 14.0, b.3 + 14.0));
        }
    }
    for f in frames.iter().flatten() {
        grow(f.0, f.1);
        grow(f.2, f.3);
    }

    let mut edges_svg = String::new();
    let mut labels_svg = String::new();
    for (ri, r) in m.rels.iter().enumerate() {
        let (a, b) = (m.index[&r.from], m.index[&r.to]);
        let mut pts = lay.edges[ri].clone();
        if pts.len() < 2 {
            continue;
        }
        // Layout edges may run b → a; normalise to from → to.
        let d0 = (pts[0].0 - lay.x[a]).abs() + (pts[0].1 - lay.y[a]).abs();
        let d1 = (pts[pts.len() - 1].0 - lay.x[a]).abs() + (pts[pts.len() - 1].1 - lay.y[a]).abs();
        if d1 < d0 {
            pts.reverse();
        }
        let k = pts.len();
        if a != b {
            pts[0] = boundary_point(Outline::Rect, lay.x[a], lay.y[a], sizes[a].0 / 2.0, sizes[a].1 / 2.0, pts[1].0, pts[1].1);
            pts[k - 1] = boundary_point(Outline::Rect, lay.x[b], lay.y[b], sizes[b].0 / 2.0, sizes[b].1 / 2.0, pts[k - 2].0, pts[k - 2].1);
        }
        let (ms, si) = end_marker(pts[0], pts[1], r.left, 13.0, BG, LINE);
        let (me, ei) = end_marker(pts[k - 1], pts[k - 2], r.right, 13.0, BG, LINE);
        let mut lp = pts.clone();
        lp[0] = pull_back(pts[0], pts[1], si);
        lp[k - 1] = pull_back(pts[k - 1], pts[k - 2], ei);
        let dash = if r.dashed { " d-dash" } else { "" };
        edges_svg.push_str(&format!(r##"<path d="{}" class="d-l{dash}"/>"##, path_through(&lp, true)));
        edges_svg.push_str(&ms);
        edges_svg.push_str(&me);
        for p in &pts {
            grow(p.0, p.1);
        }
        if !r.label.is_empty() {
            let (mx, my) = super::common::polyline_mid(&pts);
            labels_svg.push_str(&edge_label(mx, my, &r.label, 11.0));
        }
        let card = |at: (f64, f64), toward: (f64, f64), text: &str| -> String {
            if text.is_empty() {
                return String::new();
            }
            let (dx, dy) = (toward.0 - at.0, toward.1 - at.1);
            let len = (dx * dx + dy * dy).sqrt().max(1e-6);
            let (ux, uy) = (dx / len, dy / len);
            let (x, y) = (at.0 + ux * 22.0 - uy * 12.0, at.1 + uy * 22.0 + ux * 12.0);
            format!(
                r##"<text x="{}" y="{}" text-anchor="middle" font-size="11" class="d-tm d-mono">{}</text>"##,
                n(x), n(y + 4.0), esc(text)
            )
        };
        labels_svg.push_str(&card(pts[0], pts[1], &r.from_card));
        labels_svg.push_str(&card(pts[k - 1], pts[k - 2], &r.to_card));
    }

    let pad = 20.0;
    let (ox, oy) = (pad - ext.0, pad - ext.1);
    let w = ext.2 - ext.0 + pad * 2.0;
    let h = ext.3 - ext.1 + pad * 2.0;
    let mut svg = svg_start(w, h);
    svg.push_str(&format!(r##"<g transform="translate({},{})">"##, n(ox), n(oy)));
    for (g, f) in frames.iter().enumerate() {
        if let Some(f) = f {
            svg.push_str(&format!(
                r##"<rect x="{}" y="{}" width="{}" height="{}" rx="10" class="d-b4" style="fill-opacity:0.45"/>"##,
                n(f.0), n(f.1), n(f.2 - f.0), n(f.3 - f.1)
            ));
            svg.push_str(&format!(
                r##"<text x="{}" y="{}" font-size="12" font-weight="600" class="d-tm">{}</text>"##,
                n(f.0 + 12.0), n(f.1 + 17.0), esc(&m.namespaces[g])
            ));
        }
    }
    svg.push_str(&edges_svg);
    for (k, (_, c)) in m.classes.iter().enumerate() {
        let (bw, bh, header_h) = sizes[k];
        let (x, y) = (lay.x[k] - bw / 2.0, lay.y[k] - bh / 2.0);
        let mut css = String::new();
        let mut tcss = String::new();
        for cl in &c.classes {
            if let Some(d) = m.class_defs.get(cl) {
                let (a, b) = mermaid_style(d);
                css.push_str(&a);
                tcss.push_str(&b);
            }
        }
        let abstract_ = c.stereotype.as_deref().map_or(false, |s| s.eq_ignore_ascii_case("abstract"));
        let cls = if abstract_ { "d-b2" } else { "d-b" };
        let st = if css.is_empty() { String::new() } else { format!(r#" style="{}""#, esc(&css)) };
        svg.push_str(&format!(
            r##"<rect x="{}" y="{}" width="{}" height="{}" rx="6" class="{cls}"{st}/>"##,
            n(x), n(y), n(bw), n(bh)
        ));
        let tst = if tcss.is_empty() { String::new() } else { format!(r#" style="{}""#, esc(&tcss)) };
        let mut ty = y + 22.0;
        if let Some(s) = &c.stereotype {
            svg.push_str(&format!(
                r##"<text x="{}" y="{}" text-anchor="middle" font-size="11" font-style="italic" class="d-tm">«{}»</text>"##,
                n(x + bw / 2.0), n(y + 17.0), esc(s)
            ));
            ty = y + 36.0;
        }
        let italic = if abstract_ { r#" font-style="italic""# } else { "" };
        svg.push_str(&format!(
            r##"<text x="{}" y="{}" text-anchor="middle" font-size="{}" font-weight="600"{italic} class="d-t"{tst}>{}</text>"##,
            n(x + bw / 2.0), n(ty), n(header_font), esc(&c.label)
        ));
        let mut cy = y + header_h;
        svg.push_str(&format!(r##"<line x1="{}" y1="{}" x2="{}" y2="{}" class="d-lm"/>"##, n(x), n(cy), n(x + bw), n(cy)));
        cy += 6.0;
        for a in &c.attrs {
            svg.push_str(&member_text(x + 12.0, cy + 13.0, a, member_font));
            cy += attr_h;
        }
        cy += if c.attrs.is_empty() { 8.0 } else { 6.0 };
        svg.push_str(&format!(r##"<line x1="{}" y1="{}" x2="{}" y2="{}" class="d-lm"/>"##, n(x), n(cy), n(x + bw), n(cy)));
        cy += 6.0;
        for mth in &c.methods {
            svg.push_str(&member_text(x + 12.0, cy + 13.0, mth, member_font));
            cy += attr_h;
        }
    }
    for (k, lines, anchor) in &note_nodes {
        let (cx, cy, bw, bh) = (lay.x[*k], lay.y[*k], lnodes[*k].w, lnodes[*k].h);
        svg.push_str(&format!(
            r##"<rect x="{}" y="{}" width="{}" height="{}" rx="4" class="d-b2" stroke-dasharray="4,3"/>"##,
            n(cx - bw / 2.0), n(cy - bh / 2.0), n(bw), n(bh)
        ));
        svg.push_str(&super::common::text_lines(cx, cy, lines, 12.0, r##"text-anchor="middle" class="d-t""##));
        if let Some(a) = anchor {
            let pa = boundary_point(Outline::Rect, cx, cy, bw / 2.0, bh / 2.0, lay.x[*a], lay.y[*a]);
            let pb = boundary_point(Outline::Rect, lay.x[*a], lay.y[*a], sizes[*a].0 / 2.0, sizes[*a].1 / 2.0, cx, cy);
            svg.push_str(&format!(
                r##"<line x1="{}" y1="{}" x2="{}" y2="{}" class="d-lm d-dash-sm"/>"##,
                n(pa.0), n(pa.1), n(pb.0), n(pb.1)
            ));
        }
    }
    svg.push_str(&labels_svg);
    svg.push_str("</g></svg>");
    svg
}

/// A member line; `$` suffix = static (underlined), `*` = abstract (italic).
fn member_text(x: f64, y: f64, raw: &str, size: f64) -> String {
    let mut s = raw.trim().to_string();
    let mut deco = String::new();
    if s.ends_with('$') {
        s.pop();
        deco.push_str(r#" text-decoration="underline""#);
    } else if s.ends_with('*') {
        s.pop();
        deco.push_str(r#" font-style="italic""#);
    }
    format!(
        r##"<text x="{}" y="{}" font-size="{}" class="d-t d-mono"{deco}>{}</text>"##,
        n(x), n(y), n(size), esc(&s)
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn relations_create_classes() {
        let m = parse(&["Animal <|-- Duck", "Animal <|-- Fish", "Animal : +int age", "Animal : +isMammal()"]);
        assert_eq!(m.classes.len(), 3);
        let a = &m.classes[m.index["Animal"]].1;
        assert_eq!(a.attrs, vec!["+int age"]);
        assert_eq!(a.methods, vec!["+isMammal()"]);
        assert_eq!(m.rels[0].left, "triangle");
        assert_eq!(m.rels[0].right, "");
    }

    #[test]
    fn generics() {
        let m = parse(&["class List~T~ {", "+List~int~ items", "}", "List~T~ <|-- Stack"]);
        assert_eq!(m.classes[m.index["List"]].1.label, "List<T>");
        assert_eq!(m.classes[m.index["List"]].1.attrs, vec!["+List<int> items"]);
        assert_eq!(m.classes.len(), 2);
    }

    #[test]
    fn all_operators() {
        for (src, l, r, dashed) in [
            ("A <|-- B", "triangle", "", false),
            ("A --|> B", "", "triangle", false),
            ("A *-- B", "diamond", "", false),
            ("A o-- B", "odiamond", "", false),
            ("A --> B", "", "open", false),
            ("A ..> B", "", "open", true),
            ("A ..|> B", "", "triangle", true),
            ("A -- B", "", "", false),
            ("A .. B", "", "", true),
        ] {
            let r_ = parse_relation(src).unwrap_or_else(|| panic!("{src}"));
            assert_eq!((r_.left, r_.right, r_.dashed), (l, r, dashed), "{src}");
            assert_eq!((r_.from.as_str(), r_.to.as_str()), ("A", "B"), "{src}");
        }
    }

    #[test]
    fn cardinality_and_label() {
        let r = parse_relation("Customer \"1\" --> \"*\" Ticket : buys").unwrap();
        assert_eq!((r.from_card.as_str(), r.to_card.as_str(), r.label.as_str()), ("1", "*", "buys"));
    }

    #[test]
    fn inheritance_marker_points_at_parent() {
        let svg = render_class(&["Animal <|-- Duck"]);
        assert!(svg.contains("<polygon"), "a hollow triangle is drawn");
    }
}

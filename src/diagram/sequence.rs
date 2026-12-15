//! Sequence diagram renderer.

use std::collections::HashMap;

use super::common::{end_marker, err, esc, n, split_br, svg_start, text_lines, text_width};

#[derive(Clone, Debug)]
enum SeqItem {
    Msg { from: String, to: String, text: String, dashed: bool, head: &'static str, activate: bool, deactivate: bool },
    Note { over: Vec<String>, text: String, position: String },
    Activate { who: String, on: bool },
    Block { kind: String, label: String, sub: Vec<SeqItem>, branches: Vec<(String, Vec<SeqItem>)> },
}

#[derive(Default)]
struct Parsed {
    participants: Vec<String>,
    labels: HashMap<String, String>,
    actors: Vec<String>,
    title: String,
    autonumber: Option<(i64, i64)>,
    items: Vec<SeqItem>,
}

const BLOCKS: &[&str] = &["loop", "alt", "opt", "par", "critical", "break", "rect"];
const BRANCHES: &[&str] = &["else", "and", "option"];

fn keyword(line: &str) -> (&str, &str) {
    let mut it = line.splitn(2, char::is_whitespace);
    let kw = it.next().unwrap_or("");
    (kw, it.next().unwrap_or("").trim())
}

fn add_participant(p: &mut Parsed, id: &str) {
    if !id.is_empty() && !p.participants.iter().any(|x| x == id) {
        p.participants.push(id.to_string());
    }
}

/// Parses statements until a matching `end` (or the end of input).
fn parse_items(lines: &[&str], idx: &mut usize, p: &mut Parsed, nested: bool) -> (Vec<SeqItem>, Vec<(String, Vec<SeqItem>)>) {
    let mut items: Vec<SeqItem> = Vec::new();
    let mut branches: Vec<(String, Vec<SeqItem>)> = Vec::new();
    while *idx < lines.len() {
        let line = lines[*idx].trim();
        *idx += 1;
        if line.is_empty() {
            continue;
        }
        let (kw, rest) = keyword(line);
        let kw_l = kw.to_lowercase();
        if kw_l == "end" {
            if nested {
                break;
            }
            continue; // stray `end` (e.g. after `box`)
        }
        if nested && BRANCHES.contains(&kw_l.as_str()) {
            branches.push((rest.to_string(), Vec::new()));
            continue;
        }
        let target: &mut Vec<SeqItem> = match branches.last_mut() {
            Some((_, b)) => b,
            None => &mut items,
        };
        if BLOCKS.contains(&kw_l.as_str()) {
            let (sub, br) = parse_items(lines, idx, p, true);
            target.push(SeqItem::Block { kind: kw_l, label: rest.to_string(), sub, branches: br });
            continue;
        }
        match kw_l.as_str() {
            "title" => {
                p.title = rest.trim_start_matches(':').trim().to_string();
                continue;
            }
            "autonumber" => {
                let nums: Vec<i64> = rest.split_whitespace().filter_map(|s| s.parse().ok()).collect();
                if rest.trim() == "off" {
                    p.autonumber = None;
                } else {
                    p.autonumber = Some((*nums.first().unwrap_or(&1), *nums.get(1).unwrap_or(&1)));
                }
                continue;
            }
            "box" | "links" | "link" | "destroy" => continue,
            "activate" | "deactivate" => {
                let who = rest.trim().to_string();
                add_participant(p, &who);
                target.push(SeqItem::Activate { who, on: kw_l == "activate" });
                continue;
            }
            "note" => {
                if let Some(n) = parse_note(rest) {
                    target.push(n);
                }
                continue;
            }
            _ => {}
        }
        let decl = if kw_l == "create" { rest } else { line };
        let (dkw, drest) = keyword(decl);
        let dkw_l = dkw.to_lowercase();
        if dkw_l == "participant" || dkw_l == "actor" {
            let (id, label) = match drest.split_once(" as ") {
                Some((id, alias)) => (id.trim().trim_matches('"').to_string(), alias.trim().to_string()),
                None => (drest.trim().trim_matches('"').to_string(), drest.trim().trim_matches('"').to_string()),
            };
            add_participant(p, &id);
            p.labels.insert(id.clone(), label);
            if dkw_l == "actor" && !p.actors.contains(&id) {
                p.actors.push(id);
            }
            continue;
        }
        if let Some(m) = parse_message(line) {
            if let SeqItem::Msg { from, to, .. } = &m {
                add_participant(p, from);
                add_participant(p, to);
            }
            target.push(m);
        }
    }
    (items, branches)
}

fn parse_note(rest: &str) -> Option<SeqItem> {
    let (head, text) = rest.split_once(':')?;
    let head = head.trim();
    let lower = head.to_lowercase();
    let text = text.trim().to_string();
    let people = |s: &str| s.split(',').map(|x| x.trim().to_string()).filter(|x| !x.is_empty()).collect::<Vec<_>>();
    if let Some(r) = lower.strip_prefix("over ") {
        let _ = r;
        return Some(SeqItem::Note { over: people(&head[5..]), text, position: "over".into() });
    }
    if lower.starts_with("left of ") {
        return Some(SeqItem::Note { over: people(&head[8..]), text, position: "left".into() });
    }
    if lower.starts_with("right of ") {
        return Some(SeqItem::Note { over: people(&head[9..]), text, position: "right".into() });
    }
    None
}

/// Arrow tokens, longest first. (token, dashed, head)
const ARROWS: &[(&str, bool, &str)] = &[
    ("<<-->>", true, "both"),
    ("<<->>", false, "both"),
    ("-->>", true, "arrow"),
    ("->>", false, "arrow"),
    ("--x", true, "cross"),
    ("-x", false, "cross"),
    ("--)", true, "open"),
    ("-)", false, "open"),
    ("-->", true, "open"),
    ("->", false, "open"),
];

fn parse_message(line: &str) -> Option<SeqItem> {
    // The first arrow in the line wins, longest token at that position.
    let mut best: Option<(usize, &str, bool, &str)> = None;
    for (tok, dashed, head) in ARROWS {
        if let Some(p) = line.find(tok) {
            let better = match best {
                None => true,
                Some((bp, bt, _, _)) => p < bp || (p == bp && tok.len() > bt.len()),
            };
            if better {
                best = Some((p, tok, *dashed, head));
            }
        }
    }
    let (pos, tok, dashed, head) = best?;
    let from = line[..pos].trim();
    let mut after = &line[pos + tok.len()..];
    let mut activate = false;
    let mut deactivate = false;
    if let Some(a) = after.strip_prefix('+') {
        activate = true;
        after = a;
    } else if let Some(a) = after.strip_prefix('-') {
        deactivate = true;
        after = a;
    }
    let (to, text) = match after.split_once(':') {
        Some((t, x)) => (t.trim(), x.trim()),
        None => (after.trim(), ""),
    };
    if from.is_empty() || to.is_empty() {
        return None;
    }
    Some(SeqItem::Msg {
        from: from.to_string(),
        to: to.to_string(),
        text: text.to_string(),
        dashed,
        head,
        activate,
        deactivate,
    })
}

pub(crate) fn render_sequence(lines: &[&str]) -> String {
    let mut p = Parsed::default();
    let mut idx = 0;
    let (items, _) = parse_items(lines, &mut idx, &mut p, false);
    p.items = items;
    if p.participants.is_empty() {
        return err("No participants found.");
    }
    render(&p)
}

/* ═══════════════════════════════════════════════════════════════
   RENDERING
   ═══════════════════════════════════════════════════════════════ */

const MSG_FONT: f64 = 13.0;
const LINE: &str = "var(--d-accent, #5f7de0)";
const BG: &str = "var(--d-bg, #ffffff)";

struct Ctx<'a> {
    x_of: &'a HashMap<String, f64>,
    svg: String,
    y: f64,
    number: Option<(i64, i64)>,
    active: HashMap<String, Vec<f64>>,
    bars: Vec<(String, f64, f64, usize)>,
    frames: Vec<String>,
    left: f64,
    right: f64,
    /// Frame edges (left/right) shared by every block.
    fl: f64,
    fr: f64,
}

fn label_lines(s: &str) -> Vec<String> {
    split_br(s)
}

fn note_size(text: &str) -> (f64, f64) {
    let lines = label_lines(text);
    let w = lines.iter().map(|l| text_width(l, 12.0)).fold(0.0_f64, f64::max) + 24.0;
    (w.max(80.0), lines.len() as f64 * 15.0 + 16.0)
}

fn depth(ctx: &Ctx, who: &str) -> usize {
    ctx.active.get(who).map_or(0, |v| v.len())
}

fn render_items(ctx: &mut Ctx, items: &[SeqItem]) {
    for item in items {
        match item {
            SeqItem::Msg { from, to, text, dashed, head, activate, deactivate } => {
                let mut label = text.clone();
                if let Some((num, step)) = ctx.number {
                    label = if label.is_empty() { format!("{num}") } else { format!("{num}. {label}") };
                    ctx.number = Some((num + step, step));
                }
                let lines = label_lines(&label);
                let text_h = if label.is_empty() { 0.0 } else { lines.len() as f64 * MSG_FONT * 1.25 };
                let y = ctx.y + text_h + 14.0;
                let x1 = ctx.x_of.get(from.as_str()).copied().unwrap_or(0.0);
                let x2 = ctx.x_of.get(to.as_str()).copied().unwrap_or(0.0);
                let dash = if *dashed { " d-dash" } else { "" };
                if from == to {
                    // Self message: a small loop to the right.
                    let off = depth(ctx, from) as f64 * 5.0;
                    let xs = x1 + off;
                    let d = format!(
                        "M{},{} L{},{} L{},{} L{},{}",
                        n(xs), n(y), n(xs + 40.0), n(y), n(xs + 40.0), n(y + 22.0), n(xs + 6.0), n(y + 22.0)
                    );
                    ctx.svg.push_str(&format!(r##"<path d="{d}" class="d-l{dash}"/>"##));
                    let (m, _) = end_marker((xs, y + 22.0), (xs + 40.0, y + 22.0), head_kind(head), 9.0, BG, LINE);
                    ctx.svg.push_str(&m);
                    if !label.is_empty() {
                        ctx.svg.push_str(&text_lines(
                            xs + 48.0,
                            ctx.y + text_h / 2.0 + 10.0,
                            &lines,
                            MSG_FONT,
                            r##"text-anchor="start" class="d-t""##,
                        ));
                    }
                    ctx.y = y + 34.0;
                } else {
                    let dir = if x2 >= x1 { 1.0 } else { -1.0 };
                    let sx = x1 + dir * depth(ctx, from) as f64 * 5.0;
                    let ex = x2 - dir * (depth(ctx, to) as f64 * 5.0 + if *activate { 5.0 } else { 0.0 });
                    let (m, inset) = end_marker((ex, y), (sx, y), head_kind(head), 10.0, BG, LINE);
                    let (m2, inset2) = if *head == "both" {
                        end_marker((sx, y), (ex, y), "arrow", 10.0, BG, LINE)
                    } else {
                        (String::new(), 0.0)
                    };
                    ctx.svg.push_str(&format!(
                        r##"<line x1="{}" y1="{}" x2="{}" y2="{}" class="d-l{dash}"/>"##,
                        n(sx + dir * inset2), n(y), n(ex - dir * inset), n(y)
                    ));
                    ctx.svg.push_str(&m);
                    ctx.svg.push_str(&m2);
                    if !label.is_empty() {
                        ctx.svg.push_str(&text_lines(
                            (x1 + x2) / 2.0,
                            ctx.y + text_h / 2.0 + 6.0,
                            &lines,
                            MSG_FONT,
                            r##"text-anchor="middle" class="d-t""##,
                        ));
                    }
                    ctx.y = y + 16.0;
                }
                if *activate {
                    ctx.active.entry(to.clone()).or_default().push(y);
                }
                if *deactivate {
                    close_activation(ctx, from, y);
                }
            }
            SeqItem::Activate { who, on } => {
                if *on {
                    let y = ctx.y;
                    ctx.active.entry(who.clone()).or_default().push(y);
                } else {
                    let y = ctx.y;
                    close_activation(ctx, who, y);
                }
            }
            SeqItem::Note { over, text, position } => {
                let (nw, nh) = note_size(text);
                let xs: Vec<f64> = over.iter().filter_map(|p| ctx.x_of.get(p.as_str()).copied()).collect();
                if xs.is_empty() {
                    continue;
                }
                let lo = xs.iter().copied().fold(f64::INFINITY, f64::min);
                let hi = xs.iter().copied().fold(f64::NEG_INFINITY, f64::max);
                let (x, w) = match position.as_str() {
                    "left" => (lo - 14.0 - nw, nw),
                    "right" => (lo + 14.0, nw),
                    _ => {
                        let w = (hi - lo + 60.0).max(nw);
                        ((lo + hi) / 2.0 - w / 2.0, w)
                    }
                };
                let y = ctx.y + 8.0;
                ctx.left = ctx.left.min(x - 10.0);
                ctx.right = ctx.right.max(x + w + 10.0);
                ctx.svg.push_str(&format!(
                    r##"<rect x="{}" y="{}" width="{}" height="{}" rx="4" class="d-b2"/>"##,
                    n(x), n(y), n(w), n(nh)
                ));
                ctx.svg.push_str(&text_lines(
                    x + w / 2.0,
                    y + nh / 2.0,
                    &label_lines(text),
                    12.0,
                    r##"text-anchor="middle" class="d-t""##,
                ));
                ctx.y = y + nh + 10.0;
            }
            SeqItem::Block { kind, label, sub, branches } => {
                let (fl, fr) = (ctx.fl, ctx.fr);
                let start_y = ctx.y + 4.0;
                ctx.y += 34.0;
                let frame_idx = ctx.frames.len();
                ctx.frames.push(String::new());
                render_items(ctx, sub);
                let mut dividers = String::new();
                for (blabel, bitems) in branches {
                    let div_y = ctx.y + 4.0;
                    dividers.push_str(&format!(
                        r##"<line x1="{}" y1="{}" x2="{}" y2="{}" class="d-lm d-dash-sm"/>"##,
                        n(fl), n(div_y), n(fr), n(div_y)
                    ));
                    if !blabel.is_empty() {
                        dividers.push_str(&format!(
                            r##"<text x="{}" y="{}" font-size="11" class="d-tm d-bold">[{}]</text>"##,
                            n(fl + 10.0), n(div_y + 15.0), esc(blabel)
                        ));
                    }
                    ctx.y = div_y + 26.0;
                    render_items(ctx, bitems);
                }
                let end_y = ctx.y + 6.0;
                let tag_w = text_width(kind, 11.0) + 18.0;
                let mut f = String::new();
                if kind == "rect" {
                    let c = super::common::css_safe(label);
                    let c = if c.is_empty() { "var(--d-box4, #f3eaff)".to_string() } else { c };
                    f.push_str(&format!(
                        r##"<rect x="{}" y="{}" width="{}" height="{}" rx="4" style="fill:{c};fill-opacity:0.35;stroke:none"/>"##,
                        n(fl), n(start_y), n(fr - fl), n(end_y - start_y)
                    ));
                } else {
                    f.push_str(&format!(
                        r##"<rect x="{}" y="{}" width="{}" height="{}" rx="4" fill="none" style="stroke:var(--d-muted, #6e7a89);stroke-opacity:0.6;stroke-dasharray:6,4"/>"##,
                        n(fl), n(start_y), n(fr - fl), n(end_y - start_y)
                    ));
                    f.push_str(&format!(
                        r##"<path d="M{x},{y0} h{tw} v12 l-8,8 H{x} Z" class="d-b"/>"##,
                        x = n(fl), y0 = n(start_y), tw = n(tag_w)
                    ));
                    f.push_str(&format!(
                        r##"<text x="{}" y="{}" font-size="11" class="d-ta d-bold" text-anchor="middle">{}</text>"##,
                        n(fl + tag_w / 2.0 - 2.0), n(start_y + 14.0), esc(kind)
                    ));
                    if !label.is_empty() {
                        f.push_str(&format!(
                            r##"<text x="{}" y="{}" font-size="11" class="d-tm d-bold">[{}]</text>"##,
                            n(fl + tag_w + 8.0), n(start_y + 14.0), esc(label)
                        ));
                    }
                }
                f.push_str(&dividers);
                ctx.frames[frame_idx] = f;
                ctx.y = end_y + 10.0;
            }
        }
    }
}

fn close_activation(ctx: &mut Ctx, who: &str, y: f64) {
    if let Some(stack) = ctx.active.get_mut(who) {
        if let Some(start) = stack.pop() {
            let level = stack.len();
            ctx.bars.push((who.to_string(), start, y, level));
        }
    }
}

fn head_kind(h: &str) -> &'static str {
    match h {
        "arrow" | "both" => "arrow",
        "cross" => "cross",
        _ => "open",
    }
}

fn render(p: &Parsed) -> String {
    // Participant widths and centre spacing.
    let label_of = |id: &str| p.labels.get(id).cloned().unwrap_or_else(|| id.to_string());
    let box_w: Vec<f64> = p
        .participants
        .iter()
        .map(|id| {
            let lines = label_lines(&label_of(id));
            (lines.iter().map(|l| text_width(l, 13.0)).fold(0.0_f64, f64::max) + 30.0).max(110.0)
        })
        .collect();
    let pos: HashMap<&str, usize> = p.participants.iter().enumerate().map(|(i, s)| (s.as_str(), i)).collect();
    let k = p.participants.len();
    let mut gaps: Vec<f64> = (0..k.saturating_sub(1)).map(|i| (box_w[i] + box_w[i + 1]) / 2.0 + 30.0).collect();
    fn walk(items: &[SeqItem], f: &mut dyn FnMut(&SeqItem)) {
        for it in items {
            f(it);
            if let SeqItem::Block { sub, branches, .. } = it {
                walk(sub, f);
                for (_, b) in branches {
                    walk(b, f);
                }
            }
        }
    }
    let mut need: Vec<(usize, usize, f64)> = Vec::new();
    walk(&p.items, &mut |it| match it {
        SeqItem::Msg { from, to, text, .. } => {
            let (Some(&a), Some(&b)) = (pos.get(from.as_str()), pos.get(to.as_str())) else { return };
            let w = label_lines(text).iter().map(|l| text_width(l, MSG_FONT)).fold(0.0_f64, f64::max) + 48.0;
            if a != b {
                need.push((a.min(b), a.max(b), w));
            } else if a + 1 < k {
                need.push((a, a + 1, w + 40.0));
            }
        }
        SeqItem::Note { over, text, position } if position == "over" && over.len() == 1 => {
            let _ = (over, text);
        }
        _ => {}
    });
    for _ in 0..3 {
        for &(a, b, w) in &need {
            let span: f64 = gaps[a..b].iter().sum();
            if span < w {
                let add = (w - span) / (b - a) as f64;
                for g in &mut gaps[a..b] {
                    *g += add;
                }
            }
        }
    }
    let mut x_of: HashMap<String, f64> = HashMap::new();
    let mut x = 20.0 + box_w[0] / 2.0;
    for (i, id) in p.participants.iter().enumerate() {
        if i > 0 {
            x += gaps[i - 1];
        }
        x_of.insert(id.clone(), x);
    }
    let left0 = 20.0;
    let right0 = x + box_w[k - 1] / 2.0 + 20.0;
    let min_x = x_of.values().copied().fold(f64::INFINITY, f64::min);
    let max_x = x_of.values().copied().fold(f64::NEG_INFINITY, f64::max);
    let (fl, fr) = (min_x - 46.0, max_x + 46.0);

    let title_h = if p.title.is_empty() { 0.0 } else { 34.0 };
    let top = 14.0 + title_h;
    let box_h = 40.0;
    let mut ctx = Ctx {
        x_of: &x_of,
        svg: String::new(),
        y: top + box_h + 16.0,
        number: p.autonumber,
        active: HashMap::new(),
        bars: Vec::new(),
        frames: Vec::new(),
        left: left0,
        right: right0,
        fl,
        fr,
    };
    render_items(&mut ctx, &p.items);
    // Close any activation that is still open.
    let open: Vec<(String, usize)> = ctx.active.iter().map(|(k, v)| (k.clone(), v.len())).collect();
    for (who, cnt) in open {
        for _ in 0..cnt {
            let y = ctx.y;
            close_activation(&mut ctx, &who, y);
        }
    }
    let body_end = ctx.y + 8.0;
    let bottom_box = body_end;
    let h = bottom_box + box_h + 16.0;

    let left = ctx.left.min(fl - 10.0);
    let right = ctx.right.max(fr + 10.0);
    let w = right - left;

    let mut svg = svg_start(w, h);
    svg.push_str(&format!(r##"<g transform="translate({},0)">"##, n(-left)));
    if !p.title.is_empty() {
        svg.push_str(&format!(
            r##"<text x="{}" y="28" text-anchor="middle" font-size="16" font-weight="600" class="d-t">{}</text>"##,
            n(left + w / 2.0), esc(&p.title)
        ));
    }
    // Frames behind everything.
    for f in &ctx.frames {
        svg.push_str(f);
    }
    for (i, id) in p.participants.iter().enumerate() {
        let cx = x_of[id];
        let label = label_of(id);
        svg.push_str(&format!(
            r##"<line x1="{x}" y1="{}" x2="{x}" y2="{}" class="d-lm d-dash-sm"/>"##,
            n(top + box_h), n(bottom_box), x = n(cx)
        ));
        for yb in [top, bottom_box] {
            if p.actors.contains(id) {
                svg.push_str(&actor_icon(cx, yb, box_h));
                svg.push_str(&text_lines(cx, yb + box_h + 8.0, &label_lines(&label), 12.0, r##"text-anchor="middle" font-weight="600" class="d-t""##));
            } else {
                svg.push_str(&format!(
                    r##"<rect x="{}" y="{}" width="{}" height="{}" rx="7" class="d-b"/>"##,
                    n(cx - box_w[i] / 2.0), n(yb), n(box_w[i]), n(box_h)
                ));
                svg.push_str(&text_lines(cx, yb + box_h / 2.0, &label_lines(&label), 13.0, r##"text-anchor="middle" font-weight="600" class="d-t""##));
            }
        }
    }
    for (who, y0, y1, level) in &ctx.bars {
        let cx = x_of[who] + *level as f64 * 5.0;
        svg.push_str(&format!(
            r##"<rect x="{}" y="{}" width="10" height="{}" class="d-b" style="fill:var(--d-box4, #f3eaff)"/>"##,
            n(cx - 5.0), n(y0 - 4.0), n((y1 - y0 + 8.0).max(8.0))
        ));
    }
    svg.push_str(&ctx.svg);
    svg.push_str("</g></svg>");
    let _ = (left0, right0);
    svg
}

fn actor_icon(cx: f64, y: f64, h: f64) -> String {
    let head = y + 7.0;
    let body_top = y + 13.0;
    let body_bot = y + h - 12.0;
    format!(
        r##"<circle cx="{c}" cy="{hd}" r="6" class="d-b"/><path d="M{c},{bt} L{c},{bb} M{l},{arm} L{r},{arm} M{c},{bb} L{l},{ft} M{c},{bb} L{r},{ft}" class="d-lm" style="stroke:var(--d-fg, #1a2029);stroke-width:1.5"/>"##,
        c = n(cx),
        hd = n(head),
        bt = n(body_top),
        bb = n(body_bot),
        l = n(cx - 10.0),
        r = n(cx + 10.0),
        arm = n(body_top + 6.0),
        ft = n(y + h)
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    fn parse_src(src: &str) -> Parsed {
        let lines: Vec<&str> = src.lines().collect();
        let mut p = Parsed::default();
        let mut i = 0;
        let (items, _) = parse_items(&lines, &mut i, &mut p, false);
        p.items = items;
        p
    }

    #[test]
    fn opt_and_alt_keep_their_messages() {
        let p = parse_src("opt Extra\nA->>B: in opt\nend\nalt ok\nA->>B: first\nelse no\nA->>B: second\nend");
        match &p.items[0] {
            SeqItem::Block { kind, sub, .. } => {
                assert_eq!(kind, "opt");
                assert_eq!(sub.len(), 1);
            }
            _ => panic!(),
        }
        match &p.items[1] {
            SeqItem::Block { sub, branches, .. } => {
                assert_eq!(sub.len(), 1, "first alt branch");
                assert_eq!(branches.len(), 1);
                assert_eq!(branches[0].0, "no");
                assert_eq!(branches[0].1.len(), 1);
            }
            _ => panic!(),
        }
    }

    #[test]
    fn autonumber_counts_nested_messages() {
        let svg = render_sequence(&["autonumber", "A->>B: one", "loop x", "B->>A: two", "end", "A->>B: three"]);
        assert!(svg.contains("1. one") && svg.contains("2. two") && svg.contains("3. three"));
    }

    #[test]
    fn first_arrow_wins() {
        match parse_message("A->B: fix -x flag").unwrap() {
            SeqItem::Msg { from, to, text, .. } => {
                assert_eq!(from, "A");
                assert_eq!(to, "B");
                assert_eq!(text, "fix -x flag");
            }
            _ => panic!(),
        }
        match parse_message("Alice-)John: async").unwrap() {
            SeqItem::Msg { head, .. } => assert_eq!(head, "open"),
            _ => panic!(),
        }
    }

    #[test]
    fn message_without_text() {
        assert!(matches!(parse_message("A->>B"), Some(SeqItem::Msg { .. })));
    }

    #[test]
    fn rect_and_critical_blocks_nest() {
        let p = parse_src("loop L\nrect rgb(200,200,255)\nA->>B: x\nend\nA->>B: y\nend");
        match &p.items[0] {
            SeqItem::Block { sub, .. } => assert_eq!(sub.len(), 2),
            _ => panic!(),
        }
    }

    #[test]
    fn activations_render() {
        let svg = render_sequence(&["Alice->>+John: Hello", "John-->>-Alice: Hi", "activate Alice", "deactivate Alice"]);
        assert!(svg.matches("width=\"10\"").count() >= 2);
    }
}

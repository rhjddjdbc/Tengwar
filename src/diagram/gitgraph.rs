//! Git graph renderer (`gitGraph`, `gitGraph LR:` / `TB:` / `BT:`).

use std::collections::HashMap;

use super::common::{err, esc, n, option_value, svg_start, text_width};
use super::pie::PALETTE;

#[derive(Clone, Copy, PartialEq, Debug)]
enum Kind {
    Normal,
    Reverse,
    Highlight,
    Merge,
    Cherry,
}

#[derive(Clone, Debug)]
struct Commit {
    id: String,
    branch: usize,
    parents: Vec<usize>,
    tag: String,
    kind: Kind,
}

#[derive(Clone, Debug)]
struct Branch {
    name: String,
    order: Option<f64>,
}

#[derive(Default)]
struct Graph {
    commits: Vec<Commit>,
    branches: Vec<Branch>,
}

fn first_token(s: &str) -> String {
    let s = s.trim();
    if let Some(rest) = s.strip_prefix('"') {
        return rest.split('"').next().unwrap_or("").to_string();
    }
    s.split_whitespace().next().unwrap_or("").to_string()
}

fn kind_of(line: &str, default: Kind) -> Kind {
    match option_value(line, "type").as_deref() {
        Some("REVERSE") => Kind::Reverse,
        Some("HIGHLIGHT") => Kind::Highlight,
        _ => default,
    }
}

fn parse(lines: &[&str]) -> Graph {
    let mut g = Graph { commits: Vec::new(), branches: vec![Branch { name: "main".into(), order: Some(0.0) }] };
    let mut heads: Vec<Option<usize>> = vec![None];
    let mut current = 0usize;
    let mut by_id: HashMap<String, usize> = HashMap::new();
    let mut auto = 0;
    fn branch_idx(g: &mut Graph, heads: &mut Vec<Option<usize>>, name: &str, from: Option<usize>) -> usize {
        if let Some(i) = g.branches.iter().position(|b| b.name == name) {
            return i;
        }
        g.branches.push(Branch { name: name.to_string(), order: None });
        heads.push(from);
        g.branches.len() - 1
    }
    for raw in lines {
        let line = raw.trim();
        if line.is_empty() {
            continue;
        }
        let (kw, rest) = line.split_once(char::is_whitespace).unwrap_or((line, ""));
        match kw {
            "commit" => {
                let id = option_value(line, "id").unwrap_or_else(|| {
                    auto += 1;
                    format!("c{auto}")
                });
                let parents = heads[current].into_iter().collect();
                g.commits.push(Commit {
                    id: id.clone(),
                    branch: current,
                    parents,
                    tag: option_value(line, "tag").unwrap_or_default(),
                    kind: kind_of(line, Kind::Normal),
                });
                heads[current] = Some(g.commits.len() - 1);
                by_id.insert(id, g.commits.len() - 1);
            }
            "branch" => {
                let name = first_token(rest);
                if name.is_empty() {
                    continue;
                }
                let from = heads[current];
                let i = branch_idx(&mut g, &mut heads, &name, from);
                if let Some(o) = option_value(line, "order").and_then(|o| o.parse().ok()) {
                    g.branches[i].order = Some(o);
                }
                current = i; // `branch` also checks the new branch out
            }
            "checkout" | "switch" => {
                let name = first_token(rest);
                let from = heads[current];
                current = branch_idx(&mut g, &mut heads, &name, from);
            }
            "merge" => {
                let name = first_token(rest);
                let Some(target) = g.branches.iter().position(|b| b.name == name) else { continue };
                let mut parents: Vec<usize> = heads[current].into_iter().collect();
                if let Some(t) = heads[target] {
                    if !parents.contains(&t) {
                        parents.push(t);
                    }
                }
                let id = option_value(line, "id").unwrap_or_else(|| {
                    auto += 1;
                    format!("m{auto}")
                });
                g.commits.push(Commit {
                    id: id.clone(),
                    branch: current,
                    parents,
                    tag: option_value(line, "tag").unwrap_or_default(),
                    kind: kind_of(line, Kind::Merge),
                });
                heads[current] = Some(g.commits.len() - 1);
                by_id.insert(id, g.commits.len() - 1);
            }
            "cherry-pick" => {
                let Some(src) = option_value(line, "id").and_then(|i| by_id.get(&i).copied()) else { continue };
                let mut parents: Vec<usize> = heads[current].into_iter().collect();
                parents.push(src);
                auto += 1;
                let id = format!("{}-cp{auto}", g.commits[src].id);
                g.commits.push(Commit {
                    id: id.clone(),
                    branch: current,
                    parents,
                    tag: option_value(line, "tag").unwrap_or_else(|| format!("cherry-pick: {}", g.commits[src].id)),
                    kind: Kind::Cherry,
                });
                heads[current] = Some(g.commits.len() - 1);
                by_id.insert(id, g.commits.len() - 1);
            }
            _ => {}
        }
    }
    g
}

pub(crate) fn render_gitgraph(header: &str, lines: &[&str]) -> String {
    let g = parse(lines);
    if g.commits.is_empty() {
        return err("No commits.");
    }
    let dir = header.trim().trim_end_matches(':').trim().to_uppercase();
    let vertical = dir == "TB" || dir == "BT";
    let reverse = dir == "BT";

    // Lane order: explicit `order:` first, then creation order.
    let mut lanes: Vec<usize> = (0..g.branches.len()).collect();
    lanes.sort_by(|&a, &b| {
        let oa = g.branches[a].order.unwrap_or(a as f64 + 0.5);
        let ob = g.branches[b].order.unwrap_or(b as f64 + 0.5);
        oa.partial_cmp(&ob).unwrap_or(std::cmp::Ordering::Equal)
    });
    // Hide branches that never got a commit.
    lanes.retain(|&b| g.commits.iter().any(|c| c.branch == b) || b == 0);
    let lane_of: HashMap<usize, usize> = lanes.iter().enumerate().map(|(i, &b)| (b, i)).collect();

    let step = 56.0;
    let lane_gap = 50.0;
    let name_w = g.branches.iter().map(|b| text_width(&b.name, 12.0)).fold(40.0_f64, f64::max) + 24.0;
    let label_room = g.commits.iter().map(|c| text_width(&c.id, 10.0)).fold(0.0_f64, f64::max);
    let tag_room = if g.commits.iter().any(|c| !c.tag.is_empty()) { 26.0 } else { 0.0 };
    let count = g.commits.len() as f64;

    // Main axis = commit order, cross axis = lane.
    let (main0, cross0) = if vertical { (40.0 + 20.0, 20.0 + name_w / 2.0) } else { (name_w + 30.0, 30.0 + tag_room) };
    let main_len = step * (count - 1.0).max(0.0);
    let pos = |i: usize, lane: usize| -> (f64, f64) {
        let along = if reverse { main0 + main_len - i as f64 * step } else { main0 + i as f64 * step };
        let across = cross0 + lane as f64 * if vertical { name_w.max(lane_gap) } else { lane_gap };
        if vertical {
            (across, along)
        } else {
            (along, across)
        }
    };
    let (w, h) = if vertical {
        (cross0 + (lanes.len() as f64 - 1.0) * name_w.max(lane_gap) + 30.0 + label_room + 20.0, main0 + main_len + 40.0)
    } else {
        (main0 + main_len + 40.0 + tag_room, cross0 + (lanes.len() as f64 - 1.0) * lane_gap + 40.0 + label_room * 0.6)
    };

    let mut svg = svg_start(w, h);
    // Lanes.
    for (li, &b) in lanes.iter().enumerate() {
        let color = PALETTE[li % PALETTE.len()];
        let (x0, y0) = pos(0, li);
        let (x1, y1) = pos(g.commits.len().saturating_sub(1), li);
        svg.push_str(&format!(
            r##"<line x1="{}" y1="{}" x2="{}" y2="{}" style="stroke:{color};stroke-opacity:0.3;stroke-width:1;stroke-dasharray:3,4"/>"##,
            n(x0), n(y0), n(x1), n(y1)
        ));
        let name = &g.branches[b].name;
        let bw = text_width(name, 12.0) + 18.0;
        let (lx, ly) = if vertical { (x0, if reverse { y0 + 30.0 } else { y0.min(y1) - 34.0 }) } else { (x0.min(x1) - name_w / 2.0 - 16.0, y0) };
        svg.push_str(&format!(
            r##"<rect x="{}" y="{}" width="{}" height="22" rx="11" style="fill:{color};fill-opacity:0.18;stroke:{color}"/>"##,
            n(lx - bw / 2.0), n(ly - 11.0), n(bw)
        ));
        svg.push_str(&format!(
            r##"<text x="{}" y="{}" text-anchor="middle" font-size="12" font-weight="600" class="d-t">{}</text>"##,
            n(lx), n(ly + 4.0), esc(name)
        ));
    }
    // Edges.
    for (i, c) in g.commits.iter().enumerate() {
        let lane = lane_of.get(&c.branch).copied().unwrap_or(0);
        let (cx, cy) = pos(i, lane);
        for (pi, &p) in c.parents.iter().enumerate() {
            let pl = lane_of.get(&g.commits[p].branch).copied().unwrap_or(0);
            let (px, py) = pos(p, pl);
            let color_lane = if pl == lane { lane } else if pi > 0 { pl } else { lane };
            let color = PALETTE[color_lane % PALETTE.len()];
            let dash = if c.kind == Kind::Cherry && pi > 0 { ";stroke-dasharray:4,3" } else { "" };
            let d = if pl == lane {
                format!("M{},{} L{},{}", n(px), n(py), n(cx), n(cy))
            } else if vertical {
                let r = step * 0.45;
                let s = if cy > py { 1.0 } else { -1.0 };
                format!("M{},{} L{},{} C{},{} {},{} {},{} L{},{}", n(px), n(py), n(px), n(cy - s * r * 2.0), n(px), n(cy - s * r), n(cx), n(cy - s * r), n(cx), n(cy - s * 0.01), n(cx), n(cy))
            } else {
                let r = step * 0.45;
                format!("M{},{} L{},{} C{},{} {},{} {},{} L{},{}", n(px), n(py), n(cx - r * 2.0), n(py), n(cx - r), n(py), n(cx - r), n(cy), n(cx - 0.01), n(cy), n(cx), n(cy))
            };
            svg.push_str(&format!(r##"<path d="{d}" style="fill:none;stroke:{color};stroke-width:2.2{dash}"/>"##));
        }
    }
    // Commits.
    for (i, c) in g.commits.iter().enumerate() {
        let lane = lane_of.get(&c.branch).copied().unwrap_or(0);
        let color = PALETTE[lane % PALETTE.len()];
        let (x, y) = pos(i, lane);
        match c.kind {
            Kind::Highlight => svg.push_str(&format!(
                r##"<rect x="{}" y="{}" width="16" height="16" rx="2" style="fill:{color};stroke:var(--d-bg, #ffffff);stroke-width:2"/>"##,
                n(x - 8.0), n(y - 8.0)
            )),
            Kind::Merge => {
                svg.push_str(&format!(r##"<circle cx="{}" cy="{}" r="9" style="fill:var(--d-bg, #ffffff);stroke:{color};stroke-width:2.5"/>"##, n(x), n(y)));
                svg.push_str(&format!(r##"<circle cx="{}" cy="{}" r="4.5" style="fill:{color}"/>"##, n(x), n(y)));
            }
            Kind::Reverse => {
                svg.push_str(&format!(r##"<circle cx="{}" cy="{}" r="8" style="fill:{color}"/>"##, n(x), n(y)));
                svg.push_str(&format!(
                    r##"<path d="M{},{} L{},{} M{},{} L{},{}" style="stroke:var(--d-bg, #ffffff);stroke-width:2"/>"##,
                    n(x - 4.0), n(y - 4.0), n(x + 4.0), n(y + 4.0), n(x - 4.0), n(y + 4.0), n(x + 4.0), n(y - 4.0)
                ));
            }
            _ => {
                svg.push_str(&format!(
                    r##"<circle cx="{}" cy="{}" r="8" style="fill:{color};stroke:var(--d-bg, #ffffff);stroke-width:2"/>"##,
                    n(x), n(y)
                ));
                if c.kind == Kind::Cherry {
                    svg.push_str(&format!(r##"<circle cx="{}" cy="{}" r="3" style="fill:var(--d-bg, #ffffff)"/>"##, n(x), n(y)));
                }
            }
        }
        if vertical {
            svg.push_str(&format!(r##"<text x="{}" y="{}" font-size="10" class="d-tm d-mono">{}</text>"##, n(x + 14.0), n(y + 4.0), esc(&c.id)));
        } else {
            svg.push_str(&format!(
                r##"<text x="{}" y="{}" font-size="10" text-anchor="end" class="d-tm d-mono" transform="rotate(-35 {} {})">{}</text>"##,
                n(x + 4.0), n(y + 22.0), n(x + 4.0), n(y + 22.0), esc(&c.id)
            ));
        }
        if !c.tag.is_empty() {
            let tw = text_width(&c.tag, 10.0) + 14.0;
            let (tx, ty) = if vertical { (x - tw - 14.0, y - 9.0) } else { (x - tw / 2.0, y - 34.0) };
            svg.push_str(&format!(r##"<rect x="{}" y="{}" width="{}" height="18" rx="4" class="d-b2"/>"##, n(tx), n(ty), n(tw)));
            svg.push_str(&format!(
                r##"<text x="{}" y="{}" text-anchor="middle" font-size="10" font-weight="700" class="d-ta2">{}</text>"##,
                n(tx + tw / 2.0), n(ty + 13.0), esc(&c.tag)
            ));
        }
    }
    svg.push_str("</svg>");
    svg
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn branch_checks_out_and_forks_from_head() {
        let g = parse(&["commit", "commit", "branch develop", "commit", "checkout main", "commit", "merge develop"]);
        let dev = g.branches.iter().position(|b| b.name == "develop").unwrap();
        assert_eq!(g.commits[2].branch, dev, "commit after `branch` lands on the new branch");
        assert_eq!(g.commits[2].parents, vec![1], "first commit on develop forks from main's head");
        assert_eq!(g.commits[4].parents, vec![3, 2], "merge has both parents");
    }

    #[test]
    fn quoted_ids_and_tags() {
        let g = parse(&[r#"commit id: "Fix the bug" tag: "v1.0.0""#]);
        assert_eq!(g.commits[0].id, "Fix the bug");
        assert_eq!(g.commits[0].tag, "v1.0.0");
    }

    #[test]
    fn order_option_is_not_part_of_the_name() {
        let g = parse(&["commit", "branch feature order: 3", "commit"]);
        assert_eq!(g.branches[1].name, "feature");
        assert_eq!(g.branches[1].order, Some(3.0));
    }

    #[test]
    fn orientations_render() {
        for h in ["", "LR:", "TB:", "BT:"] {
            assert!(render_gitgraph(h, &["commit", "branch b", "commit", "checkout main", "merge b"]).contains("<svg"));
        }
    }
}

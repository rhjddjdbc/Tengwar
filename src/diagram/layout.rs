//! Layered (Sugiyama-style) graph layout.
//!
//! Shared by the flowchart, state, class, ER and requirement renderers.
//! The previous renderers placed nodes on a square grid in definition
//! order and ignored the edges, so arrows crossed boxes and the
//! `TD` / `LR` direction had no effect. This module does the classic
//! four steps:
//!
//! 1. break cycles (DFS, back edges are reversed for layering only),
//! 2. assign ranks (longest path, sources pulled toward their targets),
//! 3. order nodes inside each rank (barycenter sweeps, best crossing
//!    count wins; nodes of the same group/subgraph stay contiguous),
//! 4. assign coordinates (weighted isotonic regression per rank, which
//!    centres nodes over their neighbours without overlaps).
//!
//! Long edges get virtual nodes, so they bend around other nodes.

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub(crate) enum Dir {
    TB,
    BT,
    LR,
    RL,
}

impl Default for Dir {
    fn default() -> Dir {
        Dir::TB
    }
}

impl Dir {
    pub(crate) fn parse(s: &str) -> Dir {
        match s.trim().to_uppercase().as_str() {
            "LR" => Dir::LR,
            "RL" => Dir::RL,
            "BT" => Dir::BT,
            _ => Dir::TB,
        }
    }
    pub(crate) fn horizontal(self) -> bool {
        matches!(self, Dir::LR | Dir::RL)
    }
}

#[derive(Clone, Debug)]
pub(crate) struct LNode {
    pub w: f64,
    pub h: f64,
    /// Innermost group (subgraph / composite state) this node belongs to.
    pub group: Option<usize>,
    /// Place this node in the same rank as `anchor`, on side `-1` (before)
    /// or `+1` (after). Used for notes.
    pub pin: Option<(usize, i32)>,
}

impl LNode {
    pub(crate) fn new(w: f64, h: f64) -> LNode {
        LNode { w, h, group: None, pin: None }
    }
}

#[derive(Clone, Debug)]
pub(crate) struct LEdge {
    pub from: usize,
    pub to: usize,
    /// Size of the edge's label plate (0×0 without a label); keeps the
    /// labels of parallel edges apart.
    pub label: (f64, f64),
}

impl LEdge {
    #[cfg(test)]
    pub(crate) fn new(from: usize, to: usize) -> LEdge {
        LEdge { from, to, label: (0.0, 0.0) }
    }
    pub(crate) fn labelled(from: usize, to: usize, label: (f64, f64)) -> LEdge {
        LEdge { from, to, label }
    }
}

pub(crate) struct Layout {
    /// Node centres.
    pub x: Vec<f64>,
    pub y: Vec<f64>,
    /// One polyline per input edge, from the source centre to the
    /// target centre (bends at virtual nodes). Callers clip the ends.
    pub edges: Vec<Vec<(f64, f64)>>,
}

pub(crate) struct Opts {
    pub dir: Dir,
    pub node_sep: f64,
    pub rank_sep: f64,
    /// Extra space between members of different groups (room for the
    /// group frame).
    pub group_pad: f64,
    /// Parent of each group, for nested groups.
    pub group_parent: Vec<Option<usize>>,
    /// Padding of a group frame around its members and the height of
    /// its title strip. Sibling frames are pushed apart so they never
    /// overlap.
    pub frame_pad: f64,
    pub frame_title: f64,
}

impl Opts {
    pub(crate) fn new(dir: Dir) -> Opts {
        Opts { dir, node_sep: 40.0, rank_sep: 60.0, group_pad: 0.0, group_parent: Vec::new(), frame_pad: 0.0, frame_title: 0.0 }
    }
}

pub(crate) fn layered(nodes: &[LNode], edges: &[LEdge], opts: &Opts) -> Layout {
    let n = nodes.len();
    if n == 0 {
        return Layout { x: vec![], y: vec![], edges: vec![Vec::new(); edges.len()] };
    }
    let horiz = opts.dir.horizontal();
    // Work in "TB space": order axis = x, rank axis = y.
    let ow: Vec<f64> = nodes.iter().map(|v| if horiz { v.h } else { v.w }).collect();
    let rh: Vec<f64> = nodes.iter().map(|v| if horiz { v.w } else { v.h }).collect();

    // ── 1. layering graph (no self loops, no pinned nodes) ─────────
    let pinned = |i: usize| nodes[i].pin.is_some();
    let mut lay_edges: Vec<(usize, usize, usize)> = Vec::new(); // (from, to, input edge idx)
    for (ei, e) in edges.iter().enumerate() {
        if e.from == e.to || e.from >= n || e.to >= n || pinned(e.from) || pinned(e.to) {
            continue;
        }
        lay_edges.push((e.from, e.to, ei));
    }

    // DFS cycle breaking.
    let mut out_adj: Vec<Vec<usize>> = vec![Vec::new(); n];
    for (k, &(f, _, _)) in lay_edges.iter().enumerate() {
        out_adj[f].push(k);
    }
    let mut reversed = vec![false; lay_edges.len()];
    let mut state = vec![0u8; n];
    for root in 0..n {
        if state[root] != 0 || pinned(root) {
            continue;
        }
        let mut stack: Vec<(usize, usize)> = vec![(root, 0)];
        state[root] = 1;
        loop {
            let Some(top) = stack.last_mut() else { break };
            let v = top.0;
            if top.1 < out_adj[v].len() {
                let k = out_adj[v][top.1];
                top.1 += 1;
                let w = lay_edges[k].1;
                if state[w] == 1 {
                    reversed[k] = true;
                } else if state[w] == 0 {
                    state[w] = 1;
                    stack.push((w, 0));
                }
            } else {
                state[v] = 2;
                stack.pop();
            }
        }
    }
    let dag: Vec<(usize, usize)> = lay_edges
        .iter()
        .enumerate()
        .map(|(k, &(f, t, _))| if reversed[k] { (t, f) } else { (f, t) })
        .collect();

    // ── 2. ranks (longest path + pull sources down) ─────────────────
    let mut indeg = vec![0usize; n];
    let mut succ: Vec<Vec<usize>> = vec![Vec::new(); n];
    let mut pred: Vec<Vec<usize>> = vec![Vec::new(); n];
    for &(f, t) in &dag {
        indeg[t] += 1;
        succ[f].push(t);
        pred[t].push(f);
    }
    let mut topo: Vec<usize> = Vec::with_capacity(n);
    let mut queue: Vec<usize> = (0..n).filter(|&i| indeg[i] == 0 && !pinned(i)).collect();
    let mut qi = 0;
    let mut deg = indeg.clone();
    while qi < queue.len() {
        let v = queue[qi];
        qi += 1;
        topo.push(v);
        for &w in &succ[v] {
            deg[w] -= 1;
            if deg[w] == 0 {
                queue.push(w);
            }
        }
    }
    let mut rank = vec![0i64; n];
    for &v in &topo {
        for &w in &succ[v] {
            rank[w] = rank[w].max(rank[v] + 1);
        }
    }
    for &v in topo.iter().rev() {
        if pred[v].is_empty() && !succ[v].is_empty() {
            let m = succ[v].iter().map(|&w| rank[w]).min().unwrap();
            rank[v] = rank[v].max(m - 1);
        }
    }
    for i in 0..n {
        if let Some((a, _)) = nodes[i].pin {
            if a < n {
                rank[i] = rank[a];
            }
        }
    }
    let min_rank = rank.iter().copied().min().unwrap_or(0);
    for r in rank.iter_mut() {
        *r -= min_rank;
    }
    let max_rank = rank.iter().copied().max().unwrap_or(0) as usize;

    // ── 3. virtual nodes ────────────────────────────────────────────
    // Layout node arrays (real nodes first, then dummies).
    let mut l_ow = ow.clone();
    let mut l_rank: Vec<usize> = rank.iter().map(|&r| r as usize).collect();
    let mut l_group: Vec<Option<usize>> = nodes.iter().map(|v| v.group).collect();
    let mut l_weight: Vec<f64> = vec![1.0; n];
    let mut chains: Vec<Vec<usize>> = Vec::with_capacity(dag.len());
    let mut up: Vec<Vec<usize>> = vec![Vec::new(); n];
    let mut down: Vec<Vec<usize>> = vec![Vec::new(); n];
    for &(f, t) in &dag {
        let (rf, rt) = (l_rank[f], l_rank[t]);
        let mut chain = vec![f];
        if rt > rf + 1 {
            let g = if l_group[f].is_some() && l_group[f] == l_group[t] { l_group[f] } else { None };
            for r in rf + 1..rt {
                let id = l_ow.len();
                l_ow.push(opts.node_sep * 0.25);
                l_rank.push(r);
                l_group.push(g);
                l_weight.push(4.0);
                up.push(Vec::new());
                down.push(Vec::new());
                chain.push(id);
            }
        }
        chain.push(t);
        for w in chain.windows(2) {
            if l_rank[w[1]] == l_rank[w[0]] + 1 {
                down[w[0]].push(w[1]);
                up[w[1]].push(w[0]);
            }
        }
        chains.push(chain);
    }
    let total = l_ow.len();

    let mut layers: Vec<Vec<usize>> = vec![Vec::new(); max_rank + 1];
    for v in 0..total {
        if v < n && pinned(v) {
            continue; // inserted next to the anchor after ordering
        }
        layers[l_rank[v]].push(v);
    }

    // Top-level ancestor of a group, for two-level contiguity.
    let top_group = |g: Option<usize>| -> Option<usize> {
        let mut cur = g?;
        let mut guard = 0;
        while let Some(Some(p)) = opts.group_parent.get(cur) {
            cur = *p;
            guard += 1;
            if guard > 64 {
                break;
            }
        }
        Some(cur)
    };

    // ── 4. ordering ────────────────────────────────────────────────
    let mut pos = vec![0.0f64; total];
    let set_pos = |layers: &Vec<Vec<usize>>, pos: &mut Vec<f64>| {
        for layer in layers {
            for (i, &v) in layer.iter().enumerate() {
                pos[v] = i as f64;
            }
        }
    };
    set_pos(&layers, &mut pos);

    let crossings = |layers: &Vec<Vec<usize>>, pos: &Vec<f64>| -> usize {
        let mut c = 0;
        for r in 0..layers.len().saturating_sub(1) {
            let mut es: Vec<(f64, f64)> = Vec::new();
            for &v in &layers[r] {
                for &w in &down[v] {
                    es.push((pos[v], pos[w]));
                }
            }
            for i in 0..es.len() {
                for j in i + 1..es.len() {
                    let (a, b) = (es[i], es[j]);
                    if (a.0 < b.0 && a.1 > b.1) || (a.0 > b.0 && a.1 < b.1) {
                        c += 1;
                    }
                }
            }
        }
        c
    };

    let mut best = layers.clone();
    let mut best_c = crossings(&layers, &pos);
    for iter in 0..16 {
        let downward = iter % 2 == 0;
        let ranks: Vec<usize> = if downward { (1..=max_rank).collect() } else { (0..max_rank).rev().collect() };
        for r in ranks {
            let mut keyed: Vec<(usize, f64)> = layers[r]
                .iter()
                .map(|&v| {
                    let nb = if downward { &up[v] } else { &down[v] };
                    let b = if nb.is_empty() {
                        pos[v]
                    } else {
                        nb.iter().map(|&w| pos[w]).sum::<f64>() / nb.len() as f64
                    };
                    (v, b)
                })
                .collect();
            // Group keys: mean barycenter of the members in this layer.
            let mean_of = |key: &dyn Fn(usize) -> Option<usize>, keyed: &Vec<(usize, f64)>| {
                let mut acc: std::collections::HashMap<usize, (f64, f64)> = std::collections::HashMap::new();
                for &(v, b) in keyed {
                    if let Some(g) = key(v) {
                        let e = acc.entry(g).or_insert((0.0, 0.0));
                        e.0 += b;
                        e.1 += 1.0;
                    }
                }
                acc
            };
            let tg = |v: usize| top_group(l_group[v]);
            let ig = |v: usize| l_group[v];
            let top_mean = mean_of(&tg, &keyed);
            let in_mean = mean_of(&ig, &keyed);
            keyed.sort_by(|a, b| {
                let ka = (
                    tg(a.0).map(|g| top_mean[&g].0 / top_mean[&g].1).unwrap_or(a.1),
                    ig(a.0).map(|g| in_mean[&g].0 / in_mean[&g].1).unwrap_or(a.1),
                    a.1,
                );
                let kb = (
                    tg(b.0).map(|g| top_mean[&g].0 / top_mean[&g].1).unwrap_or(b.1),
                    ig(b.0).map(|g| in_mean[&g].0 / in_mean[&g].1).unwrap_or(b.1),
                    b.1,
                );
                ka.partial_cmp(&kb).unwrap_or(std::cmp::Ordering::Equal)
            });
            layers[r] = keyed.into_iter().map(|(v, _)| v).collect();
            for (i, &v) in layers[r].iter().enumerate() {
                pos[v] = i as f64;
            }
        }
        let c = crossings(&layers, &pos);
        if c < best_c {
            best_c = c;
            best = layers.clone();
        }
        if best_c == 0 {
            break;
        }
    }
    let mut layers = best;

    // Insert pinned nodes beside their anchors.
    for i in 0..n {
        if let Some((a, side)) = nodes[i].pin {
            if a >= n || pinned(a) {
                layers[l_rank[i]].push(i);
                continue;
            }
            let layer = &mut layers[l_rank[a]];
            let at = layer.iter().position(|&v| v == a).unwrap_or(layer.len().saturating_sub(1));
            let idx = if side < 0 { at } else { (at + 1).min(layer.len()) };
            layer.insert(idx, i);
        }
    }

    // ── 5. coordinates ─────────────────────────────────────────────
    let gap = |a: usize, b: usize| -> f64 {
        let base = (l_ow[a] + l_ow[b]) / 2.0;
        let both_dummy = a >= n && b >= n;
        let mut sep = if both_dummy { opts.node_sep * 0.35 } else { opts.node_sep };
        if opts.group_pad > 0.0 && l_group[a] != l_group[b] {
            sep += opts.group_pad;
        }
        base + sep
    };
    let mut x = vec![0.0f64; total];
    for layer in &layers {
        let mut cur = 0.0;
        for (i, &v) in layer.iter().enumerate() {
            if i == 0 {
                cur = l_ow[v] / 2.0;
            } else {
                cur += gap(layer[i - 1], v);
            }
            x[v] = cur;
        }
    }
    let all_nb = |v: usize| -> Vec<usize> {
        let mut a = up[v].clone();
        a.extend(down[v].iter().copied());
        a
    };
    for iter in 0..10 {
        let mode = iter % 3; // 0: use up, 1: use down, 2: both
        let order: Vec<usize> = if mode == 1 { (0..=max_rank).rev().collect() } else { (0..=max_rank).collect() };
        for r in order {
            let layer = &layers[r];
            if layer.is_empty() {
                continue;
            }
            let mut desired = Vec::with_capacity(layer.len());
            let mut weights = Vec::with_capacity(layer.len());
            for &v in layer {
                let nb: Vec<usize> = match mode {
                    0 => up[v].clone(),
                    1 => down[v].clone(),
                    _ => all_nb(v),
                };
                let mut target = x[v];
                if let Some((a, side)) = if v < n { nodes[v].pin } else { None } {
                    if a < n {
                        target = x[a] + side as f64 * (l_ow[a] + l_ow[v]) / 2.0;
                    }
                } else if !nb.is_empty() {
                    target = nb.iter().map(|&w| x[w]).sum::<f64>() / nb.len() as f64;
                }
                desired.push(target);
                weights.push(if nb.is_empty() { 0.3 } else { l_weight[v] });
            }
            let mut offs = vec![0.0; layer.len()];
            for i in 1..layer.len() {
                offs[i] = offs[i - 1] + gap(layer[i - 1], layer[i]);
            }
            let ys: Vec<f64> = desired.iter().zip(&offs).map(|(d, o)| d - o).collect();
            let fit = isotonic(&ys, &weights);
            for (i, &v) in layer.iter().enumerate() {
                x[v] = fit[i] + offs[i];
            }
        }
    }
    // Rank coordinates.
    let mut rank_h = vec![0.0f64; max_rank + 1];
    for v in 0..n {
        rank_h[l_rank[v]] = rank_h[l_rank[v]].max(rh[v]);
    }
    let mut rank_y = vec![0.0f64; max_rank + 1];
    for r in 0..=max_rank {
        rank_y[r] = if r == 0 { rank_h[0] / 2.0 } else { rank_y[r - 1] + rank_h[r - 1] / 2.0 + opts.rank_sep + rank_h[r] / 2.0 };
    }

    // ── 5b. keep sibling group frames apart ────────────────────────
    let has_groups = l_group.iter().any(|g| g.is_some());
    if has_groups {
        separate_groups(&mut x, &rank_y, &l_rank, &l_group, &l_ow, &rh, n, opts);
    }

    let min_x = (0..total).map(|v| x[v] - l_ow[v] / 2.0).fold(f64::INFINITY, f64::min);
    let min_x = if min_x.is_finite() { min_x } else { 0.0 };
    // Frames may reach further left than their members.
    let min_x = if has_groups {
        let ext = group_extents(&x, &rank_y, &l_rank, &l_group, &l_ow, &rh, n, opts);
        ext.iter().flatten().map(|e| e.0).fold(min_x, f64::min)
    } else {
        min_x
    };
    for v in x.iter_mut() {
        *v -= min_x;
    }

    let y: Vec<f64> = (0..total).map(|v| rank_y[l_rank[v]]).collect();

    let span_x = (0..n).map(|v| x[v] + l_ow[v] / 2.0).fold(0.0_f64, f64::max);
    let span_y = rank_y[max_rank] + rank_h[max_rank] / 2.0;

    // ── 6. edges ───────────────────────────────────────────────────
    let to_out = |px: f64, py: f64| -> (f64, f64) {
        let (mut a, mut b) = if horiz { (py, px) } else { (px, py) };
        match opts.dir {
            Dir::BT => b = span_y - b,
            Dir::RL => a = span_y - a,
            _ => {}
        }
        (a, b)
    };
    let mut edge_pts: Vec<Vec<(f64, f64)>> = vec![Vec::new(); edges.len()];
    for (k, &(_, _, ei)) in lay_edges.iter().enumerate() {
        let mut pts: Vec<(f64, f64)> = chains[k].iter().map(|&v| to_out(x[v], y[v])).collect();
        if reversed[k] {
            pts.reverse();
        }
        edge_pts[ei] = pts;
    }
    let (out_x, out_y): (Vec<f64>, Vec<f64>) = (0..n).map(|v| to_out(x[v], y[v])).unzip();
    for (ei, e) in edges.iter().enumerate() {
        if !edge_pts[ei].is_empty() || e.from >= n || e.to >= n {
            continue;
        }
        if e.from == e.to {
            // Self loop on the "outer" side of the node.
            let (cx, cy) = (out_x[e.from], out_y[e.from]);
            let (hw, hh) = (nodes[e.from].w / 2.0, nodes[e.from].h / 2.0);
            edge_pts[ei] = if horiz {
                vec![(cx - hw / 2.0, cy - hh), (cx - hw / 2.0, cy - hh - 24.0), (cx + hw / 2.0, cy - hh - 24.0), (cx + hw / 2.0, cy - hh)]
            } else {
                vec![(cx + hw, cy - hh / 2.0), (cx + hw + 24.0, cy - hh / 2.0), (cx + hw + 24.0, cy + hh / 2.0), (cx + hw, cy + hh / 2.0)]
            };
        } else {
            edge_pts[ei] = vec![(out_x[e.from], out_y[e.from]), (out_x[e.to], out_y[e.to])];
        }
    }

    separate_parallel(&mut edge_pts, edges);
    let _ = span_x;
    Layout { x: out_x, y: out_y, edges: edge_pts }
}

/// Edges that join the same two nodes (in either direction) would be
/// drawn on top of each other — `A --> B` plus `B --> A`, or two
/// relations between the same entities — and one label would hide the
/// other. Each such edge gets a bend in its middle, the bundle fanned out
/// across the edge direction by the size of the labels.
fn separate_parallel(edge_pts: &mut [Vec<(f64, f64)>], edges: &[LEdge]) {
    const GAP: f64 = 18.0;
    let mut groups: std::collections::BTreeMap<(usize, usize), Vec<usize>> = Default::default();
    for (ei, e) in edges.iter().enumerate() {
        if e.from != e.to && edge_pts[ei].len() == 2 {
            groups.entry((e.from.min(e.to), e.from.max(e.to))).or_default().push(ei);
        }
    }
    for (&(a, _), list) in &groups {
        if list.len() < 2 {
            continue;
        }
        // Normal of the direction "smaller node index → larger", so edges
        // pointing either way are spread consistently.
        let first = &edge_pts[list[0]];
        let (p, q) = if edges[list[0]].from == a { (first[0], first[1]) } else { (first[1], first[0]) };
        let (dx, dy) = (q.0 - p.0, q.1 - p.1);
        let len = (dx * dx + dy * dy).sqrt();
        if len < 1e-9 {
            continue;
        }
        let (nx, ny) = (-dy / len, dx / len);
        let mid = ((p.0 + q.0) / 2.0, (p.1 + q.1) / 2.0);
        let breadth: Vec<f64> = list.iter().map(|&ei| edges[ei].label.0 * nx.abs() + edges[ei].label.1 * ny.abs()).collect();
        let total = breadth.iter().sum::<f64>() + GAP * (list.len() - 1) as f64;
        let mut cur = -total / 2.0;
        for (k, &ei) in list.iter().enumerate() {
            let off = cur + breadth[k] / 2.0;
            cur += breadth[k] + GAP;
            let (s, t) = (edge_pts[ei][0], edge_pts[ei][1]);
            edge_pts[ei] = vec![s, (mid.0 + nx * off, mid.1 + ny * off), t];
        }
    }
}

fn group_chain_contains(l_group: &[Option<usize>], parents: &[Option<usize>], v: usize, g: usize) -> bool {
    let mut cur = l_group[v];
    let mut guard = 0;
    while let Some(c) = cur {
        if c == g {
            return true;
        }
        cur = parents.get(c).copied().flatten();
        guard += 1;
        if guard > 64 {
            break;
        }
    }
    false
}

/// Frame of every group in TB space: (x0, y0, x1, y1).
#[allow(clippy::too_many_arguments)]
fn group_extents(
    x: &[f64],
    rank_y: &[f64],
    l_rank: &[usize],
    l_group: &[Option<usize>],
    l_ow: &[f64],
    rh: &[f64],
    n: usize,
    opts: &Opts,
) -> Vec<Option<(f64, f64, f64, f64)>> {
    let ng = l_group.iter().flatten().copied().max().map(|m| m + 1).unwrap_or(0).max(opts.group_parent.len());
    let mut ext: Vec<Option<(f64, f64, f64, f64)>> = vec![None; ng];
    for g in 0..ng {
        let mut b = (f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY);
        for v in 0..n {
            if !group_chain_contains(l_group, &opts.group_parent, v, g) {
                continue;
            }
            let (cx, cy) = (x[v], rank_y[l_rank[v]]);
            b.0 = b.0.min(cx - l_ow[v] / 2.0);
            b.2 = b.2.max(cx + l_ow[v] / 2.0);
            b.1 = b.1.min(cy - rh[v] / 2.0);
            b.3 = b.3.max(cy + rh[v] / 2.0);
        }
        if b.0.is_finite() {
            ext[g] = Some(b);
        }
    }
    // Nested frames: grow parents around children (deepest first).
    let depth = |mut g: usize| {
        let mut d = 0;
        while let Some(Some(p)) = opts.group_parent.get(g) {
            g = *p;
            d += 1;
            if d > 64 {
                break;
            }
        }
        d
    };
    let mut order: Vec<usize> = (0..ng).collect();
    order.sort_by_key(|&g| std::cmp::Reverse(depth(g)));
    let pad = opts.frame_pad;
    let title = opts.frame_title;
    let mut framed: Vec<Option<(f64, f64, f64, f64)>> = vec![None; ng];
    for &g in &order {
        let Some(mut b) = ext[g] else { continue };
        for c in 0..ng {
            if opts.group_parent.get(c).copied().flatten() == Some(g) {
                if let Some(f) = framed[c] {
                    b.0 = b.0.min(f.0);
                    b.1 = b.1.min(f.1);
                    b.2 = b.2.max(f.2);
                    b.3 = b.3.max(f.3);
                }
            }
        }
        let mut f = (b.0 - pad, b.1 - pad, b.2 + pad, b.3 + pad);
        match opts.dir {
            Dir::TB => f.1 -= title,
            Dir::BT => f.3 += title,
            Dir::LR | Dir::RL => f.0 -= title,
        }
        framed[g] = Some(f);
    }
    framed
}

/// Pushes overlapping sibling items (groups or loose nodes that share
/// a parent) apart along the order axis until no frames overlap.
#[allow(clippy::too_many_arguments)]
fn separate_groups(
    x: &mut [f64],
    rank_y: &[f64],
    l_rank: &[usize],
    l_group: &[Option<usize>],
    l_ow: &[f64],
    rh: &[f64],
    n: usize,
    opts: &Opts,
) {
    #[derive(Clone, Copy)]
    enum Item {
        Group(usize),
        Node(usize),
    }
    let total = x.len();
    let ng = l_group.iter().flatten().copied().max().map(|m| m + 1).unwrap_or(0).max(opts.group_parent.len());
    let parent_of_group = |g: usize| opts.group_parent.get(g).copied().flatten();
    let gap = opts.node_sep * 0.5;
    for _round in 0..400 {
        let ext = group_extents(x, rank_y, l_rank, l_group, l_ow, rh, n, opts);
        let bbox = |it: Item, x: &[f64]| -> Option<(f64, f64, f64, f64)> {
            match it {
                Item::Group(g) => ext[g],
                Item::Node(v) => {
                    let (cx, cy) = (x[v], rank_y[l_rank[v]]);
                    Some((cx - l_ow[v] / 2.0, cy - rh[v] / 2.0, cx + l_ow[v] / 2.0, cy + rh[v] / 2.0))
                }
            }
        };
        let mut shift: Option<(Item, f64)> = None;
        'levels: for level in std::iter::once(None).chain((0..ng).map(Some)) {
            let mut items: Vec<Item> = (0..ng)
                .filter(|&g| parent_of_group(g) == level && ext[g].is_some())
                .map(Item::Group)
                .collect();
            items.extend((0..n).filter(|&v| l_group[v] == level).map(Item::Node));
            for i in 0..items.len() {
                for j in i + 1..items.len() {
                    let (Some(a), Some(b)) = (bbox(items[i], x), bbox(items[j], x)) else { continue };
                    if a.1 >= b.3 || b.1 >= a.3 {
                        continue; // no overlap along the rank axis
                    }
                    let (l, r, lb, rb) = if (a.0 + a.2) <= (b.0 + b.2) { (i, j, a, b) } else { (j, i, b, a) };
                    let _ = l;
                    let need = lb.2 + gap - rb.0;
                    if need > 0.5 {
                        shift = Some((items[r], need));
                        break 'levels;
                    }
                }
            }
        }
        let Some((item, d)) = shift else { break };
        match item {
            Item::Node(v) => x[v] += d,
            Item::Group(g) => {
                for v in 0..total {
                    if group_chain_contains(l_group, &opts.group_parent, v, g) {
                        x[v] += d;
                    }
                }
            }
        }
    }
}

/// Weighted isotonic (non-decreasing) regression, pool adjacent violators.
fn isotonic(y: &[f64], w: &[f64]) -> Vec<f64> {
    let mut blocks: Vec<(f64, f64, usize)> = Vec::new();
    for i in 0..y.len() {
        let wi = w[i].max(1e-6);
        blocks.push((wi * y[i], wi, 1));
        while blocks.len() >= 2 {
            let (s1, w1, c1) = blocks[blocks.len() - 2];
            let (s2, w2, c2) = blocks[blocks.len() - 1];
            if s1 / w1 > s2 / w2 {
                blocks.pop();
                blocks.pop();
                blocks.push((s1 + s2, w1 + w2, c1 + c2));
            } else {
                break;
            }
        }
    }
    let mut out = Vec::with_capacity(y.len());
    for (s, w, c) in blocks {
        for _ in 0..c {
            out.push(s / w);
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn nodes(k: usize) -> Vec<LNode> {
        (0..k).map(|_| LNode::new(100.0, 40.0)).collect()
    }
    fn e(a: usize, b: usize) -> LEdge {
        LEdge::new(a, b)
    }

    #[test]
    fn opposite_edges_between_two_nodes_do_not_overlap() {
        let edges = [LEdge::labelled(0, 1, (80.0, 18.0)), LEdge::labelled(1, 0, (60.0, 18.0)), e(0, 1)];
        let l = layered(&nodes(2), &edges, &Opts::new(Dir::TB));
        let mids: Vec<(f64, f64)> = l.edges.iter().map(|p| { assert_eq!(p.len(), 3); p[1] }).collect();
        // TB: the edges run vertically, so they fan out horizontally,
        // far enough apart for the labels not to touch.
        let mut xs: Vec<f64> = mids.iter().map(|m| m.0).collect();
        xs.sort_by(|a, b| a.partial_cmp(b).unwrap());
        assert!(xs[1] - xs[0] >= 18.0 && xs[2] - xs[1] >= 18.0, "{xs:?}");
        assert!((mids[0].0 - mids[1].0).abs() >= (80.0 + 60.0) / 2.0, "labels overlap: {mids:?}");
    }

    #[test]
    fn chain_is_vertical_in_tb() {
        let l = layered(&nodes(3), &[e(0, 1), e(1, 2)], &Opts::new(Dir::TB));
        assert!(l.y[0] < l.y[1] && l.y[1] < l.y[2]);
        assert!((l.x[0] - l.x[1]).abs() < 1e-6 && (l.x[1] - l.x[2]).abs() < 1e-6);
    }

    #[test]
    fn chain_is_horizontal_in_lr() {
        let l = layered(&nodes(3), &[e(0, 1), e(1, 2)], &Opts::new(Dir::LR));
        assert!(l.x[0] < l.x[1] && l.x[1] < l.x[2]);
        assert!((l.y[0] - l.y[2]).abs() < 1e-6);
    }

    #[test]
    fn bt_and_rl_are_mirrored() {
        let l = layered(&nodes(2), &[e(0, 1)], &Opts::new(Dir::BT));
        assert!(l.y[0] > l.y[1]);
        let l = layered(&nodes(2), &[e(0, 1)], &Opts::new(Dir::RL));
        assert!(l.x[0] > l.x[1]);
    }

    #[test]
    fn cycles_terminate_and_keep_direction() {
        let l = layered(&nodes(3), &[e(0, 1), e(1, 2), e(2, 0)], &Opts::new(Dir::TB));
        assert_eq!(l.edges.len(), 3);
        // Every edge polyline starts at its own source.
        assert!((l.edges[2][0].0 - l.x[2]).abs() < 1e-6 && (l.edges[2][0].1 - l.y[2]).abs() < 1e-6);
    }

    #[test]
    fn siblings_do_not_overlap() {
        let l = layered(&nodes(4), &[e(0, 1), e(0, 2), e(0, 3)], &Opts::new(Dir::TB));
        let mut xs = vec![l.x[1], l.x[2], l.x[3]];
        xs.sort_by(|a, b| a.partial_cmp(b).unwrap());
        assert!(xs[1] - xs[0] >= 100.0 && xs[2] - xs[1] >= 100.0);
        // Parent centred over its children.
        assert!((l.x[0] - xs[1]).abs() < 1.0);
    }

    #[test]
    fn long_edges_get_bends() {
        let l = layered(&nodes(4), &[e(0, 1), e(1, 2), e(0, 2), e(2, 3)], &Opts::new(Dir::TB));
        assert!(l.edges[2].len() >= 3, "edge spanning two ranks has a virtual node");
    }

    #[test]
    fn pinned_node_sits_beside_anchor() {
        let mut ns = nodes(3);
        ns[2].pin = Some((1, 1));
        let l = layered(&ns, &[e(0, 1)], &Opts::new(Dir::TB));
        assert!((l.y[2] - l.y[1]).abs() < 1e-6);
        assert!(l.x[2] > l.x[1]);
    }

    #[test]
    fn isotonic_pools() {
        let f = isotonic(&[3.0, 1.0, 2.0], &[1.0, 1.0, 1.0]);
        assert!(f[0] <= f[1] && f[1] <= f[2]);
        assert!((f[0] - 2.0).abs() < 1e-9);
    }
}

//! XY chart (bar / line) renderer.

use super::common::{err, esc, n, svg_start, text_width, unquote};
use super::pie::{fmt_num, PALETTE};

#[derive(Default, Debug)]
struct Axis {
    title: String,
    labels: Vec<String>,
    range: Option<(f64, f64)>,
}

/// `"Revenue (in $)" 4000 --> 11000`, `[a, b, c]`, `"Months" [jan, feb]`,
/// `0 --> 100`, `title only`.
fn parse_axis(s: &str) -> Axis {
    let mut a = Axis::default();
    let mut rest = s.trim();
    if let Some(stripped) = rest.strip_prefix('"') {
        let end = stripped.find('"').unwrap_or(stripped.len());
        a.title = stripped[..end].to_string();
        rest = stripped[(end + 1).min(stripped.len())..].trim();
    }
    if let Some(open) = rest.find('[') {
        if a.title.is_empty() {
            a.title = rest[..open].trim().to_string();
        }
        let inner = rest[open + 1..].trim_end().trim_end_matches(']');
        a.labels = super::common::split_outside(inner, ',').iter().map(|x| unquote(x)).filter(|x| !x.is_empty()).collect();
        return a;
    }
    if let Some((lo, hi)) = rest.split_once("-->") {
        let lo_t = lo.trim();
        // A bare title may precede the range: `Revenue 0 --> 100`.
        let (title, lo_num) = match lo_t.rsplit_once(char::is_whitespace) {
            Some((t, num)) if num.parse::<f64>().is_ok() => (t.trim().to_string(), num),
            _ => (String::new(), lo_t),
        };
        if let (Ok(l), Ok(h)) = (lo_num.parse::<f64>(), hi.trim().parse::<f64>()) {
            a.range = Some((l, h));
            if a.title.is_empty() {
                a.title = title;
            }
            return a;
        }
    }
    if a.title.is_empty() {
        a.title = rest.to_string();
    }
    a
}

fn nice_step(range: f64, target: usize) -> f64 {
    let raw = range / target.max(1) as f64;
    let mag = 10f64.powf(raw.log10().floor());
    let norm = raw / mag;
    let step = if norm <= 1.0 {
        1.0
    } else if norm <= 2.0 {
        2.0
    } else if norm <= 2.5 {
        2.5
    } else if norm <= 5.0 {
        5.0
    } else {
        10.0
    };
    step * mag
}

/// Tick step for an explicit axis range: a nice step that divides the
/// range evenly (so there is a tick at both ends of the axis) and gives
/// 3–8 intervals, preferring about 5; otherwise the usual nice step.
/// `0 --> 120` used to get steps of 25 and no tick at the top.
fn step_for_range(lo: f64, hi: f64) -> f64 {
    let range = hi - lo;
    let whole = |v: f64| (v - v.round()).abs() < 1e-9;
    let mag0 = 10f64.powf((range / 5.0).log10().floor());
    let mut best: Option<(f64, f64)> = None;
    for mag in [mag0 / 10.0, mag0, mag0 * 10.0] {
        for m in [1.0, 2.0, 2.5, 5.0] {
            let step = m * mag;
            let k = range / step;
            if whole(k) && (3.0..=8.0).contains(&k.round()) && whole(lo / step) {
                let score = (k.round() - 5.0).abs();
                if best.map_or(true, |(s, _)| score < s) {
                    best = Some((score, step));
                }
            }
        }
    }
    best.map(|b| b.1).unwrap_or_else(|| nice_step(range, 5))
}

pub(crate) fn render_xychart(header: &str, lines: &[&str]) -> String {
    let horizontal = header.split_whitespace().any(|t| t.eq_ignore_ascii_case("horizontal"));
    let mut title = String::new();
    let mut x = Axis::default();
    let mut y = Axis::default();
    let mut series: Vec<(bool, String, Vec<f64>)> = Vec::new(); // (is_bar, name, values)
    for raw in lines {
        let line = raw.trim();
        if line.is_empty() {
            continue;
        }
        if let Some(t) = line.strip_prefix("title") {
            if t.starts_with(char::is_whitespace) {
                title = unquote(t);
                continue;
            }
        }
        if let Some(r) = line.strip_prefix("x-axis") {
            x = parse_axis(r);
            continue;
        }
        if let Some(r) = line.strip_prefix("y-axis") {
            y = parse_axis(r);
            continue;
        }
        for (is_bar, kw) in [(true, "bar"), (false, "line")] {
            if let Some(rest) = line.strip_prefix(kw) {
                if !rest.starts_with(char::is_whitespace) && !rest.starts_with('[') {
                    continue;
                }
                let rest = rest.trim();
                let (name, data) = match rest.find('[') {
                    Some(b) => (unquote(&rest[..b]), &rest[b + 1..]),
                    None => (String::new(), rest),
                };
                let values: Vec<f64> = data.trim_end_matches(']').split(',').filter_map(|s| s.trim().parse::<f64>().ok()).collect();
                if !values.is_empty() {
                    series.push((is_bar, name, values));
                }
            }
        }
    }
    if series.is_empty() {
        return err("No data series found.");
    }
    let count = series.iter().map(|s| s.2.len()).max().unwrap_or(1).max(x.labels.len()).max(1);
    let labels: Vec<String> = if !x.labels.is_empty() {
        x.labels.clone()
    } else if let Some((lo, hi)) = x.range {
        (0..count).map(|i| fmt_num(lo + (hi - lo) * i as f64 / (count.max(2) - 1) as f64)).collect()
    } else {
        (1..=count).map(|i| i.to_string()).collect()
    };

    // Value range: explicit, otherwise from the data (always including 0).
    let (dmin, dmax) = series.iter().flat_map(|s| s.2.iter().copied()).fold((f64::INFINITY, f64::NEG_INFINITY), |(a, b), v| (a.min(v), b.max(v)));
    let (vmin, vmax, step) = match y.range {
        Some((a, b)) if b > a => (a, b, step_for_range(a, b)),
        _ => {
            let lo = dmin.min(0.0);
            let hi = if dmax > lo { dmax } else { lo + 1.0 };
            let step = nice_step(hi - lo, 5);
            let (a, b) = ((lo / step).floor() * step, (hi / step).ceil() * step);
            (a, b, nice_step(b - a, 5))
        }
    };

    let plot_len = 600.0; // along the category axis
    let plot_dep = 340.0; // along the value axis
    let title_h = if title.is_empty() { 20.0 } else { 50.0 };
    let tick_w = (0..=10)
        .map(|i| text_width(&fmt_num(vmin + step * i as f64), 10.0))
        .fold(20.0_f64, f64::max);
    let cat_w = labels.iter().map(|l| text_width(l, 10.0)).fold(0.0_f64, f64::max);

    // Geometry in screen space.
    let (pl, pt, pw, ph) = if horizontal {
        let left = 30.0 + cat_w + if x.title.is_empty() { 0.0 } else { 20.0 };
        (left, title_h, plot_dep, plot_len * 0.75)
    } else {
        let left = 30.0 + tick_w + if y.title.is_empty() { 0.0 } else { 20.0 };
        (left, title_h, plot_len, plot_dep)
    };
    let w = pl + pw + 30.0;
    let h = pt + ph + 50.0;
    let slot = if horizontal { ph / count as f64 } else { pw / count as f64 };
    // value → position along the value axis
    let vpos = |v: f64| -> f64 {
        let t = ((v - vmin) / (vmax - vmin)).clamp(-0.05, 1.05);
        if horizontal {
            pl + t * pw
        } else {
            pt + ph - t * ph
        }
    };
    let cpos = |i: usize| -> f64 {
        if horizontal {
            pt + slot * (i as f64 + 0.5)
        } else {
            pl + slot * (i as f64 + 0.5)
        }
    };

    let mut svg = svg_start(w, h);
    if !title.is_empty() {
        svg.push_str(&format!(
            r##"<text x="{}" y="30" text-anchor="middle" font-size="16" font-weight="600" class="d-t">{}</text>"##,
            n(w / 2.0), esc(&title)
        ));
    }
    // Grid + value ticks.
    let mut v = (vmin / step).ceil() * step;
    let mut guard = 0;
    while v <= vmax + step * 1e-6 && guard < 100 {
        guard += 1;
        let p = vpos(v);
        if horizontal {
            svg.push_str(&format!(r##"<line x1="{p}" y1="{}" x2="{p}" y2="{}" class="d-lg d-dash-sm"/>"##, n(pt), n(pt + ph), p = n(p)));
            svg.push_str(&format!(r##"<text x="{}" y="{}" text-anchor="middle" font-size="10" class="d-tm">{}</text>"##, n(p), n(pt + ph + 16.0), esc(&fmt_num(v))));
        } else {
            svg.push_str(&format!(r##"<line x1="{}" y1="{p}" x2="{}" y2="{p}" class="d-lg d-dash-sm"/>"##, n(pl), n(pl + pw), p = n(p)));
            svg.push_str(&format!(r##"<text x="{}" y="{}" text-anchor="end" font-size="10" class="d-tm">{}</text>"##, n(pl - 8.0), n(p + 3.5), esc(&fmt_num(v))));
        }
        v += step;
    }
    // Category labels.
    for (i, l) in labels.iter().enumerate() {
        let c = cpos(i);
        if horizontal {
            svg.push_str(&format!(r##"<text x="{}" y="{}" text-anchor="end" font-size="10" class="d-tm">{}</text>"##, n(pl - 8.0), n(c + 3.5), esc(l)));
        } else {
            svg.push_str(&format!(r##"<text x="{}" y="{}" text-anchor="middle" font-size="10" class="d-tm">{}</text>"##, n(c), n(pt + ph + 16.0), esc(l)));
        }
    }
    // Axis titles.
    let (cat_title, val_title) = (&x.title, &y.title);
    if horizontal {
        if !val_title.is_empty() {
            svg.push_str(&format!(r##"<text x="{}" y="{}" text-anchor="middle" font-size="11" class="d-tm d-bold">{}</text>"##, n(pl + pw / 2.0), n(pt + ph + 36.0), esc(val_title)));
        }
        if !cat_title.is_empty() {
            svg.push_str(&format!(r##"<text x="14" y="{}" text-anchor="middle" font-size="11" class="d-tm d-bold" transform="rotate(-90 14 {})">{}</text>"##, n(pt + ph / 2.0), n(pt + ph / 2.0), esc(cat_title)));
        }
    } else {
        if !cat_title.is_empty() {
            svg.push_str(&format!(r##"<text x="{}" y="{}" text-anchor="middle" font-size="11" class="d-tm d-bold">{}</text>"##, n(pl + pw / 2.0), n(pt + ph + 36.0), esc(cat_title)));
        }
        if !val_title.is_empty() {
            svg.push_str(&format!(r##"<text x="14" y="{}" text-anchor="middle" font-size="11" class="d-tm d-bold" transform="rotate(-90 14 {})">{}</text>"##, n(pt + ph / 2.0), n(pt + ph / 2.0), esc(val_title)));
        }
    }

    // Bars (grouped side by side), then lines on top.
    let bars: Vec<&(bool, String, Vec<f64>)> = series.iter().filter(|s| s.0).collect();
    let group_w = slot * 0.7;
    let bw = if bars.is_empty() { 0.0 } else { group_w / bars.len() as f64 };
    let zero = vpos(0.0f64.clamp(vmin, vmax));
    for (bi, s) in bars.iter().enumerate() {
        let color = PALETTE[bi % PALETTE.len()];
        for (i, val) in s.2.iter().enumerate().take(count) {
            let c = cpos(i) - group_w / 2.0 + bw * bi as f64;
            let p = vpos(*val);
            let (x0, y0, ww, hh) = if horizontal {
                (zero.min(p), c, (p - zero).abs(), bw * 0.92)
            } else {
                (c, zero.min(p), bw * 0.92, (p - zero).abs())
            };
            svg.push_str(&format!(
                r##"<rect x="{}" y="{}" width="{}" height="{}" rx="2" style="fill:{color};fill-opacity:0.85"/>"##,
                n(x0), n(y0), n(ww), n(hh)
            ));
        }
    }
    let lines_s: Vec<&(bool, String, Vec<f64>)> = series.iter().filter(|s| !s.0).collect();
    for (li, s) in lines_s.iter().enumerate() {
        let color = PALETTE[(li + bars.len()) % PALETTE.len()];
        let pts: Vec<(f64, f64)> = s
            .2
            .iter()
            .enumerate()
            .take(count)
            .map(|(i, v)| if horizontal { (vpos(*v), cpos(i)) } else { (cpos(i), vpos(*v)) })
            .collect();
        let d: Vec<String> = pts.iter().enumerate().map(|(i, p)| format!("{}{},{}", if i == 0 { "M" } else { " L" }, n(p.0), n(p.1))).collect();
        svg.push_str(&format!(r##"<path d="{}" style="fill:none;stroke:{color};stroke-width:2.2"/>"##, d.join("")));
        for p in &pts {
            svg.push_str(&format!(
                r##"<circle cx="{}" cy="{}" r="3.5" style="fill:var(--d-bg, #ffffff);stroke:{color};stroke-width:2"/>"##,
                n(p.0), n(p.1)
            ));
        }
    }
    // Axes.
    if horizontal {
        svg.push_str(&format!(r##"<line x1="{x}" y1="{}" x2="{x}" y2="{}" class="d-lm"/>"##, n(pt), n(pt + ph), x = n(zero)));
    } else {
        svg.push_str(&format!(r##"<line x1="{}" y1="{y}" x2="{}" y2="{y}" class="d-lm"/>"##, n(pl), n(pl + pw), y = n(zero)));
        svg.push_str(&format!(r##"<line x1="{x}" y1="{}" x2="{x}" y2="{}" class="d-lm"/>"##, n(pt), n(pt + ph), x = n(pl)));
    }
    // Legend for named series.
    let named: Vec<(usize, &str)> = series.iter().enumerate().filter(|(_, s)| !s.1.is_empty()).map(|(i, s)| (i, s.1.as_str())).collect();
    if !named.is_empty() {
        let mut lx = pl;
        for (i, name) in named {
            let s = &series[i];
            let idx = if s.0 { bars.iter().position(|b| std::ptr::eq(*b, s)).unwrap_or(0) } else { bars.len() + lines_s.iter().position(|b| std::ptr::eq(*b, s)).unwrap_or(0) };
            let color = PALETTE[idx % PALETTE.len()];
            svg.push_str(&format!(r##"<rect x="{}" y="{}" width="10" height="10" rx="2" style="fill:{color}"/>"##, n(lx), n(pt - 16.0)));
            svg.push_str(&format!(r##"<text x="{}" y="{}" font-size="11" class="d-t">{}</text>"##, n(lx + 14.0), n(pt - 7.0), esc(name)));
            lx += text_width(name, 11.0) + 34.0;
        }
    }
    svg.push_str("</svg>");
    svg
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn explicit_range_gets_a_tick_at_both_ends() {
        assert_eq!(step_for_range(0.0, 120.0), 20.0);
        assert_eq!(step_for_range(0.0, 100.0), 20.0);
        assert_eq!(step_for_range(0.0, 1.0), 0.2);
        // No even split among the nice steps: fall back.
        assert_eq!(step_for_range(0.0, 7.3), nice_step(7.3, 5));
        let svg = render_xychart("", &["y-axis \"n\" 0 --> 120", "bar [10, 20]"]);
        assert!(svg.contains(">120<"), "{svg}");
    }

    #[test]
    fn quoted_axis_title_with_range() {
        let a = parse_axis(r#" "Revenue (in $)" 4000 --> 11000"#);
        assert_eq!(a.title, "Revenue (in $)");
        assert_eq!(a.range, Some((4000.0, 11000.0)));
        let a = parse_axis(" 0 --> 100");
        assert_eq!(a.title, "");
        assert_eq!(a.range, Some((0.0, 100.0)));
        let a = parse_axis(r#" "Months" [jan, "feb", mar]"#);
        assert_eq!(a.title, "Months");
        assert_eq!(a.labels, vec!["jan", "feb", "mar"]);
    }

    #[test]
    fn auto_range_contains_data() {
        let svg = render_xychart("", &["x-axis [a, b, c]", "bar [500, 1200, 800]"]);
        // The largest tick is at least the largest value.
        let max_tick = svg
            .split("class=\"d-tm\">")
            .skip(1)
            .filter_map(|s| s.split('<').next()?.parse::<f64>().ok())
            .fold(0.0_f64, f64::max);
        assert!(max_tick >= 1200.0, "max tick {max_tick}");
    }

    #[test]
    fn horizontal_does_not_panic() {
        let svg = render_xychart("horizontal", &["x-axis [a, b]", "bar [1, 2]", "line [2, 1]"]);
        assert!(svg.contains("<rect"));
    }
}

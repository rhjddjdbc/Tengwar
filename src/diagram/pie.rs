use super::common::{err, esc, n, svg_start, text_width};

/// Distinct slice colours. The first three follow the theme.
pub(crate) const PALETTE: [&str; 10] = [
    "var(--d-accent, #5f7de0)",
    "var(--d-accent2, #d18616)",
    "var(--d-accent3, #10b981)",
    "#e5534b",
    "#9b6ef3",
    "#2ea4b9",
    "#d4a72c",
    "#db61a2",
    "#768390",
    "#57ab5a",
];

/// `pie`, `pie title Pets`, `pie showData title Pets`.
pub(crate) fn render_pie(header: &str, lines: &[&str]) -> String {
    let mut title = String::new();
    let mut show_data = false;
    let mut head = header.trim();
    if let Some(rest) = head.strip_prefix("showData") {
        show_data = true;
        head = rest.trim();
    }
    if let Some(t) = head.strip_prefix("title") {
        title = t.trim().to_string();
    }
    let mut slices: Vec<(String, f64)> = Vec::new();
    for raw in lines {
        let line = raw.trim();
        if line.is_empty() {
            continue;
        }
        if line == "showData" {
            show_data = true;
            continue;
        }
        if let Some(t) = line.strip_prefix("title ") {
            title = t.trim().to_string();
            continue;
        }
        if let Some(colon) = line.rfind(':') {
            let label = line[..colon].trim().trim_matches('"').to_string();
            if let Ok(v) = line[colon + 1..].trim().parse::<f64>() {
                if v.is_finite() && v > 0.0 {
                    slices.push((label, v));
                }
            }
        }
    }
    if slices.is_empty() {
        return err("No data found.");
    }
    let total: f64 = slices.iter().map(|(_, v)| v).sum();

    let r: f64 = 150.0;
    let title_h = if title.is_empty() { 0.0 } else { 40.0 };
    let cx = 30.0 + r;
    let cy = title_h + 24.0 + r;
    let legend_x = cx + r + 40.0;
    let legend_w = slices
        .iter()
        .map(|(l, v)| {
            let extra = if show_data { format!(" [{}]", fmt_num(*v)) } else { String::new() };
            text_width(&format!("{l}{extra} (100.0%)"), 13.0)
        })
        .fold(0.0_f64, f64::max)
        + 40.0;
    let w = legend_x + legend_w + 20.0;
    let h = (cy + r + 30.0).max(title_h + 40.0 + slices.len() as f64 * 24.0);

    let mut svg = svg_start(w, h);
    if !title.is_empty() {
        svg.push_str(&format!(
            r##"<text x="{}" y="30" text-anchor="middle" font-size="16" font-weight="600" class="d-t">{}</text>"##,
            n(w / 2.0), esc(&title)
        ));
    }
    let mut angle = -std::f64::consts::FRAC_PI_2;
    let mut labels = String::new();
    for (i, (_, v)) in slices.iter().enumerate() {
        let sweep = (v / total) * std::f64::consts::TAU;
        let color = PALETTE[i % PALETTE.len()];
        if sweep >= std::f64::consts::TAU - 1e-6 {
            svg.push_str(&format!(
                r##"<circle cx="{}" cy="{}" r="{}" style="fill:{color};stroke:var(--d-bg, #ffffff);stroke-width:2"/>"##,
                n(cx), n(cy), n(r)
            ));
        } else {
            let end = angle + sweep;
            let (x1, y1) = (cx + r * angle.cos(), cy + r * angle.sin());
            let (x2, y2) = (cx + r * end.cos(), cy + r * end.sin());
            let large = if sweep > std::f64::consts::PI { 1 } else { 0 };
            svg.push_str(&format!(
                r##"<path d="M{},{} L{},{} A{r},{r} 0 {large} 1 {},{} Z" style="fill:{color};stroke:var(--d-bg, #ffffff);stroke-width:2"/>"##,
                n(cx), n(cy), n(x1), n(y1), n(x2), n(y2), r = n(r)
            ));
        }
        if sweep > 0.28 {
            let mid = angle + sweep / 2.0;
            let (lx, ly) = (cx + r * 0.66 * mid.cos(), cy + r * 0.66 * mid.sin());
            labels.push_str(&format!(
                r##"<text x="{}" y="{}" text-anchor="middle" font-size="12" font-weight="600" style="fill:#ffffff">{:.0}%</text>"##,
                n(lx), n(ly + 4.0), v / total * 100.0
            ));
        }
        angle += sweep;
    }
    svg.push_str(&labels);
    let mut ly = cy - (slices.len() as f64 * 24.0) / 2.0;
    for (i, (label, v)) in slices.iter().enumerate() {
        let color = PALETTE[i % PALETTE.len()];
        svg.push_str(&format!(
            r##"<rect x="{}" y="{}" width="14" height="14" rx="3" style="fill:{color}"/>"##,
            n(legend_x), n(ly)
        ));
        let data = if show_data { format!(" [{}]", fmt_num(*v)) } else { String::new() };
        svg.push_str(&format!(
            r##"<text x="{}" y="{}" font-size="13" class="d-t">{}{} <tspan class="d-tm">({:.1}%)</tspan></text>"##,
            n(legend_x + 22.0), n(ly + 12.0), esc(label), esc(&data), v / total * 100.0
        ));
        ly += 24.0;
    }
    svg.push_str("</svg>");
    svg
}

pub(crate) fn fmt_num(v: f64) -> String {
    if (v - v.round()).abs() < 1e-9 && v.abs() < 1e15 {
        format!("{}", v.round() as i64)
    } else {
        let s = format!("{:.2}", v);
        s.trim_end_matches('0').trim_end_matches('.').to_string()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn title_from_header() {
        let svg = render_pie("title Pets adopted", &["\"Dogs\" : 386", "\"Cats\" : 85"]);
        assert!(svg.contains(">Pets adopted<"));
    }

    #[test]
    fn full_slice_is_a_circle() {
        let svg = render_pie("", &["\"All\" : 10", "\"None\" : 0"]);
        assert!(svg.contains("<circle"));
    }

    #[test]
    fn show_data() {
        let svg = render_pie("showData", &["\"A\" : 3", "\"B\" : 1.5"]);
        assert!(svg.contains("[3]") && svg.contains("[1.5]"));
    }
}

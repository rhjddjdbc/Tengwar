use super::common::{esc, err, n, svg_start, text_width};

pub(crate) fn render_quadrant(lines: &[&str]) -> String {
    let mut title = String::new();
    let mut x_axis = ("Low".to_string(), "High".to_string());
    let mut y_axis = ("Low".to_string(), "High".to_string());
    let mut quadrants = [String::new(), String::new(), String::new(), String::new()];
    let mut points: Vec<(String, f64, f64)> = Vec::new();

    for raw in lines {
        let line = raw.trim();
        if line.is_empty() || line.starts_with("quadrantChart") { continue; }
        if let Some(t) = line.strip_prefix("title ") { title = t.trim().to_string(); continue; }
        // `x-axis Low --> High` or just `x-axis Low`.
        if let Some(x) = line.strip_prefix("x-axis ") {
            let p: Vec<&str> = x.split("-->").map(|s| s.trim().trim_matches('"')).collect();
            x_axis = (p[0].into(), p.get(1).copied().unwrap_or("").into());
            continue;
        }
        if let Some(y) = line.strip_prefix("y-axis ") {
            let p: Vec<&str> = y.split("-->").map(|s| s.trim().trim_matches('"')).collect();
            y_axis = (p[0].into(), p.get(1).copied().unwrap_or("").into());
            continue;
        }
        // Mermaid writes `quadrant-1 Expand`; `quadrant-1: Expand` is
        // accepted too. (Only the colon form used to work, so the labels of
        // every real-world chart were missing.)
        if let Some(q) = line.strip_prefix("quadrant-") {
            let digits = q.chars().take_while(|c| c.is_ascii_digit()).count();
            if let Ok(idx) = q[..digits].parse::<usize>() {
                let label = q[digits..].trim_start().trim_start_matches(':').trim().trim_matches('"');
                if (1..=4).contains(&idx) { quadrants[idx - 1] = label.to_string(); }
            }
            continue;
        }
        // A quoted name may itself contain a colon: `"Point: one": [0.3, 0.6]`.
        let colon = if let Some(after) = line.strip_prefix('"') {
            after.find('"').and_then(|q| line[q + 2..].find(':').map(|c| c + q + 2))
        } else {
            line.find(':')
        };
        if let Some(colon) = colon {
            let name = line[..colon].trim().trim_matches('"').to_string();
            let rest = line[colon + 1..].trim();
            // Points may carry styling after the coordinates
            // (`Point A: [0.3, 0.6] radius: 12`), which is ignored here.
            let rest = match rest.find(']') { Some(e) => &rest[..=e], None => rest };
            if let Some(inner) = rest.strip_prefix('[').and_then(|s| s.strip_suffix(']')) {
                let c: Vec<&str> = inner.split(',').map(|s| s.trim()).collect();
                if c.len() == 2 {
                    if let (Ok(x), Ok(y)) = (c[0].parse::<f64>(), c[1].parse::<f64>()) {
                        points.push((name, x, y));
                    }
                }
            }
        }
    }
    if points.is_empty() { return err("No points found."); }

    let size: f64 = 500.0;
    let pad: f64 = 60.0;
    let w = size + pad * 2.0;
    let h = size + pad * 2.0 + if title.is_empty() { 0.0 } else { 40.0 };
    let top = pad + if title.is_empty() { 0.0 } else { 40.0 };

    let mut svg = svg_start(w, h);
    if !title.is_empty() {
        svg.push_str(&format!(
            r##"<text x="{}" y="30" text-anchor="middle" font-size="16" font-weight="600" class="d-t">{}</text>"##,
            w / 2.0, esc(&title)
        ));
    }
    // Where the point labels go (right of the point, or left near the
    // right edge) — needed to keep the quadrant titles clear of them.
    let point_boxes: Vec<(f64, f64, f64, f64, bool)> = points
        .iter()
        .map(|(name, x, y)| {
            let px = pad + x.clamp(0.0, 1.0) * size;
            let py = top + (1.0 - y.clamp(0.0, 1.0)) * size;
            let tw = text_width(name, 11.0);
            let left = px + 10.0 + tw > pad + size;
            let (x0, x1) = if left { (px - 10.0 - tw, px + 6.0) } else { (px - 6.0, px + 10.0 + tw) };
            (x0, py - 8.0, x1, py + 8.0, left)
        })
        .collect();
    let qcls = ["d-b4", "d-b2", "d-b3", "d-b"];
    let qpos: [(f64, f64); 4] = [(0.5, 0.0), (0.0, 0.0), (0.0, 0.5), (0.5, 0.5)];
    for i in 0..4 {
        let (xf, yf) = qpos[i];
        let x = pad + xf * size;
        let y = top + yf * size;
        svg.push_str(&format!(
            r##"<rect x="{x}" y="{y}" width="{}" height="{}" class="{}" fill-opacity="0.5"/>"##,
            size / 2.0, size / 2.0, qcls[i]
        ));
        if quadrants[i].is_empty() {
            continue;
        }
        // Title at the top of the quadrant, or at the bottom when a point
        // label would cover it there.
        let cx = x + size / 4.0;
        let hw = text_width(&quadrants[i], 12.0) * 1.06 / 2.0 + 4.0;
        let free = |ty: f64| point_boxes.iter().all(|b| b.2 < cx - hw || b.0 > cx + hw || b.3 < ty - 12.0 || b.1 > ty + 4.0);
        let ty = if free(y + 20.0) || !free(y + size / 2.0 - 10.0) { y + 20.0 } else { y + size / 2.0 - 10.0 };
        svg.push_str(&format!(
            r##"<text x="{}" y="{}" text-anchor="middle" font-size="12" font-weight="700" class="d-tm">{}</text>"##,
            n(cx), n(ty), esc(&quadrants[i])
        ));
    }
    svg.push_str(&format!(
        r##"<line x1="{}" y1="{top}" x2="{}" y2="{}" class="d-lm"/>"##,
        pad + size / 2.0, pad + size / 2.0, top + size
    ));
    svg.push_str(&format!(
        r##"<line x1="{pad}" y1="{}" x2="{}" y2="{}" class="d-lm"/>"##,
        top + size / 2.0, pad + size, top + size / 2.0
    ));
    svg.push_str(&format!(
        r##"<text x="{}" y="{}" text-anchor="middle" font-size="12" class="d-tm">{}</text>"##,
        pad + size / 4.0, top + size + 20.0, esc(&x_axis.0)
    ));
    svg.push_str(&format!(
        r##"<text x="{}" y="{}" text-anchor="middle" font-size="12" class="d-tm">{}</text>"##,
        pad + size * 3.0 / 4.0, top + size + 20.0, esc(&x_axis.1)
    ));
    svg.push_str(&format!(
        r##"<text x="{}" y="{}" text-anchor="middle" font-size="12" class="d-tm" transform="rotate(-90, {}, {})">{}</text>"##,
        pad - 32.0, top + size * 3.0 / 4.0,
        pad - 32.0, top + size * 3.0 / 4.0,
        esc(&y_axis.0)
    ));
    svg.push_str(&format!(
        r##"<text x="{}" y="{}" text-anchor="middle" font-size="12" class="d-tm" transform="rotate(-90, {}, {})">{}</text>"##,
        pad - 32.0, top + size / 4.0,
        pad - 32.0, top + size / 4.0,
        esc(&y_axis.1)
    ));
    for ((name, x, y), b) in points.iter().zip(&point_boxes) {
        let px = pad + x.clamp(0.0, 1.0) * size;
        let py = top + (1.0 - y.clamp(0.0, 1.0)) * size;
        svg.push_str(&format!(r##"<circle cx="{px}" cy="{py}" r="6" class="d-b4" stroke="var(--d-accent)"/>"##));
        // Labels go right of the point, or left of it where they would
        // run past the right edge of the chart.
        let (lx, anchor) = if b.4 { (px - 10.0, "end") } else { (px + 10.0, "start") };
        svg.push_str(&format!(
            r##"<text x="{}" y="{}" font-size="11" font-weight="500" text-anchor="{anchor}" class="d-t">{}</text>"##,
            n(lx), n(py + 4.0), esc(name)
        ));
    }
    svg.push_str("</svg>");
    svg
}


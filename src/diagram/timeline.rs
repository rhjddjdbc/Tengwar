use super::common::{err, esc, n, svg_start, text_lines, text_width, wrap_text};

pub(crate) fn render_timeline(lines: &[&str]) -> String {
    let mut title = String::new();
    // (section, period, events)
    let mut periods: Vec<(Option<String>, String, Vec<String>)> = Vec::new();
    let mut section: Option<String> = None;

    for raw in lines {
        let line = raw.trim();
        if line.is_empty() {
            continue;
        }
        if let Some(t) = line.strip_prefix("title ") {
            title = t.trim().to_string();
            continue;
        }
        if let Some(s) = line.strip_prefix("section ") {
            section = Some(s.trim().to_string());
            continue;
        }
        let parts: Vec<String> = line.split(':').map(|s| s.trim().to_string()).collect();
        if line.starts_with(':') {
            // Continuation line: more events for the previous period.
            if let Some(p) = periods.last_mut() {
                p.2.extend(parts.into_iter().skip(1).filter(|s| !s.is_empty()));
            }
            continue;
        }
        let period = parts[0].clone();
        let events: Vec<String> = parts.into_iter().skip(1).filter(|s| !s.is_empty()).collect();
        periods.push((section.clone(), period, events));
    }
    if periods.is_empty() {
        return err("No timeline data.");
    }

    let cw: f64 = 190.0;
    let gap: f64 = 18.0;
    let pad: f64 = 30.0;
    let ev_font = 11.5;
    // Wrapped events per period.
    let wrapped: Vec<Vec<Vec<String>>> = periods
        .iter()
        .map(|(_, _, evs)| evs.iter().map(|e| wrap_text(&format!("• {e}"), ev_font, cw - 20.0)).collect())
        .collect();
    let card_h = |i: usize| -> f64 {
        let lines: usize = wrapped[i].iter().map(|l| l.len()).sum();
        let sec = if periods[i].0.is_some() { 14.0 } else { 0.0 };
        (40.0 + sec + lines as f64 * 15.0 + 8.0).max(60.0)
    };
    let above_h = (0..periods.len()).step_by(2).map(card_h).fold(0.0_f64, f64::max);
    let below_h = (1..periods.len()).step_by(2).map(card_h).fold(0.0_f64, f64::max);

    let title_h = if title.is_empty() { 0.0 } else { 40.0 };
    let above_y = title_h + 20.0;
    let line_y = above_y + above_h + 26.0;
    let below_y = line_y + 26.0;
    let w = pad * 2.0 + periods.len() as f64 * cw + (periods.len().saturating_sub(1)) as f64 * gap;
    let h = below_y + below_h + pad;

    let mut svg = svg_start(w, h);
    if !title.is_empty() {
        svg.push_str(&format!(
            r##"<text x="{}" y="30" text-anchor="middle" font-size="16" font-weight="600" class="d-t">{}</text>"##,
            n(w / 2.0), esc(&title)
        ));
    }
    svg.push_str(&format!(
        r##"<line x1="{}" y1="{y}" x2="{}" y2="{y}" class="d-l d-thick"/>"##,
        n(pad), n(w - pad), y = n(line_y)
    ));
    for (i, (sec, period, _)) in periods.iter().enumerate() {
        let x = pad + i as f64 * (cw + gap);
        let ch = card_h(i);
        let up = i % 2 == 0;
        let cy = if up { above_y + above_h - ch } else { below_y };
        let cx = x + cw / 2.0;
        svg.push_str(&format!(
            r##"<line x1="{cx}" y1="{}" x2="{cx}" y2="{}" class="d-lm d-dash-sm"/>"##,
            n(if up { cy + ch } else { line_y }), n(if up { line_y } else { cy }), cx = n(cx)
        ));
        svg.push_str(&format!(r##"<circle cx="{}" cy="{}" r="6" class="d-fg"/>"##, n(cx), n(line_y)));
        svg.push_str(&format!(
            r##"<rect x="{}" y="{}" width="{}" height="{}" rx="8" class="d-b"/>"##,
            n(x), n(cy), n(cw), n(ch)
        ));
        svg.push_str(&format!(
            r##"<text x="{}" y="{}" text-anchor="middle" font-size="13" font-weight="700" class="d-ta">{}</text>"##,
            n(cx), n(cy + 22.0), esc(period)
        ));
        let mut ty = cy + 40.0;
        if let Some(s) = sec {
            svg.push_str(&format!(
                r##"<text x="{}" y="{}" text-anchor="middle" font-size="10" class="d-tm">{}</text>"##,
                n(cx), n(cy + 35.0), esc(s)
            ));
            ty += 14.0;
        }
        for ev in &wrapped[i] {
            let block_h = ev.len() as f64 * 15.0;
            svg.push_str(&text_lines(x + 12.0, ty + block_h / 2.0 - 2.0, ev, ev_font, r##"text-anchor="start" class="d-t""##));
            ty += block_h;
        }
        let _ = text_width;
    }
    svg.push_str("</svg>");
    svg
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn continuation_lines_append_events() {
        let svg = render_timeline(&["2002 : LinkedIn", "2004 : Facebook", "     : Google", "2005 : Youtube"]);
        // three periods → three markers on the axis
        assert_eq!(svg.matches(r#"r="6""#).count(), 3);
        assert!(svg.contains("Google"));
    }

    #[test]
    fn all_events_are_shown() {
        let svg = render_timeline(&["2020 : a : b : c : d : e"]);
        for e in ["• a", "• b", "• c", "• d", "• e"] {
            assert!(svg.contains(e), "{e}");
        }
    }
}

use super::common::{err, esc, n, svg_start, text_width};

/// User journey. Accepts the Mermaid syntax `Task name: 5: Actor, Actor`
/// and, for backwards compatibility, the inverted `5: Task name: Actor`.
pub(crate) fn render_journey(lines: &[&str]) -> String {
    let mut title = String::new();
    let mut sections: Vec<(String, Vec<(String, i32, Vec<String>)>)> = Vec::new();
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
            sections.push((s.trim().to_string(), Vec::new()));
            continue;
        }
        let parts: Vec<&str> = line.split(':').map(|s| s.trim()).collect();
        if parts.len() < 2 {
            continue;
        }
        let (name, score, actors) = if let Ok(s) = parts[1].parse::<i32>() {
            (parts[0], s, parts.get(2).copied().unwrap_or(""))
        } else if let Ok(s) = parts[0].parse::<i32>() {
            (parts[1], s, parts.get(2).copied().unwrap_or(""))
        } else {
            continue;
        };
        let actors: Vec<String> = actors.split(',').map(|s| s.trim().to_string()).filter(|s| !s.is_empty()).collect();
        if sections.is_empty() {
            sections.push((String::new(), Vec::new()));
        }
        sections.last_mut().unwrap().1.push((name.to_string(), score.clamp(0, 5), actors));
    }
    sections.retain(|(_, t)| !t.is_empty());
    if sections.is_empty() {
        return err("No journey data.");
    }

    let row_h: f64 = 34.0;
    let pad: f64 = 24.0;
    let label_w = sections
        .iter()
        .flat_map(|(s, t)| std::iter::once(text_width(s, 13.0)).chain(t.iter().map(|x| text_width(&x.0, 13.0) + 14.0)))
        .fold(80.0_f64, f64::max)
        .min(320.0)
        + 20.0;
    let bar_w: f64 = 360.0;
    let actors_w = sections
        .iter()
        .flat_map(|(_, t)| t.iter().map(|x| text_width(&x.2.join(", "), 11.0)))
        .fold(0.0_f64, f64::max);
    let total: usize = sections.iter().map(|(_, t)| t.len()).sum();
    let title_h = if title.is_empty() { 0.0 } else { 40.0 };
    let w = pad * 2.0 + label_w + bar_w + 60.0 + actors_w;
    let h = pad * 2.0 + title_h + sections.len() as f64 * 28.0 + total as f64 * row_h;

    let mut svg = svg_start(w, h);
    let mut y = pad;
    if !title.is_empty() {
        svg.push_str(&format!(
            r##"<text x="{}" y="{}" text-anchor="middle" font-size="16" font-weight="600" class="d-t">{}</text>"##,
            n(w / 2.0), n(y + 12.0), esc(&title)
        ));
        y += title_h;
    }
    let colors = ["#ef4444", "#ef4444", "#f97316", "#fbbf24", "#84cc16", "#22c55e"];
    let faces = ["☹", "☹", "☹", "😐", "🙂", "😀"];
    let bx = pad + label_w;
    for (sname, tasks) in &sections {
        if !sname.is_empty() {
            svg.push_str(&format!(
                r##"<text x="{pad}" y="{}" font-size="13" font-weight="700" class="d-ta">{}</text>"##,
                n(y + 18.0), esc(sname), pad = n(pad)
            ));
        }
        y += 28.0;
        for (name, score, actors) in tasks {
            let cy = y + row_h / 2.0;
            svg.push_str(&format!(
                r##"<text x="{}" y="{}" font-size="13" class="d-t">{}</text>"##,
                n(pad + 14.0), n(cy + 4.0), esc(name)
            ));
            svg.push_str(&format!(
                r##"<rect x="{}" y="{}" width="{}" height="14" rx="7" class="d-lg" style="fill:var(--d-grid, #e6e8eb)"/>"##,
                n(bx), n(cy - 7.0), n(bar_w)
            ));
            let s = *score as usize;
            let fw = bar_w * (*score).max(0) as f64 / 5.0;
            if fw > 0.0 {
                svg.push_str(&format!(
                    r##"<rect x="{}" y="{}" width="{}" height="14" rx="7" style="fill:{}"/>"##,
                    n(bx), n(cy - 7.0), n(fw), colors[s]
                ));
            }
            svg.push_str(&format!(
                r##"<text x="{}" y="{}" font-size="13" class="d-t">{} {}</text>"##,
                n(bx + bar_w + 12.0), n(cy + 5.0), faces[s], score
            ));
            if !actors.is_empty() {
                svg.push_str(&format!(
                    r##"<text x="{}" y="{}" font-size="11" class="d-tm">{}</text>"##,
                    n(bx + bar_w + 58.0), n(cy + 4.0), esc(&actors.join(", "))
                ));
            }
            y += row_h;
        }
    }
    svg.push_str("</svg>");
    svg
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mermaid_syntax() {
        let svg = render_journey(&["title My day", "section Work", "Make tea: 5: Me", "Do work: 1: Me, Cat"]);
        assert!(svg.contains(">Make tea<") && svg.contains(">Do work<") && svg.contains("Me, Cat"));
    }

    #[test]
    fn legacy_syntax_still_works() {
        let svg = render_journey(&["section Morning", "5: Coffee: Me"]);
        assert!(svg.contains(">Coffee<"));
    }
}

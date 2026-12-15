use super::common::{err, esc, n, svg_start, text_lines, unquote, wrap_text};

#[derive(Default, Debug, Clone)]
struct Card {
    text: String,
    assigned: String,
    ticket: String,
    priority: String,
}

/// `id[Text]@{ assigned: 'x', priority: 'High' }` → (text, metadata)
fn parse_item(raw: &str) -> Card {
    let mut s = raw.trim().to_string();
    let mut card = Card::default();
    if let Some(at) = s.find("@{") {
        let meta = s[at + 2..].trim_end().trim_end_matches('}').to_string();
        for part in meta.split(',') {
            if let Some((k, v)) = part.split_once(':') {
                let v = v.trim().trim_matches(|c| c == '\'' || c == '"').to_string();
                match k.trim() {
                    "assigned" => card.assigned = v,
                    "ticket" => card.ticket = v,
                    "priority" => card.priority = v,
                    _ => {}
                }
            }
        }
        s.truncate(at);
    }
    let s = s.trim();
    // Optional id before the bracket: `docs[Text]`, `[Text]`, `id(Text)`.
    let text = match s.find(|c| c == '[' || c == '(' || c == '{') {
        Some(b) if s.ends_with([']', ')', '}']) && s[..b].chars().all(|c| c.is_alphanumeric() || c == '_' || c == '-') => {
            unquote(&s[b + 1..s.len() - 1])
        }
        _ => s.to_string(),
    };
    card.text = text;
    card
}

pub(crate) fn render_kanban(lines: &[&str]) -> String {
    let mut columns: Vec<(String, Vec<Card>)> = Vec::new();
    let mut column_indent: Option<usize> = None;
    for raw in lines {
        if raw.trim().is_empty() {
            continue;
        }
        let indent = raw.chars().take_while(|c| c.is_whitespace()).count();
        let col_indent = *column_indent.get_or_insert(indent);
        let item = parse_item(raw);
        if indent <= col_indent {
            columns.push((item.text, Vec::new()));
        } else if let Some(c) = columns.last_mut() {
            c.1.push(item);
        }
    }
    if columns.is_empty() {
        return err("No kanban data.");
    }

    let col_w: f64 = 230.0;
    let col_gap: f64 = 16.0;
    let pad: f64 = 24.0;
    let header_h: f64 = 40.0;
    let font = 12.0;
    let wrapped: Vec<Vec<(Vec<String>, f64)>> = columns
        .iter()
        .map(|(_, cards)| {
            cards
                .iter()
                .map(|c| {
                    let lines = wrap_text(&c.text, font, col_w - 44.0);
                    let meta = !c.assigned.is_empty() || !c.ticket.is_empty();
                    let h = lines.len() as f64 * 15.0 + 18.0 + if meta { 16.0 } else { 0.0 };
                    (lines, h.max(38.0))
                })
                .collect()
        })
        .collect();
    let col_h = wrapped
        .iter()
        .map(|cs| header_h + cs.iter().map(|c| c.1 + 8.0).sum::<f64>() + 8.0)
        .fold(header_h + 40.0, f64::max);
    let w = pad * 2.0 + columns.len() as f64 * col_w + (columns.len() - 1) as f64 * col_gap;
    let h = pad * 2.0 + col_h;

    let mut svg = svg_start(w, h);
    for (i, (name, cards)) in columns.iter().enumerate() {
        let x = pad + i as f64 * (col_w + col_gap);
        svg.push_str(&format!(
            r##"<rect x="{}" y="{}" width="{}" height="{}" rx="10" class="d-b4" style="fill-opacity:0.35"/>"##,
            n(x), n(pad), n(col_w), n(col_h)
        ));
        svg.push_str(&format!(
            r##"<text x="{}" y="{}" font-size="13" font-weight="700" class="d-ta">{}</text>"##,
            n(x + 14.0), n(pad + 25.0), esc(name)
        ));
        svg.push_str(&format!(
            r##"<text x="{}" y="{}" text-anchor="end" font-size="11" class="d-tm">{}</text>"##,
            n(x + col_w - 14.0), n(pad + 25.0), cards.len()
        ));
        let mut cy = pad + header_h;
        for (k, card) in cards.iter().enumerate() {
            let (lines, ch) = (&wrapped[i][k].0, wrapped[i][k].1);
            svg.push_str(&format!(
                r##"<rect x="{}" y="{}" width="{}" height="{}" rx="6" class="d-b" style="fill:var(--d-bg, #ffffff)"/>"##,
                n(x + 10.0), n(cy), n(col_w - 20.0), n(ch)
            ));
            let prio = card.priority.to_lowercase();
            let pcolor = match prio.as_str() {
                "very high" => Some("#dc2626"),
                "high" => Some("#f97316"),
                "low" => Some("#22c55e"),
                "very low" => Some("#94a3b8"),
                "" => None,
                _ => Some("#fbbf24"),
            };
            if let Some(c) = pcolor {
                svg.push_str(&format!(
                    r##"<rect x="{}" y="{}" width="4" height="{}" rx="2" style="fill:{c}"/>"##,
                    n(x + 10.0), n(cy), n(ch)
                ));
            }
            let text_h = lines.len() as f64 * 15.0;
            svg.push_str(&text_lines(x + 22.0, cy + 9.0 + text_h / 2.0, lines, font, r##"text-anchor="start" class="d-t""##));
            let meta: Vec<&str> = [card.ticket.as_str(), card.assigned.as_str()].into_iter().filter(|s| !s.is_empty()).collect();
            if !meta.is_empty() {
                svg.push_str(&format!(
                    r##"<text x="{}" y="{}" font-size="10" class="d-tm">{}</text>"##,
                    n(x + 22.0), n(cy + ch - 9.0), esc(&meta.join(" · "))
                ));
            }
            cy += ch + 8.0;
        }
    }
    svg.push_str("</svg>");
    svg
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mermaid_node_syntax() {
        assert_eq!(parse_item("docs[Create Blog]").text, "Create Blog");
        assert_eq!(parse_item("[In progress]").text, "In progress");
        let c = parse_item("id8[Design grammar]@{ assigned: 'knsv', priority: 'High' }");
        assert_eq!((c.text.as_str(), c.assigned.as_str(), c.priority.as_str()), ("Design grammar", "knsv", "High"));
        assert_eq!(parse_item("Plain task").text, "Plain task");
    }
}

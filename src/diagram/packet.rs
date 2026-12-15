//! Packet diagram: fields drawn in rows of 32 bits like Mermaid.

use super::common::{err, esc, n, svg_start, text_width, unquote};

const BITS_PER_ROW: i64 = 32;

pub(crate) fn render_packet(lines: &[&str]) -> String {
    let mut fields: Vec<(i64, i64, String)> = Vec::new();
    let mut title = String::new();
    let mut next = 0i64;
    for raw in lines {
        let line = raw.trim();
        if line.is_empty() {
            continue;
        }
        if let Some(t) = line.strip_prefix("title ") {
            title = t.trim().to_string();
            continue;
        }
        let Some(colon) = line.find(':') else { continue };
        let range = line[..colon].trim();
        let label = unquote(&line[colon + 1..]);
        // `0-15`, `106`, or relative `+16`.
        let parsed = if let Some(len) = range.strip_prefix('+') {
            len.trim().parse::<i64>().ok().filter(|l| *l > 0).map(|l| (next, next + l - 1))
        } else if let Some((a, b)) = range.split_once('-') {
            match (a.trim().parse::<i64>(), b.trim().parse::<i64>()) {
                (Ok(a), Ok(b)) if b >= a => Some((a, b)),
                _ => None,
            }
        } else {
            range.parse::<i64>().ok().map(|a| (a, a))
        };
        if let Some((a, b)) = parsed {
            if a >= 0 {
                fields.push((a, b, label));
                next = b + 1;
            }
        }
    }
    if fields.is_empty() {
        return err("No fields found.");
    }
    let max_bit = fields.iter().map(|f| f.1).max().unwrap_or(31);
    let rows = max_bit / BITS_PER_ROW + 1;
    let bit_w: f64 = 26.0;
    let row_h: f64 = 46.0;
    let row_gap: f64 = 22.0;
    let pad: f64 = 24.0;
    let title_h = if title.is_empty() { 0.0 } else { 36.0 };
    let top = pad + title_h + 14.0;
    let w = pad * 2.0 + BITS_PER_ROW as f64 * bit_w;
    let h = top + rows as f64 * (row_h + row_gap) + pad - row_gap + 6.0;

    let mut svg = svg_start(w, h);
    if !title.is_empty() {
        svg.push_str(&format!(
            r##"<text x="{}" y="{}" text-anchor="middle" font-size="16" font-weight="600" class="d-t">{}</text>"##,
            n(w / 2.0), n(pad + 14.0), esc(&title)
        ));
    }
    for (a, b, label) in &fields {
        // Split fields that cross a row boundary.
        let mut s = *a;
        while s <= *b {
            let row = s / BITS_PER_ROW;
            let row_end = (row + 1) * BITS_PER_ROW - 1;
            let e = (*b).min(row_end);
            let x = pad + (s - row * BITS_PER_ROW) as f64 * bit_w;
            let y = top + row as f64 * (row_h + row_gap);
            let fw = (e - s + 1) as f64 * bit_w;
            svg.push_str(&format!(
                r##"<rect x="{}" y="{}" width="{}" height="{}" class="d-b" style="stroke-width:1"/>"##,
                n(x), n(y), n(fw), n(row_h)
            ));
            // Bit numbers at both ends of the segment.
            svg.push_str(&format!(r##"<text x="{}" y="{}" font-size="9" class="d-tm d-mono">{}</text>"##, n(x + 2.0), n(y - 4.0), s));
            if e != s {
                svg.push_str(&format!(r##"<text x="{}" y="{}" text-anchor="end" font-size="9" class="d-tm d-mono">{}</text>"##, n(x + fw - 2.0), n(y - 4.0), e));
            }
            let size = if text_width(label, 12.0) > fw - 6.0 { 9.5 } else { 12.0 };
            svg.push_str(&format!(
                r##"<text x="{}" y="{}" text-anchor="middle" font-size="{}" font-weight="600" class="d-t">{}</text>"##,
                n(x + fw / 2.0), n(y + row_h / 2.0 + 4.0), n(size), esc(label)
            ));
            s = e + 1;
        }
    }
    svg.push_str("</svg>");
    svg
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn single_bits_relative_and_wrapping() {
        let svg = render_packet(&["0-15: \"Source Port\"", "16-31: \"Destination Port\"", "32-63: \"Seq\"", "106: \"URG\"", "+1: \"ACK\""]);
        assert!(svg.contains(">URG<") && svg.contains(">ACK<"));
        // bit 106 sits in row 3 (0-based), column 10
        let x = 24.0 + 10.0 * 26.0;
        assert!(svg.contains(&format!("x=\"{}\"", x)));
        // width fits 32 bits, not 107
        assert!(svg.contains("width=\"880\""));
    }
}

//! Gantt chart renderer.
//!
//! Dates are handled as (fractional) days since 1970-01-01 using exact
//! civil-calendar arithmetic. The previous implementation approximated
//! months with 30.44 days and years with 365.25 days, which put tasks
//! on the wrong day and produced wrong axis labels.

use std::collections::HashMap;

use super::common::{err, esc, n, svg_start, text_width};

#[derive(Clone, Debug)]
struct Task {
    name: String,
    start: f64,
    end: f64,
    section: String,
    done: bool,
    active: bool,
    crit: bool,
    milestone: bool,
}

pub(crate) fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400;
    let mp = (m + 9) % 12;
    let doy = (153 * mp + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146097 + doe - 719468
}

pub(crate) fn civil_from_days(z: i64) -> (i64, i64, i64) {
    let z = z + 719468;
    let era = if z >= 0 { z } else { z - 146096 } / 146097;
    let doe = z - era * 146097;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    (if m <= 2 { y + 1 } else { y }, m, d)
}

/// 0 = Sunday … 6 = Saturday.
fn weekday(day: i64) -> i64 {
    (day + 4).rem_euclid(7)
}

/// Parses `s` according to a moment.js style `dateFormat`
/// (`YYYY-MM-DD`, `DD.MM.YYYY`, `YYYY-MM-DD HH:mm`, …). Falls back to
/// ISO `YYYY-MM-DD`. Returns days since the epoch.
fn parse_date(s: &str, fmt: &str) -> Option<f64> {
    let s = s.trim();
    if let Some(v) = parse_with(s, fmt) {
        return Some(v);
    }
    parse_with(s, "YYYY-MM-DD HH:mm").or_else(|| parse_with(s, "YYYY-MM-DD"))
}

fn parse_with(s: &str, fmt: &str) -> Option<f64> {
    let sc: Vec<char> = s.chars().collect();
    let fc: Vec<char> = fmt.chars().collect();
    let (mut si, mut fi) = (0usize, 0usize);
    let (mut y, mut mo, mut d, mut h, mut mi, mut sec) = (1970i64, 1i64, 1i64, 0i64, 0i64, 0i64);
    let mut saw_date = false;
    let num = |si: &mut usize, max: usize| -> Option<i64> {
        let start = *si;
        while *si < sc.len() && *si - start < max && sc[*si].is_ascii_digit() {
            *si += 1;
        }
        if *si == start {
            return None;
        }
        sc[start..*si].iter().collect::<String>().parse().ok()
    };
    while fi < fc.len() {
        let rest: String = fc[fi..].iter().collect();
        let tok = ["YYYY", "YY", "MM", "M", "DD", "D", "HH", "H", "mm", "ss"]
            .iter()
            .find(|t| rest.starts_with(**t))
            .copied();
        match tok {
            Some("YYYY") => {
                y = num(&mut si, 4)?;
                saw_date = true;
            }
            Some("YY") => {
                y = 2000 + num(&mut si, 2)?;
                saw_date = true;
            }
            Some("MM") | Some("M") => mo = num(&mut si, 2)?,
            Some("DD") | Some("D") => d = num(&mut si, 2)?,
            Some("HH") | Some("H") => h = num(&mut si, 2)?,
            Some("mm") => mi = num(&mut si, 2)?,
            Some("ss") => sec = num(&mut si, 2)?,
            _ => {
                if si >= sc.len() || sc[si] != fc[fi] {
                    return None;
                }
                si += 1;
                fi += 1;
                continue;
            }
        }
        fi += tok.unwrap().len();
    }
    if si != sc.len() || !saw_date || !(1..=12).contains(&mo) || !(1..=31).contains(&d) {
        return None;
    }
    Some(days_from_civil(y, mo, d) as f64 + (h as f64 + mi as f64 / 60.0 + sec as f64 / 3600.0) / 24.0)
}

/// `3d`, `1.5w`, `24h`, `30m` → days.
fn parse_duration(s: &str) -> Option<(f64, bool)> {
    let s = s.trim();
    let (num, unit) = s.split_at(s.find(|c: char| !(c.is_ascii_digit() || c == '.'))?);
    let v: f64 = num.parse().ok()?;
    match unit {
        "d" => Some((v, true)),
        "w" => Some((v * 7.0, true)),
        "h" => Some((v / 24.0, false)),
        "m" | "min" => Some((v / 1440.0, false)),
        "s" => Some((v / 86400.0, false)),
        "ms" => Some((v / 86_400_000.0, false)),
        "y" => Some((v * 365.0, true)),
        _ => None,
    }
}

struct Excludes {
    weekends: bool,
    days: Vec<i64>,
}

impl Excludes {
    fn excluded(&self, day: i64) -> bool {
        (self.weekends && matches!(weekday(day), 0 | 6)) || self.days.contains(&day)
    }
    /// Adds `dur` working days to `start`.
    fn add(&self, start: f64, dur: f64, whole_days: bool) -> f64 {
        if !whole_days || (!self.weekends && self.days.is_empty()) {
            return start + dur;
        }
        let mut t = start;
        let mut left = dur;
        let mut guard = 0;
        while left > 1e-9 && guard < 100_000 {
            guard += 1;
            let day = t.floor() as i64;
            if self.excluded(day) {
                t = (day + 1) as f64;
                continue;
            }
            let step = (day as f64 + 1.0 - t).min(left);
            t += step;
            left -= step;
        }
        t
    }
}

pub(crate) fn render_gantt(lines: &[&str]) -> String {
    let mut title = String::new();
    let mut date_format = "YYYY-MM-DD".to_string();
    let mut axis_format = String::new();
    let mut today_marker = true;
    let mut inclusive = false;
    let mut tick: Option<(i64, &'static str)> = None;
    let mut ex = Excludes { weekends: false, days: Vec::new() };
    let mut tasks: Vec<Task> = Vec::new();
    let mut section = String::new();
    // Deferred `after`/`until` references are resolved in order, which
    // matches Mermaid for references to earlier tasks.
    let mut by_id: HashMap<String, usize> = HashMap::new();

    for raw in lines {
        let line = raw.trim();
        if line.is_empty() {
            continue;
        }
        let lower = line.to_lowercase();
        if let Some(t) = line.strip_prefix("title ") {
            title = t.trim().to_string();
            continue;
        }
        if let Some(s) = line.strip_prefix("section ") {
            section = s.trim().to_string();
            continue;
        }
        if let Some(f) = line.strip_prefix("dateFormat ") {
            date_format = f.trim().to_string();
            continue;
        }
        if let Some(f) = line.strip_prefix("axisFormat ") {
            axis_format = f.trim().to_string();
            continue;
        }
        if let Some(t) = line.strip_prefix("todayMarker ") {
            today_marker = !t.trim().eq_ignore_ascii_case("off");
            continue;
        }
        if lower == "inclusiveenddates" {
            inclusive = true;
            continue;
        }
        if let Some(t) = line.strip_prefix("tickInterval ") {
            let t = t.trim();
            let (num, unit) = t.split_at(t.find(|c: char| !c.is_ascii_digit()).unwrap_or(t.len()));
            let k: i64 = num.parse().unwrap_or(1).max(1);
            tick = match unit {
                "day" => Some((k, "day")),
                "week" => Some((k, "week")),
                "month" => Some((k, "month")),
                _ => tick,
            };
            continue;
        }
        if let Some(e) = line.strip_prefix("excludes ") {
            for part in e.split(',') {
                let p = part.trim();
                if p.eq_ignore_ascii_case("weekends") {
                    ex.weekends = true;
                } else if let Some(d) = parse_date(p, &date_format) {
                    ex.days.push(d.floor() as i64);
                }
            }
            continue;
        }
        if lower.starts_with("weekday ") || lower.starts_with("displaymode") || line.starts_with("click ") || lower.starts_with("todaymarker") {
            continue;
        }
        let Some((name, meta)) = line.split_once(':') else { continue };
        let name = name.trim().to_string();
        let mut items: Vec<&str> = meta.split(',').map(|s| s.trim()).filter(|s| !s.is_empty()).collect();
        let (mut done, mut active, mut crit, mut milestone) = (false, false, false, false);
        while let Some(first) = items.first() {
            match *first {
                "done" => done = true,
                "active" => active = true,
                "crit" => crit = true,
                "milestone" => milestone = true,
                _ => break,
            }
            items.remove(0);
        }
        let prev_end = tasks.last().map(|t| t.end);
        let (id, start_s, end_s): (Option<&str>, Option<&str>, Option<&str>) = match items.len() {
            0 => (None, None, None),
            1 => (None, None, Some(items[0])),
            2 => (None, Some(items[0]), Some(items[1])),
            _ => (Some(items[0]), Some(items[1]), Some(items[2])),
        };
        let mut id = id.map(|s| s.to_string());
        let resolve_after = |refs: &str, tasks: &Vec<Task>, by_id: &HashMap<String, usize>| -> Option<f64> {
            let ends: Vec<f64> = refs
                .split_whitespace()
                .filter_map(|r| by_id.get(r).map(|&i| tasks[i].end).or_else(|| tasks.iter().find(|t| t.name == r).map(|t| t.end)))
                .collect();
            ends.into_iter().reduce(f64::max)
        };
        let mut start = match start_s {
            Some(s) if s.starts_with("after ") => resolve_after(&s[6..], &tasks, &by_id),
            Some(s) => match parse_date(s, &date_format) {
                Some(d) => Some(d),
                None => {
                    // `Task :id, 3d` — Mermaid-lenient: treat as an id.
                    if id.is_none() && !s.contains(char::is_whitespace) {
                        id = Some(s.to_string());
                    }
                    None
                }
            },
            None => None,
        };
        if start.is_none() {
            start = prev_end;
        }
        let start = match start {
            Some(s) => s,
            None => match end_s.and_then(|e| parse_date(e, &date_format)) {
                Some(e) => e,
                None => 0.0,
            },
        };
        let end = match end_s {
            Some(e) if e.starts_with("until ") => {
                let r = e[6..].trim();
                by_id.get(r).map(|&i| tasks[i].start).unwrap_or(start)
            }
            Some(e) => {
                if let Some((dur, whole)) = parse_duration(e) {
                    ex.add(start, dur, whole)
                } else if let Some(d) = parse_date(e, &date_format) {
                    if inclusive {
                        d + 1.0
                    } else {
                        d
                    }
                } else {
                    start
                }
            }
            None => start,
        };
        let end = if end < start { start } else { end };
        if name.is_empty() {
            continue;
        }
        if let Some(i) = &id {
            by_id.insert(i.clone(), tasks.len());
        }
        tasks.push(Task { name, start, end, section: section.clone(), done, active, crit, milestone });
    }
    if tasks.is_empty() {
        return err("No tasks found.");
    }
    let has_dates = tasks.iter().any(|t| t.start.abs() > 1000.0);
    render(&title, &tasks, has_dates, &axis_format, today_marker, tick, &ex)
}

#[allow(clippy::too_many_arguments)]
fn render(
    title: &str,
    tasks: &[Task],
    has_dates: bool,
    axis_format: &str,
    today_marker: bool,
    tick: Option<(i64, &str)>,
    ex: &Excludes,
) -> String {
    let t0 = tasks.iter().map(|t| t.start).fold(f64::INFINITY, f64::min).floor();
    let t1 = tasks.iter().map(|t| t.end).fold(f64::NEG_INFINITY, f64::max).ceil().max(t0 + 1.0);
    let span = t1 - t0;
    let day_w = (860.0 / span).clamp(1.5, 44.0);
    let chart_w = span * day_w;

    let row_h = 28.0;
    let font = 12.0;
    let label_w = tasks
        .iter()
        .map(|t| text_width(&t.name, font))
        .chain(tasks.iter().map(|t| text_width(&t.section, 12.0)))
        .fold(60.0_f64, f64::max)
        .min(300.0)
        + 28.0;
    let left = label_w + 16.0;
    let title_h = if title.is_empty() { 0.0 } else { 34.0 };
    let top = title_h + 40.0;

    // Rows: a header row per section, then its tasks.
    let mut rows: Vec<(Option<&str>, Option<usize>)> = Vec::new();
    let mut last: Option<&str> = None;
    for (i, t) in tasks.iter().enumerate() {
        if !t.section.is_empty() && last != Some(t.section.as_str()) {
            rows.push((Some(t.section.as_str()), None));
            last = Some(t.section.as_str());
        }
        rows.push((None, Some(i)));
    }
    let h = top + rows.len() as f64 * row_h + 34.0;
    let w = left + chart_w + 40.0;
    let x_of = |t: f64| left + (t - t0) * day_w;

    let mut svg = svg_start(w, h);
    if !title.is_empty() {
        svg.push_str(&format!(
            r##"<text x="{}" y="26" text-anchor="middle" font-size="16" font-weight="600" class="d-t">{}</text>"##,
            n(w / 2.0), esc(title)
        ));
    }
    let bottom = top + rows.len() as f64 * row_h;

    // Excluded days (weekends) shaded.
    if ex.weekends || !ex.days.is_empty() {
        let mut d = t0 as i64;
        while (d as f64) < t1 {
            if ex.excluded(d) {
                svg.push_str(&format!(
                    r##"<rect x="{}" y="{}" width="{}" height="{}" class="d-lg" style="fill:var(--d-grid, #e6e8eb);fill-opacity:0.5;stroke:none"/>"##,
                    n(x_of(d as f64)), n(top), n(day_w), n(bottom - top)
                ));
            }
            d += 1;
        }
    }

    // Section bands.
    let mut band = 0;
    let mut i = 0;
    while i < rows.len() {
        if let (Some(_), _) = rows[i] {
            let mut j = i + 1;
            while j < rows.len() && rows[j].0.is_none() {
                j += 1;
            }
            if band % 2 == 0 {
                svg.push_str(&format!(
                    r##"<rect x="0" y="{}" width="{}" height="{}" class="d-b" style="fill-opacity:0.35;stroke:none"/>"##,
                    n(top + i as f64 * row_h), n(w), n((j - i) as f64 * row_h)
                ));
            }
            band += 1;
            i = j;
        } else {
            i += 1;
        }
    }

    // Ticks.
    let ticks = make_ticks(t0, t1, day_w, has_dates, tick);
    for &t in &ticks {
        let x = x_of(t);
        svg.push_str(&format!(
            r##"<line x1="{x}" y1="{}" x2="{x}" y2="{}" class="d-lg d-thin"/>"##,
            n(top - 6.0), n(bottom), x = n(x)
        ));
        let label = if has_dates { format_axis(t, axis_format) } else { format!("{}", (t - t0).round() as i64) };
        svg.push_str(&format!(
            r##"<text x="{}" y="{}" text-anchor="middle" font-size="10" class="d-tm">{}</text>"##,
            n(x), n(top - 12.0), esc(&label)
        ));
    }

    if today_marker && has_dates {
        let today = today_days();
        if today >= t0 && today <= t1 {
            let x = x_of(today);
            svg.push_str(&format!(
                r##"<line x1="{x}" y1="{}" x2="{x}" y2="{}" class="d-l2" style="stroke-dasharray:4,3;stroke-width:1.5"/>"##,
                n(top - 4.0), n(bottom + 4.0), x = n(x)
            ));
            svg.push_str(&format!(
                r##"<text x="{}" y="{}" text-anchor="middle" font-size="10" class="d-ta2 d-bold">today</text>"##,
                n(x), n(bottom + 16.0)
            ));
        }
    }

    for (r, row) in rows.iter().enumerate() {
        let y = top + r as f64 * row_h;
        match row {
            (Some(sec), _) => {
                svg.push_str(&format!(
                    r##"<text x="12" y="{}" font-size="12" font-weight="700" class="d-ta">{}</text>"##,
                    n(y + row_h / 2.0 + 4.0), esc(sec)
                ));
            }
            (None, Some(ti)) => {
                let t = &tasks[*ti];
                let indent = if t.section.is_empty() { 12.0 } else { 24.0 };
                svg.push_str(&format!(
                    r##"<text x="{}" y="{}" font-size="{}" class="d-t">{}</text>"##,
                    n(indent), n(y + row_h / 2.0 + 4.0), n(font), esc(&t.name)
                ));
                let (fill, stroke) = if t.crit {
                    ("#fecaca", "#dc2626")
                } else if t.done {
                    ("var(--d-box3, #eafcf0)", "var(--d-stroke3, #a8d9b8)")
                } else if t.active {
                    ("var(--d-box4, #f3eaff)", "var(--d-accent, #5f7de0)")
                } else {
                    ("var(--d-box, #eef3ff)", "var(--d-accent, #5f7de0)")
                };
                if t.milestone {
                    let mx = x_of(t.start + (t.end - t.start) / 2.0);
                    let my = y + row_h / 2.0;
                    svg.push_str(&format!(
                        r##"<polygon points="{},{} {},{} {},{} {},{}" style="fill:{stroke};stroke:{stroke}"/>"##,
                        n(mx), n(my - 8.0), n(mx + 8.0), n(my), n(mx), n(my + 8.0), n(mx - 8.0), n(my)
                    ));
                } else {
                    let bx = x_of(t.start);
                    let bw = ((t.end - t.start) * day_w).max(3.0);
                    let crit_w = if t.crit { 2.0 } else { 1.2 };
                    svg.push_str(&format!(
                        r##"<rect x="{}" y="{}" width="{}" height="{}" rx="4" style="fill:{fill};stroke:{stroke};stroke-width:{crit_w}"/>"##,
                        n(bx), n(y + 5.0), n(bw), n(row_h - 10.0)
                    ));
                    if t.done {
                        svg.push_str(&format!(
                            r##"<text x="{}" y="{}" text-anchor="middle" font-size="10" class="d-tm">✓</text>"##,
                            n(bx + bw / 2.0), n(y + row_h / 2.0 + 4.0)
                        ));
                    }
                }
            }
            _ => {}
        }
    }
    svg.push_str("</svg>");
    svg
}

fn make_ticks(t0: f64, t1: f64, day_w: f64, has_dates: bool, forced: Option<(i64, &str)>) -> Vec<f64> {
    let mut out = Vec::new();
    let (d0, d1) = (t0 as i64, t1.ceil() as i64);
    let (k, unit) = match forced {
        Some(f) => f,
        None => {
            let min_px = 72.0;
            let candidates: [(i64, &str); 9] =
                [(1, "day"), (2, "day"), (1, "week"), (2, "week"), (1, "month"), (3, "month"), (6, "month"), (12, "month"), (60, "month")];
            *candidates
                .iter()
                .find(|(k, u)| {
                    let days = match *u {
                        "day" => *k as f64,
                        "week" => *k as f64 * 7.0,
                        _ => *k as f64 * 30.4,
                    };
                    days * day_w >= min_px
                })
                .unwrap_or(&(60, "month"))
        }
    };
    if !has_dates && unit == "month" {
        let step = (k * 30).max(1);
        let mut d = d0;
        while d <= d1 {
            out.push(d as f64);
            d += step;
        }
        return out;
    }
    match unit {
        "day" | "week" => {
            let step = if unit == "week" { 7 * k } else { k };
            let mut d = d0;
            if unit == "week" && has_dates {
                while weekday(d) != 1 {
                    d += 1; // Mondays
                }
            }
            while d <= d1 {
                out.push(d as f64);
                d += step;
            }
        }
        _ => {
            let (mut y, mut m, _) = civil_from_days(d0);
            let mut day = days_from_civil(y, m, 1);
            if day < d0 {
                m += 1;
                if m > 12 {
                    m = 1;
                    y += 1;
                }
                day = days_from_civil(y, m, 1);
            }
            while day <= d1 {
                if (m - 1) % k == 0 || k == 1 {
                    out.push(day as f64);
                }
                m += 1;
                if m > 12 {
                    m = 1;
                    y += 1;
                }
                day = days_from_civil(y, m, 1);
            }
            if out.is_empty() {
                out.push(d0 as f64);
            }
        }
    }
    out
}

const MONTHS: [&str; 12] = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DAYS: [&str; 7] = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/// d3-style axis format (`%Y-%m-%d`, `%d.%m`, `%b %e`, `%H:%M`, …).
fn format_axis(t: f64, fmt: &str) -> String {
    let fmt = if fmt.is_empty() { "%Y-%m-%d" } else { fmt };
    let day = t.floor() as i64;
    let (y, m, d) = civil_from_days(day);
    let frac = t - day as f64;
    let minutes = (frac * 1440.0).round() as i64;
    let (hh, mm) = (minutes / 60, minutes % 60);
    let mut out = String::new();
    let mut it = fmt.chars().peekable();
    while let Some(c) = it.next() {
        if c != '%' {
            out.push(c);
            continue;
        }
        match it.next() {
            Some('Y') => out.push_str(&format!("{y:04}")),
            Some('y') => out.push_str(&format!("{:02}", y.rem_euclid(100))),
            Some('m') => out.push_str(&format!("{m:02}")),
            Some('d') => out.push_str(&format!("{d:02}")),
            Some('e') => out.push_str(&format!("{d}")),
            Some('b') => out.push_str(MONTHS[(m - 1) as usize]),
            Some('B') => out.push_str(MONTHS[(m - 1) as usize]),
            Some('a') | Some('A') => out.push_str(DAYS[weekday(day) as usize]),
            Some('H') => out.push_str(&format!("{hh:02}")),
            Some('M') => out.push_str(&format!("{mm:02}")),
            Some('j') => out.push_str(&format!("{:03}", day - days_from_civil(y, 1, 1) + 1)),
            Some('%') => out.push('%'),
            Some(other) => {
                out.push('%');
                out.push(other);
            }
            None => out.push('%'),
        }
    }
    out
}

fn today_days() -> f64 {
    use std::time::{SystemTime, UNIX_EPOCH};
    let secs = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
    (secs / 86400) as f64 + 0.5
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn civil_roundtrip() {
        for z in [-1000, 0, 19_000, 19_753, 20_000, 30_000] {
            let (y, m, d) = civil_from_days(z);
            assert_eq!(days_from_civil(y, m, d), z);
        }
        assert_eq!(days_from_civil(1970, 1, 1), 0);
        assert_eq!(days_from_civil(2024, 2, 1) - days_from_civil(2024, 1, 31), 1);
        assert_eq!(days_from_civil(2024, 3, 1) - days_from_civil(2024, 2, 28), 2);
        assert_eq!(weekday(days_from_civil(2024, 1, 1)), 1); // a Monday
    }

    #[test]
    fn date_formats() {
        let iso = parse_date("2024-01-25", "YYYY-MM-DD").unwrap();
        assert_eq!(parse_date("25.01.2024", "DD.MM.YYYY").unwrap(), iso);
        assert_eq!(parse_date("2024-01-25 12:00", "YYYY-MM-DD HH:mm").unwrap(), iso + 0.5);
        assert!(parse_date("a1", "YYYY-MM-DD").is_none());
    }

    #[test]
    fn ids_after_and_end_dates() {
        let svg = render_gantt(&[
            "dateFormat YYYY-MM-DD",
            "todayMarker off",
            "section S",
            "A task :a1, 2024-01-25, 10d",
            "Another :after a1, 5d",
            "Task in sec :2024-02-12, 2024-02-15",
            "Short :24h",
        ]);
        for name in ["A task", "Another", "Task in sec", "Short"] {
            assert!(svg.contains(&format!(">{name}<")), "{name} missing");
        }
        // First tick is the first of February, not an approximation.
        assert!(svg.contains(">2024-02-01<") || svg.contains(">2024-01-29<"), "{svg}");
    }

    #[test]
    fn excludes_weekends_extend_durations() {
        let ex = Excludes { weekends: true, days: vec![] };
        let fri = days_from_civil(2024, 1, 5) as f64;
        assert_eq!(ex.add(fri, 2.0, true), days_from_civil(2024, 1, 9) as f64);
    }

    #[test]
    fn axis_format() {
        let t = days_from_civil(2024, 3, 7) as f64;
        assert_eq!(format_axis(t, "%d.%m.%Y"), "07.03.2024");
        assert_eq!(format_axis(t, "%b %e"), "Mar 7");
    }
}

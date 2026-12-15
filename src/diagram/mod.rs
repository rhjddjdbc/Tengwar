//! Diagram rendering module – dispatches Mermaid-like diagram source to specialized SVG renderers.

mod common;
mod layout;
mod class;
mod er;
mod sequence;
mod state;
mod flowchart;
mod xychart;
mod kanban;
mod block;
mod packet;
mod pie;
mod gantt;
mod mindmap;
mod timeline;
mod journey;
mod quadrant;
mod gitgraph;
mod sankey;
mod requirement;
mod c4;
pub mod drawing;
pub mod symbols;

use class::render_class;
use er::render_er;
use sequence::render_sequence;
use state::render_state;
use flowchart::render_flowchart;
use xychart::render_xychart;
use kanban::render_kanban;
use block::render_block;
use packet::render_packet;
use pie::render_pie;
use gantt::render_gantt;
use mindmap::render_mindmap;
use timeline::render_timeline;
use journey::render_journey;
use quadrant::render_quadrant;
use gitgraph::render_gitgraph;
use sankey::render_sankey;
use requirement::render_requirement;
use c4::render_c4;

#[tauri::command]
pub fn render_diagram(code: String) -> Result<String, String> {
    let lines: Vec<&str> = code.lines().collect();
    let mut start = 0;
    let mut fm_title: Option<String> = None;

    // Skip blank lines, `%%` comments / `%%{init}%%` directives and an
    // optional Mermaid front-matter block (`---\ntitle: …\n---`).
    loop {
        while start < lines.len()
            && (lines[start].trim().is_empty() || lines[start].trim_start().starts_with("%%"))
        {
            start += 1;
        }
        if start < lines.len() && lines[start].trim() == "---" {
            let mut j = start + 1;
            while j < lines.len() && lines[j].trim() != "---" {
                if let Some(t) = lines[j].trim().strip_prefix("title:") {
                    fm_title = Some(common::unquote(t));
                }
                j += 1;
            }
            start = (j + 1).min(lines.len());
            continue;
        }
        break;
    }

    let first = lines.get(start).map(|s| s.trim()).unwrap_or("");
    let keyword = first
        .split(|c: char| c.is_whitespace() || c == ';' || c == ':')
        .next()
        .unwrap_or("");
    let header = first[keyword.len()..].trim().trim_start_matches(':').trim();
    let body: Vec<&str> = if start < lines.len() {
        lines[start + 1..]
            .iter()
            .copied()
            .filter(|l| !l.trim_start().starts_with("%%"))
            .collect()
    } else {
        Vec::new()
    };

    // Front-matter titles become a `title` line for the types that know one.
    let titled: Vec<String>;
    let with_title: Vec<&str> = match &fm_title {
        Some(t) => {
            titled = std::iter::once(format!("title {t}"))
                .chain(body.iter().map(|s| s.to_string()))
                .collect();
            titled.iter().map(|s| s.as_str()).collect()
        }
        None => body.clone(),
    };

    if keyword.starts_with("classDiagram") {
        Ok(render_class(&body))
    } else if keyword.starts_with("erDiagram") {
        Ok(render_er(&body))
    } else if keyword.starts_with("sequenceDiagram") {
        Ok(render_sequence(&with_title))
    } else if keyword.starts_with("stateDiagram") {
        Ok(render_state(&body))
    } else if keyword == "flowchart" || keyword == "graph" || keyword.starts_with("flowchart-") {
        Ok(render_flowchart(header, &body))
    } else if keyword == "pie" {
        Ok(render_pie(header, &with_title))
    } else if keyword == "gantt" {
        Ok(render_gantt(&with_title))
    } else if keyword == "mindmap" {
        Ok(render_mindmap(&body))
    } else if keyword == "timeline" {
        Ok(render_timeline(&with_title))
    } else if keyword == "journey" {
        Ok(render_journey(&with_title))
    } else if keyword.starts_with("quadrantChart") {
        Ok(render_quadrant(&with_title))
    } else if keyword.starts_with("gitGraph") {
        Ok(render_gitgraph(header, &body))
    } else if keyword.starts_with("sankey") {
        Ok(render_sankey(&body))
    } else if keyword.starts_with("requirementDiagram") {
        Ok(render_requirement(&body))
    } else if keyword.starts_with("C4") {
        Ok(render_c4(&with_title))
    } else if keyword.starts_with("xychart") {
        Ok(render_xychart(header, &with_title))
    } else if keyword.starts_with("kanban") {
        Ok(render_kanban(&body))
    } else if keyword.starts_with("block") {
        Ok(render_block(&body))
    } else if keyword.starts_with("packet") {
        Ok(render_packet(&with_title))
    } else if keyword == "drawing" {
        Ok(drawing::render_drawing(&lines[start + 1..]))
    } else {
        Err(format!("Unknown diagram type: {}", keyword))
    }
}

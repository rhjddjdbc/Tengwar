//! Smoke tests for every diagram renderer.
//!
//! Each renderer gets a minimal sample. If it returns an error, or
//! produces output without an `<svg>` tag, the test fails. This is
//! the cheapest possible check that an upstream crate update hasn't
//! silently broken a renderer.

use tengwar::diagram::render_diagram;

fn assert_renders(code: &str) {
    let out = render_diagram(code.to_string())
        .unwrap_or_else(|e| panic!("renderer returned Err for:\n{code}\n---\n{e}"));
    assert!(!out.is_empty(), "empty output for:\n{code}");
    assert!(
        out.contains("<svg"),
        "no <svg> in output for:\n{code}\n--- got:\n{out}"
    );
}

#[test] fn class_diagram() {
    assert_renders("classDiagram\n  class Shape {\n    +area() double\n  }");
}

#[test] fn er_diagram() {
    assert_renders("erDiagram\n  A ||--o{ B : \"has\"");
}

#[test] fn sequence_diagram() {
    assert_renders("sequenceDiagram\n  A->>B: hello\n  B-->>A: hi");
}

#[test] fn state_diagram() {
    assert_renders("stateDiagram-v2\n  [*] --> Idle\n  Idle --> Done : finish");
}

#[test] fn flowchart() {
    assert_renders("flowchart TD\n  A[Start] --> B{OK?}\n  B -->|yes| C[Done]");
}

#[test] fn pie() {
    assert_renders("pie title Time\n  \"Work\" : 60\n  \"Rest\" : 40");
}

#[test] fn gantt() {
    assert_renders("gantt\n  title Sprint\n  section A\n  Task :5d");
}

#[test] fn mindmap() {
    assert_renders("mindmap\n  Root\n    Child");
}

#[test] fn timeline() {
    assert_renders("timeline\n  title History\n  Q1 : Kickoff\n  Q2 : Launch");
}

#[test] fn journey() {
    assert_renders("journey\n  title Day\n  section Morning\n    5: Coffee: Me");
}

#[test] fn quadrant() {
    assert_renders("quadrantChart\n  title Priorities\n  x-axis Low --> High\n  A: [0.3, 0.8]");
}

#[test] fn gitgraph() {
    assert_renders("gitGraph\n  commit\n  branch dev\n  checkout dev\n  commit");
}

#[test] fn sankey() {
    assert_renders("sankey-beta\n  A,B,10\n  B,C,5");
}

#[test] fn requirement() {
    assert_renders("requirementDiagram\n  requirement r {\n    id: 1\n    text: ok\n  }");
}

#[test] fn c4_context() {
    assert_renders("C4Context\n  Person(u, \"User\")\n  System(s, \"App\")\n  Rel(u, s, \"uses\")");
}

#[test] fn xychart() {
    assert_renders("xychart-beta\n  x-axis [A, B]\n  bar [1, 2]");
}

#[test] fn kanban() {
    assert_renders("kanban\n  Todo\n    Task 1\n  Done\n    Task 2");
}

#[test] fn block_diagram() {
    assert_renders("block-beta\n  columns 2\n  a[\"A\"] b[\"B\"]");
}

#[test] fn packet() {
    assert_renders("packet-beta\n  title TCP\n  0-15: \"Source Port\"\n  16-31: \"Dest Port\"");
}

#[test]
fn unknown_type_returns_err() {
    let res = render_diagram("notadiagram\nfoo".to_string());
    assert!(res.is_err());
    assert!(res.unwrap_err().contains("Unknown diagram type"));
}

#[test]
fn empty_input_returns_err() {
    assert!(render_diagram("".to_string()).is_err());
}
/* ═══════════════════════════════════════════════════════════════
   Regression tests — each one reproduces a bug that existed before
   the renderer rewrite (inputs are taken from the Mermaid docs).
   ═══════════════════════════════════════════════════════════════ */

fn render(code: &str) -> String {
    render_diagram(code.to_string()).unwrap_or_else(|e| panic!("Err for:\n{code}\n---\n{e}"))
}

#[test] fn flowchart_keeps_nodes_after_labelled_edges() {
    let svg = render("flowchart TD\n  A[Start] --> B{OK?}\n  B -->|yes| C[Done]\n  B -->|no| D[Retry]");
    assert!(svg.contains(">Done<") && svg.contains(">Retry<"), "C and D used to vanish");
    assert!(svg.contains(">yes<") && svg.contains(">no<"));
}

#[test] fn flowchart_text_label_creates_no_phantom_node() {
    let svg = render("flowchart LR\n  C -- maybe --> D");
    assert_eq!(svg.matches("<rect x=").count() - svg.matches("class=\"d-lbl\"").count(), 2, "only C and D are boxes");
}

#[test] fn flowchart_direction_is_honoured() {
    let lr = render("flowchart LR\n  A --> B");
    let td = render("flowchart TD\n  A --> B");
    let size = |s: &str| -> (f64, f64) {
        let w: f64 = s.split("width=\"").nth(1).unwrap().split('"').next().unwrap().parse().unwrap();
        let h: f64 = s.split("height=\"").nth(1).unwrap().split('"').next().unwrap().parse().unwrap();
        (w, h)
    };
    assert!(size(&lr).0 > size(&lr).1, "LR is wider than tall");
    assert!(size(&td).1 > size(&td).0, "TD is taller than wide");
}

#[test] fn flowchart_style_is_applied() {
    let svg = render("flowchart LR\n  A --> B\n  style A fill:#f9f,stroke:#333,stroke-width:4px");
    assert!(svg.contains("fill:#f9f;stroke:#333;stroke-width:4px"));
    assert!(!svg.contains("inherit"), "inline fill:inherit used to override the style");
}

#[test] fn sequence_opt_and_alt_branches_are_rendered() {
    let svg = render("sequenceDiagram\n  opt Extra\n    A->>B: inside opt\n  end\n  alt ok\n    A->>B: first\n  else no\n    A->>B: second\n  end");
    for t in ["inside opt", "first", "second"] {
        assert!(svg.contains(t), "{t} missing");
    }
}

#[test] fn sequence_autonumber_includes_nested_messages() {
    let svg = render("sequenceDiagram\n  autonumber\n  A->>B: a\n  loop L\n    B->>A: b\n  end");
    assert!(svg.contains("1. a") && svg.contains("2. b"));
}

#[test] fn state_start_and_end_are_not_boxes() {
    let svg = render("stateDiagram-v2\n  [*] --> Still\n  Still --> [*]");
    assert!(!svg.contains(">[*]<"));
}

#[test] fn state_alias_label() {
    let svg = render("stateDiagram-v2\n  state \"Long Name\" as LN\n  A --> LN");
    assert!(svg.contains(">Long Name<"));
}

#[test] fn class_diagram_from_relations_only() {
    let svg = render("classDiagram\n  Animal <|-- Duck\n  Animal : +int age");
    assert!(svg.contains(">Animal<") && svg.contains(">Duck<") && svg.contains("+int age"));
}

#[test] fn class_generics() {
    assert!(render("classDiagram\n  class List~T~").contains("List&lt;T&gt;"));
}

#[test] fn er_hyphenated_entities() {
    let svg = render("erDiagram\n  ORDER ||--|{ LINE-ITEM : contains\n  CUSTOMER }|..|{ DELIVERY-ADDRESS : uses");
    assert!(svg.contains(">LINE-ITEM<") && svg.contains(">DELIVERY-ADDRESS<"));
}

#[test] fn c4_elements_inside_boundaries() {
    let svg = render("C4Context\n  Enterprise_Boundary(b0, \"Bank\") {\n    System_Boundary(b1, \"Inner\") {\n      SystemDb(db, \"Mainframe\")\n    }\n  }");
    assert!(svg.contains(">Mainframe<") && svg.contains(">Bank<") && svg.contains(">Inner<"));
}

#[test] fn journey_mermaid_syntax() {
    let svg = render("journey\n  section Work\n    Make tea: 5: Me");
    assert!(svg.contains(">Make tea<"));
}

#[test] fn gantt_after_id_and_end_date() {
    let svg = render("gantt\n  dateFormat YYYY-MM-DD\n  todayMarker off\n  A :a1, 2024-01-25, 10d\n  B :after a1, 5d\n  C :2024-02-12, 2024-02-15");
    assert!(svg.contains(">A<") && svg.contains(">B<") && svg.contains(">C<"));
    assert!(svg.contains(">2024-01-25<"), "axis starts on the real first day");
}

#[test] fn pie_title_on_the_type_line() {
    assert!(render("pie title Pets\n  \"Dogs\" : 3").contains(">Pets<"));
}

#[test] fn packet_single_bit_fields() {
    let svg = render("packet-beta\n  0-31: \"Header\"\n  32: \"URG\"");
    assert!(svg.contains(">URG<"));
}

#[test] fn gitgraph_branch_checks_out() {
    // The commit after `branch develop` lands on develop, so the lane is
    // drawn and the merge commit (ring, r=9) has two parents.
    let svg = render("gitGraph\n  commit\n  branch develop\n  commit\n  checkout main\n  merge develop");
    assert!(svg.contains(">develop<"));
    assert!(svg.contains("r=\"9\""), "merge commit is drawn");
    // main → develop fork and develop → main merge are curved paths.
    assert!(svg.matches(" C").count() >= 2, "{svg}");
}

#[test] fn xychart_quoted_axis_title() {
    let svg = render("xychart-beta\n  x-axis [a, b]\n  y-axis \"Revenue (in $)\" 4000 --> 11000\n  bar [5000, 6000]");
    assert!(svg.contains("Revenue (in $)") && svg.contains(">4000<"));
}

#[test] fn timeline_continuation_lines() {
    let svg = render("timeline\n  2004 : Facebook\n       : Google");
    assert!(svg.contains("Google"));
    assert_eq!(svg.matches("r=\"6\"").count(), 1, "one period, not two");
}

#[test] fn mindmap_icons_are_not_nodes() {
    let svg = render("mindmap\n  root((Root))\n    A\n    ::icon(fa fa-book)\n    id)Cloud(");
    assert!(!svg.contains("fa fa-book") && svg.contains(">Cloud<"));
}

#[test] fn kanban_node_syntax() {
    let svg = render("kanban\n  Todo\n    docs[Write docs]");
    assert!(svg.contains(">Write docs<") && !svg.contains("docs[Write docs]"));
}

#[test] fn requirement_elements() {
    let svg = render("requirementDiagram\n  requirement r {\n    id: 1\n  }\n  element e {\n    type: sim\n  }\n  e - satisfies -> r");
    assert!(svg.contains(">e<") && svg.contains("satisfies"));
}

#[test] fn block_end_is_not_a_block() {
    assert!(!render("block-beta\n  columns 2\n  block:g:2\n    a b\n  end").contains(">end<"));
}

#[test] fn mermaid_comments_and_frontmatter_are_skipped() {
    let svg = render("---\ntitle: Pets\n---\n%% comment\npie\n  \"Dogs\" : 3");
    assert!(svg.contains(">Pets<"));
}

#[test] fn quadrant_labels_use_mermaid_syntax() {
    let svg = render("quadrantChart\n  quadrant-1 Expand\n  quadrant-2: Promote\n  A: [0.3, 0.6]");
    assert!(svg.contains(">Expand<") && svg.contains(">Promote<"), "{svg}");
}

#[test] fn quadrant_quoted_point_name_may_contain_a_colon() {
    // Mermaid allows `"Point: one": [x, y]`; the colon inside the quotes used
    // to be taken as the separator, so no point was found at all.
    let svg = render("quadrantChart\n  \"Point: one\": [0.3, 0.6]\n  Two: [0.7, 0.2]");
    assert!(svg.contains(">Point: one<"), "{svg}");
    assert!(svg.contains(">Two<"), "{svg}");
}

#[test] fn quadrant_point_label_stays_inside_near_the_right_edge() {
    let svg = render("quadrantChart\n  Very long point label: [0.97, 0.5]");
    assert!(svg.contains(r#"text-anchor="end" class="d-t">Very long point label<"#), "{svg}");
}

#[test] fn state_alias_names_composite() {
    let svg = render("stateDiagram-v2\n  state \"Prüfung\" as P\n  [*] --> P\n  state P {\n    [*] --> A\n  }");
    assert!(svg.contains(">Prüfung<") && !svg.contains(">P<"), "{svg}");
}

#[test] fn opposite_flowchart_edges_keep_both_labels_apart() {
    let svg = render("flowchart TD\n  A -->|go| B\n  B -->|back| A");
    // The two label plates must not sit on the same spot: in a TD chart
    // the two edges fan out sideways, so the plates' x differ.
    let xs: Vec<&str> = svg
        .split(r#"class="d-lbl""#)
        .take(2)
        .map(|chunk| chunk.rsplit("<rect x=\"").next().unwrap().split('"').next().unwrap())
        .collect();
    assert_eq!(xs.len(), 2);
    assert_ne!(xs[0], xs[1], "{svg}");
}

#[test] fn xychart_explicit_range_has_top_tick() {
    let svg = render("xychart-beta\n  y-axis \"n\" 0 --> 120\n  bar [10, 20, 30]");
    assert!(svg.contains(">120<"), "{svg}");
}

#[test] fn quadrant_title_moves_away_from_a_point_label() {
    // The point sits right under the title of quadrant 4 (bottom right).
    let svg = render("quadrantChart\n  quadrant-4 Lassen\n  Plugin-System: [0.75, 0.47]");
    let y: f64 = svg.split(">Lassen<").next().unwrap().rsplit("y=\"").next().unwrap().split('"').next().unwrap().parse().unwrap();
    let py: f64 = svg.split(r#"r="6""#).next().unwrap().rsplit("cy=\"").next().unwrap().split('"').next().unwrap().parse().unwrap();
    assert!((y - py).abs() > 30.0, "title y {y}, point y {py}");
}

# Changelog

## Unreleased

### Added

- **Drawing editor (draw.io-style).** Free-form drawings with shapes, connectors that stick to
  shapes, bend points, labels, freehand pen, a style panel, zoom/pan/grid, undo/redo and
  copy/paste. A drawing is stored as plain text in a ` ```drawing ` block of the Markdown file
  (one line per element — see *Drawing format* in the README), so it diffs cleanly in Git.
  - Open it by double-clicking a drawing in the preview, with its **Edit** button, by clicking it
    in the block editor, with **Draw** / `Ctrl+Alt+D` (*Free drawing* in the gallery; with the
    cursor in a drawing it opens that one) or from the command palette (*Insert Drawing*, *Edit
    Drawing or Diagram at Cursor*).
  - Rendered by the same Rust renderer as all diagrams (`src/diagram/drawing.rs`), so the preview,
    the HTML export and the PDF look the same. The editor uses a byte-identical JavaScript port
    (`dist/js/40-drawing.js`).
- **Diagram editor — every diagram type from a table.** **Draw** / `Ctrl+Alt+D` opens a gallery
  with a free drawing and all 19 diagram types (live thumbnails; the filter also knows German
  words like *Kreis*, *Balken*, *Ablauf*). A diagram is filled in like a spreadsheet, with a live
  preview, and inserted as a plain ` ```mermaid ` block.
  - One or more tables per type (e.g. *Boxes* + *Arrows* for flowcharts, *Messages* with
    loops / alternatives / notes + *Participants* for sequence diagrams), option fields (title,
    direction, axes …) and dropdowns for choice columns (shapes, arrow styles, cardinalities, task
    status …).
  - Spreadsheet keys and clipboard: arrows, `Tab`, `Enter`, typing / `F2`, range selection,
    `Delete`, undo / redo, `Alt+↑/↓` to move rows, right-click menu. `Ctrl+V` pastes cells from
    Excel, LibreOffice or Google Sheets (header rows recognised, chart headers become series
    names, pasting into a new diagram replaces the example); `Ctrl+C` copies cells as a table.
  - Lenient input (`1.234,5`, `42 %`, `14.11.2026`, `3 Tage`); links can refer to boxes by text;
    unusable cells are marked red with the reason.
  - Existing diagrams open in the same editor (**Edit** / double-click in the preview or the block
    editor, or **Draw** with the cursor in the block); lines that don't fit a table — styles,
    comments, notes — are kept unchanged. Table models: `dist/js/41-diagram-data.js` (core,
    formulas) with the types in `41-diagram-types-charts.js` and `41-diagram-types-structure.js`,
    editor: `dist/js/42-diagram-editor.js`.
- **Formulas in the diagram tables.** Number columns calculate like a spreadsheet: `=B1*2`,
  `=SUM(B1:B5)` / `=SUMME(B1:B5)`, `=B2:4`, `=√B2`, `=15%*B3`, `=ROUND(B2/3; 1)`; operators
  `+ − × ÷ : ^ % ² ³ √`, 16 functions under English and German names, errors as `#DIV/0!`,
  `#REF!`, `#VALUE!`, `#NAME?`, `#NUM!` with the reason. Formula bar with operator buttons, **Σ**
  (AutoSum) and a function list; column letters; clicking cells or arrow keys insert references
  while a formula is typed (with coloured frames), `F4` toggles `$`; fill handle, `Ctrl+D` /
  `Ctrl+R` and copy & paste move references along and continue series (`1, 2 → 3`, `Jan → Feb`,
  `Q1 → Q2`); references follow inserted, deleted and moved rows. The diagram gets the results,
  the formulas are kept in the block as `%% fx` comment lines that renderers ignore; a result
  edited by hand in the code wins over its formula.
- **Presentation mode** (`F5`, `Shift+F5` from the current slide, **Present** in the tool bar):
  the open file as slides, split at `---` (or, without any, at `#` / `##` headings), rendered
  like the preview on a scaled 16:9 stage with auto-shrinking text, full screen, overview (`O`),
  speaker notes after `Note:` (`N`), black screen (`B`), timer, jump by number, light and dark
  theme. `Esc` returns to the editor at the slide that was showing. (`dist/js/43-presentation.js`)
- **Symbol library for drawings**: 106 symbols in six groups — network & IT, software & cloud,
  flowchart, UML, electrical & logic (IEC and US gates), arrows & signs — with a searchable panel
  (German search words), click / drag / double-click to place, recently used, proportional
  resizing, swapping within a group in the style panel. Symbols are written like shapes
  (`router r1 40,40 56x40 "Edge"`). The data lives in one file, `dist/js/39-drawing-symbols.js`,
  which the editor reads and `src/diagram/symbols.rs` embeds at compile time, so editor and
  preview draw them identically.
- Rendered drawings get an **Edit** button in the diagram toolbar; in the block editor also
  **Text** (edit the block source) — and the block editor now has the SVG/PNG buttons too.
- Shared layered graph layout (`src/diagram/layout.rs`) used by flowchart, state, class, ER,
  requirement, C4 and block diagrams.
- Tests: regression tests for every diagram bug below (`tests/diagram.rs`, unit tests per
  renderer), Markdown tests for drawing blocks, and frontend tests for the drawing format and for
  finding / rewriting drawing blocks (`tests/frontend.html`); tests for the link graph's folder
  groups (`tests/link_graph.rs`); tests for the diagram editor's table models — number, date and
  clipboard parsing and table ⇄ code round trips for every type (`tests/frontend.html`); tests
  for formulas, slide splitting and the symbol library (`tests/frontend.html`) and for every
  symbol — parsing, bounds, scaling, wires on the connection points (`src/diagram/symbols.rs`);
  shortcut documentation vs. key bindings (`tests/docs.rs`); patch output of the Git diffs
  (`src/git.rs`).

- **Settings popup.** **Settings** in the toolbar (or `Ctrl+,`, or *Settings…* in the command
  palette) opens a dialog instead of the long dropdown: theme, sidebar left / right, editor and
  preview side by side or stacked, **editor left or right** (top or bottom), the editor options as
  switches, and links to the theme editor, keyboard shortcuts and templates & journal. Every
  control acts at once and shows the current state.
- **Insert columns in chart tables.** Right-click → *Insert column left / right* (bar & line
  charts, where each column is a series). Cells and formula references right of it move along;
  a range spanning the new column grows (`=SUM(B1:E1)` → `=SUM(B1:F1)`). *Delete series* is now
  called *Delete column*.
- **Small and tiled windows.** The toolbar adapts to narrow windows (e.g. half a screen under
  Sway): first icons only (with tooltips), then without the file name, then without the zoom
  buttons — before, it was cut off and *Layout* / *Settings* could not be opened. Every menu,
  list and popup now stays inside the window: placed below its button or above when there is
  more room, shifted in from the edges, scrolling inside when taller than the window
  (`placePopup` / `keepInWindow` in `01-core.js`, with an observer as safety net for all
  popups). An info toast no longer covers an open menu.
- **Themed lists for `<select>` fields.** WebKitGTK (Tauri on Linux) draws the list of a native
  `<select>` as a light GTK menu, whatever the app theme. All selects (diagram options, drawing
  properties) now open a list in the app's colours instead — mouse, ↑ ↓ Home End PgUp PgDn,
  letters, Enter, Esc, Alt+↓ — and still set the select's value and fire `change`.
- **Tabs per vault.** Each vault keeps its own tabs: switching vaults puts the open tabs away —
  unsaved changes, cursor and active tab included — and brings back the other vault's tabs (or,
  after a restart, the files that were open there). Before, every tab of every vault stayed in
  the tab bar. Reloading the same folder (refresh, file watcher) leaves the tabs alone.
- **New drawing or diagram from inside a block.** With the cursor in a block, **Draw** /
  `Ctrl+Alt+D` edits that block; **Shift**+click **Draw** or `Ctrl+Shift+Alt+D` now opens the
  gallery anyway and inserts the new block below the current one.
- **Git & GPG: signed commits and encrypted vaults.** A *Git & GPG* dialog (git panel, Settings,
  command palette) sets the vault's name and email, commit signing and vault encryption.
  - **Signed commits** with GPG/OpenPGP (`commit.gpgsign`, `user.signingkey`), signed like
    `git commit -S`, so `git verify-commit` and GitHub/GitLab accept them. Signing runs in your
    own `gpg` (`gpg.program` is honoured): keyrings, smartcards and gpg-agent's passphrase cache
    work as usual. Without a usable pinentry, Tengwar asks for the passphrase itself and passes it
    to gpg on stdin — it is never stored or logged.
  - **Vault encryption, compatible with git-crypt:** the whole vault or only `.md` files. Files
    stay plain text in your folder and are encrypted (AES-256-CTR, authenticated) in every commit
    and on the remote. The key is encrypted for the GPG keys you choose
    (`.git-crypt/keys/default/0/<fingerprint>.gpg`); **Unlock** / **Lock** / **Add key** in the
    dialog. A vault set up here unlocks with `git-crypt unlock` and the other way round
    (tested against the git-crypt command line). Diffs show the decrypted text.
  - **Fail-closed:** with the vault locked, staging an encrypted file is refused; a commit stops
    if an encrypted file would be stored in plain text; files with another git filter (e.g. Git
    LFS) are refused with a message instead of being committed unfiltered — libgit2 runs no
    filter drivers, Tengwar runs git-crypt's itself.
  - Commits made before encryption was turned on stay unencrypted in the history; Tengwar does
    not rewrite history.

### Changed

- **Commits use the vault's git identity** (`user.name` / `user.email` from the vault, global or
  system git config) instead of the fixed `Tengwar User <tengwar@local>`. Without one, the
  commit asks you to set it in *Git & GPG*.
- **Pull and branch switch refuse with uncommitted changes.** A fast-forward pull checked out the
  new commit with *force* and silently overwrote local edits; it now says so and stops, like git.
- **Dropdown lists follow their field when the page scrolls** and close once the field is
  scrolled out of sight — closing on every scroll also closed them right after opening (a click
  that scrolled the field into view, touchpad momentum).
- **Formula bar:** the eleven operator buttons (Σ + − × ÷ % √ xʸ x² ( )) moved into the **fx ▾**
  dropdown, above the function list — the bar is now cell reference, dropdown, input.
- **welcome.md is a slide deck.** It still opens as the welcome document, and **F5** now
  presents it: 36 slides — one idea per slide, every diagram type on its own slide, a drawing
  with symbols, a chart whose *Profit* column is a formula, speaker notes on the first slides.
  Before, `F5` gave five slides, two of them shrunk to unreadable 7 px text (all 19 diagrams on
  one slide).
- **gitGraph** is drawn left-to-right by default, like Mermaid (`gitGraph TB:` still works).
- A fence info string may carry extra words: ` ```mermaid title="x" ` is recognised.
- Every diagram in the preview has an **Edit** button (and opens on double-click); rendered
  ` ```mermaid ` blocks carry their position (`data-diagram-index`), like drawings, so an edit
  always lands in the right block.
- Diagram sources may start with front matter (`---\ntitle: …\n---`) and contain `%%` comments.
- The graph window and the drawing editor no longer blur the page behind them. Both redraw on
  every frame while you drag or zoom, and the blurred backdrop was recomposited each time — about
  three times slower (18 → 60 fps) wherever the browser composites without the GPU.
- Link graph colours: the second green of the palette is now pink, so neighbouring folders are
  easier to tell apart.
- `F5` starts a presentation. Where that shortcut doesn't apply (e.g. while typing in a search
  field) it now does nothing — before, it reloaded the window and unsaved text was lost.
- The app may switch its window to full screen (`core:window:allow-set-fullscreen` and
  `allow-is-fullscreen` in `capabilities/default.json`) — used by the presentation mode.
- Diagram tables align cells by their value, like a spreadsheet: numbers and dates right,
  text (e.g. `after a1` in a Gantt start column) left.
- **After-hooks instead of wrapper chains.** Backlinks, outline, front matter, the file count and
  the templates no longer wrap `loadFolder` / `switchToTab` / `saveFile` on `window` one after
  another; they register with `afterHook()` (`01-core.js`). Same order as before, but a hook that
  throws is logged and the others still run — before, one failing panel broke the whole chain
  and the call itself.
- `41-diagram-data.js` (2,400 lines) is split: the core (value parsing, registry, API, formulas)
  stays, the types moved to `41-diagram-types-charts.js` and `41-diagram-types-structure.js`.
  They get their helpers explicitly from `TengwarDiagramData.kit`; every type produces
  byte-identical output to before.
- `./build.sh` now really runs the frontend tests in a headless Chromium / Chrome when one is
  installed and stops on a failure (README and script comment promised this, the script only
  printed a reminder).
- Small de-duplications: backlinks and the link graph share one wikilink extractor, `git_push`
  uses the shared credential callbacks, `git_diff` / `git_diff_last` one patch printer, and the
  front-matter panel the panel-header styles of backlinks and outline.

### Fixed — diagrams

- **Flowchart:** nodes after `-->|label|` were dropped together with their edges (this broke the
  README example); `A -- text --> B` created a phantom node; `TD`/`LR`/`RL`/`BT` were ignored; a
  later definition of a node's label was ignored; `style` / `classDef` turned nodes black; `&`
  chains and the subgraph syntax variants weren't supported; the cylinder shape was drawn with a
  broken path; nested subgraph frames overlapped.
- **Arrowheads** were hidden under the target box in flowchart, class, ER, requirement, C4 and
  block diagrams.
- **Sequence:** `opt` blocks were always empty; `alt` / `par` lost their first branch; autonumber
  only counted top-level messages; arrows were mis-parsed (`A->B: fix -x flag`); messages without
  text and self-messages disappeared; `rect`, `critical`, `break` were missing; activations
  lasted only one row.
- **State:** `[*]` was drawn as a box; `state "X" as Y` and `S : description` were ignored;
  transitions inside composite states were dropped; multi-line notes weren't supported.
- **Class:** relation-only diagrams showed "No classes found"; `Class : member` was ignored;
  inheritance / composition markers sat at the wrong end; generics broke the class declaration.
- **ER:** entity names with hyphens were lost (the official Mermaid example); quotes showed in
  labels; extra spaces broke parsing; cardinality markers were hidden under the boxes.
- **C4:** everything inside a boundary disappeared; `Enterprise_Boundary`, `Rel_D` and the `*_Ext`
  kinds were missing; labels containing parentheses were cut off.
- **Gantt:** approximate date arithmetic put bars and axis labels on wrong days; `after id` never
  matched; tasks with a start *and* end date were dropped; only `d` durations worked; long
  projects made the chart extremely wide.
- **Pie:** the title on the `pie` line was lost; colours were too pale; a 100 % slice was invisible.
- **Journey:** the official syntax produced no tasks.
- **Timeline:** continuation lines and more than three events per period were lost.
- **Mindmap:** `::icon(…)` lines became nodes; cloud / bang / hexagon shapes weren't parsed;
  `<br/>` and text after `|` were mangled; columns overlapped.
- **XY chart:** a quoted axis title broke the value range; there was no automatic range; several
  series overlapped.
- **Sankey:** links skipping a column ended in the wrong column; quoted CSV rows were dropped;
  band thickness was inconsistent.
- **gitGraph:** `branch` didn't check out the new branch; branches weren't connected to their fork
  point; ids with spaces and `order:` were mis-parsed.
- **Kanban:** raw `id[Text]` / `@{ … }` was shown instead of the text.
- **Requirement:** `element` blocks were missing.
- **Block:** `end` was drawn as a block; duplicates; `space` and column spans were unsupported.
- **Packet:** single-bit fields were dropped; rows weren't split at 32 bits.
- **Quadrant chart:** quadrant titles written the Mermaid way (`quadrant-1 Expand`) were ignored —
  only a non-standard `quadrant-1: Expand` worked; point labels ran past the right edge; a point
  label could cover a quadrant title (the title now moves to the bottom of its quadrant).
- **State:** `state "Long name" as Id` did not name the composite state `state Id { … }`.
- **Parallel edges** (flowchart, state, class, ER, requirement): two edges between the same nodes,
  e.g. `A --> B` plus `B --> A`, were drawn on top of each other and one label hid the other. They
  now fan out, as far apart as their labels need.
- **C4:** relationship labels overlapped boundary titles, elements and each other, and elements
  sat too close together for their labels.
- **XY chart:** an explicit range such as `0 --> 120` had no tick at the top of the axis.
- **Quadrant chart:** a quoted point name containing a colon (`"Point: one": [0.3, 0.6]`) broke
  the whole chart ("No points found").
- **Sankey:** labels of middle columns were hard to read where links pass behind them.

### Fixed — link graph

- **Folder colours** came from the *length* of the folder name: folders with names of equal
  length (e.g. `Security` and `Projekte`) shared a colour, and on Windows — where the paths use
  `\` — the whole path length was used, so the colours were effectively random per note. Every
  top-level folder now gets its own group; notes in the vault root share one.
- **2D labels were invisible in light themes** (dark text on the always-dark graph background).
  They now use a fixed light colour with a dark halo.
- **Keys typed while the graph was open went into the document** behind it (the editor kept the
  focus). The graph now takes the focus and gives it back when it closes; `Esc` closes it
  (there was no keyboard way to close it before).
- After switching to a folder without notes (or a failed load), toggling *Labels* redrew the
  previous folder's graph.
- **An unclosed `[[` swallowed the next link:** the graph's link extractor read across line ends,
  so `[[draft` on one line and `[[Plan]]` further down became one link to "draft … [[Plan".
  Links now end at the line end, as in the preview and the backlinks.

### Fixed — editor

- **The caret was drawn beside the text — typing landed somewhere else.** The editor is a
  transparent textarea over the coloured text, and the two laid out text differently:
  - inline code had `padding: 0 3px` in the coloured layer only: 6 px per code span, after two
    spans more than one character;
  - a classic scrollbar (Windows, many GTK themes) made the textarea narrower than the coloured
    layer, so long lines wrapped at different points — in long documents whole lines apart;
  - fonts without a real bold or italic face: WebKit (Tauri on Linux) widens synthesized
    italic and bold. The editor now measures this at start and draws such emphasis
    width-neutral when needed.
  Measured on the rendered pixels in Chromium and WebKitGTK (overlay and classic scrollbars):
  33–82 % of the text pixels were off before, 0 % now. `tests/editor_css.rs` keeps token styles
  from changing character widths; `tests/frontend.html` checks that both layers hold the same
  text and get the same width with a scrollbar.
- **Vim mode with Windows line endings:** in a CRLF file (Windows, git `autocrlf`) the caret
  moved one character per line away from where Vim actually typed — the textarea drops every
  `\r`, the Vim engine counted it. Text is now LF-only in the editor and in Vim; files keep their
  line endings on disk (before, saving silently turned a CRLF file into LF), also after a rename.
- Scrolling the caret into view and the position of the wikilink popup measured too short in
  long documents (about one line per 60) and one line too high when the word at the caret
  wrapped.
- Opening a file of a locked vault says it is encrypted instead of failing with a UTF-8 error.

- **Esc with the right-click menu of a diagram table open** closed the whole editor; it now
  closes the menu first (the same for the function dropdown).
- **Dropdowns closed right after opening** when the toolbar had to scroll to show their button
  (any scroll event closed every menu); scrolling inside a long menu closed it, too.
- **The choice list in a diagram table** opened below the bottom of the window in the lower rows;
  it now opens upwards when there is more room there.
- **Crash recovery brought back too much.** The untouched welcome tab was stored as "unsaved"
  every few seconds; auto-save and *Save As* didn't remove a file's copy, nor did closing a tab
  with *discard*; copies of all vaults were offered in every vault; and restored files opened as
  `name.md (recovered)` without their file, so `Ctrl+S` created a new file of that name. Now
  copies follow the tabs (saved, closed or unchanged → gone), are kept per vault, are offered
  only when that vault is open and only if they differ from the file on disk, and *Restore*
  reopens the real file as unsaved.
- With no file open (last tab closed, vault without tabs) the status bar kept the word and
  character count of the file before.
- **Sidebar on the right:** dragging its edge worked the wrong way round — dragging left (out of
  the sidebar) made it narrower. It now follows the mouse on both sides.
- **Math:** plain brackets grew to the height of their row — the `(` of `f(t)` next to an
  integral became as tall as the integral. latex2mathml writes them as `<mo>(</mo>`, which
  MathML treats as stretchy; they are now marked `stretchy="false"`, so as in LaTeX only
  `\left … \right` grows.
- **Presentation:** a slide with display math (`$$ … $$`) shrank its text to the minimum: the
  formula was treated like a diagram that must be at least 220 px tall, which it never is.
- **Outline at startup:** the panel showed 0 headings for the first tab (the welcome file) —
  it was opened before `36-outline.js` had loaded. An after-hook registered late now catches
  up once with the last call.
- **Wikilink autocomplete in Vim insert mode** didn't open (or only by luck):
  `37-wikilink-autocomplete.js` waits for the `vim:snapshot-applied` event, which `06-vim.js`
  never sent; the `keyup` fallback only worked when the Rust round trip happened to finish first.
  `applySnapshot()` now dispatches the event.
- **Escape in the wikilink popup** closed it, but releasing the key opened it again — in Vim the
  next `Escape` never reached insert mode. The popup now stays closed for that `[[` until the
  cursor leaves it.
- **welcome.md** listed `Ctrl+Shift+S` as "Toggle auto-save" — it is *Save As*; auto-save is
  `Ctrl+Shift+A`. `tests/docs.rs` now checks the shortcut tables of welcome.md and the README
  against the default key bindings.
- **Preview:** overlapping renders (fast typing, slow diagrams) attached two click handlers to
  every task checkbox, so a click toggled the task twice — i.e. not at all. Renders now carry a
  generation number and stale ones are discarded.
- **Preview:** the pane flashed empty diagram boxes on every keystroke; the new content is now
  built off-screen and swapped in at once.
- **Preview and block editor:** diagram sources were HTML-decoded twice, so a literal `&lt;` or
  `&amp;` in a diagram turned into `<` / `&`.
- **Block editor:** typing in a block and clicking straight into another block dropped the edit
  (two text areas stayed open and the first one was never written back).
- **Block editor:** after a block was deleted (emptied), clicking a block below it opened the
  wrong block or none; and every commit stacked another click handler on the block.
- **Block editor:** editing a block removed the document's final newline.
- **Print / PDF:** the SVG/PNG diagram toolbar was printed.

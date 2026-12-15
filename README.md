# Tengwar

**A native Markdown editor with diagrams, LaTeX, Git, templates, and Vim — built on Rust + Tauri.**

Tengwar renders 19 diagram types directly in Rust (no Mermaid.js, no headless browser), comes with a draw.io-style drawing editor with a symbol library, a spreadsheet-style editor (with formulas) for every diagram type and a presentation mode — all of it stored as plain text inside the Markdown file — typesets LaTeX via MathML, integrates Git through libgit2, and ships a real Vim state machine. Everything runs offline, everything fits in one binary.

> _Named after the Elvish writing system from Tolkien's legendarium — because your notes deserve a script of their own._

---

## Features

### Editing
- **Tabs** with unsaved-change indicators, `Ctrl+W` / `Ctrl+Tab` navigation
- **Vim mode** with Normal / Insert / Visual, counts, undo/redo, `:s/old/new/g`, yank buffer and `.`-repeat
- **Block editor** — Notion-style "edit the render": click a paragraph, it becomes raw markdown, click out it re-renders. `Enter` = line break, `Shift+Enter` = new block
- **Undo / redo** across every mode, with toolbar buttons and a 400 ms typing-burst grouping
- **Auto-save** (toggle) with atomic writes
- **Line endings are kept** — a file with Windows line endings (CRLF, e.g. from git `autocrlf`) is saved with CRLF again; inside the editor and the Vim engine text is always LF, so the caret stays exactly where you type
- **Auto-pairing** for brackets, quotes, backticks, asterisks
- **Find & replace** with regex and case-sensitivity
- **Fuzzy find** across files (`Ctrl+P`) and inside the current file (`Ctrl+F`)
- **Search in all files** (`Ctrl+Alt+F`) with grouped results and line numbers
- **Command palette** (`Ctrl+Shift+K`) covering every action
- **Small and tiled windows** (e.g. Sway) — the toolbar drops its labels, then the file name and the zoom buttons before it would scroll; every menu, list and popup is placed inside the window (above its button when there is more room there) and scrolls inside if it is taller than the window. Lists of `<select>` fields are drawn by the app in the app's theme — WebKitGTK would otherwise show a light GTK menu even in dark mode
- **Wikilink autocomplete** — typing `[[` opens a popup with the vault's files, filterable, keyboard-navigable. Works in standard and block editor, with or without Vim
- **Crash recovery** — unsaved changes are copied every few seconds; after a crash the open vault offers exactly what was lost (files whose text differs from the disk) and *Restore* reopens those files as unsaved changes, so `Ctrl+S` writes them back. Saving (also auto-save), discarding on close and the welcome file leave nothing behind

### Multi-Vault
- **Recent vaults dropdown** in the sidebar header — switch between folders with one click
- **Tabs per vault** — every vault has its own tabs. Switching puts the current tabs away (unsaved changes included) and brings back the other vault's tabs
- **Session persistence** — the last opened vault, its tabs, and the active tab are restored on startup; each vault remembers its own tabs
- **Missing vaults** are pruned automatically

### Sidebar panels
- **Backlinks** — every file in the vault that links to the currently open one, with line number and snippet. Click to jump
- **Outline** — a flat table of contents for the current file, indented by heading depth, skipping headings inside code fences. Click to scroll both preview and editor
- **Frontmatter** — parses the YAML block at the top of a file (`---\n key: value \n---\n`) into an editable key/value form. Add, edit, and remove fields; changes write back to the source with a 400 ms debounce
- **File tree** with git status badges, folder collapse, and a context menu (rename, delete, new file, new folder)
- All panels collapse via their headers; collapsed state is remembered

### Preview
- **Live Markdown preview** with scroll-sync
- **LaTeX** — inline `$E = mc^2$` and display `$$ … $$` via native MathML
- **Task lists** that are clickable and mutate the source
- **Wikilinks** — `[[Target]]` and `[[Target|Display]]` resolve against the open folder; targets with spaces (`[[Big O Notation]]`) work
- **Local images** embedded as data URLs
- **Zoom** controls — `−`, `100%`, `+`, and Fit-to-width
- **Theme-aware** — preview background, headings, code, blockquotes, and diagrams follow the active theme

### Diagrams (19 types)
Rendered in-process to SVG. No external dependencies at runtime. Every color comes from a CSS variable, so diagrams follow the active theme.

| Family | Types |
|--------|-------|
| UML | `classDiagram`, `sequenceDiagram`, `stateDiagram-v2` |
| Data | `erDiagram`, `requirementDiagram` |
| Flow | `flowchart`, `graph`, `block-beta`, `packet-beta` |
| Charts | `pie`, `xychart-beta`, `quadrantChart`, `sankey-beta` |
| Planning | `gantt`, `timeline`, `journey`, `kanban` |
| Architecture | `C4Context`, `mindmap`, `gitGraph` |

Hover any diagram for **SVG / PNG** download buttons. Exported SVGs keep their theme through inlined CSS variables.

### Drawings (draw.io-style)
A visual editor for free-form diagrams. Unlike draw.io, nothing is stored in an XML blob or a side file — a drawing is a fenced ` ```drawing ` block in the Markdown file, one readable line per element, so it diffs cleanly in Git and can also be written by hand.

- **Open** — double-click a drawing in the preview, use its **Edit** button, click it in the block editor, or press **Draw** / `Ctrl+Alt+D` (edits the drawing under the cursor, otherwise offers *Free drawing* and every diagram type — see below)
- **Shapes** — rectangle, rounded rectangle, ellipse, diamond, triangle, hexagon, parallelogram, database, document, note, cloud, actor, free text
- **Symbol library** (`I`, or the grid button in the tool bar) — 106 symbols in six groups: *Network & IT* (server, PC, laptop, phone, router, switch, firewall, Wi-Fi, storage, load balancer …), *Software & cloud* (container, service, queue, function, code, terminal, file, folder …), *Flowchart* (start/end, manual input, delay, display, predefined process, documents, stored data …), *UML* (class, interface, component, package, node, states, fork, lifeline, signals), *Electrical & logic* (resistor, capacitor, coil, diode, LED, transistor, battery, sources, ground, lamp, fuse, switch, motor, IC; AND/OR/XOR/NOT/NAND/NOR gates in both the IEC and the US style) and *Arrows & signs*. Search by name or German word (*Widerstand*, *Schalter*, *Drucker* …); click a symbol and click on the canvas, drag it there, or double-click it. Recently used symbols come first. Icons keep their proportions when resized, connectors attach to them like to any shape (to the circle of round ones), fill and line colour apply, and a symbol can be swapped for another of its group in the style panel (AND gate → OR gate)
- **Connectors** — arrows and lines that stick to shapes: drag one of the blue connection points, drop on a shape (or one of its sides). Straight, elbow (orthogonal, rounded corners) or curved; draggable bend points; labels; 8 arrowhead styles (or none) for each end
- **Freehand pen**, smoothed and simplified
- **Editing** — move, resize (8 handles, `Shift` keeps the ratio — icons keep it anyway, `Shift` frees them), double-click to write text, multi-select (rubber band / `Shift`+click), align & distribute, z-order, duplicate (`Ctrl+D`, `Alt`+drag), copy/paste — also as text between drawings
- **Style panel** — fill, line colour, width, dash, corner radius, opacity, font size / bold / italic / colour / alignment; colours left on *Auto* follow the theme (light and dark)
- **Canvas** — zoom (`Ctrl`+wheel), pan (wheel, `Space`+drag, middle mouse), fit, grid with snapping (`Alt` bypasses it), undo / redo
- **Saving** — **Save** (`Ctrl+Enter`) writes the block into the document and closes; `Ctrl+S` writes and also saves the file. Each save is a single step in the document's undo history

The same renderer is used everywhere (preview, block editor, HTML export, PDF), so a drawing looks identical in the editor and in every export. See [Drawing format](#drawing-format) for the syntax.

### Diagrams from a table (like a spreadsheet)
**Draw** (or `Ctrl+Alt+D`) opens a gallery: a free drawing or any of the 19 diagram types, each with a live thumbnail (the filter also understands words like *Kreis*, *Balken* or *Ablauf*). Picking a type opens its data as a table — fill it in like Excel and the preview updates as you type. **Insert** writes a normal ` ```mermaid ` block at the cursor, so the result is plain text you can still edit by hand. With the cursor inside a drawing or diagram, **Draw** opens that one instead; **Shift**+click **Draw** (or `Ctrl+Shift+Alt+D`) still opens the gallery and puts the new block below the current one.

- **Every type has its tables** — e.g. *Label / Value* for a pie chart, categories × series for bars and lines, *Section / Task / Start / End / Status* for Gantt, *Boxes* and *Arrows* for a flowchart, *Messages* (with loops, alternatives, notes) and *Participants* for a sequence diagram, *Entities* and *Relationships* for ER. Choice columns (shapes, arrow styles, cardinalities, status …) have a dropdown
- **Spreadsheet keys** — arrows, `Tab`, `Enter`; typing replaces a cell, `F2` / double-click edits it; `Shift`+arrows or dragging selects; `Delete` clears; `Ctrl+Z` / `Ctrl+Y`; `Alt+↑/↓` moves rows; right-click inserts / deletes rows
- **Paste from Excel, LibreOffice or Google Sheets** (`Ctrl+V`) — a matching header row is skipped, chart headers become series names, one value pasted into a range fills it, and pasting a table into a new diagram replaces the example data. `Ctrl+C` copies cells back as a table
- **Lenient input** — `1.234,5`, `42 %`, `14.11.2026`, `3 Tage` and friends are understood; links can name boxes by their text instead of an ID. Cells that can't be used are marked red with the reason
- **Edit existing diagrams** — **Edit** / double-click on any diagram in the preview (or the block editor), or **Draw** with the cursor inside the block, turns the code back into tables. Lines that have no place in a table (styles, comments, notes) are kept as they are
- **Formulas** — number columns (marked `#`) calculate like a spreadsheet: `=B1*2`, `=SUM(B1:B5)` or `=SUMME(B1:B5)`, `=B2:4`, `=√B2`, `=15%*B3`, `=ROUND(B2/3; 1)`. Operators `+ − × ÷ : ^ % ² ³ √` and brackets; functions `SUM AVERAGE MIN MAX COUNT MEDIAN PRODUCT ROUND ROUNDUP ROUNDDOWN SQRT POWER ABS MOD INT PI`, also under their German names (`SUMME MITTELWERT ANZAHL RUNDEN WURZEL …`; with German names `,` is the decimal comma, `;` always separates arguments)
  - a **formula bar** shows the formula of the selected cell; its **fx ▾** dropdown holds the operators, **Σ** (sum of the numbers above) and the list of functions; the columns are labelled A, B, C …
  - while typing a formula, **click cells** (drag for a range) or use the arrow keys to insert references; the referenced cells get coloured frames; `F4` cycles `A1 → $A$1 → A$1 → $A1`
  - the **fill handle** (the small square at the selection) and `Ctrl+D` / `Ctrl+R` copy formulas with moved references and continue series — `1, 2 → 3, 4`, `Jan → Feb`, `Q1 → Q2`, `Item 1 → Item 2`; copy & paste inside the table keeps formulas too
  - **columns** (bar & line charts, where every column is a data series): right-click → *Insert column left / right*, *Delete column*; **+ Series** adds one at the end, and pasting a wider table adds the missing ones
  - references follow rows and columns that are inserted, deleted or moved (a range across an inserted column grows, like in Excel); errors show as `#DIV/0!`, `#REF!`, `#VALUE!` … with the reason in the status bar
  - the diagram gets the results; the formulas stay in the block as `%% fx` comment lines (`%% fx data!D2 =B2-C2 → 20`), which every renderer ignores. If a result was changed by hand in the code, that number wins and the formula is dropped

### Presentations
**Present** (or `F5`; `Shift+F5` or Shift+click starts at the slide under the cursor) shows the open file as slides, full screen.

- **Slides** are split at `---` lines with an empty line above them (`Text` with `---` directly below is a heading in Markdown); without any `---`, every `#` and `##` heading starts a slide. Front matter is skipped, `---` inside code blocks never splits
- **Everything renders as in the preview** — diagrams, drawings, maths, tables, code, local images — on a 16:9 stage scaled to the screen. Text that doesn't fit gets smaller step by step, diagrams and pictures take the room that is left, slides with only a title are centred. Light and dark theme follow the app
- **Speaker notes** — lines after a line starting with `Note:` are left off the slide and show in the notes panel (`N`), together with a timer
- **Keys** — `→` `Space` `PgDn` or a click: next; `←` `PgUp` or right-click: previous; `Home` / `End`; a number + `Enter` jumps; `O` shows all slides; `B` black screen; `F` full screen on/off; `Esc` ends the presentation and puts the cursor at the slide you were on

### Templates & Journal
- **Vault-local templates** — a `<vault>/templates/` folder is created automatically the first time you open a vault. Drop a `.template` file in it and it shows up in the command palette as *New from &lt;name&gt;*
- **Global templates** — point Settings → Templates & journal at a folder of regular `.md` files, available in every vault from then on
- **Vault wins on collision** — same stem, vault-local template overrides the global one. `meeting.template` in the vault beats `meeting.md` in the global folder
- **Placeholders** — `{{title}}`, `{{date}}`, `{{time}}`, `{{filename}}` substituted when a note is created from a template
- **Daily notes** — a single global journal folder, set once in Settings. `Ctrl+Shift+T` opens (or creates) today's note (`YYYY-MM-DD.md`) there. The same folder is shared across every vault. If a template called `daily` exists (vault-local or global), it seeds the new file
- **Three-way "New File" picker** — right-click a folder → *New File…* → choose **Normal note** / **Template** / **Journal entry**

### Git
- **Status** indicators per file in the sidebar (M / A / D / U / S)
- **Stage all + commit** from the sidebar
- **Fetch / pull / push** against `origin` — pull detects divergence and reports instead of silently no-oping
- **Branch list + checkout**
- **Diff viewer** with unstaged / staged toggle, opened from the sidebar
- **Clone** and **init** buttons
- **HTTPS token** stored in `sessionStorage` (never written to disk)
- **Pull and branch switch refuse** while there are uncommitted changes, instead of overwriting them

### Git & GPG — signed commits, encrypted vaults
Open **Git & GPG** from the git panel, *Settings* or the command palette.
- **Identity:** name and email of your commits (`user.name` / `user.email`), set for this vault; the dialog shows when they come from your global git config
- **Signed commits** with GPG/OpenPGP — the same signature as `git commit -S`, so `git verify-commit`, GitHub and GitLab accept it. Pick the key once (`user.signingkey`); signing runs in your own `gpg` (`gpg.program` is honoured), so keyrings, smartcards and gpg-agent's passphrase cache work as usual. Without a usable pinentry, Tengwar asks for the passphrase and hands it to gpg on stdin — never stored, never logged.
- **Vault encryption, compatible with [git-crypt](https://github.com/AGWA/git-crypt):** the whole vault or only `.md` files. Files stay plain text in your folder; every commit — and so the remote — holds them encrypted (AES-256-CTR with an HMAC-SHA1 tag, exactly git-crypt's format). The vault key is encrypted for the GPG keys you choose; **Unlock**, **Lock** and **Add key** are in the dialog. A vault set up in Tengwar unlocks with `git-crypt unlock`, and one made with git-crypt (GPG mode) unlocks in Tengwar. Diffs show the decrypted text.
- **Fail-closed:** a locked vault refuses to stage encrypted files, a commit stops if an encrypted file would be stored in plain text, and files with another git filter (e.g. Git LFS) are refused with a message — libgit2 runs no filter drivers, so Tengwar runs git-crypt's itself and nothing else.
- Commits made before you turned encryption on stay unencrypted in the history (Tengwar doesn't rewrite history).

### Appearance
- **Light / dark** preview themes
- **8 built-in presets** — Default, Solarized, Nord, Gruvbox, Dracula, Monokai, Tokyo Night, Catppuccin
- **Theme editor** with live preview — edit app, syntax, diagram, and diagram-box colors independently
- **Theme export / import** as JSON
- **Keybinding editor** — every shortcut is rebindable, conflicts are flagged
- **Layout controls** — split direction, pane swap, focus editor / focus preview, reset
- **Settings** (`Ctrl+,`) — one dialog for theme, sidebar left / right, editor and preview side by side or stacked, editor left or right, Vim / block editor / auto-save / scroll sync, and the theme, shortcut and template dialogs

### Link graph
Force-directed graph of every `.md` file in the open folder, with edges for each wikilink and one colour per top-level folder; broken links show up as dashed circles. Drag to reposition, scroll to zoom, double-click to open, `Esc` to close.

---

## Installation

### Arch Linux

A `PKGBUILD` is included in the repository root. Since it uses a `git+` source, you don't need to clone the full repository — just fetch the `PKGBUILD` and let `makepkg` pull the tagged release:

```bash
curl -O https://raw.githubusercontent.com/rhjddjdbc/tengwar/main/PKGBUILD
makepkg -si
```

`makepkg` clones the tagged release from GitHub, builds it, and installs it through pacman. `pacman -Q tengwar` tracks the install and `pacman -R tengwar` removes it cleanly.

### From source (any Linux distribution)

Requirements:
- Rust 1.77+
- A C toolchain (`cc`)
- `webkit2gtk-4.1`, `libgtk-3-dev`, `libssl-dev`, `libayatana-appindicator3-dev` (or the equivalents for your distro)
- `sudo` for the system-wide install step

```bash
git clone https://github.com/rhjddjdbc/tengwar.git
cd tengwar
./build.sh
```

`build.sh` runs the Rust tests, then compiles the release binary, installs it to `/usr/local/bin/tengwar`, drops a `.desktop` file into `/usr/share/applications`, installs the icon, and refreshes the desktop + icon caches.

Launch it with:

```bash
tengwar
```

Or find it in your application menu under **Development**.

### Manual build

```bash
cargo build --release
./target/release/tengwar
```

The binary is self-contained — no runtime dependencies beyond the GTK stack that Tauri already links against.

---

## Usage

1. **Open Folder** — pick a directory containing your `.md` files, or click the vault button to switch to a recently-opened folder. Tengwar walks it recursively, skipping `.git`, `node_modules`, `target`, `dist`, and dotfiles. A `<vault>/templates/` folder is created on first open.
2. **Click any file** in the sidebar — it opens as a tab.
3. **Start typing.** Preview updates as you go. Auto-save is opt-in.
4. **Drag the divider** between editor and preview to resize. Double-click it to reset.
5. **Right-click a folder** to create files or subfolders inside it, or delete it.
6. **Toggle Block editor** in Settings for a Notion-style preview-in-editor mode.
7. **Hover a diagram** to reveal SVG / PNG download buttons.

The session (folder, open tabs per vault, active tab, zoom) persists across restarts via `localStorage`.

### Working with templates

**Vault-local** (no setup): right-click the sidebar → *New File…* → *Template*, give it a name, and it lands in `<vault>/templates/<name>.template`. Write markdown, save, then `Ctrl+Shift+K` → `<name>` → *New from &lt;name&gt;*.

**Global** (once per machine): put `meeting.md`, `daily.md` in a folder somewhere, then Settings → Templates & journal → **Templates folder (global)** → *Choose…*. Available in every vault from then on. On a name collision the vault-local template wins.

**Placeholders** in a template body:

| Placeholder | Substituted with |
|-------------|------------------|
| `{{title}}` | The title entered in the New-from dialog |
| `{{date}}` | Today, `YYYY-MM-DD` |
| `{{time}}` | Now, `HH:MM` |
| `{{filename}}` | The generated filename, e.g. `meeting-2026-10-15.md` |

### Journal

Settings → Templates & journal → **Journal folder** → *Choose…*. Then `Ctrl+Shift+T` opens today's note (`YYYY-MM-DD.md`) in that folder, creating it first if needed. If a template called `daily` exists (vault-local or global), it seeds the new file.

The journal folder is global — the same file is opened in every vault. Journal files are normal tabs; `Ctrl+S` writes them back to disk.

---

## Keyboard shortcuts

Every shortcut below is rebindable from **Settings** (`Ctrl+,`) **→ Keyboard shortcuts**.

### File

| Shortcut | Action |
|----------|--------|
| `Ctrl+S` | Save |
| `Ctrl+Shift+S` | Save As |
| `Ctrl+N` | New file |
| `Ctrl+O` | Open folder |
| `Ctrl+Alt+P` | Print / PDF |
| `Ctrl+Shift+T` | Today's note |

### Edit

| Shortcut | Action |
|----------|--------|
| `Ctrl+Z` | Undo |
| `Ctrl+Y` / `Ctrl+Shift+Z` | Redo |
| `Ctrl+P` | Fuzzy-find files |
| `Ctrl+F` | Fuzzy-find lines in current file |
| `Ctrl+H` | Find & replace (regex) |
| `Ctrl+Alt+F` | Search in all files |
| `Ctrl+Shift+K` | Command palette |

### Format

| Shortcut | Action |
|----------|--------|
| `Ctrl+B` | Bold |
| `Ctrl+I` | Italic |
| `Ctrl+K` | Link |
| `Ctrl+Shift+C` | Code block |
| `Ctrl+Alt+D` | Insert a drawing or diagram / edit the one at the cursor |
| `Ctrl+Shift+Alt+D` | Insert a new drawing or diagram, even with the cursor in one (also: Shift+click **Draw**) |

### View

| Shortcut | Action |
|----------|--------|
| `Ctrl+=` / `Ctrl+-` / `Ctrl+0` | Zoom in / out / reset |
| `Ctrl+,` | Settings (theme, sidebar and pane sides, editor options) |
| `Ctrl+Shift+D` | Toggle dark mode |
| `Ctrl+Shift+V` | Toggle Vim mode |
| `Ctrl+Shift+A` | Toggle auto-save |
| `Ctrl+G` | Open link graph |
| `F5` / `Shift+F5` | Present from the start / from the slide at the cursor |
| `Ctrl+W` | Close tab |
| `Ctrl+Tab` / `Ctrl+Shift+Tab` | Next / previous tab |

### Layout

| Shortcut | Action |
|----------|--------|
| `Ctrl+\` | Toggle split direction |
| `Ctrl+Shift+X` | Swap editor / preview |
| `Ctrl+Shift+E` | Focus editor |
| `Ctrl+Shift+O` | Focus preview |

### Vim mode

Press `:` in Normal mode to open the command popup:

| Command | Action |
|---------|--------|
| `:w` | Save |
| `:w name.md` | Save As |
| `:e file.md` | Open file |
| `:42` | Go to line 42 |
| `:s/old/new/g` | Substitute |

Supported normal-mode keys: `h j k l`, `w b e`, `0 $`, `gg G`, `i a I A o O`, `v V`, `d c y p x`, `u` (undo), `Ctrl+R` (redo), `.` (repeat). Counts work (`3dd` deletes three lines).

### Block editor

| Shortcut | Action |
|----------|--------|
| `Enter` | Line break inside the block |
| `Shift+Enter` at end | New block below |
| `Backspace` at start | Merge with previous block |
| `ArrowUp` / `ArrowDown` at edge | Move to adjacent block |
| `Esc` | Commit and leave |
| `Ctrl+S` | Commit and save |
| `Ctrl+Z` | Undo within block, then step back one commit |
| `Ctrl+Click` on link | Open the link (wiki: → file, http(s) → external) |

### Drawing editor

| Shortcut | Action |
|----------|--------|
| `V` / `H` | Select / pan tool (`Space`+drag pans with any tool) |
| `R` `U` `E` `D` `N` `T` | Rectangle, rounded rectangle, ellipse, diamond, note, text |
| `A` / `L` / `P` | Arrow, line, freehand pen |
| Double-click | Edit text of a shape or connector; on empty canvas: new text |
| `Enter` / `F2` | Edit text of the selected element |
| `Delete` | Delete selection (connectors attached to deleted shapes go too) |
| `Ctrl+D` / `Alt`+drag | Duplicate |
| `Ctrl+C` / `Ctrl+X` / `Ctrl+V` | Copy / cut / paste |
| `Ctrl+A` | Select all |
| Arrow keys | Nudge by 1 (`Shift`: by one grid step) |
| `Ctrl+]` / `Ctrl+[` | Forward / backward (`Shift`: to front / to back) |
| `Ctrl+Z` / `Ctrl+Y` | Undo / redo inside the drawing |
| `Ctrl`+wheel, `Ctrl+=` / `Ctrl+-` / `Ctrl+0`, `Shift+1` | Zoom, reset zoom, fit drawing |
| `Shift` while drawing / resizing | Square shape / keep aspect ratio (symbols keep it anyway — `Shift` frees them) |
| `I` | Show / hide the symbol library (`Enter` in its search places the first hit) |
| `Alt` while dragging | No grid snapping |
| `Ctrl+Enter` | Save and close |
| `Ctrl+S` | Write into the document and save the file |
| `Esc` | Stop editing text → leave tool → clear selection → close (only without unsaved changes) |

### Diagram table editor

| Shortcut | Action |
|----------|--------|
| Arrow keys, `Tab`, `Enter` | Move (with `Shift`: extend the selection / go back) |
| Typing / `F2` / double-click | Replace / edit the cell |
| `=` | Start a formula (in number columns); arrows or clicks then insert cell references |
| `F4` | Toggle `$` on the reference at the cursor |
| `Ctrl+D` / `Ctrl+R` | Fill down / right |
| `Alt+↑` / `Alt+↓` | Move rows (on a choice cell `Alt+↓` opens its list) |
| `Ctrl++` / `Ctrl+-` | Insert / delete rows |
| `Ctrl+C` / `Ctrl+X` / `Ctrl+V` | Copy / cut / paste (also from and to Excel) |
| `Ctrl+Z` / `Ctrl+Y` | Undo / redo |
| `Ctrl+Enter` | Insert / save the diagram |

### Presentation

| Key | Action |
|-----|--------|
| `→` `↓` `Space` `PgDn`, click | Next slide |
| `←` `↑` `PgUp` `Backspace`, right-click | Previous slide |
| `Home` / `End` | First / last slide |
| number + `Enter` | Go to that slide |
| `O` | Overview of all slides |
| `N` | Speaker notes and timer |
| `B` / `.` | Black screen (any key returns) |
| `F` | Full screen on / off |
| `Esc` | Back to the editor, at the current slide |

### Wikilink autocomplete

| Shortcut | Action |
|----------|--------|
| `[[` | Open the autocomplete popup |
| `↑` / `↓` | Move selection |
| `Enter` / `Tab` | Insert the selected target |
| `Esc` | Close the popup |

---

## Drawing format

A drawing is a fenced code block with the info string `drawing`. Every line is one element; blank lines are ignored, lines starting with `#` are comments, and lines the parser doesn't know are kept as they are when the editor saves.

````markdown
```drawing
canvas bg=#fffdf5
rect     s1 40,40 160x60 "Client" radius=8
cylinder s2 360,30 120x80 "Database" fill=#ebfbee stroke=#2f9e44
arrow    e1 s1 -> s2.w "SQL" route=orthogonal
line     l1 40,160 -> s2.s dash=dashed via=200,200
pen      p1 10,200 30,210 60,205 stroke=#e03131 sw=3
```
````

| Element | Syntax |
|---------|--------|
| Shape | `<kind> <id> x,y WxH ["text"] [attributes]` — kinds: `rect ellipse diamond triangle hexagon parallelogram cylinder document note cloud actor text` |
| Symbol | written exactly like a shape, with the symbol's name as kind: `router r1 40,40 56x40 "Edge"`, `resistor r2 160,48 80x24 "R1"`; `WxH` may be left out (the symbol's own size). The names are in `dist/js/39-drawing-symbols.js` |
| Connector | `arrow` or `line`: `<kind> <id> <from> -> <to> ["label"] [attributes]` — an end is a shape id (attaches to the nearest side), `id.n` / `id.e` / `id.s` / `id.w` (fixed side) or a point `x,y` |
| Freehand | `pen <id> x,y x,y … [attributes]` |
| Canvas | `canvas bg=<colour>` |

Text uses `\n` for line breaks and `\"` for quotes.

| Attribute | Applies to | Values |
|-----------|-----------|--------|
| `fill` | shapes | `#rgb`, `#rrggbb`, `#rrggbbaa`, a colour name or `none`; left out = theme colour |
| `stroke` | all | line colour, same values |
| `color` | text of shapes and connectors | text colour, same values |
| `sw` | all | line width |
| `dash` | all | `dashed`, `dotted` |
| `opacity` | all | `0`–`1` |
| `radius` | `rect`, `text` | corner radius |
| `size`, `bold`, `italic` | text of shapes and connectors | font size, `1` |
| `align`, `valign` | shapes | `left center right`, `top middle bottom` |
| `route` | connectors | `straight` (default), `orthogonal`, `curved` |
| `start`, `end` | connectors | `none arrow open triangle diamond odiamond circle ocircle cross` (`arrow` ends with `arrow`, `line` with `none`) |
| `via` | connectors | bend points `x,y;x,y` |

Colours are validated before they reach the SVG, and all text is escaped, so a drawing can't inject markup or styles.

---

## Architecture

The project uses Tauri 2's flat layout — the Rust crate and the frontend live side by side at the repository root, with no separate `src-tauri/` wrapper. `src/lib.rs` holds the Tauri builder so that integration tests in `tests/` can import the modules without launching the GUI.

```
tengwar/
├── Cargo.toml
├── Cargo.lock
├── build.rs
├── tauri.conf.json
├── build.sh
├── PKGBUILD
├── readme.md
├── capabilities/
│   └── default.json
├── icons/
│   └── icon.png
├── tests/                       # integration + frontend tests
│   ├── vim.rs
│   ├── markdown.rs
│   ├── link_graph.rs
│   ├── diagram.rs
│   └── frontend.html            # runs in the browser, 100+ pure-function tests
├── src/                         # Rust backend
│   ├── lib.rs                   # Tauri builder + pub fn run()
│   ├── main.rs                  # 3-line entry point
│   ├── state.rs
│   ├── vim.rs
│   ├── markdown.rs
│   ├── fs_ops.rs                # incl. absolute-path I/O for templates/journal
│   ├── git.rs
│   ├── search.rs
│   ├── watcher.rs
│   ├── export.rs
│   ├── link_graph.rs
│   └── diagram/
│       ├── mod.rs               # dispatcher (front matter, %% comments, titles)
│       ├── common.rs            # shared SVG scaffolding, text metrics, markers
│       ├── layout.rs            # layered graph layout (flowchart, state, class, ER, …)
│       ├── drawing.rs           # ```drawing blocks (format + renderer)
│       ├── symbols.rs           # symbol library (embeds dist/js/39-drawing-symbols.js)
│       ├── block.rs    c4.rs        class.rs     er.rs
│       ├── flowchart.rs gantt.rs    gitgraph.rs  journey.rs
│       ├── kanban.rs   mindmap.rs   packet.rs    pie.rs
│       ├── quadrant.rs requirement.rs sankey.rs  sequence.rs
│       ├── state.rs    timeline.rs  xychart.rs
│       └── ...
└── dist/                        # frontend — served as frontendDist
    ├── index.html
    ├── styles.css               # reset + body + scrollbars + print
    ├── app.js                   # sequential loader for the 46 js/ modules
    ├── welcome.md               # first document — also a demo slide deck (F5)
    ├── css/
    │   ├── theme.css            # :root + body.preview-dark variables
    │   ├── chrome.css           # sidebar, toolbar, tabs, statusbar,
    │   │                        # sidebar sections, backlinks/outline/
    │   │                        # frontmatter panels, wikilink popup
    │   ├── editor.css           # editor overlay, tokens, block editor,
    │   │                        # no-file banner
    │   ├── preview.css          # preview pane, diagrams, math
    │   ├── modals.css           # every popup and overlay
    │   ├── drawing.css          # drawing editor + rendered drawings
    │   ├── diagram-editor.css   # diagram gallery + table editor
    │   └── presentation.css     # presentation mode
    └── js/
        ├── 01-core.js
        ├── 02-highlight.js
        ├── 03-preview.js
        ├── 04-preview-interactive.js
        ├── 05-scroll-sync.js
        ├── 06-vim.js
        ├── 07-editing.js
        ├── 08-tabs.js
        ├── 09-toggles.js
        ├── 10-keybindings.js
        ├── 11-keybindings-editor.js
        ├── 12-editor-keys.js
        ├── 13-command-palette.js
        ├── 14-find-replace.js
        ├── 15-search.js
        ├── 16-modal.js
        ├── 17-filesystem.js
        ├── 18-context-menu.js
        ├── 19-git.js
        ├── 20-export.js
        ├── 21-toolbar.js
        ├── 22-search-all.js
        ├── 23-recovery.js
        ├── 24-diff-viewer.js
        ├── 25-graph-data.js
        ├── 26-graph-view.js
        ├── 27-theme-presets.js
        ├── 28-theme-editor.js
        ├── 29-layout.js
        ├── 30-init.js
        ├── 31-block-editor.js
        ├── 32-history.js
        ├── 33-vaults.js
        ├── 34-backlinks.js
        ├── 35-sidebar-sections.js
        ├── 36-outline.js
        ├── 37-wikilink-autocomplete.js
        ├── 38-frontmatter.js
        ├── 39-templates.js
        ├── 39-drawing-symbols.js # symbol library data (shared with symbols.rs)
        ├── 40-drawing.js        # drawing core (mirrors drawing.rs), editor UI,
        │                        # symbol library panel, writing ```drawing blocks back
        ├── 41-diagram-data.js   # diagram tables core: value parsing, type registry,
        │                        # table ⇄ diagram code API, formulas
        ├── 41-diagram-types-charts.js    # pie, xy, quadrant, sankey, gantt, timeline,
        │                                 # journey, kanban, packet
        ├── 41-diagram-types-structure.js # flowchart, sequence, class, state, ER, mindmap,
        │                                 # requirement, C4, git graph, block
        ├── 42-diagram-editor.js # gallery + spreadsheet-style diagram editor
        └── 43-presentation.js   # presentation mode (splitting, slides, controls)
```

### The frontend is plain JavaScript

No bundler, no framework, no transpiler. Forty-six classic scripts are loaded sequentially by `app.js` and share one global scope. This makes the editor debuggable with DevTools alone and eliminates the entire Node toolchain from the build.

Two conventions keep the shared scope manageable:

- Features that react to opening a folder, switching a tab or saving (backlinks, outline, front matter, file count, templates, crash recovery) register an **after-hook** — `afterHook('loadFolder', fn)` in `01-core.js` — instead of wrapping the function on `window`. Hooks run in script order, each one awaited; one that throws is logged and the others still run.
- The diagram type files get the helpers they use explicitly from `TengwarDiagramData.kit` (destructured at the top of each file) and register their types with `def()`.

### The backend is a plain Tauri app

Every command returns `Result<T, String>` so failures surface as clean toasts instead of panics. File operations are confined to the workspace root that the frontend declares via `set_workspace_root` after opening a folder — the backend rejects any path that escapes it.

The three exceptions (`list_md_files_abs`, `read_text_file_abs`, `write_text_file_abs`) exist so the global templates folder and the journal can live outside the vault. They only ever receive paths the user picked through a native OS dialog.

### Rendering is one-way

Markdown → HTML → SVG happens entirely in Rust. The preview, the HTML export, and the PDF print path all go through the same renderer, so a diagram looks identical in all three. The frontend only ever injects the finished SVG.

The one exception is the drawing editor: it needs to redraw on every mouse move, so `40-drawing.js` contains a JavaScript port of `src/diagram/drawing.rs` — same constants, same geometry, same SVG output. The two are kept byte-for-byte identical (checked against thousands of generated drawings), so what you see while drawing is exactly what the preview and the exports show. The symbol library is a single data file, `dist/js/39-drawing-symbols.js`: the editor reads it, and `symbols.rs` embeds the very same file at compile time.

The preview renders off-screen: Markdown, then all diagrams, then images are prepared in a detached element and swapped in at once, and a render that is overtaken by a newer one is discarded. That removes the flicker while typing and the double task-checkbox toggles that overlapping renders used to cause.

---

## Security

- **CSP** is set to `default-src 'self'` with explicit exceptions for Tauri's IPC and inline styles.
- **All workspace file commands** check that the target lives inside the currently open workspace. Escape attempts are rejected with a `Path outside workspace` error.
- **Three absolute-path commands** (`list_md_files_abs`, `read_text_file_abs`, `write_text_file_abs`) bypass that check. They exist for the templates and journal features, and only ever receive paths the user picked through a native OS dialog.
- **Git tokens** are stored in `sessionStorage` and cleared when the app exits. They are never logged, never written to disk, and only sent to `origin`.
- **Markdown HTML** is rendered with CSP-protected `innerHTML` — no inline scripts, no `javascript:` URLs.
- **GPG:** Tengwar never sees a private key. Signing and decrypting run in your `gpg` with `--batch --no-tty`; a passphrase you type in Tengwar goes to gpg on stdin and is not kept.
- **Vault encryption:** an unlocked vault keeps its key in `.git/git-crypt/keys/default` (mode 0600, as git-crypt does); **Lock** overwrites and deletes it and puts the ciphertext back into the folder. Decryption checks the HMAC tag, so a tampered file is refused. Encryption is deterministic (same text, same ciphertext), as with git-crypt — unchanged files stay unchanged in git.

---

## Testing

Two test suites.

**Rust integration tests** (one file per module):

```bash
cargo test
```

Covers:
- `tests/vim.rs` — state machine, undo grouping, UTF-8 safety, counts, visual mode
- `tests/markdown.rs` — wikilink preprocessing, soft-break rendering, HTML escaping
- `tests/link_graph.rs` — `[[…]]` extraction edge cases, folder groups of the link graph
- `tests/diagram.rs` — smoke and regression tests for all 19 renderers and for drawings (plus unit tests inside each renderer module; `symbols.rs` checks that every symbol parses, stays in its box, scales and has its wires on the connection points)
- `tests/docs.rs` — the shortcut tables in `dist/welcome.md` and in this README match the default key bindings in `10-keybindings.js` (every documented combo is bound to a matching action, every default binding is documented)
- `tests/git_crypt.rs` — signed commits and vault encryption end to end through the real commands, checked with `git verify-commit` and the `git-crypt` command line (both directions), locked-vault refusal, passphrase via loopback, refused foreign filters; skipped when `gpg`, `git` or `git-crypt` is missing. `src/gitcrypt.rs` also checks its key-file and file formats against `git-crypt` byte for byte.
- `tests/editor_css.rs` — no `.tok-*` style changes the width of a character or the height of a line (the caret would drift off the text)

**Frontend tests** (160+ tests, runs in the browser):

```
tests/frontend.html
```

Open the file in any browser. It loads the real source files, stubs the DOM and Tauri minimally, and runs assertions against `escapeHtml`, `byteToJsIndex`, `highlightMarkdown`, `resolveWikiTarget`, `normalizeCombo`, `splitIntoBlocks`, `vaultName`, `THEME_VARS`, `PRESETS`, the drawing parser / serializer / renderer, the code that finds and rewrites ` ```drawing ` blocks, the table models of the diagram editor (number / date / clipboard parsing, table ⇄ code round trips for every type, formulas: operators, functions, errors, moving references, `%% fx` lines), the slide splitting of the presentation mode, the symbol library, line endings (CRLF files read as LF and are written back as CRLF, also after a rename), that the coloured editor layer holds exactly the textarea's text and gets the same width when a scrollbar shows, and more. Green means the logic is intact.

`./build.sh` runs the Rust tests and — if `chromium`, `chromium-browser` or `google-chrome` is installed — the frontend tests in headless mode; a failing test in either suite stops the build. Without a Chromium it only reminds you to open `tests/frontend.html` yourself.

---

## Building

```bash
# Debug build with DevTools
cargo build

# Release build (LTO, opt-level=s, stripped)
cargo build --release

# Full pipeline: Rust tests + release + system install
./build.sh
```

`build.sh` verifies that every JavaScript file listed in `dist/app.js` actually exists under `dist/js/` before compiling — a missing file is caught at build time instead of producing a startup banner at runtime.

---

## Contributing

Issues and pull requests are welcome. Before opening a PR:

- Run `cargo test` and `cargo clippy --all-targets`, fix any warnings.
- Open `tests/frontend.html` in a browser and check that the frontend tests still pass.
- Verify that the change works in both light and dark preview modes.
- If you touch a diagram renderer, include a small `.md` snippet in the PR description that reproduces the before/after.

The codebase is intentionally small and free of external tooling — please keep it that way.

By contributing, you agree that your contributions will be licensed under the **GNU General Public License v3.0 or later** (see below).

---

## License

Copyright (C) 2025 rhjddjdbc

Licensed under the **GNU General Public License v3.0 or later**. See [`LICENSE`](LICENSE) for the full text.

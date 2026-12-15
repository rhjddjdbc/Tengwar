# Welcome to Tengwar

Write, draw, calculate and present — all in one Markdown file.

Native Rust + Tauri · works **offline** · plain text you can put in Git

Note: This file is also a slide deck. Press F5 to present it, → and ← to move, N to show these speaker notes, Esc to come back to the editor.

---

## This file is a presentation

- Every line with only `---` starts a **new slide** (no `---` at all? then every `#` / `##` heading does)
- **F5** presents from the start, **Shift+F5** from the slide at the cursor
- **→ ← Space** move · **O** all slides · **N** notes · **F** full screen · **B** black screen
- **Esc** goes back to the editor — at the slide you were on

Note: Speaker notes are everything below a line that starts with "Note:", up to the next slide. They show in the notes panel (N) together with a timer, never on the slide.

---

# Write

Markdown on the left, live preview on the right

---

## Markdown

**Bold**, *italic*, ~~strikethrough~~, `inline code` and [links](https://github.com/rhjddjdbc).

- Lists, nested lists and numbered lists
- Code blocks with syntax highlighting

> The best way to predict the future is to invent it.
> — Alan Kay

---

## Task lists

- [x] Rust backend with 19 diagram types
- [x] Drawings, symbols and formulas
- [x] Presentations straight from the file
- [ ] Your next great note

---

## Shortcuts — files and tabs

| Shortcut | Action |
|----------|--------|
| `Ctrl+N` | New file |
| `Ctrl+O` | Open folder |
| `Ctrl+P` | Fuzzy-find files |
| `Ctrl+S` | Save current file |
| `Ctrl+Shift+S` | Save as |
| `Ctrl+Shift+A` | Toggle auto-save |
| `Ctrl+W` | Close current tab |
| `Ctrl+Tab` | Next tab |

---

## Shortcuts — editing and view

| Shortcut | Action |
|----------|--------|
| `Ctrl+Shift+K` | Command palette — every command, searchable |
| `Ctrl+F` / `Ctrl+H` | Fuzzy-find lines / find & replace |
| `Ctrl+Alt+D` | Insert a drawing or diagram / edit the one at the cursor |
| `F5` / `Shift+F5` | Present from the start / from the slide at the cursor |
| `Ctrl+G` | Open link graph |
| `Ctrl+= / Ctrl+-` | Zoom in / out |
| `Ctrl+Shift+D` | Toggle dark mode |
| `Ctrl+Shift+V` | Toggle Vim mode |
| `:` | Vim command popup |

---

## Math

Inline: $E = mc^2$ and $\int_0^\infty e^{-x^2}\,dx = \frac{\sqrt{\pi}}{2}$

$$
\frac{d}{dx}\left( \int_a^x f(t)\,dt \right) = f(x)
$$

---

## Notes that link to each other

- Type `[[` and pick a note — the link becomes `[[Note name]]`
- **Backlinks** in the sidebar show which notes point to the open one
- **Ctrl+G** opens the link graph of the whole folder
- `[[Note name|other text]]` shows other text for the same link

---

# Draw

Like draw.io — but stored as text inside the Markdown file

---

## A drawing

```drawing
rect idea 20,50 130x60 "Idea" radius=30
diamond q 210,35 140x90 "Worth it?"
rect draw 420,50 140x60 "Draw it" radius=8 fill=#e7f5ff stroke=#1971c2
cylinder md 420,180 140x80 "Saved as text" fill=#ebfbee stroke=#2f9e44
arrow e1 idea -> q
arrow e2 q -> draw "yes"
arrow e3 q.s -> idea.s "no" route=orthogonal
arrow e4 draw -> md route=orthogonal
note tip 160,190 200x70 "Double-click a drawing to edit it"
user me 50,190 44x48 "You"
arrow e5 me -> tip
```

One line per shape or arrow in a ` ```drawing ` block — it diffs cleanly in Git.

---

## The drawing editor

- **Double-click** a drawing (or hover → **Edit**) to open it
- Pick a shape on the left, drag the **blue dots** to connect shapes
- Double-click to write text, **Ctrl+Enter** saves and closes
- **Draw** or **Ctrl+Alt+D** starts a new one — **Shift**+click **Draw** even when the cursor is in a drawing

---

## Symbols

```drawing
internet s1 124,271 48x48
firewall s2 310,273 56x44
server s3 504,265 48x60 "Web"
storage s4 692,271 52x48
arrow e1 s1 -> s2
arrow e2 s2 -> s3
arrow e3 s3 -> s4
```

**I** opens the library: 100+ symbols for networks, software, flowcharts, UML, circuits and signs — the search also knows German words like *Widerstand* or *Drucker*.

---

# Diagrams from a table

19 diagram types, filled in like a spreadsheet

---

## Like a spreadsheet

- **Draw** (or **Ctrl+Alt+D**) shows a gallery of all diagram types
- Each type opens as a **table** — type, or paste cells from Excel
- **Insert** writes a normal ` ```mermaid ` block, so it stays plain text
- **Double-click any diagram** on the next slides to edit its data

---

## Formulas

```mermaid
xychart-beta
    title "Revenue 2027"
    x-axis [Q1, Q2, Q3, Q4]
    bar "Revenue" [120, 150, 170, 210]
    bar "Costs" [80, 95, 100, 130]
    line "Profit" [40, 55, 70, 80]
    %% fx data!D1 =B1-C1 → 40
    %% fx data!D2 =B2-C2 → 55
    %% fx data!D3 =B3-C3 → 70
    %% fx data!D4 =B4-C4 → 80
```

*Profit* is calculated: `=B1-C1` — also `=SUMME(B1:B4)`, `=√B2`, `=B2*15%`

Note: Double-click the chart to see the formulas in the table. They are stored as "%% fx" comments in the block, which every renderer skips.

---

## Flowchart

```mermaid
flowchart TD
  subgraph Frontend
    A[UI] --> B[State]
  end
  subgraph Backend
    C[API] --> D[DB]
  end
  B --> C
  D --> E{OK?}
  E -->|yes| F[Done]
  E -->|no| C
```

---

## Sequence diagram

```mermaid
sequenceDiagram
  participant C as Client
  participant S as Server
  Note over C,S: Handshake
  C->>+S: Request
  S->>S: Process
  S-->>-C: Response
  alt Success
    S-->>C: OK
  else Failure
    S-->>C: Error
  end
  loop Every 30s
    C->>S: Ping
  end
```

---

## Class diagram

```mermaid
classDiagram
  class Shape {
    <<interface>>
    +area() double
  }
  class Circle {
    +double radius
    +area() double
  }
  class AbstractNote {
    <<abstract>>
    +String text
  }
  Shape <|.. Circle
  note for Shape "All shapes implement this"
```

---

## State diagram

```mermaid
stateDiagram-v2
  [*] --> Idle
  Idle --> Active : start
  state Active {
    [*] --> Running
    Running --> Paused : pause
    Paused --> Running : resume
  }
  Active --> Done : finish
  Done --> [*]
```

---

## Entity relationship

```mermaid
erDiagram
  CUSTOMER ||--o{ ORDER : places
  ORDER ||--|{ ITEM : contains
  PRODUCT ||--o{ ITEM : references
  CUSTOMER {
    int id PK
    string name
    string email
  }
  ORDER {
    int id PK
    date created
    int customer_id FK
  }
```

---

## Pie chart

```mermaid
pie title Time spent coding
  "Rust" : 45
  "Markdown" : 20
  "Debug" : 25
  "Coffee" : 10
```

---

## Gantt

```mermaid
gantt
  title Sprint 12
  section Design
    Wireframes :done, 5d
    Mockups :active, 4d
  section Dev
    Backend :crit, 10d
    Frontend :8d
    Ship :milestone, 0d
```

---

## Mindmap

```mermaid
mindmap
  Root
    Frontend
      React
      Vue
    Backend
      Rust
      Go
    Data
      Postgres
      Redis
```

---

## Timeline

```mermaid
timeline
  title Product roadmap
  Q1 : Kickoff : Research
  Q2 : Prototype : MVP
  Q3 : Beta
  Q4 : Launch
```

---

## User journey

```mermaid
journey
  title Morning routine
  section Wake up
    3: Alarm: Me
    5: Coffee: Me
  section Work
    4: Emails: Me, Team
    2: Meeting: Me, Boss
```

---

## Quadrant chart

```mermaid
quadrantChart
  title Feature priorities
  x-axis Low Effort --> High Effort
  y-axis Low Impact --> High Impact
  quadrant-1 Do First
  quadrant-2 Schedule
  quadrant-3 Delegate
  quadrant-4 Delete
  Feature A: [0.3, 0.8]
  Feature B: [0.7, 0.9]
  Feature C: [0.8, 0.2]
```

---

## Git graph

```mermaid
gitGraph
  commit id:"a1"
  branch develop
  checkout develop
  commit id:"b1"
  commit id:"b2"
  checkout main
  merge develop
  commit id:"a2"
```

---

## Sankey

```mermaid
sankey-beta
  Traffic,Landing,50
  Traffic,Blog,30
  Landing,Signup,20
  Blog,Signup,10
```

---

## Requirements

```mermaid
requirementDiagram
  requirement login {
    id: 1
    text: user must authenticate
    risk: high
    verifymethod: test
  }
  functionalRequirement password {
    id: 2
    text: min 8 chars
    risk: medium
    verifymethod: test
  }
  login - contains -> password
```

---

## C4 context

```mermaid
C4Context
  Person(user, "User", "Editor user")
  System(app, "Tengwar", "Markdown editor")
  SystemDb(db, "Notes DB", "Stores notes")
  Rel(user, app, "uses")
  Rel(app, db, "reads/writes")
```

---

## Kanban

```mermaid
kanban
  Todo
    Write docs
    Fix bug
  In Progress
    Refactor parser
  Done
    Setup CI
```

---

## Block diagram

```mermaid
block-beta
  columns 3
  a["Frontend"] b["API"] c["Database"]
  d["Cache"] e["Queue"] f["Worker"]
```

---

## Packet diagram

```mermaid
packet-beta
  title TCP Header
  0-15: "Source Port"
  16-31: "Destination Port"
  32-63: "Sequence Number"
```

---

## More tips

- **Diagram download** — hover over a diagram for **SVG** / **PNG**
- **Export** — HTML, or **Ctrl+Alt+P** for print / PDF
- **Vim** — `:w`, `:e file.md`, `:s/old/new/g`, `:42` in normal mode
- **Git** — commit, push and pull from the sidebar; set a token with 🔑
- **Journal** — **Ctrl+Shift+T** opens today's note

---

# Your turn

**Esc** back to the editor · **Ctrl+N** new file · **Ctrl+Shift+K** every command

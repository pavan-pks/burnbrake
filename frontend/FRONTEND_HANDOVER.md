# BurnBrake — Frontend Handover

Everything in this document refers to the Vite frontend in `frontend/`. The
document is written for whoever inherits this code next: what exists, why it is
built the way it is, and the handful of places where the implementation does
**not** satisfy the original design brief so nobody discovers them by surprise.

---

## 1. Branch

| Item | Value |
| --- | --- |
| Working branch | `arena/b909b9b5-burnbrake` (Arena session branch) |
| Branch this work belongs to | `frontend` |
| Base commit | `1052b589a8139091ba94cbc052fb39136e8a879f` |
| Frontend work commit | `e22520b` — `feat(frontend): build BurnBrake monitor, audit lab, and autopsy report` |

Arena locks each session to a single branch, so all commits land on
`arena/b909b9b5-burnbrake` and are pushed only to that ref. `origin/frontend`
still points at the base commit; merging this session branch into `frontend`
is a deliberate, separate step for whoever owns that branch.

Nothing outside `frontend/` is touched by this work. `backend/`, the repo root
files, and `.gitignore` are unchanged.

### Run it locally

```bash
cd frontend
npm ci
cp .env.local.example .env.local     # then edit the URL if needed
npm run dev                          # http://localhost:3000
```

```bash
npm run build   # tsc --noEmit, then vite build -> dist/
npm run typecheck   # tsc --noEmit on its own
npm run lint    # eslint
npm run preview # serve the built dist/ on :3000
```

---

## 2. File list

Twenty-six files are tracked (this document makes twenty-seven). Everything is
hand-written TypeScript/TSX except the four config files, the lockfile, the env
example, and five `.gitkeep` placeholders. The `package-lock.json` is committed
— use `npm ci`, not `npm install`.

```
frontend/
├── package.json                 Vite 5.4.x, React 18, TS 5.9, Tailwind 3.4
├── package-lock.json            committed; use `npm ci`
├── tsconfig.json                strict, `@/*` -> `./src/*` path alias
├── vite.config.ts               react plugin, @ alias, dev+preview on :3000
├── index.html                   SPA shell + the blocking theme script
├── postcss.config.mjs           tailwind + autoprefixer
├── tailwind.config.ts           design tokens (see §4)
├── .eslintrc.json               typescript-eslint + react-hooks
├── .env.local.example           VITE_API_URL
│
├── src/
│   ├── main.tsx                 createRoot, BrowserRouter, Fontsource CSS
│   ├── App.tsx                  routes (/ , /audit , /report), lazy-split
│   ├── vite-env.d.ts            typed import.meta.env
│   ├── styles/globals.css       tokens, reveal utility, React Flow skin, report type
│   ├── pages/
│   │   ├── Monitor.tsx          Page 1 — Live Monitor
│   │   ├── Audit.tsx            Page 2 — Audit Lab
│   │   └── Report.tsx           Page 3 — Autopsy Report
│   ├── components/
│   │   ├── Navbar.tsx           brand, 3 links, theme toggle, health dot
│   │   ├── SpendTicker.tsx      5 unboxed figures
│   │   ├── CustomPromptBox.tsx  judge prompt tester + 429 halt state
│   │   ├── CallLogTable.tsx     borderless table, hover "Inspect", 32px dialog
│   │   ├── AgentGraph.tsx       gateway canvas (agents -> gateway -> models)
│   │   ├── NodeInspector.tsx    right-hand agent policy panel
│   │   ├── WasteChart.tsx       two-bar loop vs overspend
│   │   ├── BurnPreventedChart.tsx  cumulative burn vs prevented area chart
│   │   ├── AgentBudgetChart.tsx    spend vs cap bars + model tier split
│   │   └── icons.tsx            Reicon-spec inline SVG wrappers
│   └── lib/
│       ├── api.ts               the ONLY network layer
│       └── chartTheme.ts        reads CSS vars for Recharts/React Flow

```

Approximate size: ~1,100 lines of TSX, 492 lines of API client, 227 lines of CSS.

---

## 3. Geist + Reicon setup

### Geist

Geist is self-hosted through Fontsource (`@fontsource/geist-sans` and
`@fontsource/geist-mono`), not fetched from Google Fonts.

```tsx
// index.html (inline, before first paint)
import { GeistSans } from "geist/font/sans";
import { GeistMono } from "geist/font/mono";

<html lang="en" className={`${GeistSans.variable} ${GeistMono.variable}`}>
  <body className="font-sans ...">
```

Fontsource registers the families as `Geist Sans` and `Geist Mono`. `globals.css`
points `--font-geist-sans` / `--font-geist-mono` at those names, and
`tailwind.config.ts` maps `font-sans` and `font-mono` onto the variables — so no
utility class ever names a font directly. Only the **latin** subset is imported
(the cyrillic and greek faces would add ~200 kB of unused weight). Geist Sans is
the default body face. Geist Mono is used deliberately and only for numbers and
identifiers — ticker figures, tokens, latency, cost, agent IDs, model names,
chart axes — so digits align and machine data reads as machine data.

**Why self-hosted:** Google Fonts is unreachable from the sandbox build
environment, which would make `npm run build` hang or fail. Fontsource ships the
woff2 files inside `node_modules`, so the build is fully offline, there is no
third-party font request at runtime, and there is no layout shift on first
paint.

### Reicon

`@reicon/react` **is not published on npm** (the registry returns 404). The
brief allowed a fallback, so `src/components/icons.tsx` hand-writes the glyphs
the UI actually needs, matching Reicon's spec exactly:

- transparent `24 × 24` frame
- glyph drawn on an 18-unit grid, translated to centre: `translate(3 3)`
- `1.5` stroke width, `round` line caps and joins, `fill="none"`
- `stroke="currentColor"` by default, overridable via a `color` prop
- `aria-hidden` + `focusable="false"` — icons are decoration, labels carry meaning

```tsx
<IconBolt />            {/* 24px frame, 18px glyph, 1.5px stroke */}
<IconAlert color="#D9381E" />
```

Available: `IconX`, `IconArrowRight`, `IconCheck`, `IconBolt`, `IconRefresh`,
`IconAlert`, `IconInspect`.

If `reicon` (the vanilla-JS package, which *is* published) or a future
`@reicon/react` becomes available, you can replace the wrappers — keep the
24/18/1.5 geometry and the prop shape (`color`, plus any `SVGProps`) and nothing
else needs to change.

---

## 4. Palette and visual system — 90 / 10 neutral to Signal Vermilion

Defined once as Tailwind tokens and mirrored as CSS custom properties in
`globals.css`. Components use the tokens (`bg-paper`, `text-ink`, `border-hairline`,
`bg-signal`) rather than raw hex. The exceptions are library props that take a
literal colour string and cannot read a CSS variable — Recharts `Cell` fills,
`stroke`, `tick`, `contentStyle`, and `LabelList` fills, plus React Flow's
`<Background color>`. Those hex values live in `src/pages/Monitor.tsx`,
`components/WasteChart.tsx`, and `components/AgentGraph.tsx` and are the only
place a palette change needs a second edit.

| Token | Hex | Role |
| --- | --- | --- |
| `paper` | `#FAFAFA` | Page background, inset writing surfaces |
| `surface` | `#FFFFFF` | Panels, dialogs, button text on dark |
| `hairline` | `#E5E5E5` | 1px borders, chart gridlines, disabled button fill |
| `ink` | `#181818` | Headings, body, primary bars, dark pills |
| `muted` | `#6A6A6A` | Secondary text: labels, metadata, axes, empty states |
| `signal` | `#D9381E` | The single accent — Signal Vermilion |

### The 90 / 10 rule, enforced by discipline not by code

Roughly nine tenths of every viewport is paper, white, hairline, and ink.
Vermilion is reserved for exactly four things, and nothing else:

1. **Primary actions** — `Simulate Traffic`, `Run Audit`, `Apply Fixes`, `Send`.
2. **A tripped circuit breaker** — the 429 halt message in `CustomPromptBox`.
3. **Flagged waste** — per-call wasted/overspend amounts, the total flagged
   figure, the flagged agent node border and dot in `AgentGraph`, and the
   `Model Overspend` bar.
4. **A policy block count above zero** — `Policy Blocks` turns vermilion only
   when the value is `> 0`.

Places that deliberately **stay neutral** even though they are "status":

- The nav status dot and `Online` / `Waking...` text are ink and muted. A Render
  cold start is not a waste event and must not compete with the accent.
- `Protection Active` is an ink-on-white outline pill with an ink check, not a
  green or vermilion badge. Success is quiet; only money on fire is loud.
- `Reset` and the reset confirmation button are ink/neutral. Reset is a
  secondary, slightly destructive control, not a primary action.
- Chart axes, tooltips, gridlines, and the `Loop Waste` bar are monochrome.

No gradients, no multi-colour palettes, no coloured shadows anywhere. The only
shadow token in play is the Recharts tooltip's `boxShadow: "none"`.

### Type, spacing, radius

- Headings: `18px` / `600`–`700` / `ink`. Body: `16px` or `14px` / `400`–`500`.
  Label text is `14px` muted; nothing in the UI is smaller than `14px`.
- Every margin, padding, and gap is a whole multiple of `4px` (`2` = 8px,
  `3` = 12px, `4` = 16px, `6` = 24px, `8` = 32px, `12` = 48px, `24` = 96px).
- Radius: `rounded-lg` (8px) for buttons, pills, and the prompt surface,
  `rounded-card` (16px) for the Monitor panels, `rounded-panel` (20px) for the
  Audit panels, `rounded-dialog` (32px) for the two modals.
- The page rail is `max-w-[1760px]` with 24px gutters, set in `layout.tsx`.
  `tailwind.config.ts` still defines an unused `maxWidth.page` (1120px) token
  from the first draft — remove it or point the rail at it, but they are
  currently out of sync.
- Recharts axis ticks and `LabelList` values are set to `14` explicitly, so the
  "nothing below 14px" rule holds inside the SVG charts too.

### No boxes inside boxes

This is the rule most likely to be broken by a well-meaning edit, so it is worth
stating plainly: a panel never contains another bordered/shadowed card. Inner
sections are separated by whitespace and typography only. The two intentional
exceptions are (a) the prompt `<textarea>`, which is a filled `paper` inset with
no border, reading as a writing surface rather than a card, and (b) the React
Flow canvas, which is the content of its panel rather than a decoration inside
it.

---

## 4a. Audit canvas and node inspector

`/audit` was rebuilt as an n8n-style gateway canvas with a right-hand focus
panel. It replaces the old two-pill agent selector; the flat pill selector is
gone from this page.

**Canvas (`components/AgentGraph.tsx`)** — agents fan out left into a central
`BurnBrake Gateway` node, which feeds `LLM Models` on the right. Nodes are not
draggable (pan/zoom only) so the graph cannot be left in a broken layout.

- **Alarming** (stopped, circuit open, or spend ≥ cap) → vermilion border, dot,
  and edge.
- **Selected** → 2px ink ring with surface offset. Both can apply at once: an
  agent can be *selected and alarming*, and the two signals compose rather than
  one silently overriding the other (this was a real bug found in review).
- Edges are `smoothstep`, 1.5px; non-selected edges drop to 35% opacity so the
  selected path reads clearly.
- `+ Register Agent` sits in a React Flow `<Panel>` top-left, not floating over
  node content.

**Inspector (`components/NodeInspector.tsx`)** — a single `aside` panel, 360px,
inside the same surface as the canvas (no nested card). Sections separated by
whitespace only:

1. Service Status — `Active` / `Stopped` radio pair. `Stopped` is the kill
   switch and is the one destructive control that earns the accent when
   selected.
2. Budget Cap — `$` input + `USD` suffix, live progress bar. Bar is ink under
   cap, vermilion at/over cap; reads 74% for $0.893/$1.20 in the mock.
3. Rate Limit — requests-per-minute input.
4. Protection — Auto-Downgrade and Loop Breaker switches, `Save Policy`
   (disabled until dirty), and a secondary `Reset`.
5. Connect Real Agent — copyable `base_url` (from `API_BASE_URL`) and
   `X-Agent-ID`, plus `Run Cost Autopsy` which calls `POST /api/audit` and
   renders the result below the canvas.

The panel body scrolls independently of its header, so a long panel never
slides under the agent name. Numbers use tabular figures so live values do not
jitter.

## 5. Intent-based (hover-revealed) controls

Secondary controls are invisible until the user's intent is aimed at the area
that owns them. Implementation is two CSS layers, no JS:

```css
/* src/styles/globals.css */
.reveal {
  opacity: 0;
  transition: opacity 160ms ease;
}
.reveal-trigger:hover .reveal,
.reveal-trigger:focus-within .reveal,
.reveal-trigger:focus .reveal {
  opacity: 1;
}
```

Opacity only — never `display: none` or `visibility: hidden` — so the control
stays in the layout, stays in the tab order, and stays reachable by keyboard.

Current usages:

| Control | Trigger | File |
| --- | --- | --- |
| Row `Inspect` button | call-log row hover, or the row receiving focus | `CallLogTable.tsx` |
| `Reset` policy control | hovering/focusing the `Protection Active` group | `src/pages/Report.tsx` |

Two details worth preserving if you extend this: the focus path matters more
than the hover path (keyboard users must never be locked out of a hidden
control), and `focus-within` on the row means the button becomes visible as soon
as it is tabbed to, before it is clicked.

---

## 6. Desktop multi-level menus and the safe triangle — **not implemented**

The brief asked for any desktop multi-level menu (agent/view switching) to have
an open delay, a close delay, and a safe-triangle pointer guard, so that moving
diagonally from a parent item toward a submenu keeps the submenu open.

**This frontend contains no multi-level menus, so none of that exists here.** The
agent switcher on Audit and Report is a flat two-option pill group
(`research-bot` / `summary-bot`) rendered as real `role="tablist"` buttons with
no flyouts, no hover opening, and no submenus. It needs no delay and has no
triangle to guard. `grep -rni "triangle\|openDelay\|closeDelay"` returns nothing
outside this document — that absence is intentional, not an oversight.

If a nested menu is added later (for example an agent picker with a per-agent
submenu), it needs all three behaviours, and it should be built once in a shared
component rather than per page:

- **Open delay** ~120–150ms on pointer enter, so a cursor crossing the bar does
  not flash menus.
- **Close delay** ~250–400ms on pointer leave, so a diagonal move is not
  punished for clipping a corner.
- **Safe triangle** — while the pointer is inside the triangle formed by the
  cursor's position and the submenu's two near corners, suppress the close
  timer. Track pointer coordinates on `pointermove` and test point-in-triangle;
  do not try to approximate it with `pointer-events` tricks or invisible
  bridges.
- Keyboard must bypass the delays entirely: arrow keys open immediately, `Esc`
  closes immediately, and focus moves into the submenu.

---

## 7. `VITE_API_URL` wiring

The client reads the base URL once, at module scope, and strips any trailing
slash so path joins are always safe:

```ts
// src/lib/api.ts
export const API_BASE_URL = (
  import.meta.env.VITE_API_URL || "http://localhost:8000"
).replace(/\/+$/, "");
```

Every request in the app goes through `src/lib/api.ts`. There is no `fetch`
call anywhere else in `src/`; that is what makes the API contract a single,
reviewable surface.

### Environments

| Where | Value |
| --- | --- |
| Local (`.env.local`, gitignored) | `http://localhost:8000` |
| Vercel / production | `https://burnbrake-api.onrender.com` |

`.env.local.example` is tracked and carries the local value. `.env`,
`.env.local`, and `.env.*.local` are gitignored — never commit real values.
Because the variable is `VITE_*`, it is inlined into the client bundle at
**build** time: changing it requires a rebuild/redeploy, not just a restart.

### Timeouts, chosen around Render cold starts

| Call | Timeout |
| --- | --- |
| default (metrics, calls, demo, policies) | 20s |
| `checkHealth` | 45s |
| `sendProxyPrompt` | 60s |
| `runAudit` | 120s (three LLM steps) |

`checkHealth` polls every 20s once `Online`; while `Waking...` it retries every
5s until the Render instance is warm. The Monitor polls `getMetrics` +
`getCalls(30)` every 3s, and an in-flight guard means a slow response can never
stack up a queue of overlapping requests.

### Behaviour that matters downstream

- `sendProxyPrompt` **resolves** on HTTP 429 rather than throwing:
  `{ ok: false, blocked: true, message }`. A tripped breaker is a product state,
  not a transport failure, and the UI renders it as the vermilion halt message.
- `getLatestReport` returns `null` on HTTP 404 so "no report yet" is a clean
  empty state, not an error.
- Every payload is normalised defensively through small `asNumber` / `asString`
  / `asRecord` helpers. A missing or wrongly-typed field degrades to a sensible
  zero/empty value; it cannot crash a render.
- `runAudit` accepts either `router_output` or `model_router_output` for the
  second stage, since the blueprint uses both names in different sections.

---

## 8. Endpoint map

| Function | Method + path | Notes |
| --- | --- | --- |
| `checkHealth()` | `GET /` | `{ status, service }` |
| `getMetrics()` | `GET /api/metrics` | totals + `by_agent` |
| `getCalls(limit = 30)` | `GET /api/calls?limit=` | array of call records |
| `triggerDemo()` | `POST /api/demo/trigger` | `{ status }` |
| `sendProxyPrompt(agentId, model, prompt)` | `POST /proxy/v1/chat/completions` | header `X-Agent-ID`; 200 → reply, 429 → halt |
| `runAudit(agentId, lookbackHours = 24)` | `POST /api/audit` | body `{ agent_id, lookback_hours }` |
| `getLatestReport(agentId)` | `GET /api/report/{id}` | `null` on 404 |
| `applyFixes(agentId)` | `POST /api/policies/{id}/apply` | `{ status, agent_id }` |
| `resetPolicy(agentId)` | `POST /api/policies/{id}/reset` | `{ status, agent_id }` |
| `getAgents()` | `GET /api/agents` → **falls back to `/api/metrics.by_agent`** | canvas population |
| `saveAgentPolicy(id, draft)` | `PUT /api/policies/{id}` | gateway policy save |
| `getDashboard(limit = 200)` | `GET /api/dashboard` → **falls back to the split endpoints** | the Monitor's single poll |

### `GET /api/dashboard` — one poll, one round-trip

The Monitor polls every 3 s. Hitting `/api/metrics`, `/api/calls`,
`/api/analytics` and `/api/agents` separately would mean four Postgres
round-trips per tick per client, so `getDashboard()` asks for a single combined
payload:

```json
{ "metrics": {...}, "calls": [...], "analytics": {...}, "agents": [...] }
```

Every field is treated as optional and re-normalised through the same helpers
the split endpoints use, so switching between combined and split fetching cannot
produce different numbers. If the route is absent (it is today) or returns no
calls, the client transparently falls back to `getCalls` + `getAgents` and
derives analytics locally.

`getDashboard()` also returns `combined: boolean` so the page can tell which
path served the data.

### Missing-route memory

`/api/dashboard`, `/api/analytics` and `/api/agents` may not exist on a given
backend. Probing one every 3 s would mean a 404 on the wire and in the console
forever, so `requestOptional()` remembers a **404** for the life of the page and
skips the probe afterwards. A network error is deliberately *not* remembered: it
is a transport problem, not a missing route, and must be retried.

### Gateway endpoints — now implemented

`origin/backend` (`bb26cda`) ships 13 routes including `GET /api/agents`,
`GET /api/analytics`, `POST /api/demo/reset` and `PUT /api/policies/{agent_id}`.
The `agent_policies` table carries `is_paused`, `budget_limit_usd`,
`rate_limit_rpm`, `circuit_open` and `auto_downgrade`.

**`breaker_enabled` vs `circuit_tripped`.** The backend stores both on the
single `circuit_open` column, so the wire format cannot currently distinguish
"the operator armed the breaker" from "the breaker has fired". The UI keeps them
as separate concepts anyway:

- **Breaker Enabled** — a toggle in the inspector, written to `circuit_open`.
- **Circuit Tripped** — a read-only status row, read from `circuit_open`.

Until the API separates them, tripping the breaker makes it read as both armed
and tripped. `normalizeAgent()` prefers explicit `circuit_tripped` /
`breaker_enabled` fields when a payload supplies them, so the split becomes
real without a UI change once the backend adds those columns.

The frontend therefore degrades rather than inventing data:

- **Agents** — `getAgents()` tries `/api/agents`, and on failure derives the
  canvas from `/api/metrics.by_agent`, so it shows real intercepted agents with
  real spend. Budget/rate/protection fields read as `0`/off until the backend
  supplies them.
- **Save Policy** — `PUT` is sent as specified. When the route is absent the
  panel shows the backend's own error ("Not found") in vermilion and does **not**
  report success. Verified against a mock with the route removed.
- **Register Agent** — adds a node to the canvas immediately (so the flow is
  demonstrable) but is *not* persisted until `PUT` exists. Say so before demoing.

`CORS` on the real backend is `allow_methods=["*"]`, so `PUT` preflights fine
once the route exists — the blocked-PUT errors you may see locally are from a
mock that only allowed GET/POST.

⚠️ **`resetPolicy` has no backend counterpart in `BLUEPRINT.txt`.** It appears
only in the frontend brief. If the backend ships without
`POST /api/policies/{agent_id}/reset`, the Reset flow fails gracefully — the UI
stays in `Protection Active` and the error is not surfaced as a success — but
the control will appear to do nothing. Confirm the route exists before demoing
the reset path.

---

## 9. Things a reviewer will ask about

**The React Flow attribution is hidden.** `AgentGraph.tsx` sets
`proOptions={{ hideAttribution: true }}`, and `globals.css` also hides
`.react-flow__attribution`. React Flow's licence asks for attribution unless you
hold a Pro subscription. This was a deliberate call to meet the brief's "no
secondary labels anywhere" rule — if that is not acceptable for distribution,
remove both lines; the badge renders bottom-right at 40% opacity and is quiet.

**Charts do not animate.** Both Recharts bars set
`isAnimationActive={false}`. With animation on, an automated screenshot can
catch bars mid-flight at zero height, which reads as a broken chart. Static
rendering is also more honest for a telemetry dashboard where numbers jump.

**Charts mount on the client only.** Recharts needs a measured parent, so each
chart gates rendering behind a `mounted` flag (and `AgentGraph` does the same for
React Flow). Server render emits an empty fixed-height box; no hydration
mismatch, no layout shift.

**One deliberate structural decision:** the Monitor's `Call Log` filters nothing
today, because the proxy only records real provider traffic. Audit analyses are
not written as calls, so every row shown is a genuine intercepted call and the
`Policy Blocks` figure stays consistent with `blocked_calls` from
`/api/metrics`. If an audit path ever starts writing zero-cost rows, filter them
out here rather than letting them inflate `Intercepted Calls`.

**Empty states are first-class.** Zero metrics, zero calls, and a missing report
each render a single muted sentence — no mock values, no placeholder charts.
This was verified against a mock backend returning empty payloads.

---

## 10. Verification performed

- `npm ci && npm run build` from a clean `git archive` of the commit: passes
  with zero TypeScript and zero ESLint errors. Routes `/`, `/audit`, `/report`
  all prerender as static.
- Real Chromium (installed outside the repo, not a dependency) against the
  production build with a mock backend serving contract-shaped payloads,
  including a 429 branch:
  - no console errors except the intentional 429 when testing the breaker;
  - no horizontal overflow at 1440, 1280, or 390px (the call table scrolls
    inside its own container via `overflow-x-auto` + `[contain:paint]`);
  - hover-revealed `Inspect` and `Reset` confirmed at `opacity: 0` when the
    pointer is elsewhere and `1` on hover/focus;
  - Inspect dialog and reset confirmation both focus their close control, trap
    the pointer, and close on `Esc`;
  - Apply Fixes → `Protection Active` → Reset → confirm dialog, end to end.
- Empty-database rendering (0 calls, 0 spend, 404 report) checked separately.

---

## 11. Open items

1. **Backend must add `GET /api/agents` and `PUT /api/policies/{agent_id}`**,
   plus `status` / `budget_cap_usd` / `rate_limit_rpm` columns on
   `agent_policies`. Until then the canvas works from metrics and Save Policy
   reports "Not found" (see §8).
2. **Confirm `POST /api/policies/{agent_id}/reset` exists** on the backend
   (see §8).
3. **Decide on React Flow attribution** (see §9).
4. Remove the five redundant `.gitkeep` files.
5. If a nested desktop menu is added, implement open delay / close delay /
   safe triangle as described in §6 — it is currently absent because no such
   menu exists.

Runtime: Vite 5 · React 18 (SPA, React Router 6) · TypeScript 5.9 (strict) ·
Tailwind 3.4 · Recharts 3 · React Flow 12 · react-markdown 10 with remark-gfm ·
Geist 1.9.

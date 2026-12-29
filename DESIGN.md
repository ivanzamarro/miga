# Miga Design System (`DESIGN.md`)

Visual identity and art direction for both the Miga website (`site/`) and Miga's runtime Shadow DOM overlay & floating HUD (`src/overlay/`).

> **Note:** Both the website and the runtime Shadow DOM HUD share the exact same **Playful Editorial** proof-sheet identity (zero `backdrop-filter` GPU blur anywhere, solid tactile shadows, dual-contrast outer halos that stay razor-sharp over both `#fff` and `#0a0a0a` host pages). The runtime library (`src/overlay/`) uses zero external font loads (`ui-sans-serif` + `ui-monospace`). See [docs/design/visual-direction.md](docs/design/visual-direction.md).

## 1. Art Direction

**Independent design publication × digital toy × serious engineering tool.**

Miga means *crumb*: the tiny observable traces left behind whenever code changes a UI. Rather than turning the site into a bakery or a generic AI-SaaS landing page, the layout takes cues from print proof sheets, editorial margins, hand-drawn correction marks, paper cutouts, and tactile hardware switches.

- **Recognizable without a logo**: warm cream proof paper, dark olive-charcoal ink outlines, pistachio-lime primary accent, and high-contrast semantic diff pills.
- **Show, don't fake**: the Hero demonstrates all four diff types (`+ Added`, `− Removed`, `↔ Moved`, `~ Changed`) interactively in under five seconds; the Playground (*"Make a little mess."*) runs the real `createMiga()` engine live in the browser.
- **Two visual registers**: expressive and tactile in the Hero and Playground; calm, quiet, and technically dense in Documentation.

## 2. Color Palette & Semantic Tokens

All semantic fills are paired with `#252820` ink text and explicit symbols (`+`, `−`, `~`, `↔`) so meaning never relies on color alone.

| Token | Hex | Role | Contrast vs `#252820` Ink |
| --- | --- | --- | --- |
| `--paper` | `#F8F3E6` | Primary proof-sheet canvas | `12.9:1` (AAA) |
| `--paper-crisp` | `#FFFDF8` | Inspected app window & clean surfaces | `14.1:1` (AAA) |
| `--ink` | `#252820` | Primary copy, outlines (`1.5px`), solid shadows | — |
| `--ink-soft` | `#505448` | Secondary editorial copy | `6.8:1` on Paper |
| `--ink-muted` | `#63675B` | Quiet metadata & footnotes | `5.33:1` on Paper (`4.83:1` on Paper Warm) |
| `--lime` | `#D9EA76` | Brand accent, primary CTA, `+ Added` | `10.6:1` (AAA) |
| `--coral` | `#F3A494` | `− Removed` pills, hand-drawn underline | `7.4:1` (AAA) |
| `--butter` | `#F7CD64` | `~ Modified` / spacing, How-it-works band, crumb fill | `9.8:1` (AAA) |
| `--blue` | `#B3C4E8` | `↔ Moved` pills & motion traces | `8.6:1` (AAA) |

### Explicit Anti-Patterns (Never Use)
- Purple/indigo gradients, glowing dark-mode SaaS backgrounds, or glassmorphism (`backdrop-filter`).
- Generic bento grids or nested cards-inside-cards.
- 3D mascots or sticker clutter inside documentation sections.

## 3. Typography & Licensing

All three typefaces are open source under the **SIL Open Font License 1.1 (OFL-1.1)** and loaded with `display=swap` plus crisp system fallbacks:

- **Display & Headings**: `Bricolage Grotesque` (`600`, `700`, `800`) — tight optical tracking (`-0.035em`), compact leading (`0.98–1.08`).
- **Body & Docs**: `IBM Plex Sans` (`400`, `500`, `600`) — `16px` base, `1.62` line height, max measure `62ch`.
- **Code & Technical Deltas**: `IBM Plex Mono` (`400`, `500`, `600`) with `font-variant-numeric: tabular-nums`.

## 4. Surfaces, Outlines & Tactile Elevation

- **Visible ink borders**: `1.5px solid #252820` on interactive controls, app windows, and diff panels; softer `1px solid rgba(37, 40, 32, 0.16)` hairline dividers inside calm documentation.
- **Selective solid shadows**: `3px 3px 0 #252820` on tactile buttons and `4px 4px 0 #252820` on proof windows. No soft diffused drop shadows on editorial chrome.
- **Visual separation**: the inspected app inside the Playground sits inside a crisp framed browser window (`#FFFDF8`, or `#171916` when toggled to Dark Stage) clearly separated from Miga's own `Changes (N)` review panel and optional Shadow DOM HUD.

## 5. Brand Motif — Procedural Crumb Character

Miga's character is a tiny, curious animated proofreader living inside the website (`site/crumb/` — strictly website-only, adding **0 bytes** to the distributed `miga-ui` package). Its multi-channel 120Hz spring architecture takes inspiration from [Botijo](https://github.com/zamarrowski/botijo) (MIT), re-engineered from scratch for Miga's organic scalloped crumb silhouette and diff-inspection personality.

- **Form & minimalism**: a 36-ray deformable organic scalloped silhouette (`#F7CD64` fill, `3.1px` `#252820` ink outline, three warm ochre `#C89B34` internal texture marks carried by body deformation) plus two expressive dark ink eyes and a coupled ground shadow. No mouth, no emoji tropes, no rigid SVG sticker transforms.
- **Independent spring channels**: 14 continuous channels (`x`, `y` with gravity & floor bounce, `lift`, `tilt`, `squash`, `sway` shear, `sag`, `ripple`, `yaw`, `pitch`, `openL`, `openR`, `eyeGrow`, `eyeArc`, `burst`) preserve momentum seamlessly when new events interrupt mid-motion.
- **Eight emotional states**: `idle` (calm breathing, asymmetrical blinks, deterministic glances, moments of stillness), `curious`, `anticipating` (wide low coil), `investigating` (diagonal forward shear), `surprised` (expanded eyes + recoil), `excited` (tall buoyant leap + ink motion ticks), `satisfied` (relaxed `^ ^` eyes), and `sleepy` (gradual rest during extended inactivity).
- **Signature scroll journey — Follow the Crumbs (`site/crumb/choreography.ts`)**: one single continuous procedural rig accompanies the visitor through six intentional scenes across cached semantic anchors (native scroll only, zero scroll hijacking, paused when offscreen or hidden):
  1. *Awakening* (Hero): eyes open gently, notices the visitor, glances toward the Before/After proof window.
  2. *Invitation* (Hero → How it works): looks downward, anticipates, and arcs along the editorial margin.
  3. *How it works*: hops across the three steps like stepping stones on desktop, or glides/hops down the right edge of the stacked band on mobile.
  4. *Make a little mess* (Playground): settles cleanly near the `Changes` inspector (desktop) or Playground heading/inspector (mobile), reacting with distinct expressions to real diffs (`added`, `removed`, `moved`, `modified`, `reset`).
  5. *Quiet documentation*: tucks gracefully behind the `#setup` boundary (leaving a tiny static crumb trace) and pauses `requestAnimationFrame` throughout technical docs.
  6. *Farewell* (Footer): returns beside the `miga.` wordmark, settles, and drifts into `sleepy` until deliberately clicked or tapped.
- **Scroll physics & continuity**: combines normalized progress with smoothed signed scroll velocity—slow scrolling stays curious and controlled, fast scrolling stretches with a restrained delayed crumb trail and skips intermediate replays, reverse scrolling turns gaze first before leaning, and stopping triggers a soft physical landing settle.
- **Desktop & mobile parity**: on desktop, eyes subtly observe nearby pointer movement, rapid swipes trigger a brief `surprised` recoil, and pressing creates a live perimeter dent; on touch devices, dedicated autonomous curiosity glances toward real UI elements, touch gestures are never intercepted during scroll, and taps trigger tactile poke reactions.
- **Lifecycle & accessibility**: strictly decorative (`aria-hidden="true"`), pauses completely when offscreen or hidden, and renders a crisp static Hero alternative under `prefers-reduced-motion: reduce`. The isolated local sandbox (`site/crumb-lab.html`) exposes all eight states, nuanced diff triggers, and a Desktop/Mobile scroll choreography simulator.

## 6. Motion Language

Native CSS and SVG only (zero animation libraries):

- **Tactile press**: buttons translate `(2px, 2px)` and collapse their solid shadow from `3px` to `1px` (`110ms cubic-bezier(0.23, 1, 0.32, 1)`).
- **Drawn annotations**: hand-drawn SVG callout arrows animate along `stroke-dashoffset` (`360ms cubic-bezier(0.23, 1, 0.32, 1)`) when toggling Hero `Before` / `After`.
- **Leaving traces**: added elements pop in gently (`scale(0.96) -> 1`); removed ghosts remain visible as hatched coral outlines so the visitor sees what disappeared.
- **Reduced motion**: `@media (prefers-reduced-motion: reduce)` disables transitions, keyframe hops, and pointer eye-tracking completely.

# Miga Visual Direction

Unified **Playful Editorial** design language shared by Miga's Shadow DOM overlay (`src/overlay/`), interactive demos (`examples/`), and GitHub Pages showcase (`site/`). See [DESIGN.md](../../DESIGN.md) for the full brand spec.

## Aesthetic Principles

- **Proof-sheet editorial instrument**: warm cream paper (`#F8F3E6` / `#FFFDF8`), olive-charcoal ink (`#252820`), crisp `1.5px` ink outlines, selective solid offset shadows (`3px–4px 0 #252820`), and zero `backdrop-filter` GPU blur so both desktop and mobile run at 60–120 fps.
- **Legible on any host background**: every floating HUD window, pill, badge, and highlight box pairs a `1.5px` ink border with a subtle outer paper halo (`rgba(248, 243, 230, 0.92)`) so it stays crisp over pure white `#fff` and pitch black `#0a0a0a` host pages alike.
- **Symbol + color redundancy** (all pills use `#252820` ink for AAA contrast):
  - Added: `+` · Lime (`#D9EA76`, stroke `#5F7416`) · dashed frame + warm lime tint
  - Removed: `−` · Coral (`#F3A494`, stroke `#B84735`) · dashed frame + 45-degree diagonal coral hatch
  - Moved: `→` · Blue (`#B3C4E8`, stroke `#3D5A99`) · dashed origin ghost + solid destination + SVG connector arrow
  - Resized: `⤢` · Butter (`#F7CD64`, stroke `#8A5E06`) · dashed frame + warm butter tint
  - Style: `~` · Mint (`#B7E4D8`, stroke `#1F7A6E`) · dashed frame + cool mint tint
- **Configurable & accessible**: strokes are overridable via `theme` options (`SAFE_CSS_COLOR_RE`); focus rings (`2.5px solid #3D5A99`, `2px` offset) are always visible on keyboard navigation; animations obey `prefers-reduced-motion: reduce`.

## Overlay Anatomy (`src/overlay/`)

1. **Non-interactive highlight layer (`pointer-events: none`)**: GPU-composited `translate3d` scroll container (`.miga-marks-world` + SVG arrows, zero DOM churn on scroll), de-collided tactile badges, and highlight spotlighting on hover/select.
2. **Floating HUD pill**: bottom-right proof-paper capsule with organic Miga crumb emblem, human change count, single-line kind summary (compact on mobile so `Hide` and `Close` never clip), and `Inspect` CTA.
3. **Draggable, resizable Inspector Window (default `440px`, resizable up to `760px × 85vh`; `54dvh` on mobile)**:
   - **Typography & legibility**: `13.5px` body text, `12px` tabular monospace, `A−`/`A+` zoom, zero external font requests (native system sans + monospace stack).
   - **Human-first grouped list**: one row per changed element, collapsible uniform-shift clusters, per-element Coral `Flag`, Lime `Copy for Agent` CTA, Time-Travel Lite stepper (`‹ Edit X/Y ›` + `Pin baseline`), and collapsible **Technical details**.

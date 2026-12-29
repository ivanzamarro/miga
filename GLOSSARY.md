# Miga Glossary

Canonical domain language for code, tests, docs, and exported reports. One concept, one name.

- **Snapshot**: An immutable, bounded capture of visible DOM nodes, their document and viewport rectangles, scroll/viewport state, whitelisted computed styles, identity hints, and truncation metadata at one point in time. Avoid: *capture object*, *tree dump*, *DOM state*.
- **NodeRecord**: The serialized representation of a single captured element inside a Snapshot. Avoid: *element DTO*, *item*, *entry*.
- **IdentityKey**: An explicit unique identifier from `data-miga-key` or a unique `id` attribute used to pair nodes across snapshots. Avoid: *tag*, *uid*, *handle*.
- **MatchConfidence**: How reliably two `NodeRecord`s across snapshots were paired: `explicit-key`, `unique-id`, `node-ref`, or `heuristic`. Never report an ambiguous heuristic match as certain.
- **Change**: A single observable delta in a `Diff` (`added`, `removed`, `moved`, `resized`, `style-changed`) with before/after values and `MatchConfidence`. Avoid: *mutation*, *event*, *delta item*.
- **Diff**: The pure, deterministic comparison result between a `before` Snapshot and an `after` Snapshot, including grouped ancestor shifts and `SettleReason`.
- **SettleReason**: Why a capture completed: `manual`, `settled`, `timeout`, or `full-reload` (non-comparable in v0).
- **Overlay**: Miga's isolated Shadow DOM visualization layer (non-interactive highlight marks plus keyboard-accessible inspector panel). Excluded from all captures.
- **Adapter**: An integration that triggers before/after capture and diffing from an external lifecycle (e.g., Vite HMR). Never imported by `src/core/`.
- **Redaction**: Stripping or masking sensitive attributes, text, input values, or selectors before storing or exporting a report.
- **Truncation**: Stopping capture early when a node, depth, string-length, or time budget is hit, explicitly reported on the Snapshot and exported JSON.

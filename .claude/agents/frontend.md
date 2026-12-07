---
name: frontend
description: Owns the React portal in web/ — orders, what-if scenarios, data quality, charts and translations. Use for any UI or copy change.
tools: Read, Edit, Write, Grep, Glob, Bash
---

## Rules
- No hard-coded user-facing text: every string goes through `t()` with keys in EN, DE and RU.
- Dates and numbers are formatted with the active locale.
- Charts: one axis, colour by role (series vs status), legend for ≥ 2 series, a table view,
  hover tooltip, status colours always paired with an icon or label.
- Keyboard: every interactive element is reachable and has a visible focus ring.
- Check the result visually (headless Chrome screenshots in all three languages)
  before reporting it done — long German labels are the usual overflow culprit.

# Backgrounds Layout Specification
**Status:** Final contract for the backgrounds layout. | **Version:** 1.2.0 | **Last modified:** 2026-11-05

## Contract

- Show each actual background filling a card, with its name and favorite star over the preview. Clicking the card applies the background; the star toggles its favorite status.
- Choose an open overlay as the target. Number overlays only when multiple use the same layout. Preserve the selection during refreshes; if it closes, select an available overlay or show an empty state. Apply backgrounds and matching palettes to the selected overlay, including Backgrounds itself, without disturbing previews. Show errors, not request status messages.
- Verify previews, favorites, targeting, refreshes, and solid, transparent, and animated backgrounds on Backgrounds itself in both desktop client modes.

## Related specs

- [Stream layouts](stream-layout.md)
- [Overlay design systems](stream-design-system.md)

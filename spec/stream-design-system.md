# Overlay Design System Specification
**Status:** Contract for shared overlay design systems and their use by layouts. | **Version:** 1.0.0 | **Last modified:** 2026-10-31

## Purpose and scope

Overlay design systems are independent, shareable entities, separate from layouts and [shared formula modules](stream-formula-module.md). The selected overlay design system applies across overlays. It is distinct from the [roles UI design system](extension-design-system.md) and does not define the application interface.

A design system defines typography, spacing, borders, visual components, and color palettes. A palette contains colors only. Each layout selects a palette and a background independently.

## Editing and selection

- Users create and edit design systems through an agent. Changes apply immediately to overlays using the system.
- Each design system has its own persistent conversation and persistent undo and redo history, independent of layout histories.
- Palette and background suitability metadata can support recommendations, such as light or dark suitability. Recommendations never restrict the combinations a user can choose.
- When the global design system changes, preserve each layout's background and automatically select its best matching palette. The user can subsequently change the palette.

## Acceptance

- Editing a design system immediately updates overlays using it without changing an unrelated system or layout's history.
- A layout can use any available palette and background combination, regardless of recommendations.
- Switching the global system preserves backgrounds, selects matching palettes, and allows users to change those selections.
- Design-system conversations and undo/redo histories persist independently across sessions.

## Open questions

1. How should palette suitability be assessed and the best match selected when switching design systems, including ties or missing metadata?
2. What should happen when a suitable palette is unavailable, or a selected design system or palette is unavailable?
3. What sharing and transfer actions and representation should design systems support?
4. How are coherent design-system changes grouped for undo and redo?

## Related specs

- [Stream formula modules](stream-formula-module.md)
- [Stream layouts](stream-layout.md)
- [Stream](stream.md)
- [Roles UI design system](extension-design-system.md)

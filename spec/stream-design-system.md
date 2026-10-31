# Overlay Design System Specification
**Status:** Contract for shared overlay design systems and their use by layouts. | **Version:** 1.4.0 | **Last modified:** 2026-10-31

## Purpose and scope

Overlay design systems are independent, shareable entities, separate from layouts and [shared formula modules](stream-formula-module.md). The selected overlay design system applies across overlays. It is distinct from the [roles UI design system](extension-design-system.md) and does not define the application interface.

Each layout selects a palette and a background independently. A palette contains colors only, defines a common set of required CSS color variables, and may add custom color variables. The design system's CSS consumes these variables.

The required palette variables are:

| Variable | Purpose |
| --- | --- |
| `--color-background` | Background color. |
| `--color-surface` | Surface color. |
| `--color-text` | Primary text color. |
| `--color-text-muted` | Secondary text color. |
| `--color-border` | Border color. |
| `--color-accent` | Accent color. |
| `--color-on-accent` | Content color on an accent. |
| `--color-success` | Success color. |
| `--color-warning` | Warning color. |
| `--color-error` | Error color. |

## Specification and implementation

Each design system has an HTML specification containing a description, a mockup, and a visual style reference. The reference covers palettes, typography, spacing, borders, and components, and may also include icons, imagery, and interaction states.

The system is implemented in HTML and CSS. Its mockup can reuse its shared CSS. Standard components have a common purpose and markup contract across systems, while their appearance can be customized; custom components are also allowed. Reusable example markup is adapted by the agent and uses the system's shared CSS. If a newly selected system lacks a custom component used by a layout, retain that component's styling as a fallback and notify the user; the agent can adapt it on request.

## Standard components

Standard components use stable names and have documented HTML structure and named parts styled with consistent CSS classes. Exact markup is left to implementation. Define placement for optional parts; they can be omitted and the component must still render cleanly. Use native controls where practical. The layout owns behavior and determines state; the system owns appearance and the markup contract, documents supported states, and styles them.

| Component | Contract |
| --- | --- |
| Text | Heading, body, or label text. |
| Labeled value | Label and value, with optional unit and icon; label above or beside the value. |
| Panel | Optional title, icon, and header controls. A panel with title and icon can optionally collapse, using layout state. |
| List | Primary text, optional secondary text, icon and value, and an empty state. |
| Table | Headings and rows, optional column alignment and sorting, and an empty state. |
| Progress indicator | Current value and target, optional label and percentage; visual form styled by the system. |
| Button | Label, optional icon, and normal, hover, pressed, and disabled states; invokes a layout action. |
| Status indicator | Label and optional icon or color marker; status is not conveyed by color alone. |
| Image | Description and unavailable fallback. |
| Separator | Horizontal or vertical. |
| Audio/video media | Optional playback controls and unavailable fallback; playback starts only on user activation. |
| Toggle | Label and on, off, and disabled states; uses layout state. |
| Badge | Compact label or count, with optional icon. |
| Select | Label, options, and disabled state; selection uses layout state. |

Charts remain custom components.

## Management and transfer

The design-system manager is accessible from the overlay layout menu. It supports selecting, creating, editing, cloning, importing, exporting, and deleting systems, as well as managing trash. Built-in systems are read-only and cannot be deleted, but can be cloned. A designated built-in default system is the fallback. Moving a design system to trash is immediate and reversible. Permanent deletion is irreversible and takes effect immediately without a confirmation dialog.

Deleting the selected editable system switches to the built-in default, preserves each layout's background, and selects matching palettes as described below. Explain this effect before deletion. Deleted systems move to trash, where they can be restored or permanently deleted. Restoring a system does not silently reselect it.

Export and import use a versioned representation of the complete system. Import creates a separate copy. Conversations and undo/redo histories remain local and are not transferred. A clone copies the system content but starts with empty conversation and undo/redo histories.

## Editing and selection

- Users create and edit design systems only through conversation with an agent, via chat or voice.
- Each design system has its own persistent conversation and persistent undo and redo history, independent of layout histories. Each coherent completed user-visible result is one undo action; multiple completed results can be separate actions. Users can ask the agent by chat or voice to undo or redo; the agent performs the corresponding history action.
- Validate coherent changes before applying them. On failure, keep the last working version, report the error, and allow the user to retry. Successful changes update the preview and overlays using the system immediately, without changing unrelated systems or layout histories.
- Palette and background suitability metadata can support recommendations, such as light or dark suitability. Recommendations never restrict the combinations a user can choose.
- When the global design system changes, preserve each layout's background and automatically select its best matching palette. Prioritize suitability for that background, then visual similarity to the previously selected palette. Use a consistent default to resolve ties or missing metadata. The user can subsequently change the palette.
- If no palette is suitable, select the best available palette using those matching rules and notify the user. If a selected palette is missing, replace it using the same rules. If the selected system is missing, fall back to the designated built-in default, preserve backgrounds, match palettes, and notify the user.

## Acceptance

- The HTML specification, shared CSS, component contracts, custom-component fallback, and palette variables behave as described above.
- The manager supports the specified lifecycle and transfer actions, built-in protections, deletion consequences, and local histories.
- Editing validates coherent changes before applying them; successful changes update the preview and overlays, while failures retain the last working version and allow retry.
- A layout can use any available palette and background combination, regardless of recommendations.
- Switching or recovering a system or palette follows the matching and fallback rules, preserves backgrounds, and provides the specified notices.
- Design-system conversations and undo/redo histories persist independently across sessions and layout histories.

## Related specs

- [Stream formula modules](stream-formula-module.md)
- [Stream layouts](stream-layout.md)
- [Stream](stream.md)
- [Roles UI design system](extension-design-system.md)

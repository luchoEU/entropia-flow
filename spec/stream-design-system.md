# Overlay Design System Specification
**Status:** Contract for generated design-system overviews and their use by layouts. | **Version:** 3.1.0 | **Last modified:** 2026-11-05

## Purpose and scope

Overlay design systems are independent, shareable entities, separate from layouts and [shared formula modules](stream-formula-module.md). The selected design system applies across all Neutralino layout-style surfaces: built-in and user overlays, the layout menu, the design-system manager, and layout Definition/editor windows. Built-in layouts use its palette variables and shared component classes so switching systems visibly restyles them. About, Settings, and standard update windows retain their established Windows-style presentation. The [roles UI design system](extension-design-system.md) remains separate.

Each overlay owns its background. The selected design system automatically selects the appropriate palette for each overlay from its background information; users do not select palettes manually. Definition windows associated with an overlay use its automatically selected palette; other editor and management surfaces use the system default. Changing a system or background refreshes the applicable visible surfaces without altering their content, histories, state, or other overlays’ backgrounds. A palette contains colors only, defines a common set of required CSS color variables, and may add custom color variables. The design system's CSS consumes these variables.

The **Design systems** manager is a standard, editable layout. It appears and opens through ordinary layout selection, search, role, favorite, navigation, and restoration behavior. Its definition owns presentation and interaction, consumes ordinary stream variables, and invokes generic actions for design-system management. It can be edited, cloned, exported, moved to trash, restored, and permanently deleted like other editable layouts. The client does not identify it by special HTML or inject manager-specific rendering or handlers. Opening or switching this layout preserves other overlays and existing design-system data. Verify selection, search, favorites, editing, cloning, deletion, switching, restoration, independent overlays, and all manager actions.

## Background selection

- Background favorites persist across sessions and are shared across overlays. Changing a favorite does not change an overlay's current background.
- **Next background** cycles through favorites in catalog order, or all backgrounds when none are favorited. Wrap at the end; if the current background is outside the cycle, select its first entry. Hide the button when exactly one background is favorited.
- Verify favorite persistence, cycling and button visibility with zero, one, and multiple favorites, and independent open overlays in both desktop client modes.

## Design-system fields

The model contains the fields below. Systems are stored by ID and also contain that ID. The overview does not add a separate description field.

| Field | Type | Purpose and constraints |
| --- | --- | --- |
| `id` | string | Non-empty system identifier. |
| `name` | string | Display name. |
| `css` | string | Shared component styles; valid CSS and Mustache syntax. |
| `exampleMarkup` | string | Reusable HTML examples for the standard components; must contain their required classes and valid Mustache syntax. |
| `palettes` | palette array | At least one palette, with unique IDs. |
| `defaultPaletteId` | string | ID of a palette in `palettes`, used as the default. |
| `customComponents` | map of component name to custom component, optional | Additional named reusable components. |
| `readonly` | boolean, optional | Whether the system is read-only; omitted from exports and cleared on import or clone. |

The model has no agent-authored HTML `specification` field. Previously authored content remains in local data for recovery and is excluded from views, agent input, and exports.

Each palette contains:

| Field | Type | Purpose and constraints |
| --- | --- | --- |
| `id` | string | Non-empty identifier, unique within the system. |
| `name` | string | Display name. |
| `colors` | map of CSS custom-property name to color string | Required palette variables below and optional additional color variables; values must be valid colors. |
| `suitableFor` | array of `light` or `dark`, optional | Background suitability metadata for palette matching. |

Each custom component contains:

| Field | Type | Purpose and constraints |
| --- | --- | --- |
| `className` | string | Stable CSS class name beginning with a letter or underscore and containing only letters, digits, underscores, and hyphens. |
| `css` | string | Component-specific styles; valid CSS and Mustache syntax. |
| `exampleMarkup` | string | Reusable example HTML with valid Mustache syntax. |

Example markup must not autoplay audio or video. System selection, fallback styles, trash, conversations, and undo/redo histories belong to local manager state rather than an individual system. Export wraps the system in a versioned object and excludes `readonly`; imported systems receive a new ID and are editable.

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

## Generated overview

The application generates the design-system overview from current design-system data and shared CSS; there is no agent-authored HTML specification field. The overview refreshes when its inputs change and contains:

| Section | Displayed content |
| --- | --- |
| Palette colors | Every color in each named palette as a labeled swatch. |
| Typography | Heading, body, emphasis, label, and muted text rendered in the chosen fonts. |
| Spacing | Live panel and labeled-value examples with outlines showing their actual spacing. |
| Borders and corners | Live panel, separator, and table examples showing their actual borders and corners. |
| Components | A table with one named row and live styled example per standard or custom component. |

The previously authored description is not displayed; no separate description field is added.

## Implementation

The system is implemented in HTML and CSS. Standard components have a common purpose and markup contract across systems, while their appearance can be customized; custom components are also allowed. Reusable example markup is adapted by the agent and uses the system's shared CSS. If a newly selected system lacks a custom component used by a layout, retain that component's styling as a fallback and notify the user; the agent can adapt it on request.

## Standard components

Standard components use stable names and have documented HTML structure and named parts styled with consistent CSS classes. Exact markup is left to implementation. Define placement for optional parts; they can be omitted and the component must still render cleanly. Use native controls where practical. The layout definition owns behavior and the overlay owns state; the system owns appearance and the markup contract, documents supported states, and styles them.

| Component | Contract |
| --- | --- |
| Text | Heading, body, or label text. |
| Labeled value | Label and value, with optional unit and icon; label above or beside the value. |
| Panel | Optional title, icon, and header controls. A panel with title and icon can optionally collapse, using overlay state. |
| List | Primary text, optional secondary text, icon and value, and an empty state. |
| Table | Headings and rows, optional column alignment and sorting, and an empty state. |
| Progress indicator | Current value and target, optional label and percentage; visual form styled by the system. |
| Button | Label, optional icon, and normal, hover, pressed, and disabled states; invokes a layout action. |
| Status indicator | Label and optional icon or color marker; status is not conveyed by color alone. |
| Image | Description and unavailable fallback. |
| Separator | Horizontal or vertical. |
| Audio/video media | Optional playback controls and unavailable fallback; playback starts only on user activation. |
| Toggle | Label and on, off, and disabled states; uses overlay state. |
| Badge | Compact label or count, with optional icon. |
| Select | Label, options, and disabled state; selection uses overlay state. |

### Scrolling

Layout-style Neutralino windows and their scrollable content use a consistent design-system scrollbar in both axes. The track follows the active surface color, the thumb uses a contrasting muted text or border color, and its hover state uses the accent color. The selected system may customize the styling. The control remains usable with mouse, keyboard, and touch, and styling does not change scrolling behavior. About, Settings, and standard update windows retain their established presentation.

Charts remain custom components.

## Management and transfer

The standalone **Design systems** layout provides a searchable design-system list, with one row per system and accessible icon actions for selecting, viewing the overview, editing editable systems, cloning, exporting, and moving editable systems to trash. It provides create and import actions and trash restore and permanent-delete actions when trash contains systems. Normal overlay layout navigation returns to layout selection. Opening a system overview or editor opens its selected system in a borderless, transparent Neutralino layout-style window, with a draggable title area, close control, and mouse- and keyboard-accessible resizing. The overview window identifies the design system once by name and shows its generated overview with controls for opening chat, starting voice input, clearing the conversation, and undoing or redoing changes. Idle status is unobtrusive; show updating and errors when present. The sandboxed overview preview fills the remaining height of its resizable window after the title, controls, and status; its internal content scrolls without leaving an unused band below the preview. Its scrollbars follow the selected design-system palette. Undo and redo use accessible icon buttons. Chat opens in a separate window and shares the system’s persistent conversation with voice input. Design-system management remains available independently; design-system data and conversation histories stay independent from layout data and histories. It supports selecting, creating, editing, cloning, importing, exporting, and deleting systems, as well as managing trash. Read-only systems visibly say they are read-only and hide chat, voice, undo, redo, and conversation editing controls; viewing and cloning remain available. Built-in systems cannot be deleted, but can be cloned. A designated built-in default system is the fallback. Moving a design system to trash is immediate and reversible. Permanent deletion is irreversible and takes effect immediately without a confirmation dialog.

Deleting the selected editable system switches to the built-in default, preserves each overlay's background, and selects matching palettes as described below. Explain this effect before deletion. Deleted systems move to trash, where they can be restored or permanently deleted. Restoring a system does not silently reselect it.

Export and import use a versioned representation of the complete system. Import creates a separate copy. Conversations and undo/redo histories remain local and are not transferred. A clone copies the system content but starts with empty conversation and undo/redo histories.

## Editing and selection

- Users create and edit design systems only through conversation with an agent, via chat or voice.
- Each design system has its own persistent conversation and persistent undo and redo history, independent of layout histories. Each coherent completed user-visible result is one undo action; multiple completed results can be separate actions. Users can ask the agent by chat or voice to undo or redo; the agent performs the corresponding history action.
- Validate coherent changes before applying them. On failure, keep the last working version, report the error, and allow the user to retry. Successful changes update the preview and overlays using the system immediately, without changing unrelated systems or layout histories.
- Automatically select each overlay’s palette using the selected design system and the shared background catalog. The catalog’s `dark` flag determines the kind: `true` is dark and `false` is light. Light and Transparent (black) are light; Dark, Ashfall, Matrix, Fireflies, Color Orbs, and Transparent (white) are dark. Transparent backgrounds use this declared classification; do not sample underlying windows or screen pixels. Missing or unrecognized background metadata has an unknown kind.
- For a known kind, consider only palettes whose `suitableFor` explicitly contains that kind. If the system default is among them, select it; otherwise select the matching palette whose ID sorts first by Unicode code point. Palette list order and previous selections do not affect the result. A missing or empty `suitableFor` is not an explicit match.
- If the kind is unknown, use the system default. If the kind is known but no palette explicitly matches it, use the system default and notify the user that no matching palette is available. If the selected system is missing, use the built-in default system and notify the user; apply the same matching rules. A valid design system always has a valid default palette; report an invalid system instead of claiming a selection succeeded.
- Re-evaluate for the affected overlay when its background changes and for all overlays when the selected system or its palette definitions change. Do not expose a manual palette chooser or persist a user-selected palette. Preserve every overlay’s background and independent state.
- Test every built-in background including transparent modes, unknown backgrounds, default and non-default matches, multiple-match tie breaks independent of list order, missing suitability, no match, invalid defaults, changes and fallback independently across overlays.
- Discard existing manual per-layout palette choices during the one-time layout reset and automatically determine each overlay’s palette from its background and current design system; preserve palette definitions within design systems and all unrelated settings.


## Live voice conversation

An editable design system supports the same Gemini Live voice interaction as a layout: explicit microphone and Google data-sharing disclosure, visible start/stop and status, realtime speech with interruption, and a voice-facing model that delegates changes and undo/redo to the existing design editing agent. Spoken and typed turns share the persistent conversation for that system. The voice model must report backend results accurately; read-only systems cannot start editing voice. Microphone, network, and model failures remain visible without replacing the last working system, and credentials must not be logged or included in conversation.

## Acceptance

- The generated overview, shared CSS, component contracts, custom-component fallback, and palette variables behave as described above. Built-in overlays and Neutralino layout-style management and editor surfaces visibly follow the selected system and appropriate palette.
- The manager supports the specified lifecycle and transfer actions, built-in protections, deletion consequences, and local histories.
- Editing validates coherent changes before applying them; successful changes update the preview and overlays, while failures retain the last working version and allow retry.
- Overlay palettes update automatically for their background; no manual palette selection is available.
- Switching or recovering a system or background follows automatic matching and fallback rules, preserves independent backgrounds, and provides the specified notices.
- Design-system conversations and undo/redo histories persist independently across sessions and layout histories.

## Related specs

- [Stream formula modules](stream-formula-module.md)
- [Stream layouts](stream-layout.md)
- [Stream](stream.md)
- [Roles UI design system](extension-design-system.md)

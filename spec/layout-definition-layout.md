# Layout Definition Layout Specification
**Status:** Final contract for the layout definition layout. | **Version:** 3.2.0 | **Last modified:** 2026-11-15

## Contract

- **Layout Definition** is a built-in layout in the chooser, using the same data, JavaScript, templates, interactions, menus, and navigation as other layouts. Its variables are visible in its Definition like any other layout's variables. Opening it from another layout selects that layout's definition. When opened from the chooser without a target, it visibly offers a list of layouts to inspect; selecting one displays its definition. Show an actionable error if the content cannot load. Each overlay has its own target and state and follows its design-system palette.
- Show layout relationships from recorded clone ancestry as an indented tree, with each available layout under its recorded source. Sort siblings by name. Include read-only and editable layouts; handle missing sources and cycles without hiding available layouts.
- When opened from a layout menu, select the originating layout. If it has related available layouts, show its tree in a **Layout** combo box and allow selecting another member. Otherwise show its name as text.
- When opened from the chooser without a target, show all available layout trees in the **Layout** combo box and a prompt until a layout is selected.
- Place the Layout combo box immediately to the right of its **Layout** label on the same row. Keep the selector usable at narrow window widths and preserve its accessible label.
- When a target is available, show its name as the selected combo value and display its definition. This includes opening from the layout menu, selecting a layout, and successfully cloning a layout. Show **Choose a layout** only when no target is selected. Preserve each overlay’s selection across refreshes and restoration; associate overlay values only with their matching layout.
- For an editable target, provide a **Chat** button next to **Overlay** that opens the configured customization chat for the selected layout in a separate window. Hide Chat for read-only targets. Retain the selected target and associated overlay context, and report opening failures. Disable Chat while a layout action is in progress. Verify target selection, read-only behavior, keyboard access, and failures.
- After changing the selected layout, enable the actions available for the new target when no action is in progress. Hide actions unavailable for read-only layouts instead of disabling the remaining actions. Verify switching between editable and read-only targets and invoking the available actions.
- A Definition opened from a layout menu starts as an independent overlay with the requested target and its own state. It does not wait for the geometry or state of another Definition overlay.
- On macOS, keep a prepared hidden window available for a Definition opening. A prepared window is not an active or restored overlay until assigned, and client shutdown closes it. Fall back to a normal launch if no prepared window is available.
- Size the Definition using the same initial and restored sizing rules as other layouts. A prepared window becomes visible only after its initial content has been sized to a usable viewport, with the layout controls and sections accessible; preserve subsequent user resizing and normal reflow behavior.
- The first Definition render may use the originating overlay’s latest published data while live initialization completes. It must identify the same source overlay and target, include the initial content, and yield to newer live data. Do not use a preview when the source state is newer than its published data or unavailable.
- Opening a Definition from a layout menu displays the requested layout’s complete initial content within one second of activating the agent icon on the development client. Measure from the click through the first render with the target’s data, not just the window shell.
- Expanding or collapsing Variables updates the visible section within 500 ms of activation on the development client, including when the target references large inventory histories and catalogs. Measure through the rendered section state with representative data.
- Confirm a Definition opening when its target state is applied and the requested definition is rendered. Report initialization failures; do not report a timeout solely because state fields are absent from calculated layout data.
- Place the status after the layout name or selector. Show it for action progress and errors, including an unavailable target. Otherwise hide it without reserving space.
- Verify chooser access, visible content, normal menus, controls, updates, accessibility, theming, and independent overlay state.

## Related specs

- [Stream layouts](stream-layout.md)
- [Standalone client](standalone-client.md#layouts-used-for-customization)

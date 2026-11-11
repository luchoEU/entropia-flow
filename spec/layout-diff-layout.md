# Layout Diff Specification
**Status:** Final contract for the Layout diff layout. | **Version:** 2.0.0 | **Last modified:** 2026-11-10

## Contract

- **Layout diff** is a normal read-only bundled layout. It uses standard controls, resizing, backgrounds, design systems, and per-overlay state. Users can view it and customize a clone. Do not require a special-purpose window or detect its HTML to attach a controller.
- Customization chat provides a **Compare versions** action for its selected editable target. It opens a separate Layout diff overlay targeting that layout, leaving the chat and target overlay open. Each comparison overlay retains its own target and selections independently.
- On a ready standalone client, show the populated comparison within one second of the action under normal local operating conditions. Prepare overlay capacity ahead of time where supported and show the selected target and comparison together; do not display a misleading missing-target message while initializing. Continue to refresh from authoritative history after opening, and preserve independent state and error reporting if preparation or initialization fails.
- The initial comparison may use the chat's latest successfully loaded history while the independent overlay initializes; resolve its default selections against current history when live data arrives. Never reuse a snapshot for a different target or while the chat is changing that target's history.
- Opening a comparison does not wait for the chat's stream subscription to reconnect. The request is independently correlated and does not reorder or bypass state-changing commands.
- A comparison opened from an initial snapshot is acknowledged once that snapshot has been displayed and the target state has been initialized, even if the user changes a selector while initialization is finishing. A failed initialization reports its error.
- Show the target name and two labeled version selectors. Use the same numbered persistent undo/redo history as Customization chat, including the current state and available redo states. Initially select the current version and its immediately preceding version, or select the current version in both selectors when there is only one. Selecting a version updates the comparison without applying a history action or changing the target.
- Present a readable, scrollable, field-by-field comparison of the saved definitions. Identify added, removed, and changed values, including line-level changes for HTML, CSS, JavaScript, and other multiline text. Show image additions, removals, and changes without displaying raw image data. Clearly distinguish the first version from the second and show an explicit no-differences state when contents match. Exclude conversation history, transient overlay state, and live stream values.
- Supply version choices and comparison data to the layout through ordinary stream variables and general actions. The host provides read-only access to history; the layout controls the presentation. Comparison must not mutate the target or its history.
- Refresh available versions when history changes, including undo, redo, and a new edit that discards redo states. Retain selections while they identify the same available versions; otherwise choose valid versions and explain that history changed. Handle missing or deleted targets, unavailable versions, and read failures with an actionable message without altering the layout.
- Provide accessible selector labels, keyboard access, and visible focus. Verify initial and arbitrary selections, identical versions, text and image changes, navigation and branching, independent overlays, persistence and refresh, missing targets, failures, and that comparison never mutates layout or history.

## Related specs

- [Customization chat](layout-conversation-layout.md)
- [Stream layouts](stream-layout.md)

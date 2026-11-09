# Layout Definition Layout Specification
**Status:** Final contract for the layout definition layout. | **Version:** 1.1.0 | **Last modified:** 2026-11-09

## Contract

- **Layout Definition** is a built-in layout in the chooser, using the same data, JavaScript, templates, interactions, menus, and navigation as other layouts. Its variables are visible in its Definition like any other layout's variables. Opening it from another layout selects that layout's definition. When opened from the chooser without a target, it visibly offers a list of layouts to inspect; selecting one displays its definition. Show an actionable error if the content cannot load. Each overlay has its own target and state and follows its design-system palette.
- Provide a **Layout** label and adjacent combo box like the Customization chat selector. List all available layouts, including read-only and editable layouts, alphabetically by name. Show the current target as selected; when there is no available target, show a prompt to choose a layout. Selecting an entry displays its definition and preserves the selection for that overlay across refreshes and restoration.
- Verify chooser access, visible content, normal menus, controls, updates, accessibility, theming, and independent overlay state.

- Place the status after the layout selector. Show it for action progress and errors, including an unavailable selected layout. Otherwise hide it without reserving space; the selector prompt indicates when no layout is selected.

## Related specs

- [Stream layouts](stream-layout.md)
- [Standalone client](standalone-client.md#layouts-used-for-customization)

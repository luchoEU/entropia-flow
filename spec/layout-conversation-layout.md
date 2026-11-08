# Layout Conversation Layout Specification
**Status:** Final contract for the layout conversation layout. | **Version:** 2.0.0 | **Last modified:** 2026-11-08

## Contract

- Layout conversation is a built-in layout in the normal overlay system. It uses the same layout navigation, window controls, resizing, backgrounds, and selected design system as other layouts.
- Opening chat from an overlay targets that overlay's layout. Opening it from the chooser offers a layout selection. Each conversation overlay keeps its own target and overlay state.
- The layout selector lists only editable layouts. If its existing target is read-only, retain the target and its read-only presentation while the selector prompts the user to choose an editable layout. If none exist, leave the selector at its prompt.
- Each conversation overlay displays one coherent conversation view. Refreshes and target changes must not duplicate the view or alternate between a chat and a separate selector-only screen. Keep the current draft, focus, and active voice session across ordinary refreshes; stop voice when changing targets or closing the overlay.
- Show the conversation, voice status, actionable errors, and the existing Definition, voice, clear, and message controls. Preserve read-only behavior and persistent per-layout history.
- Do not show Model context or Editing activity. Internal diagnostics remain bounded and sanitized; they must not expose credentials, microphone audio, or live stream values.
- Verify opening and targeting from overlays and the chooser, repeated refreshes and target changes, filtering and empty selector states, an existing read-only target, independent overlay state, design-system and background changes, resizing, conversation persistence, voice, and error handling.

## Related specs

- [Stream layouts](stream-layout.md)

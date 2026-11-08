# Layout Conversation Layout Specification
**Status:** Final contract for the layout conversation layout. | **Version:** 1.0.0 | **Last modified:** 2026-11-08

## Contract

- Layout conversation is a built-in layout in the normal overlay system. It uses the same layout navigation, window controls, resizing, backgrounds, and selected design system as other layouts.
- Opening chat from an overlay targets that overlay's layout. Opening it from the chooser offers a layout selection. Each conversation overlay keeps its own target and overlay state.
- Show the conversation, voice status, actionable errors, and the existing Definition, voice, clear, and message controls. Preserve read-only behavior and persistent per-layout history.
- Do not show Model context or Editing activity. Internal diagnostics remain bounded and sanitized; they must not expose credentials, microphone audio, or live stream values.
- Verify opening and targeting from overlays and the chooser, independent overlay state, design-system and background changes, resizing, read-only layouts, conversation persistence, voice, and error handling.

## Related specs

- [Stream layouts](stream-layout.md)

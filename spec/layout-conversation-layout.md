# Customization Chat Layout Specification
**Status:** Final contract for the Customization chat layout. | **Version:** 3.0.0 | **Last modified:** 2026-11-08

## Contract

- **Customization chat** is a built-in layout in the normal overlay system. It uses the same layout navigation, window controls, resizing, backgrounds, and selected design system as other layouts.
- Show the new name for existing and new installations. Preserve the built-in layout's identity, saved overlay state, and user-created copies.
- Opening chat from an overlay targets that overlay's layout. Opening it from the chooser offers a layout selection. Each conversation overlay keeps its own target and overlay state.
- Opening chat reports success when its overlay is ready with the requested target. Do not report a timeout when that overlay has opened and is ready. Report genuine launch or initialization failures and allow retry.
- The layout selector lists only editable layouts. If its existing target is read-only, retain the target and its read-only presentation while the selector prompts the user to choose an editable layout. If none exist, leave the selector at its prompt.
- Place the layout selector immediately to the right of its **Layout** label.
- Selecting a layout updates the conversation and stays selected through redraws, delayed state updates, and restoration. Older updates must not undo a newer selection. Report a failed selection save and allow the user to retry; each overlay retains its own selection.
- Each conversation overlay displays one coherent conversation view. Refreshes and target changes must not duplicate the view or alternate between a chat and a separate selector-only screen. Keep the current draft, focus, and active voice session across ordinary refreshes; stop voice when changing targets or closing the overlay.
- Omit the in-content heading and persistent voice disclosure paragraph. Provide the microphone and Google data-sharing disclosure on the voice control, and show voice connection, active, and error status when applicable.
- Show the conversation, voice status, actionable errors, and the existing Definition, voice, clear, and message controls. Preserve read-only behavior and persistent per-layout history.
- Clearing a conversation also clears its displayed conversation error. Report a failure to clear if the operation fails, and continue to show any new errors that occur afterward.
- Do not show Model context or Editing activity. Save bounded, readable diagnostics for editing and voice operations, including the operation, model, stage, outcome, timestamp, and sanitized failure details such as error type, message, and HTTP status when available. Distinguish request, response parsing, validation, persistence, and interruption failures. Do not expose credentials, microphone audio, or live stream values.
- Keep conversation clearing and voice-session cleanup effective for their associated diagnostics. Report diagnostic write failures without claiming the records were saved.
- Verify opening and readiness acknowledgement from overlays and the chooser, including delayed initialization and failures. Verify selection persistence and rapid changes with delayed or failed updates, repeated refreshes, filtering and empty selector states, an existing read-only target, independent overlay state, design-system and background changes, resizing, conversation persistence, voice, and error handling.

## Related specs

- [Stream layouts](stream-layout.md)
- [Standalone client](standalone-client.md#layouts-used-for-customization)

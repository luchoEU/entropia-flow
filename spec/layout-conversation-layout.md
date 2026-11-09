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
- Begin the conversation view with: “Hi! Tell me what you’d like to change about this layout, and I’ll help you update it. You can also ask me questions about how the layout works.” Show this introduction for each layout, including an empty or cleared conversation, without adding it to the saved conversation or model context.
- Present conversation errors as messages in the conversation, with a plain explanation and an actionable next step where known. Keep errors readable without duplicating them on refresh; clearing the conversation removes its errors. Show a failure to load the conversation in the same view where possible.
- When a request is submitted, show immediate feedback in the conversation that the request is being processed, with a live elapsed timer. Keep the feedback visible and the timer advancing while processing, replace it with the response or error when the request finishes, and avoid duplicate feedback on refresh. The progress message is not saved in conversation history or sent to the model.
- Show the request's actual stage in that feedback: “Loading the layout and conversation…”, “Waiting for the assistant’s response…”, “Validating the proposed changes…”, or “Saving the updated layout…”. Only show stages that occur, update the same feedback as work progresses, and retain the elapsed timer across stages. When the request finishes, show the assistant response or an actionable error.
- Remove the separate status before the conversation. The layout selector's prompt indicates when no layout is selected; voice retains its own status.
- In the chat input, Enter sends the message and Shift+Enter inserts a newline. Composing text with an input method does not send a message until composition is complete. The Send button remains available.
- Clearing a conversation also clears its displayed conversation error. Report a failure to clear if the operation fails, and continue to show any new errors that occur afterward.
- Do not show Model context or Editing activity. Save bounded, readable diagnostics for editing and voice operations, including the operation, model, stage, outcome, timestamp, and sanitized failure details such as error type, message, and HTTP status when available. Distinguish request, response parsing, validation, persistence, and interruption failures. Do not expose credentials, microphone audio, or live stream values.
- For failed model requests, record the request duration, sanitized service host and operation, application and platform context, whether the request was interrupted, HTTP status and sanitized service error when a response exists, and available network or underlying error details. For transport failures without a response, explicitly identify the missing response and record available connectivity and failure context without claiming a cause the runtime cannot determine. Never record API keys, authorization headers, or full credential-bearing URLs.
- Keep conversation clearing and voice-session cleanup effective for their associated diagnostics. Report diagnostic write failures without claiming the records were saved.
- Verify opening and readiness acknowledgement from overlays and the chooser, including delayed initialization and failures. Verify selection persistence and rapid changes with delayed or failed updates, repeated refreshes, filtering and empty selector states, an existing read-only target, independent overlay state, design-system and background changes, resizing, conversation persistence, voice, and error handling.

## Related specs

- [Stream layouts](stream-layout.md)
- [Standalone client](standalone-client.md#layouts-used-for-customization)

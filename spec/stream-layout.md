# Stream Layout Specification
**Status:** Layout contract for generated overviews and standalone agent-led editing. | **Version:** 3.6.0 | **Last modified:** 2026-11-01

## Purpose

A stream layout defines an overlay's content, appearance, data calculations, and configuration. Layouts can be selected and displayed in the Stream view and client overlay windows. The layout overview is generated from layout data; the model has no agent-authored specification field.

## Layout fields

A layout's ID is the key under which it is stored, rather than a field in the saved layout object. The saved model contains the following fields; it does not contain a `specification` field.

| Field | Type | Purpose |
| --- | --- | --- |
| `name` | string | Display name. |
| `author` | string | Layout author. |
| `lastModified` | number | Last-modified timestamp. |
| `backgroundType` | number | Selected background type. |
| `description` | string, optional | Short description of the layout. |
| `roles` | string array, optional | Roles associated with the layout. |
| `dependencies` | string array, optional | IDs of shared formula modules used by the layout. |
| `builtinDataSources` | string array, optional | Built-in data dependencies retained by cloned and exported layouts; `commonVariables` provides the Variables layout's live rows. |
| `formulaJavaScript` | string, optional | JavaScript used to calculate layout variables. |
| `htmlTemplate` | string, optional | Mustache template for the overlay HTML. |
| `cssTemplate` | string, optional | Mustache template for the overlay CSS. |
| `images` | array, optional | Named user images, each with an ID, value, and optional description. |
| `parameters` | array, optional | Named user parameters, each with an ID, value, and optional description. |
| `state` | object, optional | Layout-scoped state values. |
| `readonly` | boolean, optional | Whether the layout is read-only. |
| `stared` | boolean, optional | Saved starred flag; spelling follows the existing model. |

Exported layouts also contain a `schema` version; image and parameter IDs are omitted from the export representation.

## Data and rendering

- Layout JavaScript calculates variables from available stream data, parameters, layout state, and shared formula module outputs. Root-level calculated variables are available to the layout templates.
- HTML and CSS templates use Mustache interpolation to render the overlay. User images and parameters can be referenced in the templates; the background is selected separately.
- Layouts can declare shared formula module dependencies. Their evaluation and error behavior are specified in [Stream formula modules](stream-formula-module.md).
- Calculate layout-specific JavaScript for layouts whose current data is needed by an active overlay, an extension stream preview, an open overview or editor, the Hunter dashboard, validation, or an explicit data request. Make newly requested layouts available without requiring another window to be open, and refresh their values and errors as inputs or layout state change. Layouts with no current consumer need not run their calculations. Shared module evaluation and layout management remain available independently of which overlays are open.
- Layout-scoped state supports interactive overlay controls and is retained with the layout.
- Standalone overlay controls must promptly apply and display their resulting state and calculated content, including when the main Mac client window is inactive. Background scheduling must not add a separate long delay for each saved layout; retain responsiveness without blocking other client work. Preserve ordering and persistence of rapid actions, and report failures instead of showing an unconfirmed state indefinitely.
- Deliver overlay actions and refresh their calculated results promptly when the main client is inactive, without depending on background-throttled polling for each stage. Restored overlays must be registered as active after startup and runtime replacement so their layout data is published without further user interaction.
- Verify Globals All, Mine, and Pin actions with a populated game log and the standard built-in layouts on the Mac, with the main window both active and inactive. Measure click-to-visible-result time and the calculation and scheduling stages; target under one second for ordinary actions on the development Mac, and report conditions and any unmet target. Cover action ordering, persistence, and scheduling with meaningful automated tests; do not expose game-log content in diagnostics.
- Test restored overlays and runtime replacement, and measure action delivery and publication separately from the actual visible update. If a window cannot be captured, report that limitation rather than treating publication time as click-to-visible latency.

## Layout management and editor

### Extension

- Users can create, edit, clone, export, and import layouts. Deleting a writable layout moves it to trash, where it can be restored or permanently removed. Read-only layouts can be cloned to create an editable copy.
- Cloning assigns a new ID and name, current author and modification time, and clears read-only and starred status. Other layout content is copied.
- The editor provides a background chooser and preview. Basic and advanced modes show the generated layout overview in a read-only, sandboxed view. Advanced mode provides variables, images, parameters, formula and template editing, and agent chat. Parameters are also shown in basic mode when present. The Variables table labels JavaScript-defined variables with Source `local`; other sources retain their own labels. The label is used consistently for display, sorting, and filtering.
- Starring a layout adds it to the Stream view; removing the star removes it from that view. Role assignments and favorites are used by the client layout menu.
- The existing Gemini agent accepts natural-language requests and can propose changes to the description, formula, HTML, CSS, images, and parameters. Users apply a response explicitly; applied changes can be undone or redone.

### Standalone client

The client provides an overlay layout menu with role tabs, search, favorites, layout selection, and background selection. The layout chooser has the same presentation in both modes, with standalone-only management and design-system shortcuts at the top. Layout choices show names and favorites; in standalone mode, use Manage layouts to create, view, edit, clone, import, export, or delete layouts. Standalone layouts and their state are stored locally, independently of extension layouts. See [Standalone client](standalone-client.md) for operating-mode behavior. Moving a layout to trash is immediate and can be reversed by Restore. Permanent deletion is irreversible and takes effect immediately without a confirmation dialog.

In standalone mode, **Manage layouts** opens an in-place management view. Provide a way back to layout selection, plus create and import actions. List each layout on its own row with labeled icon actions on the right for opening the overlay, viewing its overview or editing it, cloning, exporting, and moving editable layouts to trash. Built-in layouts are read-only: users can view, clone, export, and open them, but cannot edit or delete them. Show trash with restore and permanent-delete actions only when it contains layouts. Use a consistent monochrome icon style matching the favorite star, with a lined document symbol for viewing overviews. Provide tooltips and accessible labels for every icon, report failures, and refresh the view after changes. Management shows all layouts independent of the active selection role; search can narrow the list. The chooser provides roles, favorites, selection, and background controls.

The **Open overlay** action selects that layout in the current overlay window and closes the menu, just like normal layout selection. The **View overview** action for a built-in layout and **Edit** action for an editable layout open the separate overview/editor and also select that layout in the current overlay window, closing the menu. If the overview/editor cannot be opened, report the failure and retain the management view. Other management actions retain the management view. Verify both built-in and editable layouts, including persistence, failure handling, and reopening the menu.

Each overlay window's top controls include an **Open layout overview** button immediately before **Use next layout**. Its icon is the following simple android head representing an agent, rendered in black and sized and styled consistently with the neighboring controls. The button opens the overview for the layout displayed in that same window when clicked, without changing the selected layout or affecting other overlays. Built-in or otherwise read-only layouts open their read-only overview; editable layouts open their editable overview. Use the normal overview-opening flow and report errors without claiming the window opened. While the chooser, a loading state, or another view without an available layout is displayed, disable or hide the button with an accessible explanation where applicable. The control is available in both operating modes when their overview flow is supported; an unavailable flow is disabled or reports a clear reason. The button has a descriptive accessible name, tooltip, keyboard activation, visible focus, and the same hover behavior as the neighboring controls.

![Black android-head agent icon](../win-client-app/resources/img/agent.svg)

A user-resized overlay keeps its chosen size during redraws and restores it after minimization and window restoration. The layout menu expands or contracts its content to the available size when manually resized, including in the management view. Automatic content sizing remains in effect until the user resizes the window. Existing position and screen-boundary behavior remains in effect.

Layout-local search fields retain their query, focus, and caret when the same overlay redraws, without transferring that state to another layout or window.

The layout overview opens in a borderless, transparent Neutralino layout-style window with a draggable title area, close control, and mouse- and keyboard-accessible resizing. Its overview remains sandboxed. Read-only layouts visibly say they are read-only and hide chat, voice, and conversation editing controls; viewing and cloning remain available. The overview has no direct undo or redo controls. Creating a layout opens only its overview window. Its empty state guides the user to describe the goal, data to show, and appearance. The overview is generated as described below. An optional chat opens in a separate window; voice can be started and stopped from the overview window. Chat and voice use the same persistent per-layout conversation history. The user can clear that history independently of the layout and its undo history. A clone starts with empty conversation and undo histories.

Read-only overview windows provide a **Clone** button beside **Open overlay**. It creates an editable copy using layout-management cloning rules and opens the copy's overview; the original and overlay selections remain unchanged. The button is hidden for editable layouts, supports keyboard activation and visible focus, and prevents duplicate requests while cloning. Report clone failures; if opening fails after creation, report that the copy exists and can be opened from layout management.

The overview window's visible title bar displays the layout's current name once, without appending “overview” or repeating the name as a separate heading beneath it or in the generated overview content. Update the title when the layout is renamed; a generic title may be used while the layout is loading. Verify built-in and editable layouts, including rename updates and the absence of duplicate visible names.

All layout content shown in the standalone overview is read-only, including metadata, variables, images, parameters, and source code. Changes to editable layouts are requested through the voice model or the editing model in conversation, rather than through direct editing or undo/redo controls in the overview. Viewing controls such as expanding sections, filtering, sorting, copying values, opening the overlay, and cloning remain available. The agent asks about important missing information and makes lesser decisions that the user can revise. It receives the current layout and conversation, plus the structure and types of available stream variables, but not their live values.

### Model context in layout chat

Provide a collapsed-by-default **Model context** section in the editable layout chat. It is keyboard accessible, has a visible expanded state, and can be expanded without sending a request or starting voice. Present the two models separately:

| Model | Context to show |
| --- | --- |
| Chat and editing | The configured model and the context actually sent in the latest editing request: current layout, available variable names and types, selected design-system material, instructions, and conversation sent with that request. Distinguish a pending request from the last completed or failed request. |
| Live voice | The model and context actually supplied to the active session: instructions and tool descriptions, included recent conversation, and layout name and description. Show session start and context-update status, including pending, sent, and failed updates; only claim acknowledgment if the protocol confirms it. When voice is inactive, say so; distinguish any retained previous session snapshot from the next session's proposed context. |

Build each view from the same sanitized request or session payload used for the corresponding model, not from a separate reconstruction of current state. Identify the associated layout, model, and request/session time; never label unsent, pending, superseded, or failed updates as context the model has received. Refresh the view as requests and voice sessions progress, including updates after edits, undo/redo, and changes from another window. A changed setting affects the next request or voice session according to its existing lifecycle, and the view must not imply an active voice session has switched models. Before any request or session, show a clear not-yet-sent state. Preserve independent conversation clearing and avoid retaining context snapshots beyond their associated chat or session lifecycle.

Present long structured content in readable, bounded, expandable sections; indicate any display truncation without claiming truncated content was the full payload. Escape all content as text. Do not expose API keys, tokens, credentials, microphone audio, or live stream values in the view, logs, or model context. If context cannot be retrieved or refreshed, show an actionable status and retain a clearly labeled last known snapshot rather than implying it is current.

Provide a separate, collapsed-by-default **Editing activity** debugging section in layout chat, distinct from each model's context. For each voice-to-editing delegation, show the actual instruction sent to the editing agent, its pending, completed, failed, or interrupted status, and the result or error actually returned to the voice model. Identify the voice session and call and update the entry as its state changes; never show an unfinished, cancelled, or failed operation as completed. Show typed editing requests and their results in the same activity view, clearly labeled as typed requests without implying a voice tool call. Distinguish an editing result from a result that has actually been returned to voice, including when delivery is pending, cancelled, or fails. Do not fabricate results or imply a model request occurred for a locally handled action.

Apply the context view's keyboard access, safe text rendering, bounded expansion, privacy, snapshot labeling, refresh, failure, and retention requirements to editing activity. Associate entries with the current layout and relevant request or session; clear or retire them consistently with their associated conversation or session lifecycle. Do not include credentials, microphone audio, or live stream values.

The rendered overlay is a separate window and can be visible alongside the overview and chat. The overview refreshes from completed layout changes. Show a simple updating, ready, or error status and offer an action to open the overlay. A visible overlay updates immediately. If a change fails, retain the last working result, report the error, and allow the user to ask the agent to retry.

There is no save or draft step: completed changes apply and persist immediately. Persistent undo and redo across editor sessions group each coherent completed user-visible result, including its related overlay updates, as one action. A request that produces multiple completed results can create separate undo actions. Background selection is excluded from this history. Users can ask the agent by chat or voice to undo or redo; the agent performs the corresponding history action.

New user direction immediately interrupts in-progress work. Keep completed results and the last working overlay, discard unfinished changes, show the new message and a brief note that the previous work stopped, and set the status to updating while processing the new direction, then ready when it completes.

Existing layouts remain usable and editable without a specification field. The extension editor described above remains distinct from this standalone interface.

All built-in overlays, the layout menu, and layout-style overview/editor windows follow the selected design system. The selected overlay design system and per-layout palette and background choices are defined in [Overlay design systems](stream-design-system.md).

## Persistence and transfer

Persist layouts across restarts. Export uses the layout JSON representation with a schema version; import restores the layout content and assigns image and parameter IDs. Read-only and starred flags are not part of the exported representation.

## Generated overview

Generate a consistent, sandboxed overview from the current layout data, following the design-system reference approach: the application owns the presentation and refreshes it when its inputs change. Do not ask the agent to author or maintain a separate HTML specification. The overview contains:

| Section | Displayed content |
| --- | --- |
| Title | The current layout name once in the window title bar, with no duplicate heading beneath it or in the generated content. |
| Description and details | The current description, or guidance to describe the goal, data, and appearance when absent. In the client overview, show the author, last modification date and time, assigned roles, and shared formula module dependencies beside it. Clearly indicate when any detail is absent. |
| Variables | Available non-image, non-parameter variables, including those not referenced by a template, and referenced nested or unavailable values. The table has **Source**, **Name**, **Value**, and **Description** columns, in that order, following the Stream tab variables table. Source identifies the data source; variables defined by the layout’s JavaScript have source `local`. Name identifies the variable, Value shows its current computed value, and Description shows its supplied description or is blank. Preserve entries from different sources. Provide column sorting, text filtering, copy-value actions, and the original formula as a tooltip when applicable. Show an empty state when no variables are available or referenced, and distinguish a filter with no matches. |
| Images | In the client overview, list the layout’s saved images by name, with a bounded preview and optional description for each. Identify images that cannot be displayed. Show an empty state when there are no saved images. Image assets are distinct from the selected background. |
| Parameters | In the client overview, list each saved parameter’s name, current value, and optional description. Show an empty state when there are no saved parameters. |
| JavaScript | In the client overview, show the layout’s JavaScript source as read-only code with language-appropriate syntax coloring; indicate when it is empty. |
| CSS | In the client overview, show the layout’s CSS source as read-only code with language-appropriate syntax coloring; indicate when it is empty. |
| HTML | In the client overview, show the layout’s HTML source as read-only code with language-appropriate syntax coloring; indicate when it is empty. |

In the client overview, Variables, Images, Parameters, JavaScript, CSS, and HTML are separate collapsible sections in the order shown. All start collapsed whenever the overview opens. They are keyboard accessible, expose their expanded state, and retain the user’s expanded or collapsed choices during live overview data refreshes. The content is read-only; refresh images and parameters after completed layout changes, and render names, descriptions, values, and image previews safely.

Use the same current data and layout-specific context as overlay rendering, even when the overview is open without an overlay. Refresh displayed values as that data changes. Represent nested values and section variables in their relevant context; distinguish unavailable values from empty or zero values, and present structured values in a readable, bounded form. Render names and values safely in the sandbox without logging or sending live values to the agent. Verify changing values, missing data, and nested or repeated template contexts in both supported runtimes.

A clone of a built-in layout retains the data dependencies needed by its copied templates and calculations under its new ID. In particular, a clone of **Entropia Flow Variables** receives live `variableRows` and its nested `name` and `value` fields in both the overview and overlay. Its values refresh as stream data changes, including when its overview is open without its overlay. Do not overwrite user-defined fields or expose built-in-specific data to unrelated layouts. Cover cloning from both management and the read-only overview, independently opened source and clone windows, live updates, an empty dataset, and genuinely unavailable data.

The existing separate overlay preview supplies live appearance and data. Retain legacy authored specifications in local data, including imports and historical snapshots, for recovery; do not display them, send them to the agent, or include them in new exports.

## Live voice conversation

Starting voice opens a Gemini Live audio session for the selected editable layout. The control explains that microphone audio and relevant conversation are sent to Google, shows connection and microphone status, offers Stop, and reports permission, connection, and model errors without changing the saved layout. Voice uses a native-audio model independently of the configured editing model. A voice-facing model converses in real time, and delegates edits and undo/redo to the existing layout editing agent; it must not claim a change completed before the agent confirms the result. Spoken user and assistant turns share the persistent conversation with text chat. Interrupting playback stops queued audio; stopping or closing a window releases the microphone and session. API credentials must not appear in logs, persisted conversation, or user-visible error messages. Read-only layouts cannot start an editing voice session.

Provide the voice model with the selected layout's current name and description when the session starts, so it can answer questions about them. When either changes, make the updated name and description available to the active voice session without requiring the user to restart voice; answers must reflect the latest completed change. If the model cannot receive the update, report the failure rather than presenting stale context as current, and allow retry. Continue to exclude live stream values from the agent context.

On macOS, voice in layout and design-system windows must obtain microphone audio through a supported, secure runtime with the required application privacy declaration and user permission. Preserve independently addressable windows and existing client behavior. If microphone APIs are unavailable, permission is denied, or no microphone can be opened, show an actionable explanation instead of a JavaScript exception; release any session resources and allow retry. Validate the actual Mac client from an editor window, including the permission prompt, successful capture, stop and retry, and denial or unavailable-device behavior. Do not request microphone permission until the user starts voice.

## Acceptance

- Existing extension layout management, editing, rendering, and agent behavior remain available.
- The standalone menu manages layouts and the agent-led windows, immediate updates, failure recovery, and persistent histories behave as specified above.
- Layouts have no agent-authored specification field; their generated overview reflects current layout data.
- Existing layouts remain usable and editable; legacy specification content is retained as described above.
- Verify the overview control's placement, accessible label, tooltip, focus and keyboard behavior, and current-layout targeting in multiple overlay windows. Cover read-only and editable layouts, layout changes, chooser and loading states, unsupported modes, and opening failures.

## Related specs

- [Stream formula modules](stream-formula-module.md)
- [Overlay design systems](stream-design-system.md)
- [Stream](stream.md)
- [Standalone client](standalone-client.md)

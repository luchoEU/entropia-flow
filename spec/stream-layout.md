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

- Layout JavaScript calculates variables from available stream data, parameters, layout state, and shared formula module outputs. A layout may use a top-level `return` to return an object, for example `return { total, status };`. Only the returned object’s own enumerable properties become the layout’s calculated variables available to HTML and CSS templates; other variables and helper functions stay private to the calculation. Common stream data, images, parameters, and layout state retain their existing availability. Explicitly returned layout properties take precedence over common values as existing layout calculations do.
- Evaluate code containing a top-level `return` as a layout function body. An empty returned object exports no calculated variables. A non-object, `null`, array, or missing return from that function is an actionable layout calculation error; do not silently expose local variables. A `return` inside a nested function alone does not opt into this contract.
- Preserve existing saved, cloned, and imported layouts whose code has no top-level `return`: continue exposing changed, non-function top-level values under the existing rules. Do not silently rewrite saved or imported JavaScript. New layout examples and editing-agent instructions use the explicit return-object contract. Return-object and legacy layouts work in both supported runtimes and survive export and import.
- The extension and standalone layout editing-model prompts explain the explicit return-object convention with an example, identify returned properties as the calculated variables available to templates, and explain that helper values can remain local. When editing a legacy layout without a top-level return, preserve its existing behavior unless the agent updates the code and its template references coherently; never silently drop variables used by the layout. The prompt keeps common variables, parameters, and images distinct from layout-calculated returns. The extension layout editing prompt lives in its own dedicated source file, and the standalone client’s layout editing prompt lives in a separate dedicated source file. Each prompt builder receives the data it needs to construct the actual request; preserve existing privacy, model context, and legacy-layout guidance. Index both files in DOCS.md.
- Shared formula modules retain their existing export behavior and namespace independently of the layout return contract; changing a layout’s export style must not change shared module results. Verify explicit and legacy layouts, nested helper returns, empty and invalid returns, overlapping names, and preservation through import, export, and cloning.
- All bundled layouts with layout JavaScript use an explicit top-level return object: Hunting, Globals, Inventory History, Inventory, Loot, and Skills. Preserve every value previously exposed by each bundled script, including values not referenced by its own template, as well as calculation, state, rendering, and interaction behavior across supported runtimes. Keep helper functions private. Cover representative inputs and edge cases by comparing previous and converted exports and rendered behavior, including conditional and empty data. Saved, cloned, and imported user-owned layouts retain their existing code and compatibility behavior.
- HTML and CSS templates use Mustache interpolation to render the overlay. Expose layout and shared images through the `image` namespace, such as `{{image.new}}`; layout images take precedence over shared images with the same name. Make the same namespace available to layout and shared JavaScript calculations and formula expressions where image data is available. Parameters can also be referenced; the background is selected separately.
- Preserve compatibility with existing saved, cloned, and imported layouts: `img.name` remains an alias for `image.name` in templates and calculations, including shared logo selection. Do not silently rewrite user-owned templates or source during load, import, export, or upgrade. Built-in layouts and new agent-generated examples use `image.name`. If an existing top-level value named `image` conflicts with the image namespace, preserve the existing value and report an actionable conflict; the legacy `img` alias remains available.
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
- The editor provides a background chooser and preview. Basic and advanced modes show the generated layout overview in a read-only, sandboxed view. Advanced mode provides variables, images, parameters, formula and template editing, and agent chat. Parameters are also shown in basic mode when present. The Variables table labels layout-defined JavaScript variables with Source `local`; shared module outputs identify their module as `module:<module ID>`, and other sources retain their own labels. The label is used consistently for display, sorting, and filtering.
- Starring a layout adds it to the Stream view; removing the star removes it from that view. Role assignments and favorites are used by the client layout menu.
- The existing Gemini agent accepts natural-language requests and can propose changes to the description, formula, HTML, CSS, images, and parameters. Users apply a response explicitly; applied changes can be undone or redone.

### Standalone client

The client provides an overlay layout menu with role tabs, search, favorites, layout selection, and background selection. In standalone mode, the layout menu directly provides **New layout**, **Import**, and **Trash**, along with the design-system shortcut; it has no separate **Manage layouts** view. Trash lists deleted layouts with **Restore** and **Permanently delete** actions and a clear empty state. Standalone layouts and their state are stored locally, independently of extension layouts. See [Standalone client](standalone-client.md) for operating-mode behavior. Moving a layout to trash is immediate and reversible; permanent deletion is irreversible and takes effect immediately without a confirmation dialog.

The overview provides **Clone** and **Export** for both editable and built-in layouts, and **Move to trash** for editable layouts. Built-in layouts cannot be edited or moved to trash. When an editable layout is moved to trash, close its initiating overview after deletion is confirmed and switch any overlays displaying it to the layout chooser. Other overlays retain their current layouts. Report failures and retain the original view and selection when trashing does not succeed. Provide accessible labels, keyboard access, focus, and clear error feedback for these controls.

The overview’s **Overlay** button focuses an already-open overlay displaying that layout, or opens an overlay for it if none exists. If several overlays display it, prefer the overview’s associated overlay; otherwise focus the most recently active matching overlay. Report failures without claiming that an overlay opened or received focus.

Each overlay window's top controls include an **Open layout overview** button immediately before **Use next layout**. Its icon is the following simple android head representing an agent, rendered in black and sized and styled consistently with the neighboring controls. The button opens the overview for the layout displayed in that same window when clicked, without changing the selected layout or affecting other overlays. Built-in or otherwise read-only layouts open their read-only overview; editable layouts open their editable overview. Use the normal overview-opening flow and report errors without claiming the window opened. While the chooser, a loading state, or another view without an available layout is displayed, disable or hide the button with an accessible explanation where applicable. The control is available in both operating modes when their overview flow is supported; an unavailable flow is disabled or reports a clear reason. The button has a descriptive accessible name, tooltip, keyboard activation, visible focus, and the same hover behavior as the neighboring controls.

![Black android-head agent icon](../win-client-app/resources/img/agent.svg)

A user-resized overlay keeps its chosen size during redraws and restores it after minimization and window restoration. The layout menu expands or contracts its content to the available size when manually resized, including its trash view. Automatic content sizing remains in effect until the user resizes the window. Existing position and screen-boundary behavior remains in effect.

Layout-local search fields retain their query, focus, and caret when the same overlay redraws, without transferring that state to another layout or window.

The layout overview opens in a borderless, transparent Neutralino layout-style window with a draggable title area, close control, and mouse- and keyboard-accessible resizing. Its overview remains sandboxed. Read-only layouts visibly say they are read-only and hide chat, voice, and conversation editing controls; viewing and cloning remain available. The overview has no direct undo or redo controls. Creating a layout opens only its overview window. Its empty state guides the user to describe the goal, data to show, and appearance. The overview is generated as described below. An optional chat opens in a separate window; voice can be started and stopped from the overview window. Chat and voice use the same persistent per-layout conversation history. The user can clear that history independently of the layout and its undo history. A clone starts with empty conversation and undo histories.

Overview windows provide a **Clone** button for both built-in and editable layouts. Cloning creates an editable copy using the normal cloning rules. When initiated from an overlay and its associated overview, switch only that overlay to the copy and replace its associated overview with the copy’s overview. Leave other overlay and overview windows on their existing layouts and keep the original layout intact. If cloning is initiated from a separate management window without an originating overlay, open only the copy’s overview. The control supports keyboard activation and visible focus and prevents duplicate requests while cloning. Complete selection and view changes only after the copy is confirmed to exist. If creation fails, retain the original selection and views and report the error. If a view cannot switch after creation, retain a usable original view, report that the copy exists and can be opened from the layout chooser, and identify the affected view; do not create another copy on an uncertain result.

The overview window title is the layout’s current name followed by ` Overview`, for example `Entropia Flow Hunting Overview`. Show it in the visible title bar and use the same native window title; do not repeat it as a separate heading beneath the bar or in the generated overview content. Update both titles when the layout is renamed; a generic title may be used while the layout is loading. Verify built-in and editable layouts, including rename updates and the absence of duplicate headings.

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
| Title | The current layout name followed by ` Overview` in the visible and native window titles, with no duplicate heading beneath the title bar or in the generated content. |
| Information | The current description, or guidance to describe the goal, data, and appearance when absent. In the client overview, show it together with the author, last modification date and time, assigned roles, layout font, and shared formula module dependencies. Clearly indicate when a detail is absent or the font cannot be determined. |
| Variables | Available non-image, non-parameter variables, including those not referenced by a template, and referenced nested or unavailable values. The table has **Source**, **Name**, **Value**, and **Description** columns, in that order, following the Stream tab variables table. Source identifies the data source; variables defined by the layout’s JavaScript have source `local`, while shared module outputs show `module:<module ID>`, for example `module:inventoryChanges`. A template reference such as `image.new` or the compatible `img.new` that resolves to an available layout or shared image has source `image`, retains the name used in the template, and shows the image description when available. Image references whose asset is unavailable show an unavailable value without claiming a known source. Name identifies the variable, Value shows its current computed value, and Description shows its supplied description or is blank. For a nested reference, determine its Source from the variable or section context that actually supplies the resolved value: for example, `killsStats.total` inherits `gameLogStats` from `killsStats`. Apply this to common variables, layout values, module outputs, and nested or repeated Mustache contexts, preserving distinct entries when their sources differ. If the value is unavailable or its source cannot be determined unambiguously, do not invent a source; show the value or unavailable state accurately. Preserve entries from different sources. Provide column sorting, text filtering, copy-value actions, and the original formula as a tooltip when applicable. Show an empty state when no variables are available or referenced, and distinguish a filter with no matches. |
| Images | In the client overview, list the layout’s saved images by name, with a bounded preview and optional description for each. Identify images that cannot be displayed. Show an empty state when there are no saved images. Image assets are distinct from the selected background. |
| Parameters | In the client overview, list each saved parameter’s name, current value, and optional description. Show an empty state when there are no saved parameters. |
| JavaScript | In the client overview, show the layout’s JavaScript source as read-only code with language-appropriate syntax coloring; indicate when it is empty. |
| CSS | In the client overview, show the layout’s CSS source as read-only code with language-appropriate syntax coloring; indicate when it is empty. |
| HTML | In the client overview, show the layout’s HTML source as read-only code with language-appropriate syntax coloring; indicate when it is empty. |

In the client overview, Information, Variables, Images, Parameters, JavaScript, CSS, and HTML are separate collapsible sections in the order shown. All start collapsed whenever the overview opens. Each section displays its heading and expand/collapse control in both expanded and collapsed states; while scrolling through an expanded section, keep its heading and control visible on screen until the next section is reached. The controls are keyboard accessible, expose their expanded state, and retain the user’s expanded or collapsed choices during live overview data refreshes. The content is read-only; refresh images and parameters after completed layout changes, and render names, descriptions, values, and image previews safely.

Verify `image.name` and the legacy `img.name` in HTML, CSS, and calculations, with layout and shared images, same-name precedence, missing assets, `image` namespace conflicts, and the shared logo. Cover built-in and imported layouts, clones, both supported runtimes, and an overview opened without its overlay.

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

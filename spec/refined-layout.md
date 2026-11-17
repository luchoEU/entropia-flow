# Refined Calculator Layout Specification
**Status:** Final contract for the refined calculator layout. | **Version:** 1.1.4 | **Last modified:** 2026-11-17

## Contract

- Assign Refined Calculator to the Trader role in the layout chooser.

- In the refined calculator, an editable value or markup field retains focus, its current edit, and its caret or selection when the same overlay redraws. Continuous typing remains possible during incoming data updates. Do not move focus back after the user has deliberately focused another control, changed layouts, or closed the overlay; do not transfer editing state between overlays. Preserve existing markup save, validation, and error behavior. Verify value and markup edits across repeated redraws, selection and caret positions, focus changes, layout changes, and independent overlays, including on the Mac client; cover redraw behavior with automated tests.
- If a value or markup change fails, preserve the edit and show a useful, sanitized reason. Save a diagnostic in the client diagnostics folder that identifies the operation, the last known phase (including request delivery, backend validation, storage, refresh, or acknowledgement where known), a safe specific failure reason, and whether the change was rejected or its outcome is unknown. Include the exception message when it is known to contain no user data; otherwise record that the message was redacted. Include timing and a correlation identifier where available so related client log entries can be found. Report a diagnostic save failure. Cover representative delivery, validation, storage, and acknowledgement failures and verify sensitive data is excluded.
- Reproduce and resolve failures when entering a value, and test both successful editing and diagnostic reporting for failed changes.
- Update refined calculator results as the user types in any value or markup field. Preserve validation, markup saving, and independent overlay state.

## Related specs

- [Stream layouts](stream-layout.md)

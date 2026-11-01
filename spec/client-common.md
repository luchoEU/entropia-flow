# Common Desktop Client Specification
**Status:** Shared behavior contract for the Windows client and macOS development client. | **Version:** 2.0.1 | **Last modified:** 2026-11-01

## Scope

This specification defines behavior common to both desktop clients. The [Windows specification](standalone-client.md) and [macOS specification](macos-development-client.md) define platform-specific support, implementation, and validation. Shared layout behavior is defined in the [stream layout specification](stream-layout.md). A requirement is a target contract, not evidence that it has been validated on both platforms.

## Standalone operation

- Standalone operation does not require the browser extension; it needs a network connection for account access and reports when that connection or required data is unavailable.
- Show account state and appropriate sign-in, sign-out, refresh, pause, and retry controls. Confirm authentication and identify the full avatar name before selecting account-specific data. Isolate each avatar's inventory and history; do not select an account using a partial name.
- Refresh inventory and balance through the verified account session using shared parsing, scheduling, rate-limit, and backoff behavior. Preserve the last valid snapshot on transient failure or unexpected data; report stale, missing, or expired state rather than presenting it as a current empty inventory. Sign-out stops authenticated monitoring and clears the account session while retaining local inventory and settings unless explicitly cleared.
- Present standalone data through shared layouts and overlays. Use the same shared calculation, storage, and game-log behavior where applicable, with platform adapters for operating-system services. Preserve stored data through supported updates and report failures without claiming success.

## Sign-in and remembered credentials

- The user completes the account site's own sign-in and verification. Normally credentials are entered in the site's interface; the separately consented [Mac credential flow](macos-development-client.md#remembered-mac-sign-in) may collect and fill them as specified there. Verify the authenticated session before handing it to the account service; do not bypass the site's security controls or automatically submit saved credentials.
- With the user's consent, offer to save and later fill the username and password using the platform's supported protected credential facility, including after restart or update. Saving is optional. Do not extract credentials from the page, put them in application storage, logs, diagnostics, pipes, or the relay, or expose session secrets in the UI.
- After verification, allow a bounded 15-second period to respond to a password-save prompt, with an option to finish sooner. An unanswered prompt must not indefinitely delay completion. Destroy the login web view after completion; authenticated monitoring uses the verified session through the existing narrow handoff.
- Sign-out clears the authenticated session but retains saved credentials. Cancellation and interrupted sign-in must not leave a reusable authenticated browser session; clear session-bearing website data without deleting saved credentials. If cleanup fails, do not silently reuse that browser session.
- Verify saving and later autofill, prompt timing, restart and update, sign-out, cancellation, interruption, and the site's additional verification on each supported platform and the real site. Report any runtime, signing, site, or platform limitation; do not claim autofill based only on configuration or mocks. Do not access, print, or record the user's credentials during validation.

## Related specs

- [Standalone Windows client](standalone-client.md)
- [macOS development client](macos-development-client.md)
- [Stream layouts](stream-layout.md)

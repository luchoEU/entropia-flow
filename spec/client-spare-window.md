# Spare Overlay Window Specification
**Status:** Final contract for faster **New Window** on Windows and macOS. | **Version:** 1.1.0 | **Last modified:** 2026-12-29

## Spare window

The client keeps at most one hidden, preloaded overlay window while memory allows.

| Topic | Requirement |
| --- | --- |
| Use | Every **New Window** action (tray, Mac menus, overlay control) shows the spare. Other openings are unaffected. |
| Result | The shown window has the current data, settings, position, and behavior of a normally opened window. |
| Menu data | While hidden, the spare's layout menu data is calculated and kept current, so it appears with its roles and layouts already listed, without waiting for storage. This saves no overlay state. |
| Fallback | If no spare is ready, or it does not appear within 2 s, open a window normally and discard the spare. One activation never produces two windows. |
| Hidden state | No visible window, Dock icon, taskbar entry, or focus change. |
| Isolation | Until shown, it is not an open overlay: exclude it from saved sessions, restore, role switching, layout usage, and screenshots. |
| Creation | After startup windows have rendered, and after a used spare's window has rendered. |
| Replacement | Replace it when a setting that applies only at window creation changes. |
| Shutdown | It closes on client exit, restart, and update. After a main client stops unexpectedly, it closes within 2 minutes. |
| Failure | A failed or unresponsive spare is discarded and recorded in diagnostics. Retry at the next memory check, at most 3 times in a row. |

## Memory rule

| Available memory | Spare |
| --- | --- |
| 25% or more, pressure not critical | Create |
| 15% to under 25%, pressure not critical | Keep an existing one; do not create |
| Under 15%, or pressure critical | Close |
| Check fails | Close; do not create |

- Check every 30 s and before each creation.

| Platform | Available memory | Critical pressure |
| --- | --- | --- |
| macOS | `kern.memorystatus_level` | `kern.memorystatus_vm_pressure_level` is 4 |
| Windows | Available physical memory as a share of total | Not used |

## Acceptance

- Automated tests cover the memory boundaries, check failure, fallback, repeated activations, isolation, and shutdown.
- On macOS and Windows, record **New Window** time with and without a spare, and the spare's memory and idle CPU use.
- With a spare, the window appears with its complete layout menu within 0.5 s.
- A role, favorite, or layout change made while the spare is hidden appears in the shown menu.
- A memory check causes no visible window or stutter.

## Related specs

- [Common desktop client](client-common.md)
- [Standalone Windows client](standalone-client.md)
- [macOS development client](macos-development-client.md)

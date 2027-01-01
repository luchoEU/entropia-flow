# Desktop Client Native Host Specification
**Status:** Final contract for the Tauri host of the Windows client and macOS client. | **Version:** 1.1.0 | **Last modified:** 2027-01-01

## Scope

- The desktop clients run on Tauri 2.
- This specification takes precedence over host details in related specs. User-facing behavior stays as those specs define it.

## Host

| Area | Requirement |
| --- | --- |
| Process | One host process owns the hidden main window and every overlay and auxiliary window. |
| Web content | Each window keeps its own page. The Go relay, account sign-in, and OCR stay separate processes. |
| Interface | Client TypeScript reaches native services through one host interface with the calls, results, and error codes it uses today: app, window, storage, filesystem, OS, events, clipboard, debug, and updater. |
| Bundled images | Images that ship with the client show in layouts on both platforms. |
| Access | Only the client's own bundled pages can call native services. |
| Window identity | Each window has a positive number, unique while the host runs, used wherever a window process ID was used. |
| Relay | Overlay resize and capture identify the window by its native window handle, which the host supplies. |
| New Window | Opens a normal window, showing its complete layout menu within 0.5 s. No spare window is preloaded. |
| Lifecycle | Closing or losing one window does not close others. Exiting the client closes all windows and stops the processes it started. |
| Stalled window | The host can close a window whose page does not respond. |
| Quit on macOS | Quit (menu, Cmd-Q, Dock, or a termination signal) exits the client. Closing a window closes only that window. |

## Existing data

- The live stream data (`stream`, `streamVer`) stays in host memory: pages use the same storage calls, and no file is written.
- Keep the storage directory, file names, and file format. Settings, layouts, history, and sessions work without conversion.
- Keep remembered sign-in credentials and account sessions.
- No update path from Neutralino installations is required; the client has not been released.

## Windows

| Behavior | Requirement |
| --- | --- |
| Pages | The package ships client pages as one `resources.neu` archive (asar format) beside the executable, which resource updates replace. The host serves pages from it, or from `resources` when it is absent. |
| Executable | x64, without a Visual C++ redistributable requirement. |
| Overlay | Transparent, borderless, always on top, with the current move, resize, Scale, minimize, and double-click behavior. |
| Client integration | Tray menu on Windows; Mac menus and Dock behavior on macOS; dialogs, notifications, clipboard, and screenshots. |
| macOS permissions | One app identity for all windows. Microphone, Accessibility, and Screen Recording are granted to it once. |
| macOS automation | Each window is individually identifiable by its title. |

## Build and release

- The Mac development and release commands, and the Windows build server, build the Tauri host. Windows builds need Rust (MSVC toolchain) and the Microsoft C++ build tools.
- Release contents, versions, and update safety follow [Client releases](client-releases.md).
- The Windows package requires the WebView2 runtime and reports when it is missing.

## Acceptance

- Automated tests cover the host interface, including error codes and storage compatibility.
- On macOS and Windows, with existing data: sign-in, layouts, every window type, session restore, role switching, game-log updates, Skill Scanner, Crafting, Mining, voice, and update or restart.
- On Windows, overlays stay transparent and usable above the game.
- Record open-to-rendered time and memory for 6 overlays on both platforms. Neither may be worse than the Neutralino client.

## Related specs

- [Common desktop client](client-common.md)
- [Standalone Windows client](standalone-client.md)
- [macOS development client](macos-development-client.md)
- [Client releases](client-releases.md)
- [Windows build server](windows-build-server.md)

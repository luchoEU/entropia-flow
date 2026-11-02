# Desktop Client Icons Specification
**Status:** Shared icon catalog and SVG representation contract for the macOS client. | **Version:** 7.1.0 | **Last modified:** 2026-11-02

## Scope and objectives

This specification covers the Mac client’s icons, aiming for consistent, accessible icon-only controls. Native system controls and user-created overlay content are excluded.

## Image representation

SVG icons have a 128 × 128 canvas and 13 px lines.

## Icon catalog

The catalog below records the current assets and usages as conversion references. Image previews link to the client assets in `win-client-app/resources/img`; file names identify those assets, and an em dash indicates no source icon file. The CSS-drawn overview icon is described in text; Unicode symbols are shown as text. An em dash in Image indicates a text-only control. The Image and File name columns are centered. Preview size, column width, Unicode appearance, and GIF animation depend on the Markdown renderer. Image alternatives describe each visual for assistive technology.

| Name | Image | File name | Location |
| --- | :---: | :---: | --- |
| Application icon | ![Application icon](../win-client-app/resources/img/appIcon.svg) | `appIcon.svg` (native: `appIcon.png`) | Client window and application. |
| Entropia Flow logo / minimize | ![Entropia Flow logo](../win-client-app/resources/img/flow128.svg) | `flow128.svg` | Waiting view; overlay controls. |
| Open layout menu | ![Up arrow](../win-client-app/resources/img/up.svg) | `up.svg` | Overlay controls. |
| Open layout overview | ![Android head](../win-client-app/resources/img/agent.svg) | `agent.svg` | Overlay controls. |
| Next layout | ![Double right chevron](../win-client-app/resources/img/right.svg) | `right.svg` | Overlay controls. |
| Next background | ![Background image](../win-client-app/resources/img/background.svg) | `background.svg` | Overlay controls. |
| Resize window | ![Resize](../win-client-app/resources/img/resize.png) ◢ | `resize.png` | Overlay and layout-style windows; editor chrome. |
| Close window | ![Close](../win-client-app/resources/img/cross.png) × | `cross.png` | Overlay and layout-style windows; editor chrome. |
| Copy | ![Copy](../win-client-app/resources/img/copy.png) ▤ | `copy.png` | Waiting view and Settings. |
| Loading | ![Loading](../win-client-app/resources/img/loading.gif) | `loading.gif` | Waiting view. |
| Favorite | ☆ ★ | — | Layout chooser. |
| Open overlay | ↗ | — | Layout management; layout overview. |
| View overview | Outlined document with three horizontal lines | — | Layout and design-system management. |
| Edit | ✎︎ | — | Layout and design-system management; Settings manifest URL. |
| Clone | ⧉ | — | Layout and design-system management; layout overview. |
| Export | ⇩ | — | Layout and design-system management. |
| Move to trash | 🗑︎ | — | Layout and design-system management. |
| Restore from trash | ↶ | — | Layout and design-system trash. |
| Permanently delete | ✕︎ | — | Layout and design-system trash. |
| Use design system | ✓ | — | Design-system management. |
| Undo | ↶ | — | Layout and design-system overviews. |
| Redo | ↷ | — | Layout and design-system overviews. |
| Open chat | — | — | Layout and design-system overviews. |
| Start / stop voice | — | — | Layout and design-system overviews. |
| Back | ← | — | Layout and design-system management. |
| External link | ↗ | — | Settings. |

Next layout advances to the next layout. Its icon has black, centered, separated parallel right-pointing chevrons with rounded ends and joins on a transparent canvas; its tooltip and display size remain unchanged.

Next background advances to the next background. Its image has an explicit 128 × 128 canvas and preserves the recognizable framed landscape artwork with 13 px lines. The client displays the image at 14 × 14 px within the existing 20 × 20 px control.

Loading is animated where the renderer supports GIF animation. Favorite has outline and filled states. Open overlay and Clone use text in the layout overview. View overview uses a CSS-drawn icon. Undo and Redo use text in the layout overview and symbols in the design-system overview. Start / stop voice text changes with voice state. Back and External link are accompanied by text.

The same symbol can have different meanings in context: the curved left arrow is used for both undo and trash restoration, and the diagonal arrow for opening an overlay and an external link. Accessible names and context distinguish these actions.

## Open questions

1. Should Open chat, Start/Stop voice, Undo, Redo, and Open overlay in the layout overview become SVG icon buttons? If so, which icon designs should represent chat and the two voice states, and should the matching design-system overview controls use the same icons?

## Related specs

- [Stream layout](stream-layout.md)
- [Overlay design systems](stream-design-system.md)
- [macOS development client](macos-development-client.md)
- [Shared desktop client](client-common.md)

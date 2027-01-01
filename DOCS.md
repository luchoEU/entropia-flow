# Documentation Catalog

Quick-reference index of all documentation files in the project.

---

## Project Root

| File | Description |
|------|-------------|
| [README.md](README.md) | Project overview, description, and getting started |
| [CLAUDE.md](CLAUDE.md) | Agent guidelines: testing workflow, commit rules, planning mode |
| [AGENTS.md](AGENTS.md) | Agent guidelines and operational constraints |
| [PARALLELS-COMPUTER-USE.md](PARALLELS-COMPUTER-USE.md) | Windowed Parallels computer-use findings and pointer workaround |
| [spec/AGENTS.md](spec/AGENTS.md) | Required specification structure and example |
| [spec/CLAUDE.md](spec/CLAUDE.md) | Symlink to specification writing instructions |
| [NOTES.md](NOTES.md) | Project notes and references to agent memory |

## Chrome Extension

| File | Description |
|------|-------------|
| [chrome-extension/README.md](chrome-extension/README.md) | Build instructions, setup, and development workflow |
| [chrome-extension/CLAUDE.md](chrome-extension/CLAUDE.md) | Agent guidelines specific to the chrome-extension codebase |
| [chrome-extension/FEATURES.md](chrome-extension/FEATURES.md) | Feature catalog: inventory, crafting, trading, streaming overlays |
| [chrome-extension/CHANGESLOG.md](chrome-extension/CHANGESLOG.md) | Changelog following Keep a Changelog format |
| [chrome-extension/TODO.md](chrome-extension/TODO.md) | Known bugs and pending tasks |
| [spec/budget.md](spec/budget.md) | Budget feature spec: materials tracking and Google Sheets integration |
| [spec/actions.md](spec/actions.md) | Actions system spec: activity tracking and timeline display |
| [spec/roles.md](spec/roles.md) | Roles system spec: role-based views, access control, and extensibility |
| [spec/mining-map-layout.md](spec/mining-map-layout.md) | Miner radar recognition and local Calypso map layout |
| [spec/client-native-host.md](spec/client-native-host.md) | Tauri native host for the Windows and macOS clients |
| [win-client-app/src/newOverlay.ts](win-client-app/src/newOverlay.ts) | Opens a new overlay with the layout menu |
| [win-client-app/src/newOverlay.test.ts](win-client-app/src/newOverlay.test.ts) | New overlay activation coverage |
| [win-client-app/src/windowsResizeGesture.ts](win-client-app/src/windowsResizeGesture.ts) | Windows overlay edge detection and resize gesture |
| [win-client-app/src/windowsResizeGesture.test.ts](win-client-app/src/windowsResizeGesture.test.ts) | Windows resize gesture coverage |
| [win-client-app/relay/resize_frame.go](win-client-app/relay/resize_frame.go) | Overlay size and position for an edge drag |
| [win-client-app/relay/resize_drag_windows.go](win-client-app/relay/resize_drag_windows.go) | Resizes a Windows overlay while the button is held |
| [win-client-app/relay/resize_drag_nonwindows.go](win-client-app/relay/resize_drag_nonwindows.go) | Resize stub for other platforms |
| [win-client-app/relay/resize_test.go](win-client-app/relay/resize_test.go) | Edge resize size calculation coverage |
| [win-client-app/src/miningMap.ts](win-client-app/src/miningMap.ts) | Miner map layout, tile navigation, and game-data selection |
| [win-client-app/src/liveStorage.test.ts](win-client-app/src/liveStorage.test.ts) | Live stream data stays in host memory |
| [win-client-app/src/nativeSocketRecovery.ts](win-client-app/src/nativeSocketRecovery.ts) | Restart of a stream that failed while native calls were unavailable |
| [win-client-app/src/nativeSocketRecovery.test.ts](win-client-app/src/nativeSocketRecovery.test.ts) | Stream restart rule coverage |
| [win-client-app/src/singleInstance.ts](win-client-app/src/singleInstance.ts) | Main client process detection at startup |
| [win-client-app/src/singleInstance.test.ts](win-client-app/src/singleInstance.test.ts) | Main client process detection coverage |
| [win-client-app/resources/overlayStartup.js](win-client-app/resources/overlayStartup.js) | Early overlay startup watchdog and progress reporting |
| [win-client-app/src/overlayStartup.test.ts](win-client-app/src/overlayStartup.test.ts) | Overlay startup watchdog regression coverage |
| [win-client-app/src/miningMap.test.ts](win-client-app/src/miningMap.test.ts) | Miner map tile and chooser coverage |
| [win-client-app/relay/mining_map.go](win-client-app/relay/mining_map.go) | Read-only Calypso map archive indexing and tile decoding |
| [win-client-app/relay/mining_map_test.go](win-client-app/relay/mining_map_test.go) | Game archive decoding and tile lookup coverage |
| [win-client-app/relay/mining_radar.go](win-client-app/relay/mining_radar.go) | Radar geometry detection for mining OCR |
| [win-client-app/relay/mining_shared.go](win-client-app/relay/mining_shared.go) | Shared radar observation stream for client layouts |
| [win-client-app/relay/mining_finder.go](win-client-app/relay/mining_finder.go) | Finder status visual recognition |
| [win-client-app/relay/mining_finder_test.go](win-client-app/relay/mining_finder_test.go) | Finder status visual recognition coverage |
| [win-client-app/relay/mining_diagnostic.go](win-client-app/relay/mining_diagnostic.go) | Local Mining capture and OCR diagnostics |
| [win-client-app/relay/crafting_window_darwin.go](win-client-app/relay/crafting_window_darwin.go) | macOS Parallels window discovery and guarded skill scanner input |
| [win-client-app/relay/crafting_window_darwin_test.go](win-client-app/relay/crafting_window_darwin_test.go) | macOS skill scanner permission and window identity checks |
| [win-client-app/relay/mining_displays_other.go](win-client-app/relay/mining_displays_other.go) | Mining calibration display selection on non-macOS platforms |
| [win-client-app/relay/rapidocr/mac_worker.py](win-client-app/relay/rapidocr/mac_worker.py) | Local macOS RapidOCR worker protocol |
| [win-client-app/relay/mining_single_ocr.go](win-client-app/relay/mining_single_ocr.go) | Single-pass Mining OCR composition |
| [win-client-app/relay/mining_radar_test.go](win-client-app/relay/mining_radar_test.go) | Radar detection regression coverage |
| [win-client-app/relay/testdata/mining-radar.png](win-client-app/relay/testdata/mining-radar.png) | Radar reference capture for detection tests |
| [win-client-app/relay/testdata/mining-current-radar.png](win-client-app/relay/testdata/mining-current-radar.png) | Current radar capture for recognition regression tests |
| [win-client-app/relay/testdata/mining-current-radar-changing.png](win-client-app/relay/testdata/mining-current-radar-changing.png) | Current radar capture with changing coordinates for calibration regression tests |
| [win-client-app/relay/testdata/mining-current-radar-live.png](win-client-app/relay/testdata/mining-current-radar-live.png) | Live radar calibration regression capture |
| [win-client-app/relay/testdata/mining-aris-radar.png](win-client-app/relay/testdata/mining-aris-radar.png) | Cropped ARIS radar reference for calibration tests |
| [win-client-app/relay/testdata/mining-finder-sending.png](win-client-app/relay/testdata/mining-finder-sending.png) | Cropped finder sending-state reference for detection tests |
| [win-client-app/relay/testdata/mining-finder-idle.png](win-client-app/relay/testdata/mining-finder-idle.png) | Windows VM screenshot of the finder in its ready state |
| [win-client-app/src/miningReader.ts](win-client-app/src/miningReader.ts) | Mining reading validation and recalibration loop |
| [win-client-app/src/angler.ts](win-client-app/src/angler.ts) | Fishing catch capture, radar association, and persistent history |
| [win-client-app/src/angler.test.ts](win-client-app/src/angler.test.ts) | Fishing capture and persistence coverage |
| [win-client-app/src/clock.ts](win-client-app/src/clock.ts) | Clock sun observations, place names, time estimate, storage, and CSV |
| [win-client-app/src/clock.test.ts](win-client-app/src/clock.test.ts) | Clock measure and estimate coverage |
| [win-client-app/src/clockView.ts](win-client-app/src/clockView.ts) | Clock sun arc, radar position, and measure list |
| [win-client-app/src/clockView.test.ts](win-client-app/src/clockView.test.ts) | Clock recording and presentation coverage |
| [win-client-app/src/fishCatalog.ts](win-client-app/src/fishCatalog.ts) | Fish Catalog Nexus download, cache, and catch matching |
| [win-client-app/src/fishCatalog.test.ts](win-client-app/src/fishCatalog.test.ts) | Fish Catalog data, filter, and recording coverage |
| [win-client-app/src/fishCatalogView.ts](win-client-app/src/fishCatalogView.ts) | Fish Catalog rendering, search, and filters |
| [win-client-app/src/fishCatalogView.test.ts](win-client-app/src/fishCatalogView.test.ts) | Fish Catalog presentation and offline coverage |
| [win-client-app/src/miningResources.ts](win-client-app/src/miningResources.ts) | Persistent found-resource history and Mining Resources layout |
| [win-client-app/src/miningResources.test.ts](win-client-app/src/miningResources.test.ts) | Found-resource persistence and layout coverage |
| [win-client-app/src/miningReader.test.ts](win-client-app/src/miningReader.test.ts) | Mining reading and recovery tests |
| [spec/stream.md](spec/stream.md) | Inventory history stream data and stream actions |
| [spec/stream-variables.md](spec/stream-variables.md) | Stream data, calculations, and layout presentation ownership |
| [chrome-extension/src/view/components/stream/StreamViewLayout.test.tsx](chrome-extension/src/view/components/stream/StreamViewLayout.test.tsx) | Extension preview layout interaction coverage |
| [spec/stream-formula-module.md](spec/stream-formula-module.md) | Shared formula modules, standalone management, and default inventory-change module |
| [spec/stream-layout.md](spec/stream-layout.md) | Stream layout fields, standalone agent-led editing, and generated overview |
| [chrome-extension/src/stream/builtinLayoutSpecifications.json](chrome-extension/src/stream/builtinLayoutSpecifications.json) | Authored specifications included in bundled layout definitions |
| [chrome-extension/src/view/application/helpers/layout/received-damage.entropiaflow.layout.json](chrome-extension/src/view/application/helpers/layout/received-damage.entropiaflow.layout.json) | Pilot received damage and hit timing layout |
| [spec/hunting-layout.md](spec/hunting-layout.md) | Reference to the Hunting layout specification |
| [spec/loot-layout.md](spec/loot-layout.md) | Reference to the Loot layout specification |
| [spec/globals-layout.md](spec/globals-layout.md) | Reference to the Globals layout specification |
| [spec/inventory-layout.md](spec/inventory-layout.md) | Reference to the Inventory layout specification |
| [spec/variables-layout.md](spec/variables-layout.md) | Reference to the Variables layout specification |
| [spec/craft-blueprint-layout.md](spec/craft-blueprint-layout.md) | Reference to the Blueprint layout specification |
| [spec/crafting-layout.md](spec/crafting-layout.md) | Reference to the Crafting layout specification |
| [spec/fish-catalog-layout.md](spec/fish-catalog-layout.md) | Reference to the Fish Catalog layout specification |
| [spec/clock-layout.md](spec/clock-layout.md) | Reference to the Clock layout specification |
| [chrome-extension/src/view/application/helpers/layout/crafting.entropiaflow.layout.json](chrome-extension/src/view/application/helpers/layout/crafting.entropiaflow.layout.json) | Built-in Crafting overlay definition |
| [chrome-extension/src/stream/craftingSession.ts](chrome-extension/src/stream/craftingSession.ts) | Crafting click recording and session totals |
| [chrome-extension/src/stream/template.test.ts](chrome-extension/src/stream/template.test.ts) | Layout template image address coverage |
| [chrome-extension/src/stream/craftingLayout.test.ts](chrome-extension/src/stream/craftingLayout.test.ts) | Crafting overlay calculation and navigation coverage |
| [win-client-app/relay/crafting_screen.go](win-client-app/relay/crafting_screen.go) | Automatic construction screen OCR |
| [win-client-app/relay/crafting_calibration.go](win-client-app/relay/crafting_calibration.go) | Construction window calibration and bounded reading |
| [win-client-app/relay/crafting_window.go](win-client-app/relay/crafting_window.go) | Construction window bounds that exclude outside text |
| [win-client-app/relay/crafting_window_test.go](win-client-app/relay/crafting_window_test.go) | Outside-window text rejection coverage |
| [win-client-app/relay/crafting_overlay.go](win-client-app/relay/crafting_overlay.go) | Crafting: text and coverage rules for Entropia Flow overlays |
| [win-client-app/relay/crafting_overlay_windows.go](win-client-app/relay/crafting_overlay_windows.go) | Own visible windows on Windows |
| [win-client-app/relay/crafting_overlay_darwin.go](win-client-app/relay/crafting_overlay_darwin.go) | Own visible windows on macOS |
| [win-client-app/relay/crafting_overlay_other.go](win-client-app/relay/crafting_overlay_other.go) | No window detection on other platforms |
| [win-client-app/relay/crafting_overlay_test.go](win-client-app/relay/crafting_overlay_test.go) | Overlay-over-construction-window tests |
| [win-client-app/src/saveExport.ts](win-client-app/src/saveExport.ts) | Save dialog for layout and design-system exports |
| [win-client-app/src/saveExport.test.ts](win-client-app/src/saveExport.test.ts) | Export save, cancel, and failure coverage |
| [win-client-app/relay/crafting_window_windows.go](win-client-app/relay/crafting_window_windows.go) | Windows game-window validation for crafting capture |
| [win-client-app/relay/crafting_window_nonwindows.go](win-client-app/relay/crafting_window_nonwindows.go) | Non-Windows crafting window validation fallback |
| [win-client-app/relay/crafting_calibration_test.go](win-client-app/relay/crafting_calibration_test.go) | Bounded crafting detection and OCR reuse coverage |
| [win-client-app/src/craftingReader.ts](win-client-app/src/craftingReader.ts) | Crafting detection and reading lifecycle |
| [win-client-app/src/craftingReader.test.ts](win-client-app/src/craftingReader.test.ts) | Crafting detection, recovery and timing coverage |
| [win-client-app/relay/crafting_diagnostic.go](win-client-app/relay/crafting_diagnostic.go) | Local crafting scan captures and reports |
| [win-client-app/src/craftingDiagnostic.ts](win-client-app/src/craftingDiagnostic.ts) | Crafting scan connection failure diagnostics |
| [win-client-app/src/craftingDiagnostic.test.ts](win-client-app/src/craftingDiagnostic.test.ts) | Crafting scan connection failure coverage |
| [win-client-app/relay/crafting_diagnostic_test.go](win-client-app/relay/crafting_diagnostic_test.go) | Crafting scan diagnostic coverage |
| [win-client-app/relay/crafting_screen_test.go](win-client-app/relay/crafting_screen_test.go) | Construction screen OCR parsing coverage |
| [chrome-extension/src/stream/craftingTracker.ts](chrome-extension/src/stream/craftingTracker.ts) | Serialized crafting session tracking and persistence |
| [chrome-extension/src/stream/craftingTracker.test.ts](chrome-extension/src/stream/craftingTracker.test.ts) | Crafting tracking and restart coverage |
| [chrome-extension/src/stream/craftingSession.test.ts](chrome-extension/src/stream/craftingSession.test.ts) | Crafting click cost and outcome coverage |
| [spec/layout-definition-layout.md](spec/layout-definition-layout.md) | Reference to the Layout Definition layout specification |
| [spec/layout-conversation-layout.md](spec/layout-conversation-layout.md) | Reference to the Customization chat layout specification |
| [spec/layout-diff-layout.md](spec/layout-diff-layout.md) | Reference to the Layout Comparer specification |
| [spec/backgrounds-layout.md](spec/backgrounds-layout.md) | Reference to the Backgrounds layout specification |
| [chrome-extension/src/stream/backgroundsLayout.ts](chrome-extension/src/stream/backgroundsLayout.ts) | Built-in Backgrounds layout definition |
| [chrome-extension/src/stream/background.test.ts](chrome-extension/src/stream/background.test.ts) | Overlay and nested background preview rendering coverage |
| [win-client-app/src/backgroundsLayout.ts](win-client-app/src/backgroundsLayout.ts) | Background preview and overlay selection controls |
| [win-client-app/src/backgroundsLayout.test.ts](win-client-app/src/backgroundsLayout.test.ts) | Background layout installation and overlay targeting coverage |
| [chrome-extension/src/stream/huntingFormula.test.ts](chrome-extension/src/stream/huntingFormula.test.ts) | Hunting calculation compatibility across history boundaries |
| [chrome-extension/src/stream/fixtures/huntingFormula.reference.txt](chrome-extension/src/stream/fixtures/huntingFormula.reference.txt) | Reference hunting calculation for compatibility tests |
| [spec/stream-design-system.md](spec/stream-design-system.md) | Shared overlay design systems, palettes, and background selection |
| [win-client-app/src/backgroundFavorites.ts](win-client-app/src/backgroundFavorites.ts) | Shared background favorite persistence and change observation |
| [win-client-app/src/backgroundFavorites.test.ts](win-client-app/src/backgroundFavorites.test.ts) | Background favorite persistence and ordering coverage |
| [spec/hunter.md](spec/hunter.md) | Stream-based Hunter dashboard and auction separation |
| [spec/client-hunter-items.md](spec/client-hunter-items.md) | Reference to the Inventory Change layout specification |
| [spec/client-inventory-history.md](spec/client-inventory-history.md) | Reference to the History layout specification |
| [spec/chat-trade-layout.md](spec/chat-trade-layout.md) | Reference to the Chat Trade layout specification |
| [spec/client-trader-auction.md](spec/client-trader-auction.md) | Reference to the Trader Auction layout specification |
| [spec/client-trader-owned-items.md](spec/client-trader-owned-items.md) | Reference to the Trader Owned Items layout specification |
| [chrome-extension/src/stream/defaultTraderInventoryModule.ts](chrome-extension/src/stream/defaultTraderInventoryModule.ts) | Editable Trader inventory shared formula module |
| [chrome-extension/src/stream/traderAuctionData.ts](chrome-extension/src/stream/traderAuctionData.ts) | Trader auction and favorite row composition and sorting |
| [chrome-extension/src/stream/traderAuctionData.test.ts](chrome-extension/src/stream/traderAuctionData.test.ts) | Trader auction row composition and sorting coverage |
| [chrome-extension/src/stream/traderOwnedLayout.test.ts](chrome-extension/src/stream/traderOwnedLayout.test.ts) | Trader owned items layout behavior coverage |
| [chrome-extension/src/stream/ownedVirtual.ts](chrome-extension/src/stream/ownedVirtual.ts) | Owned Items viewport rendering |
| [chrome-extension/src/stream/ownedPending.ts](chrome-extension/src/stream/ownedPending.ts) | Pending Owned Items hide projections |
| [chrome-extension/src/stream/ownedPending.test.ts](chrome-extension/src/stream/ownedPending.test.ts) | Pending Owned Items projection coverage |
| [chrome-extension/src/stream/ownedVirtual.test.ts](chrome-extension/src/stream/ownedVirtual.test.ts) | Owned Items viewport rendering coverage |
| [chrome-extension/src/stream/traderAuctionView.ts](chrome-extension/src/stream/traderAuctionView.ts) | Client Trader auction and favorites presentation |
| [chrome-extension/src/stream/traderAuctionView.test.ts](chrome-extension/src/stream/traderAuctionView.test.ts) | Trader auction presentation and interaction coverage |
| [chrome-extension/src/stream/traderFavorites.ts](chrome-extension/src/stream/traderFavorites.ts) | Shared Trader item-favorite storage keys, updates, and action acknowledgments |
| [chrome-extension/src/stream/itemActionTiming.ts](chrome-extension/src/stream/itemActionTiming.ts) | Anonymous correlated item action timing |
| [chrome-extension/src/stream/itemActionTiming.test.ts](chrome-extension/src/stream/itemActionTiming.test.ts) | Item action timing privacy and paint coverage |
| [chrome-extension/src/stream/traderItemActions.ts](chrome-extension/src/stream/traderItemActions.ts) | Shared Trader preference and item action validation |
| [chrome-extension/src/stream/traderItemActions.test.ts](chrome-extension/src/stream/traderItemActions.test.ts) | Trader preference and item action coverage |
| [chrome-extension/src/view/application/atoms/traderStorage.ts](chrome-extension/src/view/application/atoms/traderStorage.ts) | Trader preference synchronization with the background |
| [chrome-extension/src/view/application/atoms/traderStorage.test.ts](chrome-extension/src/view/application/atoms/traderStorage.test.ts) | Concurrent Crafter blueprint storage tests |
| [chrome-extension/src/view/application/helpers/traderEnrichment.ts](chrome-extension/src/view/application/helpers/traderEnrichment.ts) | Shared Trader owned-item enrichment pipeline |
| [chrome-extension/src/stream/chatTradeNotifications.ts](chrome-extension/src/stream/chatTradeNotifications.ts) | Shared Chat Trade notification updates |
| [chrome-extension/src/stream/chatTradeNotifications.test.ts](chrome-extension/src/stream/chatTradeNotifications.test.ts) | Chat Trade notification update coverage |
| [chrome-extension/src/stream/chatTradeLayout.test.ts](chrome-extension/src/stream/chatTradeLayout.test.ts) | Chat Trade filtering and sorting coverage |
| [chrome-extension/src/view/application/helpers/layout/chat-trade.entropiaflow.layout.json](chrome-extension/src/view/application/helpers/layout/chat-trade.entropiaflow.layout.json) | Chat Trade layout definition |
| [chrome-extension/src/view/application/helpers/layout/trader-auction.entropiaflow.layout.json](chrome-extension/src/view/application/helpers/layout/trader-auction.entropiaflow.layout.json) | Built-in Trader auction layout definition |
| [chrome-extension/src/view/application/helpers/layout/trader-owned-items.entropiaflow.layout.json](chrome-extension/src/view/application/helpers/layout/trader-owned-items.entropiaflow.layout.json) | Built-in Trader owned items layout definition |
| [chrome-extension/src/stream/hunterItemActions.ts](chrome-extension/src/stream/hunterItemActions.ts) | Shared Hunter item action validation and state updates |
| [chrome-extension/src/background/client/atomStorageBridge.test.ts](chrome-extension/src/background/client/atomStorageBridge.test.ts) | Saved built-in layout refresh and connected Mining migration coverage |
| [chrome-extension/src/stream/hunterItemActions.test.ts](chrome-extension/src/stream/hunterItemActions.test.ts) | Hunter item action validation tests |
| [chrome-extension/src/stream/inventoryChangeMigration.ts](chrome-extension/src/stream/inventoryChangeMigration.ts) | Inventory Change identifier migration |
| [chrome-extension/src/stream/hunterItemsView.ts](chrome-extension/src/stream/hunterItemsView.ts) | Client Hunter Items overlay presentation |
| [chrome-extension/src/stream/hunterItemsView.test.ts](chrome-extension/src/stream/hunterItemsView.test.ts) | Hunter Items overlay interaction tests |
| [chrome-extension/src/view/application/helpers/layout/hunter-items.entropiaflow.layout.json](chrome-extension/src/view/application/helpers/layout/hunter-items.entropiaflow.layout.json) | Built-in Inventory Change layout definition |
| [win-client-app/src/hunterItemActionBridge.ts](win-client-app/src/hunterItemActionBridge.ts) | Acknowledged client Hunter item actions |
| [win-client-app/src/overlayInstanceBridge.ts](win-client-app/src/overlayInstanceBridge.ts) | Acknowledged overlay instance and geometry operations |
| [win-client-app/src/overlayInstanceBridge.test.ts](win-client-app/src/overlayInstanceBridge.test.ts) | Overlay operation acknowledgement tests |
| [chrome-extension/src/stream/overlayCommandQueue.ts](chrome-extension/src/stream/overlayCommandQueue.ts) | Ordered processing for overlay commands |
| [spec/crafter.md](spec/crafter.md) | Crafter role: owned and catalog blueprint search, favorites, recipe details, and legacy reuse |
| [win-client-app/src/openaiChat.test.ts](win-client-app/src/openaiChat.test.ts) | OpenAI chat and tool transport coverage |
| [win-client-app/src/openaiModels.test.ts](win-client-app/src/openaiModels.test.ts) | OpenAI model discovery coverage |
| [win-client-app/src/openaiVoiceSession.test.ts](win-client-app/src/openaiVoiceSession.test.ts) | OpenAI voice delegation and interruption coverage |
| [win-client-app/src/openaiModels.ts](win-client-app/src/openaiModels.ts) | OpenAI model discovery and compatibility filtering |
| [win-client-app/src/openaiVoiceSession.ts](win-client-app/src/openaiVoiceSession.ts) | OpenAI Realtime voice and editing delegation |
| [win-client-app/src/conversationDeliveryTiming.test.ts](win-client-app/src/conversationDeliveryTiming.test.ts) | Conversation delivery correlation and privacy coverage |
| [win-client-app/src/conversationDeliveryTiming.ts](win-client-app/src/conversationDeliveryTiming.ts) | Correlated conversation delivery diagnostics |
| [win-client-app/src/openaiChat.ts](win-client-app/src/openaiChat.ts) | OpenAI chat and definition lookup transport |
| [spec/standalone-client.md](spec/standalone-client.md) | Windows client standalone and extension-connected modes, account login, and memory validation |
| [spec/client-common.md](spec/client-common.md) | Shared desktop client behavior and remembered sign-in contract |
| [spec/client-skill-scanner.md](spec/client-skill-scanner.md) | Desktop skill scanner automation, results, and CSV export |
| [win-client-app/src/skillScan.ts](win-client-app/src/skillScan.ts) | Layout-owned scanner workflows, sequencing, and CSV serialization |
| [win-client-app/src/skillScan.test.ts](win-client-app/src/skillScan.test.ts) | Skill scan sequencing and CSV coverage |
| [win-client-app/src/skillScannerUi.ts](win-client-app/src/skillScannerUi.ts) | Skill scanner controls, result table, and CSV download |
| [win-client-app/src/skillScannerUi.test.ts](win-client-app/src/skillScannerUi.test.ts) | Skill scanner interface and partial-result coverage |
| [win-client-app/src/scannerLayout.test.ts](win-client-app/src/scannerLayout.test.ts) | Scanner layout resizing and control visibility coverage |
| [win-client-app/src/mouse.test.ts](win-client-app/src/mouse.test.ts) | Overlay control and drag interaction coverage |
| [win-client-app/src/mouseCursor.test.ts](win-client-app/src/mouseCursor.test.ts) | Overlay drag cursor coverage |
| [win-client-app/src/signInWindow.test.ts](win-client-app/src/signInWindow.test.ts) | Windows sign-in window ordering coverage |
| [win-client-app/src/skillScannerCalibration.ts](win-client-app/src/skillScannerCalibration.ts) | Guided skill scanner calibration |
| [win-client-app/src/skillScannerCalibration.test.ts](win-client-app/src/skillScannerCalibration.test.ts) | Skill scanner calibration coverage |
| [win-client-app/src/skillScannerChannel.ts](win-client-app/src/skillScannerChannel.ts) | Authenticated skill scanner relay transport |
| [win-client-app/src/skillScannerChannel.test.ts](win-client-app/src/skillScannerChannel.test.ts) | Skill scanner relay transport tests |
| [win-client-app/src/skillScannerBackend.ts](win-client-app/src/skillScannerBackend.ts) | Skill scanner client relay adapter |
| [win-client-app/src/skillScannerBackend.test.ts](win-client-app/src/skillScannerBackend.test.ts) | Skill scanner client adapter tests |
| [win-client-app/relay/skill_input.go](win-client-app/relay/skill_input.go) | Guarded skill scanner input primitives |
| [win-client-app/relay/skill_input_windows.go](win-client-app/relay/skill_input_windows.go) | Windows skill scanner mouse input adapter |
| [win-client-app/relay/skill_input_test.go](win-client-app/relay/skill_input_test.go) | Skill scanner input guard tests |
| [win-client-app/relay/skill_input_nonwindows.go](win-client-app/relay/skill_input_nonwindows.go) | Unsupported-platform skill input adapter |
| [win-client-app/relay/skill_service.go](win-client-app/relay/skill_service.go) | Authenticated capture, image analysis, OCR, and guarded input services |
| [win-client-app/relay/skill_service_test.go](win-client-app/relay/skill_service_test.go) | Skill scan service ownership and cancellation tests |
| [win-client-app/relay/testdata/skill-panel-border.png](win-client-app/relay/testdata/skill-panel-border.png) | Redacted extraction-panel capture used to test border detection |
| [win-client-app/relay/testdata/skill-panel-response.png](win-client-app/relay/testdata/skill-panel-response.png) | Redacted capture of a visible extraction panel missed during response detection |
| [win-client-app/relay/testdata/skill-grid-safety-clubs.png](win-client-app/relay/testdata/skill-grid-safety-clubs.png) | Redacted grid safety capture with a selected skill row |
| [win-client-app/relay/testdata/skill-next-page-dim.png](win-client-app/relay/testdata/skill-next-page-dim.png) | Dim next-page arrow and window edge from a scanner diagnostic |
| [win-client-app/relay/testdata/skill-ambiguity-441.png](win-client-app/relay/testdata/skill-ambiguity-441.png) | Extraction-value OCR ambiguity capture showing 441 |
| [win-client-app/relay/testdata/skill-ambiguity-473.png](win-client-app/relay/testdata/skill-ambiguity-473.png) | Extraction-value OCR ambiguity capture showing 473 |
| [win-client-app/relay/testdata/skill-ambiguity-1714.png](win-client-app/relay/testdata/skill-ambiguity-1714.png) | Extraction-value OCR ambiguity capture showing 1714 |
| [win-client-app/relay/testdata/skill-ambiguity-27.png](win-client-app/relay/testdata/skill-ambiguity-27.png) | Captured green extraction digits for RapidOCR regression coverage |
| [win-client-app/relay/testdata/skill-ambiguity-1006.png](win-client-app/relay/testdata/skill-ambiguity-1006.png) | Captured mixed-color extraction digits for RapidOCR regression coverage |
| [win-client-app/relay/testdata/skill-page-dim.png](win-client-app/relay/testdata/skill-page-dim.png) | Dim page-indicator capture used to verify scanner OCR |
| [win-client-app/relay/skill_vision.go](win-client-app/relay/skill_vision.go) | Skill scanner screenshot and OCR recognition |
| [win-client-app/relay/skill_panel_wait_test.go](win-client-app/relay/skill_panel_wait_test.go) | Extraction panel readiness and cancellation coverage |
| [win-client-app/relay/skill_pause.go](win-client-app/relay/skill_pause.go) | Safe pause and resume of interrupted scan actions |
| [win-client-app/relay/skill_pause_test.go](win-client-app/relay/skill_pause_test.go) | Scan pause, resume, and revalidation coverage |
| [win-client-app/relay/skill_rapidocr.go](win-client-app/relay/skill_rapidocr.go) | RapidOCR process and coordinate parsing |
| [win-client-app/relay/rapidocr/worker.cpp](win-client-app/relay/rapidocr/worker.cpp) | Persistent RapidOCR worker and response protocol |
| [win-client-app/relay/rapidocr/native_detector_bridge.h](win-client-app/relay/rapidocr/native_detector_bridge.h) | Guarded native detector bridge |
| [win-client-app/relay/rapidocr/ONNXRUNTIME-LICENSE.txt](win-client-app/relay/rapidocr/ONNXRUNTIME-LICENSE.txt) | ONNX Runtime license |
| [win-client-app/relay/rapidocr/ONNXRUNTIME-THIRD-PARTY.txt](win-client-app/relay/rapidocr/ONNXRUNTIME-THIRD-PARTY.txt) | ONNX Runtime third-party notices |
| [win-client-app/script/prepare-rapidocr-arm.js](win-client-app/script/prepare-rapidocr-arm.js) | Pinned native ARM detector preparation |
| [win-client-app/script/prepare-rapidocr-arm.test.js](win-client-app/script/prepare-rapidocr-arm.test.js) | ARM detector preparation validation |
| [win-client-app/relay/rapidocr/armdetector/main_windows_arm64.go](win-client-app/relay/rapidocr/armdetector/main_windows_arm64.go) | Windows ARM64 text detector helper |
| [win-client-app/relay/rapidocr/armdetector/protocol.go](win-client-app/relay/rapidocr/armdetector/protocol.go) | Bounded native detector tensor protocol |
| [win-client-app/relay/rapidocr/armdetector/protocol_test.go](win-client-app/relay/rapidocr/armdetector/protocol_test.go) | Native detector tensor protocol validation |
| [win-client-app/script/prepare-rapidocr-worker.js](win-client-app/script/prepare-rapidocr-worker.js) | Reproducible Windows OCR worker build |
| [win-client-app/script/prepare-rapidocr-worker.test.js](win-client-app/script/prepare-rapidocr-worker.test.js) | OCR worker source integrity and build cache coverage |
| [win-client-app/relay/skill_rapidocr_test.go](win-client-app/relay/skill_rapidocr_test.go) | RapidOCR output validation coverage |
| [win-client-app/relay/skill_tesseract.go](win-client-app/relay/skill_tesseract.go) | Tesseract fallback for uncertain skill OCR |
| [win-client-app/relay/skill_tesseract_test.go](win-client-app/relay/skill_tesseract_test.go) | Skill OCR fallback and ambiguity coverage |
| [win-client-app/relay/rapid_proc_windows.go](win-client-app/relay/rapid_proc_windows.go) | Hidden RapidOCR process on Windows |
| [win-client-app/relay/rapid_proc_nonwindows.go](win-client-app/relay/rapid_proc_nonwindows.go) | RapidOCR process settings on other platforms |
| [win-client-app/relay/rapidocr/README.md](win-client-app/relay/rapidocr/README.md) | Offline RapidOCR runtime and model sources |
| [win-client-app/relay/rapidocr/LICENSE](win-client-app/relay/rapidocr/LICENSE) | RapidOCR Apache 2.0 license |
| [win-client-app/relay/rapidocr/RapidOcrOnnx.exe](win-client-app/relay/rapidocr/RapidOcrOnnx.exe) | Offline Windows RapidOCR executable |
| [win-client-app/relay/rapidocr/models/ch_PP-OCRv4_det_infer.onnx](win-client-app/relay/rapidocr/models/ch_PP-OCRv4_det_infer.onnx) | RapidOCR text detection model |
| [win-client-app/relay/rapidocr/models/ch_PP-OCRv4_rec_infer.onnx](win-client-app/relay/rapidocr/models/ch_PP-OCRv4_rec_infer.onnx) | RapidOCR text recognition model |
| [win-client-app/relay/rapidocr/models/ch_ppocr_mobile_v2.0_cls_infer.onnx](win-client-app/relay/rapidocr/models/ch_ppocr_mobile_v2.0_cls_infer.onnx) | RapidOCR orientation model |
| [win-client-app/relay/rapidocr/models/ppocr_keys_v1.txt](win-client-app/relay/rapidocr/models/ppocr_keys_v1.txt) | RapidOCR character dictionary |
| [win-client-app/relay/skill_names.go](win-client-app/relay/skill_names.go) | Skill name matching for scanner OCR |
| [win-client-app/relay/skill_names_test.go](win-client-app/relay/skill_names_test.go) | Skill name and numeric consensus coverage |
| [win-client-app/relay/skill_names.txt](win-client-app/relay/skill_names.txt) | Offline skill and attribute name catalog |
| [win-client-app/relay/testdata/skill-points-one.png](win-client-app/relay/testdata/skill-points-one.png) | Small skill-points OCR regression capture |
| [win-client-app/relay/testdata/skill-extraction-zero.png](win-client-app/relay/testdata/skill-extraction-zero.png) | Extraction digit OCR regression capture |
| [win-client-app/relay/testdata/skill-points-agility.png](win-client-app/relay/testdata/skill-points-agility.png) | Decimal skill-points OCR regression capture |
| [win-client-app/relay/testdata/skill-name-blank.png](win-client-app/relay/testdata/skill-name-blank.png) | Blank skill-name OCR regression capture |
| [win-client-app/relay/testdata/skill-name-line.png](win-client-app/relay/testdata/skill-name-line.png) | Blank skill-name capture with a horizontal line |
| [win-client-app/relay/testdata/skill-extract-enabled.png](win-client-app/relay/testdata/skill-extract-enabled.png) | Enabled extraction button capture |
| [win-client-app/relay/testdata/skill-extract-disabled.png](win-client-app/relay/testdata/skill-extract-disabled.png) | Disabled extraction button capture |
| [win-client-app/relay/skill_button_test.go](win-client-app/relay/skill_button_test.go) | Extraction button state coverage |
| [win-client-app/relay/skill_button.go](win-client-app/relay/skill_button.go) | Extraction button state recognition |
| [win-client-app/relay/testdata/skill-page-one.png](win-client-app/relay/testdata/skill-page-one.png) | Page-indicator fallback OCR capture |
| [win-client-app/relay/testdata/skill-page-two-dim.png](win-client-app/relay/testdata/skill-page-two-dim.png) | Dim previous-page indicator capture for isolated digit OCR |
| [win-client-app/relay/skill_detect.go](win-client-app/relay/skill_detect.go) | Skill calibration OCR line and label detection |
| [win-client-app/relay/skill_detect_test.go](win-client-app/relay/skill_detect_test.go) | Skill calibration OCR detection tests |
| [win-client-app/relay/skill_detect_grid.go](win-client-app/relay/skill_detect_grid.go) | Automatic skill grid, row, and pagination detection |
| [win-client-app/relay/skill_detect_grid_test.go](win-client-app/relay/skill_detect_grid_test.go) | Skill grid detection coverage |
| [win-client-app/relay/skill_detect_panel.go](win-client-app/relay/skill_detect_panel.go) | Automatic extraction panel control detection |
| [win-client-app/relay/skill_detect_panel_test.go](win-client-app/relay/skill_detect_panel_test.go) | Extraction panel detection coverage |
| [win-client-app/relay/skill_verify.go](win-client-app/relay/skill_verify.go) | Independent skill calibration verification |
| [win-client-app/relay/skill_name_blank_test.go](win-client-app/relay/skill_name_blank_test.go) | Empty skill-name area regression coverage |
| [win-client-app/relay/skill_auto.go](win-client-app/relay/skill_auto.go) | Automatic calibration OCR and preview generation |
| [win-client-app/relay/skill_auto_test.go](win-client-app/relay/skill_auto_test.go) | Automatic calibration preview coordinate tests |
| [chrome-extension/src/stream/hunterSessionReset.test.ts](chrome-extension/src/stream/hunterSessionReset.test.ts) | Hunter reset and undo tests |
| [chrome-extension/src/stream/chooserTemplate.ts](chrome-extension/src/stream/chooserTemplate.ts) | Built-in layout chooser template and styles |
| [chrome-extension/src/stream/chooserSizing.test.ts](chrome-extension/src/stream/chooserSizing.test.ts) | Browser coverage for chooser sizing and scrolling |
| [chrome-extension/src/stream/hunterSessionReset.ts](chrome-extension/src/stream/hunterSessionReset.ts) | Hunter session reset and undo coordination |
| [win-client-app/relay/skill_visibility.go](win-client-app/relay/skill_visibility.go) | Relay-coordinated overlay visibility for game capture |
| [win-client-app/relay/skill_visibility_test.go](win-client-app/relay/skill_visibility_test.go) | Relay overlay visibility coordination tests |
| [win-client-app/relay/skill_capture.go](win-client-app/relay/skill_capture.go) | Automatic game capture and overlay restoration coordination |
| [win-client-app/relay/skill_capture_test.go](win-client-app/relay/skill_capture_test.go) | Game focus and overlay restoration tests |
| [win-client-app/relay/skill_capture_windows.go](win-client-app/relay/skill_capture_windows.go) | Windows game and targeted overlay window capture |
| [win-client-app/relay/skill_capture_nonwindows.go](win-client-app/relay/skill_capture_nonwindows.go) | Unsupported-platform game and relay overlay capture adapters |
| [win-client-app/relay/skill_diagnostic.go](win-client-app/relay/skill_diagnostic.go) | Local automatic calibration diagnostics |
| [win-client-app/relay/skill_diagnostic_test.go](win-client-app/relay/skill_diagnostic_test.go) | Calibration diagnostic storage and replacement tests |
| [win-client-app/relay/skill_traversal.go](win-client-app/relay/skill_traversal.go) | Skill scanner page and row traversal |
| [win-client-app/relay/skill_traversal_test.go](win-client-app/relay/skill_traversal_test.go) | Skill scanner traversal tests |
| [spec/client-icons.md](spec/client-icons.md) | Mac client icon catalog and shared consistency guidelines |
| [spec/client-icons-document.svg](spec/client-icons-document.svg) | Illustration of the CSS-drawn overview icon |
| [spec/macos-development-client.md](spec/macos-development-client.md) | Shared-code macOS standalone development client and validation |
| [win-client-app/relay/config_windows.go](win-client-app/relay/config_windows.go) | Windows Documents path adapter |
| [win-client-app/src/directOverlayChannel.ts](win-client-app/src/directOverlayChannel.ts) | Authenticated overlay relay transport and snapshot ordering |
| [win-client-app/src/directOverlayCommands.ts](win-client-app/src/directOverlayCommands.ts) | Direct overlay command eligibility rules |
| [win-client-app/src/directOverlayCommands.test.ts](win-client-app/src/directOverlayCommands.test.ts) | Direct command eligibility coverage |
| [win-client-app/src/directOverlayChannel.test.ts](win-client-app/src/directOverlayChannel.test.ts) | Overlay relay transport and recovery coverage |
| [win-client-app/relay/config_nonwindows.go](win-client-app/relay/config_nonwindows.go) | Non-Windows Documents path adapter |
| [win-client-app/relay/config_platform_test.go](win-client-app/relay/config_platform_test.go) | Isolated development configuration coverage |
| [win-client-app/relay/loginhost_windows.go](win-client-app/relay/loginhost_windows.go) | Windows account login host executable name |
| [win-client-app/relay/loginhost_nonwindows.go](win-client-app/relay/loginhost_nonwindows.go) | Non-Windows account login host executable name |
| [win-client-app/relay/loginhost_darwin.go](win-client-app/relay/loginhost_darwin.go) | macOS account login app executable path |
| [win-client-app/login/NavigationPolicy.swift](win-client-app/login/NavigationPolicy.swift) | macOS sign-in navigation policy |
| [win-client-app/login/NavigationPolicyTests.swift](win-client-app/login/NavigationPolicyTests.swift) | macOS sign-in navigation policy tests |
| [win-client-app/login/WindowBounds.swift](win-client-app/login/WindowBounds.swift) | macOS sign-in window screen bounds |
| [win-client-app/login/WindowBoundsTests.swift](win-client-app/login/WindowBoundsTests.swift) | macOS sign-in screen-bound geometry tests |
| [win-client-app/login/credentialFill.js](win-client-app/login/credentialFill.js) | Origin-restricted Mac sign-in form filling |
| [win-client-app/login/credentialFill.test.js](win-client-app/login/credentialFill.test.js) | Synthetic sign-in form and origin security coverage |
| [win-client-app/login/CredentialStore.swift](win-client-app/login/CredentialStore.swift) | Mac login-host Keychain credential storage |
| [win-client-app/login/CredentialStoreTests.swift](win-client-app/login/CredentialStoreTests.swift) | Keychain storage failure and deletion coverage using synthetic credentials |
| [win-client-app/relay/ocr_windows.go](win-client-app/relay/ocr_windows.go) | Windows OCR executable and data paths |
| [win-client-app/relay/ocr_nonwindows.go](win-client-app/relay/ocr_nonwindows.go) | Non-Windows OCR executable and data paths |
| [win-client-app/relay/ocr_nonwindows_test.go](win-client-app/relay/ocr_nonwindows_test.go) | Packaged OCR executable and model selection coverage |
| [win-client-app/login/AccountLogin.swift](win-client-app/login/AccountLogin.swift) | macOS isolated account sign-in host |
| [win-client-app/src/clientPlatform.ts](win-client-app/src/clientPlatform.ts) | Shared relay lifecycle interface and Windows and macOS adapters |
| [win-client-app/src/clientPlatform.test.ts](win-client-app/src/clientPlatform.test.ts) | Platform relay lifecycle and Windows compatibility tests |
| [win-client-app/script/mac-dev.js](win-client-app/script/mac-dev.js) | Local macOS development build and launch command |
| [win-client-app/script/mac-tesseract.js](win-client-app/script/mac-tesseract.js) | Relocatable macOS Tesseract runtime packaging |
| [win-client-app/script/mac-tesseract.test.js](win-client-app/script/mac-tesseract.test.js) | macOS OCR runtime packaging and relocation coverage |
| [win-client-app/script/mac-executable.js](win-client-app/script/mac-executable.js) | Atomic macOS executable publication and main app bundle signing |
| [win-client-app/script/mac-executable.test.js](win-client-app/script/mac-executable.test.js) | Running executable preservation, app signing and failure coverage |
| [win-client-app/script/mac-runtime.js](win-client-app/script/mac-runtime.js) | Mac runtime location and non-destructive data migration |
| [win-client-app/script/mac-runtime.test.js](win-client-app/script/mac-runtime.test.js) | Mac runtime migration and conflict coverage |
| [win-client-app/src-tauri/src/main.rs](win-client-app/src-tauri/src/main.rs) | Tauri host: page serving, native calls, tray, and lifetime |
| [win-client-app/src-tauri/src/windows.rs](win-client-app/src-tauri/src/windows.rs) | Tauri host window creation and window calls |
| [win-client-app/src-tauri/src/storage.rs](win-client-app/src-tauri/src/storage.rs) | One-file-per-key client storage |
| [win-client-app/src-tauri/src/files.rs](win-client-app/src-tauri/src/files.rs) | Host filesystem calls and error codes |
| [win-client-app/src-tauri/src/process.rs](win-client-app/src-tauri/src/process.rs) | Host command execution and spawned processes |
| [win-client-app/src-tauri/src/system.rs](win-client-app/src-tauri/src/system.rs) | Host dialogs, notifications, clipboard, and update manifest |
| [win-client-app/src-tauri/src/error.rs](win-client-app/src-tauri/src/error.rs) | Host error codes and argument reading |
| [win-client-app/src-tauri/Cargo.toml](win-client-app/src-tauri/Cargo.toml) | Tauri host dependencies |
| [win-client-app/src-tauri/tauri.conf.json](win-client-app/src-tauri/tauri.conf.json) | Tauri host configuration |
| [win-client-app/src-tauri/build.rs](win-client-app/src-tauri/build.rs) | Host build, including the Mac native code |
| [win-client-app/host/bridge.js](win-client-app/host/bridge.js) | Host interface injected into every client page |
| [win-client-app/host/bridge.test.js](win-client-app/host/bridge.test.js) | Host interface coverage |
| [win-client-app/src-tauri/src/resources.rs](win-client-app/src-tauri/src/resources.rs) | Client pages from files or the Windows resource archive |
| [win-client-app/src-tauri/icons/icon.ico](win-client-app/src-tauri/icons/icon.ico) | Windows executable icon |
| [win-client-app/script/build-host.js](win-client-app/script/build-host.js) | Windows host build and resource archive |
| [win-client-app/script/build-host.test.js](win-client-app/script/build-host.test.js) | Windows resource archive coverage |
| [win-client-app/script/mac-native.test.js](win-client-app/script/mac-native.test.js) | macOS quit signals and overlay snapshot coverage |
| [win-client-app/types/host.d.ts](win-client-app/types/host.d.ts) | Types for host window calls |
| [win-client-app/script/mac-menu.m](win-client-app/script/mac-menu.m) | Native macOS application menu integration |
| [win-client-app/script/mac-window.m](win-client-app/script/mac-window.m) | Native macOS window sizing, resize controls, and overlay snapshots |
| [win-client-app/script/mac-window-tests.m](win-client-app/script/mac-window-tests.m) | Native macOS window geometry tests |
| [win-client-app/src/macMenu.ts](win-client-app/src/macMenu.ts) | Mac menu state and main-client command routing |
| [win-client-app/src/macMenu.test.ts](win-client-app/src/macMenu.test.ts) | Mac menu availability coverage |
| [win-client-app/src/overlayLifecycle.ts](win-client-app/src/overlayLifecycle.ts) | Overlay restoration and serialized close persistence |
| [win-client-app/src/overlayLifecycle.test.ts](win-client-app/src/overlayLifecycle.test.ts) | Overlay restore and close race coverage |
| [win-client-app/resources/mac-dev.html](win-client-app/resources/mac-dev.html) | Hidden macOS development client host |
| [win-client-app/src/macStartup.ts](win-client-app/src/macStartup.ts) | Visible reporting for Mac background startup failures |
| [win-client-app/src/macStartup.test.ts](win-client-app/src/macStartup.test.ts) | Mac startup failure reporting coverage |
| [win-client-app/src/layoutDebug.test.ts](win-client-app/src/layoutDebug.test.ts) | Layout diagnostic privacy and lifecycle tests |
| [win-client-app/src/layoutDebug.ts](win-client-app/src/layoutDebug.ts) | Sanitized per-layout model context and activity records |
| [win-client-app/src/popupDiagnostics.ts](win-client-app/src/popupDiagnostics.ts) | Bounded client error popup diagnostics |
| [win-client-app/src/popupDiagnostics.test.ts](win-client-app/src/popupDiagnostics.test.ts) | Popup diagnostic fidelity, retention, and failure tests |
| [win-client-app/src/layoutTiming.ts](win-client-app/src/layoutTiming.ts) | Bounded standalone timing summaries and game-event snapshot correlation |
| [win-client-app/src/layoutTiming.test.ts](win-client-app/src/layoutTiming.test.ts) | Timing aggregation, event correlation, and bounded logging coverage |
| [chrome-extension/src/stream/queueDiagnostics.ts](chrome-extension/src/stream/queueDiagnostics.ts) | Bounded backend queue and storage timing diagnostics |
| [win-client-app/src/queueDiagnostics.test.ts](win-client-app/src/queueDiagnostics.test.ts) | Backend queue contention and failure diagnostic tests |
| [win-client-app/src/trayMenu.test.ts](win-client-app/src/trayMenu.test.ts) | Tray menu transition and duplicate-entry regression tests |
| [win-client-app/src/trayMenu.ts](win-client-app/src/trayMenu.ts) | Tray menu entries and account-action presentation |
| [win-client-app/types/neutralino-legacy.d.ts](win-client-app/types/neutralino-legacy.d.ts) | Neutralino global API declarations used by the client TypeScript build |
| [spec/windows-build-server.md](spec/windows-build-server.md) | Remote Windows build cancellation and artifact publication contract |
| [spec/client-releases.md](spec/client-releases.md) | Public client downloads for Windows and macOS on GitHub releases, and the Windows update manifest |
| [win-client-app/script/build-server.js](win-client-app/script/build-server.js) | Identified remote build queue and shared-folder protocol |
| [win-client-app/script/build-server-core.js](win-client-app/script/build-server-core.js) | Build lifecycle and cancellation coordination |
| [win-client-app/script/build-server.test.js](win-client-app/script/build-server.test.js) | Build cancellation and process isolation tests |
| [win-client-app/script/build-client.js](win-client-app/script/build-client.js) | Remote build and cancellation command client |
| [win-client-app/script/build-client.test.js](win-client-app/script/build-client.test.js) | Build client and server integration test |
| [win-client-app/script/build-job.ps1](win-client-app/script/build-job.ps1) | Windows job-object process-tree management |
| [win-client-app/script/build-job.test.js](win-client-app/script/build-job.test.js) | Windows job-object descendant cancellation coverage |
| [win-client-app/script/build-worker.js](win-client-app/script/build-worker.js) | Isolated Windows package worker |
| [win-client-app/script/build-relays.js](win-client-app/script/build-relays.js) | Explicit x64 and ARM64 relay builds |
| [win-client-app/script/build-worker.test.js](win-client-app/script/build-worker.test.js) | Snapshot worker isolation test |
| [win-client-app/script/mac-build.js](win-client-app/script/mac-build.js) | Shared macOS runtime build for development and release |
| [win-client-app/script/mac-release.js](win-client-app/script/mac-release.js) | Public macOS app and ZIP build |
| [win-client-app/script/mac-release-launcher.c](win-client-app/script/mac-release-launcher.c) | Executable of the public macOS app |
| [win-client-app/script/mac-release-start.js](win-client-app/script/mac-release-start.js) | First-launch installation and startup of the public macOS app |
| [win-client-app/script/mac-release-start.test.js](win-client-app/script/mac-release-start.test.js) | macOS release installation coverage |
| [win-client-app/script/release-manifest.js](win-client-app/script/release-manifest.js) | Public update manifest for published GitHub releases |
| [win-client-app/script/release-manifest.test.js](win-client-app/script/release-manifest.test.js) | Release manifest validation coverage |
| [win-client-app/script/snapshot.js](win-client-app/script/snapshot.js) | Isolated build source snapshot creation |
| [win-client-app/script/snapshot.test.js](win-client-app/script/snapshot.test.js) | Build snapshot isolation coverage |
| [win-client-app/script/zip.test.js](win-client-app/script/zip.test.js) | Windows OCR runtime package coverage |
| [win-client-app/script/publication.js](win-client-app/script/publication.js) | Recoverable update artifact publication |
| [win-client-app/script/publication.test.js](win-client-app/script/publication.test.js) | Artifact publication and recovery coverage |
| [win-client-app/script/measure-stream-gaps.js](win-client-app/script/measure-stream-gaps.js) | Running-client stream publication gap measurement |
| [win-client-app/script/measure-stream-gaps.test.js](win-client-app/script/measure-stream-gaps.test.js) | Publication gap measurement coverage |
| [win-client-app/script/build-publish.js](win-client-app/script/build-publish.js) | Package verification and versioned publication |
| [win-client-app/script/build-publish.test.js](win-client-app/script/build-publish.test.js) | Package and version verification coverage |
| [win-client-app/script/update-server-check.js](win-client-app/script/update-server-check.js) | Update server publication-guard detection |
| [win-client-app/script/update-server-check.test.js](win-client-app/script/update-server-check.test.js) | Publication-guard detection coverage |
| [win-client-app/script/serve-update.test.js](win-client-app/script/serve-update.test.js) | Update server publication lock coverage |
| [win-client-app/script/protocol.test.js](win-client-app/script/protocol.test.js) | Build identification, cancellation and restart protocol tests |
| [win-client-app/src/windowsStorageMigration.ts](win-client-app/src/windowsStorageMigration.ts) | Windows Documents storage migration and startup preparation |
| [win-client-app/src/windowsStorageMigration.test.ts](win-client-app/src/windowsStorageMigration.test.ts) | Storage migration preservation and failure coverage |
| [win-client-app/src/windowsSharedStorage.ts](win-client-app/src/windowsSharedStorage.ts) | Windows shared-directory storage adapter |
| [win-client-app/src/windowsSharedStorage.test.ts](win-client-app/src/windowsSharedStorage.test.ts) | Shared storage API behavior coverage |
| [win-client-app/src/standaloneStorage.ts](win-client-app/src/standaloneStorage.ts) | Namespaced Neutralino storage adapter for shared background data |
| [win-client-app/src/standaloneStorage.test.ts](win-client-app/src/standaloneStorage.test.ts) | Standalone storage isolation and error coverage |
| [win-client-app/src/standaloneAlarm.ts](win-client-app/src/standaloneAlarm.ts) | Desktop timer adapter for shared background services |
| [win-client-app/src/standaloneAlarm.test.ts](win-client-app/src/standaloneAlarm.test.ts) | Timer repetition, long backoff, and cancellation coverage |
| [win-client-app/src/standaloneRefresh.ts](win-client-app/src/standaloneRefresh.ts) | Standalone inventory refresh coordination and cancellation |
| [win-client-app/src/standaloneRefresh.test.ts](win-client-app/src/standaloneRefresh.test.ts) | Refresh timing, backoff, authentication, and cancellation coverage |
| [win-client-app/src/standaloneBackend.ts](win-client-app/src/standaloneBackend.ts) | Per-avatar backend connecting shared account readers and inventory history |
| [win-client-app/src/standaloneBackend.test.ts](win-client-app/src/standaloneBackend.test.ts) | Shared account reader and per-avatar persistence integration coverage |
| [chrome-extension/src/background/inventory/inventoryStorage.ts](chrome-extension/src/background/inventory/inventoryStorage.ts) | Shared inventory history persistence and non-destructive read errors |
| [chrome-extension/src/content/accountReaders.test.ts](chrome-extension/src/content/accountReaders.test.ts) | Shared account-reader transport and rate-limit coverage |
| [chrome-extension/src/content/accountInventory.ts](chrome-extension/src/content/accountInventory.ts) | Shared inventory and balance composition for account transports |
| [chrome-extension/src/view/application/helpers/layout/default.entropiaflow.layout.json](chrome-extension/src/view/application/helpers/layout/default.entropiaflow.layout.json) | Built-in general-purpose overlay and legacy specification |
| [chrome-extension/src/view/application/helpers/layout/hunt.entropiaflow.layout.json](chrome-extension/src/view/application/helpers/layout/hunt.entropiaflow.layout.json) | Built-in hunting overlay and legacy specification |
| [chrome-extension/src/view/application/helpers/layout/loot.entropiaflow.layout.json](chrome-extension/src/view/application/helpers/layout/loot.entropiaflow.layout.json) | Built-in loot overlay and legacy specification |
| [chrome-extension/src/view/application/helpers/layout/globals.entropiaflow.layout.json](chrome-extension/src/view/application/helpers/layout/globals.entropiaflow.layout.json) | Built-in globals overlay and legacy specification |
| [chrome-extension/src/view/application/helpers/layout/skills.entropiaflow.layout.json](chrome-extension/src/view/application/helpers/layout/skills.entropiaflow.layout.json) | Built-in skills overlay and legacy specification |
| [chrome-extension/src/view/application/helpers/layout/variables.entropiaflow.layout.json](chrome-extension/src/view/application/helpers/layout/variables.entropiaflow.layout.json) | Searchable stream variables overlay and legacy specification |
| [chrome-extension/src/view/application/helpers/layout/collector-history.entropiaflow.layout.json](chrome-extension/src/view/application/helpers/layout/collector-history.entropiaflow.layout.json) | Built-in inventory history overlay and legacy specification |
| [chrome-extension/src/view/application/helpers/layout/inventory.entropiaflow.layout.json](chrome-extension/src/view/application/helpers/layout/inventory.entropiaflow.layout.json) | Searchable inventory overlay and legacy specification |
| [chrome-extension/src/stream/fixtures/refined-calculator.fixture.json](chrome-extension/src/stream/fixtures/refined-calculator.fixture.json) | Refined calculator definition for tests of its supporting behavior; not shipped |
| [chrome-extension/src/stream/standaloneVariableTypes.ts](chrome-extension/src/stream/standaloneVariableTypes.ts) | Privacy-preserving variable types for the standalone agent |
| [chrome-extension/src/stream/standaloneVariableTypes.test.ts](chrome-extension/src/stream/standaloneVariableTypes.test.ts) | Variable description privacy coverage |
| [chrome-extension/src/stream/layoutOverview.ts](chrome-extension/src/stream/layoutOverview.ts) | Generated, sandboxed layout overview |
| [chrome-extension/src/stream/scroll.test.ts](chrome-extension/src/stream/scroll.test.ts) | Layout scroll preservation regression tests |
| [win-client-app/src/layoutScroll.test.ts](win-client-app/src/layoutScroll.test.ts) | Shared renderer scrolling integration test |
| [chrome-extension/src/stream/overviewVariables.ts](chrome-extension/src/stream/overviewVariables.ts) | Sandboxed overview variable rows and interactive table |
| [chrome-extension/src/stream/layoutJavaScriptUsage.ts](chrome-extension/src/stream/layoutJavaScriptUsage.ts) | Cached layout JavaScript reference analysis |
| [chrome-extension/src/background/client/nativeLayoutEvaluator.ts](chrome-extension/src/background/client/nativeLayoutEvaluator.ts) | Restricted native layout evaluation with interpreter fallback |
| [chrome-extension/src/background/client/nativeLayoutEvaluator.test.ts](chrome-extension/src/background/client/nativeLayoutEvaluator.test.ts) | Native layout eligibility and isolation fallback coverage |
| [chrome-extension/src/stream/overviewVariables.test.ts](chrome-extension/src/stream/overviewVariables.test.ts) | Overview metadata, nested values, filtering, sorting, copy, and safe rendering coverage |
| [win-client-app/types/prism.d.ts](win-client-app/types/prism.d.ts) | Client type declarations for syntax highlighting |
| [chrome-extension/src/stream/template.test.ts](chrome-extension/src/stream/template.test.ts) | Template image address coverage |
| [chrome-extension/src/stream/templateVariables.ts](chrome-extension/src/stream/templateVariables.ts) | Mustache variable parsing independent of HTML sanitization |
| [chrome-extension/src/stream/refinedCalculator.test.ts](chrome-extension/src/stream/refinedCalculator.test.ts) | Refined calculator defaults, validation, and persistence coverage |
| [chrome-extension/src/stream/fixtures/refined-legacy.fixture.json](chrome-extension/src/stream/fixtures/refined-legacy.fixture.json) | Legacy refined calculator definition for compatibility tests |
| [chrome-extension/src/stream/refinedMarkup.test.ts](chrome-extension/src/stream/refinedMarkup.test.ts) | Refined backend markup validation coverage |
| [chrome-extension/src/stream/refinedMarkup.ts](chrome-extension/src/stream/refinedMarkup.ts) | Validation and backend update of refined material markups |
| [chrome-extension/src/stream/refinedCalculator.ts](chrome-extension/src/stream/refinedCalculator.ts) | Legacy refined calculator interaction and calculation compatibility |
| [chrome-extension/src/stream/layoutSearch.ts](chrome-extension/src/stream/layoutSearch.ts) | Local search filtering for overlay layouts |
| [chrome-extension/src/stream/layoutSearch.test.ts](chrome-extension/src/stream/layoutSearch.test.ts) | Search and redraw coverage |
| [chrome-extension/src/stream/defaultLayouts.ts](chrome-extension/src/stream/defaultLayouts.ts) | Shared initial stream layouts and state for both runtimes |
| [chrome-extension/src/stream/standaloneStatus.ts](chrome-extension/src/stream/standaloneStatus.ts) | Standalone account source facts, legacy status and avatar, refresh countdown, and desktop paths |
| [chrome-extension/src/stream/backgroundVariablesBuilder.ts](chrome-extension/src/stream/backgroundVariablesBuilder.ts) | Shared background and extension-connected desktop path variables |
| [chrome-extension/src/stream/backgroundVariablesBuilder.test.ts](chrome-extension/src/stream/backgroundVariablesBuilder.test.ts) | Extension-connected desktop path variable coverage |
| [chrome-extension/src/stream/standaloneStatus.test.ts](chrome-extension/src/stream/standaloneStatus.test.ts) | Standalone status, countdown, session-state, and desktop path coverage |
| [chrome-extension/src/stream/accountRefreshCountdown.ts](chrome-extension/src/stream/accountRefreshCountdown.ts) | Shared formatting of scheduled account refresh countdowns |
| [chrome-extension/src/stream/layoutResize.ts](chrome-extension/src/stream/layoutResize.ts) | Scale and Reflow overlay geometry |
| [chrome-extension/src/stream/layoutResize.test.ts](chrome-extension/src/stream/layoutResize.test.ts) | Scale and Reflow geometry coverage |
| [chrome-extension/src/stream/resetTransaction.ts](chrome-extension/src/stream/resetTransaction.ts) | Recoverable storage transaction for a layout reset |
| [chrome-extension/src/stream/resetTransaction.test.ts](chrome-extension/src/stream/resetTransaction.test.ts) | Reset transaction failure and recovery coverage |
| [chrome-extension/src/stream/resetExtensionDefinitions.ts](chrome-extension/src/stream/resetExtensionDefinitions.ts) | Extension layout reset across stored stream data and page history |
| [chrome-extension/src/stream/resetExtensionDefinitions.test.ts](chrome-extension/src/stream/resetExtensionDefinitions.test.ts) | Extension layout reset and rollback coverage |
| [chrome-extension/src/stream/definitionResetDocument.ts](chrome-extension/src/stream/definitionResetDocument.ts) | Offscreen document entry point for layout storage reset |
| [chrome-extension/src/background/definitionReset.ts](chrome-extension/src/background/definitionReset.ts) | Service-worker coordination of layout reset |
| [chrome-extension/src/view/services/awaitDefinitionReset.ts](chrome-extension/src/view/services/awaitDefinitionReset.ts) | View startup gate for layout reset |
| [chrome-extension/dist/definition-reset.html](chrome-extension/dist/definition-reset.html) | Offscreen layout reset document |
| [chrome-extension/src/stream/historyLayout.test.ts](chrome-extension/src/stream/historyLayout.test.ts) | Inventory history comparison, presentation and state coverage |
| [chrome-extension/src/stream/defaultLayouts.test.ts](chrome-extension/src/stream/defaultLayouts.test.ts) | Shared default layout and independent state coverage |
| [win-client-app/types/vendor.d.ts](win-client-app/types/vendor.d.ts) | Types for shared template and formula validation libraries |
| [win-client-app/src/conversationalHistory.ts](win-client-app/src/conversationalHistory.ts) | Local recognition of direct conversational undo and redo |
| [win-client-app/src/conversationalHistory.test.ts](win-client-app/src/conversationalHistory.test.ts) | Direct history request recognition coverage |
| [win-client-app/src/standaloneDesignAgent.ts](win-client-app/src/standaloneDesignAgent.ts) | Design-system conversation and history coordination |
| [win-client-app/src/standaloneDesignAgent.test.ts](win-client-app/src/standaloneDesignAgent.test.ts) | Design-system conversational undo coverage |
| [win-client-app/src/standaloneDesignGemini.ts](win-client-app/src/standaloneDesignGemini.ts) | Design-system agent model transport |
| [win-client-app/src/standaloneDesignGemini.test.ts](win-client-app/src/standaloneDesignGemini.test.ts) | Design-system model data-sharing boundary coverage |
| [win-client-app/src/designSystems.ts](win-client-app/src/designSystems.ts) | Standalone overlay design-system manager window |
| [win-client-app/resources/designSystems.html](win-client-app/resources/designSystems.html) | Overlay design-system manager window shell |
| [win-client-app/src/overlayValidation.ts](win-client-app/src/overlayValidation.ts) | Structural validation of generated overlay CSS |
| [win-client-app/src/overlayValidation.test.ts](win-client-app/src/overlayValidation.test.ts) | CSS structural validation coverage |
| [win-client-app/src/overlayDesignSystems.ts](win-client-app/src/overlayDesignSystems.ts) | Standalone overlay design-system storage, palettes, and lifecycle |
| [win-client-app/src/overlayDesignSystems.test.ts](win-client-app/src/overlayDesignSystems.test.ts) | Design-system transfer, history, fallback, and protection tests |
| [win-client-app/src/refinedMarkupBridge.ts](win-client-app/src/refinedMarkupBridge.ts) | Acknowledged Windows refined markup requests |
| [win-client-app/src/layoutManager.ts](win-client-app/src/layoutManager.ts) | Standalone layout transfer and trash manager |
| [win-client-app/resources/layoutManager.html](win-client-app/resources/layoutManager.html) | Standalone layout manager window shell |
| [win-client-app/src/clientDesignTheme.ts](win-client-app/src/clientDesignTheme.ts) | Selected design system and palette styling for client layout surfaces |
| [win-client-app/src/clientDesignTheme.test.ts](win-client-app/src/clientDesignTheme.test.ts) | Client theme, built-in layout, and specification styling coverage |
| [win-client-app/src/layoutWindowChrome.ts](win-client-app/src/layoutWindowChrome.ts) | Borderless layout-style window controls and sizing |
| [win-client-app/src/layoutWindowChrome.test.ts](win-client-app/src/layoutWindowChrome.test.ts) | Layout-style window control accessibility coverage |
| [win-client-app/src/layoutEditor.ts](win-client-app/src/layoutEditor.ts) | Legacy standalone overview and conversation windows |
| [win-client-app/src/conversationLayout.ts](win-client-app/src/conversationLayout.ts) | Built-in Customization chat template |
| [win-client-app/src/buildMode.ts](win-client-app/src/buildMode.ts) | Build-time development client flag |
| [win-client-app/src/buildMode.test.ts](win-client-app/src/buildMode.test.ts) | Development and release build flag coverage |
| [win-client-app/src/clientDataPaths.ts](win-client-app/src/clientDataPaths.ts) | Shared mode-specific client data paths |
| [win-client-app/src/clientDataPaths.test.ts](win-client-app/src/clientDataPaths.test.ts) | Shared client data path coverage |
| [win-client-app/src/builtinSourceTargets.json](win-client-app/src/builtinSourceTargets.json) | Build-generated built-in layout source targets |
| [win-client-app/script/generate-builtin-source-targets.js](win-client-app/script/generate-builtin-source-targets.js) | Generate source targets from registered built-in layouts |
| [win-client-app/script/generate-builtin-source-targets.test.js](win-client-app/script/generate-builtin-source-targets.test.js) | Built-in source target discovery coverage |
| [win-client-app/script/promote-layout.js](win-client-app/script/promote-layout.js) | Validated built-in layout source replacement |
| [win-client-app/script/promote-layout.test.js](win-client-app/script/promote-layout.test.js) | Built-in source promotion coverage |
| [win-client-app/src/promoteLayoutSource.ts](win-client-app/src/promoteLayoutSource.ts) | Development-only source promotion interface |
| [win-client-app/src/promoteLayoutSource.test.ts](win-client-app/src/promoteLayoutSource.test.ts) | Source promotion interface and mode gating coverage |
| [win-client-app/src/geminiRecovery.ts](win-client-app/src/geminiRecovery.ts) | Gemini model availability checks after a service error |
| [win-client-app/src/geminiRecovery.test.ts](win-client-app/src/geminiRecovery.test.ts) | Gemini availability check coverage |
| [win-client-app/src/conversationController.ts](win-client-app/src/conversationController.ts) | Overlay conversation and voice integration |
| [win-client-app/src/conversationController.test.ts](win-client-app/src/conversationController.test.ts) | Conversation overlay and voice coverage |
| [win-client-app/src/conversationRender.test.ts](win-client-app/src/conversationRender.test.ts) | Conversation overlay redraw coverage |
| [win-client-app/src/customizationSettings.test.ts](win-client-app/src/customizationSettings.test.ts) | Customization layout settings and presentation coverage |
| [win-client-app/src/receivedDamageCopy.ts](win-client-app/src/receivedDamageCopy.ts) | Targeted Received Damage copy edit |
| [win-client-app/src/receivedDamageCopy.test.ts](win-client-app/src/receivedDamageCopy.test.ts) | Hit-count visibility during interval editing |
| [win-client-app/src/definitionLayout.ts](win-client-app/src/definitionLayout.ts) | Bundled Definition layout JavaScript, HTML, and CSS |
| [win-client-app/src/legacyDefinitionTemplate.json](win-client-app/src/legacyDefinitionTemplate.json) | Identifies unmodified legacy Definition copies for migration |
| [win-client-app/src/definitionLayout.test.ts](win-client-app/src/definitionLayout.test.ts) | Definition layout rendering and independent state coverage |
| [win-client-app/src/layoutManagementActions.ts](win-client-app/src/layoutManagementActions.ts) | Generic confirmed layout and module management actions |
| [win-client-app/src/layoutManagementActions.test.ts](win-client-app/src/layoutManagementActions.test.ts) | Generic layout action tests |
| [win-client-app/src/layoutOverview.test.ts](win-client-app/src/layoutOverview.test.ts) | Generated overview variable and escaping coverage |
| [win-client-app/resources/layoutEditor.html](win-client-app/resources/layoutEditor.html) | Standalone layout editor window shell |
| [win-client-app/resources/css/layoutEditor.css](win-client-app/resources/css/layoutEditor.css) | Standalone layout editor styling |
| [win-client-app/src/binaryUpdate.ts](win-client-app/src/binaryUpdate.ts) | Supervised full-update download, validation, and extraction |
| [win-client-app/src/binaryUpdate.test.ts](win-client-app/src/binaryUpdate.test.ts) | Full-update startup, monitoring, and progress regression coverage |
| [win-client-app/src/resourceUpdater.ts](win-client-app/src/resourceUpdater.ts) | Streamed Windows resource download and protected replacement |
| [win-client-app/src/resourceUpdater.test.ts](win-client-app/src/resourceUpdater.test.ts) | Resource download and replacement failure coverage |
| [win-client-app/src/updateProgressView.ts](win-client-app/src/updateProgressView.ts) | Windows-style update progress presentation |
| [win-client-app/src/updateProgressView.test.ts](win-client-app/src/updateProgressView.test.ts) | Update progress control and accessible status coverage |
| [win-client-app/src/layoutImport.test.ts](win-client-app/src/layoutImport.test.ts) | Layout import replacement and rejection coverage |
| [win-client-app/src/originalSize.ts](win-client-app/src/originalSize.ts) | Original layout size and double-click size toggle |
| [win-client-app/src/originalSize.test.ts](win-client-app/src/originalSize.test.ts) | Original size measurement and toggle coverage |
| [win-client-app/src/windowSizePreference.ts](win-client-app/src/windowSizePreference.ts) | Overlay user-resize preference tracking |
| [win-client-app/src/windowSizePreference.test.ts](win-client-app/src/windowSizePreference.test.ts) | Overlay resize, minimization, and restoration coverage |
| [win-client-app/src/accountRefreshCountdown.ts](win-client-app/src/accountRefreshCountdown.ts) | Deadline-based standalone status presentation for layouts and settings |
| [win-client-app/src/accountRefreshCountdown.test.ts](win-client-app/src/accountRefreshCountdown.test.ts) | Countdown timing and unavailable-state coverage |
| [win-client-app/src/accountControls.ts](win-client-app/src/accountControls.ts) | Account action visibility and sign-in cancellation presentation |
| [win-client-app/src/accountControls.test.ts](win-client-app/src/accountControls.test.ts) | Account action visibility across session states |
| [win-client-app/src/geminiModels.ts](win-client-app/src/geminiModels.ts) | Gemini model discovery and Settings selection state |
| [win-client-app/src/geminiModels.test.ts](win-client-app/src/geminiModels.test.ts) | Model pagination, filtering, selection, and error recovery coverage |
| [win-client-app/src/standaloneLayoutGemini.ts](win-client-app/src/standaloneLayoutGemini.ts) | Standalone layout agent model transport |
| [win-client-app/src/overlayScreenshot.ts](win-client-app/src/overlayScreenshot.ts) | Targeted overlay screenshot and rendered-HTML inspection |
| [win-client-app/src/overlayScreenshot.test.ts](win-client-app/src/overlayScreenshot.test.ts) | Overlay capture, inspection, targeting, and error tests |
| [win-client-app/src/standaloneLayoutPrompt.ts](win-client-app/src/standaloneLayoutPrompt.ts) | Standalone layout editing-model prompt |
| [chrome-extension/src/view/services/streamLayoutPrompt.ts](chrome-extension/src/view/services/streamLayoutPrompt.ts) | Extension layout editing-model prompt |
| [win-client-app/src/standaloneLayoutGemini.test.ts](win-client-app/src/standaloneLayoutGemini.test.ts) | Standalone model prompt and history action coverage |
| [win-client-app/src/standaloneLayoutAgent.ts](win-client-app/src/standaloneLayoutAgent.ts) | Standalone layout conversation and result coordination |
| [win-client-app/src/standaloneLayoutAgent.test.ts](win-client-app/src/standaloneLayoutAgent.test.ts) | Agent result, undo, and interruption coverage |
| [win-client-app/src/standaloneStreamStorage.ts](win-client-app/src/standaloneStreamStorage.ts) | Standalone storage adapter for shared stream state, layout persistence, lifecycle operations, conversation, and undo/redo history |
| [win-client-app/src/resetStandaloneDefinitions.ts](win-client-app/src/resetStandaloneDefinitions.ts) | Startup reset of legacy standalone layout data and favorites |
| [win-client-app/src/resetStandaloneDefinitions.test.ts](win-client-app/src/resetStandaloneDefinitions.test.ts) | Standalone layout reset and rollback coverage |
| [win-client-app/src/standaloneStreamStorage.test.ts](win-client-app/src/standaloneStreamStorage.test.ts) | Default layouts, persistent stream state, layout lifecycle, conversation, and undo/redo coverage |
| [win-client-app/src/liveVoiceSession.test.ts](win-client-app/src/liveVoiceSession.test.ts) | Live speech, editing responses, and interruption coverage |
| [win-client-app/src/liveVoiceSession.ts](win-client-app/src/liveVoiceSession.ts) | Realtime microphone, playback, and live-session lifecycle |
| [win-client-app/src/voiceRecording.ts](win-client-app/src/voiceRecording.ts) | Bounded microphone capture for voice diagnostics |
| [win-client-app/src/voiceRecording.test.ts](win-client-app/src/voiceRecording.test.ts) | Voice diagnostic capture tests |
| [win-client-app/src/liveVoiceBridge.ts](win-client-app/src/liveVoiceBridge.ts) | Local voice-to-editing-agent request bridge |
| [win-client-app/src/liveVoiceControl.test.ts](win-client-app/src/liveVoiceControl.test.ts) | Voice-control errors and retry coverage |
| [win-client-app/src/liveVoiceControl.ts](win-client-app/src/liveVoiceControl.ts) | Voice controls and explicit Google data-sharing status |
| [win-client-app/src/voiceRequestOrder.ts](win-client-app/src/voiceRequestOrder.ts) | Voice edit and cancellation ordering |
| [win-client-app/src/voiceRequestOrder.test.ts](win-client-app/src/voiceRequestOrder.test.ts) | Out-of-order voice cancellation coverage |
| [win-client-app/src/liveVoiceProtocol.ts](win-client-app/src/liveVoiceProtocol.ts) | Gemini Live token, session, and audio wire helpers |
| [win-client-app/src/liveVoiceProtocol.test.ts](win-client-app/src/liveVoiceProtocol.test.ts) | Live voice authentication and protocol coverage |
| [win-client-app/src/windowDataPublisher.ts](win-client-app/src/windowDataPublisher.ts) | Ordered window data publication and continuous stream snapshots |
| [win-client-app/src/directRelayMain.ts](win-client-app/src/directRelayMain.ts) | Main-client direct relay sessions, snapshots, and command deduplication |
| [win-client-app/src/directRelayMain.test.ts](win-client-app/src/directRelayMain.test.ts) | Main-client broadcast, subscription, and command deduplication coverage |
| [win-client-app/src/statePublicationGate.ts](win-client-app/src/statePublicationGate.ts) | Correlated extension state publication and acknowledgement barrier |
| [win-client-app/src/statePublicationGate.test.ts](win-client-app/src/statePublicationGate.test.ts) | State publication and unknown outcome coverage |
| [win-client-app/src/windowDataPublisher.test.ts](win-client-app/src/windowDataPublisher.test.ts) | Publication cadence, startup ordering, and recovery coverage |
| [win-client-app/src/windowWake.ts](win-client-app/src/windowWake.ts) | Relay wake signal for pending Mac window messages |
| [win-client-app/src/windowWake.test.ts](win-client-app/src/windowWake.test.ts) | Window-message wake and connection coverage |
| [win-client-app/src/messages.test.ts](win-client-app/src/messages.test.ts) | Ordered window action queue coverage |
| [win-client-app/src/editorOpen.ts](win-client-app/src/editorOpen.ts) | Confirmed editor opening and management selection |
| [win-client-app/src/editorOpen.test.ts](win-client-app/src/editorOpen.test.ts) | Editor readiness, failure, and stale-selection coverage |
| [win-client-app/src/overviewControl.ts](win-client-app/src/overviewControl.ts) | Overlay overview control availability and opening |
| [win-client-app/src/overviewControl.test.ts](win-client-app/src/overviewControl.test.ts) | Current-layout targeting and failure coverage |
| [win-client-app/src/overviewClone.ts](win-client-app/src/overviewClone.ts) | Read-only overview clone coordination |
| [win-client-app/src/overviewClone.test.ts](win-client-app/src/overviewClone.test.ts) | Clone and overview-opening failure coverage |
| [win-client-app/src/windowLayoutRegistry.ts](win-client-app/src/windowLayoutRegistry.ts) | Active and restored overlay layout registration |
| [win-client-app/src/windowLayoutRegistry.test.ts](win-client-app/src/windowLayoutRegistry.test.ts) | Restored overlay registration and replay coverage |
| [win-client-app/src/streamAvailability.ts](win-client-app/src/streamAvailability.ts) | Stream window loading and connection-state coordination |
| [win-client-app/src/streamAvailability.test.ts](win-client-app/src/streamAvailability.test.ts) | Startup and disconnect availability regression coverage |
| [win-client-app/src/modeRouting.ts](win-client-app/src/modeRouting.ts) | Isolation of extension traffic in standalone mode |
| [win-client-app/src/modeRouting.test.ts](win-client-app/src/modeRouting.test.ts) | Operating-mode relay routing coverage |
| [chrome-extension/src/stream/standaloneStream.ts](chrome-extension/src/stream/standaloneStream.ts) | Shared stream publisher for the standalone client and layout refresh |
| [chrome-extension/src/stream/standaloneStream.test.ts](chrome-extension/src/stream/standaloneStream.test.ts) | Standalone stream output and favorite-action integration coverage |
| [chrome-extension/src/stream/layoutClick.ts](chrome-extension/src/stream/layoutClick.ts) | Delegated overlay layout action handling |
| [chrome-extension/src/stream/layoutClick.test.ts](chrome-extension/src/stream/layoutClick.test.ts) | Nested and repeated-render layout action coverage |
| [chrome-extension/src/stream/domParser.ts](chrome-extension/src/stream/domParser.ts) | Overlay HTML and SVG conversion, including keyboard focus attributes |
| [chrome-extension/src/stream/ReactToSnabb.test.ts](chrome-extension/src/stream/ReactToSnabb.test.ts) | Overlay conversion of multi-root layouts and accessible attributes to Snabbdom nodes |
| [win-client-app/src/menuSelector.test.ts](win-client-app/src/menuSelector.test.ts) | Layout menu selectors and standalone action visibility tests |
| [win-client-app/src/menuLayout.ts](win-client-app/src/menuLayout.ts) | Standalone layout chooser and design-system and module management layouts |
| [chrome-extension/webpack.standalone.js](chrome-extension/webpack.standalone.js) | Standalone stream publisher bundle configuration |
| [win-client-app/src/buildConfig.test.ts](win-client-app/src/buildConfig.test.ts) | Cross-directory Windows TypeScript build configuration coverage |
| [win-client-app/src/updaterResources.test.ts](win-client-app/src/updaterResources.test.ts) | Resource-update failure recovery coverage |
| [win-client-app/src/standaloneStreamRuntime.ts](win-client-app/src/standaloneStreamRuntime.ts) | Standalone stream lifecycle, layout management, and overlay command routing |
| [win-client-app/src/standaloneStreamRuntime.test.ts](win-client-app/src/standaloneStreamRuntime.test.ts) | Stream publisher lifecycle, layout management, and local command routing tests |
| [win-client-app/relay/logtarget.go](win-client-app/relay/logtarget.go) | Game-log destination selection by client mode |
| [win-client-app/relay/relay_concurrency_test.go](win-client-app/relay/relay_concurrency_test.go) | Concurrent relay writes and game-log watcher recovery coverage |
| [win-client-app/relay/direct_relay.go](win-client-app/relay/direct_relay.go) | Authenticated local overlay relay routing |
| [win-client-app/relay/direct_relay_test.go](win-client-app/relay/direct_relay_test.go) | Authenticated overlay relay and bootstrap coverage |
| [win-client-app/relay/direct_secret_unix.go](win-client-app/relay/direct_secret_unix.go) | Unix-protected relay session bootstrap |
| [win-client-app/relay/direct_secret_windows.go](win-client-app/relay/direct_secret_windows.go) | Windows-protected relay session bootstrap |
| [win-client-app/relay/logtarget_test.go](win-client-app/relay/logtarget_test.go) | Game-log mode routing coverage |
| [win-client-app/relay/accountjar.go](win-client-app/relay/accountjar.go) | Account cookie tracking for protected session persistence |
| [win-client-app/relay/accountstore.go](win-client-app/relay/accountstore.go) | Verified account-session storage and restoration |
| [win-client-app/relay/accountstore_darwin.go](win-client-app/relay/accountstore_darwin.go) | macOS Keychain-protected session storage |
| [win-client-app/relay/accountstore_darwin_test.go](win-client-app/relay/accountstore_darwin_test.go) | macOS Keychain-protected session integration test |
| [win-client-app/relay/accountstore_crypto.go](win-client-app/relay/accountstore_crypto.go) | Authenticated encryption for saved account sessions |
| [win-client-app/relay/accountstore_windows.go](win-client-app/relay/accountstore_windows.go) | Windows user-protected session storage |
| [win-client-app/relay/accountstore_windows_test.go](win-client-app/relay/accountstore_windows_test.go) | Windows user-protected session integration test |
| [win-client-app/relay/accountstore_other.go](win-client-app/relay/accountstore_other.go) | Unsupported-platform session storage handling |
| [win-client-app/relay/accountstore_test.go](win-client-app/relay/accountstore_test.go) | Session restoration, failure, and sign-out tests |
| [win-client-app/relay/accountsession.go](win-client-app/relay/accountsession.go) | Authenticated account request and verified session boundary |
| [win-client-app/relay/accountsession_test.go](win-client-app/relay/accountsession_test.go) | Account request restriction and sign-out coverage |
| [win-client-app/relay/accountworker.go](win-client-app/relay/accountworker.go) | Private process-pipe protocol for standalone account requests |
| [win-client-app/relay/accountparent_windows.go](win-client-app/relay/accountparent_windows.go) | Account worker parent-process lifetime monitoring on Windows |
| [win-client-app/relay/accountparent_nonwindows.go](win-client-app/relay/accountparent_nonwindows.go) | Non-Windows account worker parent-monitor stub |
| [win-client-app/relay/accountworker_test.go](win-client-app/relay/accountworker_test.go) | Account worker protocol and secret-isolation coverage |
| [win-client-app/relay/accountlogin.go](win-client-app/relay/accountlogin.go) | Private native sign-in host and session verification handoff |
| [win-client-app/relay/accountlogin_test.go](win-client-app/relay/accountlogin_test.go) | Native login pipe and verification-retry coverage |
| [win-client-app/src/standaloneAccountWorker.ts](win-client-app/src/standaloneAccountWorker.ts) | Private child-process transport for standalone account operations |
| [win-client-app/src/standaloneAccountWorker.test.ts](win-client-app/src/standaloneAccountWorker.test.ts) | Account worker transport, operation restrictions, and cancellation tests |
| [win-client-app/src/standaloneAccountController.ts](win-client-app/src/standaloneAccountController.ts) | Standalone sign-in, monitoring, and account lifecycle coordination |
| [win-client-app/src/standaloneAccountController.test.ts](win-client-app/src/standaloneAccountController.test.ts) | Account activation and cancellation lifecycle coverage |
| [win-client-app/login/AccountLogin.cs](win-client-app/login/AccountLogin.cs) | Isolated WebView2 account sign-in window |
| [win-client-app/script/build-login.js](win-client-app/script/build-login.js) | Verified WebView2 SDK download and Windows login host build |
| [win-client-app/script/build-stream.js](win-client-app/script/build-stream.js) | Isolated Windows stream bundle build for shared workspaces |
| [spec/extension-design-system.md](spec/extension-design-system.md) | Design system index for the roles UI: rules + links to the HTML reference pages |
| [spec/design-system/colors.html](spec/design-system/colors.html) | Color palette swatches grouped by purpose (status, surface, borders, text) |
| [spec/design-system/typography.html](spec/design-system/typography.html) | Type scale with live samples and specs |
| [spec/design-system/spacing.html](spec/design-system/spacing.html) | Spacing scale, border radii, shadows, and layout metrics |
| [spec/design-system/components.html](spec/design-system/components.html) | Live component gallery: pills, cards, stats, tables, MU editor, trader panel, storage tree |
| [spec/design-system/icons.html](spec/design-system/icons.html) | Unicode glyph set used across the roles UI |

## Chrome Extension Source References

| File | Description |
|------|-------------|
| [chrome-extension/src/view/services/api/sheets/sheetsBudget.crafter.test.ts](chrome-extension/src/view/services/api/sheets/sheetsBudget.crafter.test.ts) | Duplicate export protection and budget output/material column tests |
| [chrome-extension/src/view/application/atoms/crafterDetail.test.ts](chrome-extension/src/view/application/atoms/crafterDetail.test.ts) | Session refresh/retry, editing persistence, and real budget mapping coverage |
| [chrome-extension/src/view/application/helpers/crafterDetail.test.ts](chrome-extension/src/view/application/helpers/crafterDetail.test.ts) | Recipe economics, limited uses, planets, transfers, residue, and validation tests |
| [chrome-extension/src/view/components/dashboard/CrafterBlueprintDetails.tsx](chrome-extension/src/view/components/dashboard/CrafterBlueprintDetails.tsx) | Complete blueprint detail UI: planning, editing, materials, chains, sessions, and budgets |
| [chrome-extension/src/view/application/atoms/crafterDetail.ts](chrome-extension/src/view/application/atoms/crafterDetail.ts) | Validated recipe/metadata edits, inventory sessions, and Sheets budget actions |
| [chrome-extension/src/view/application/helpers/crafterDetail.ts](chrome-extension/src/view/application/helpers/crafterDetail.ts) | Recipe costs, markup units, planet inventory, residue, and session math |
| [chrome-extension/src/view/components/dashboard/CrafterDashboard.tsx](chrome-extension/src/view/components/dashboard/CrafterDashboard.tsx) | Crafter role blueprint search and recipe details, editing, sessions, and budgets |
| [chrome-extension/src/view/components/dashboard/CrafterDashboard.scss](chrome-extension/src/view/components/dashboard/CrafterDashboard.scss) | Crafter dashboard controls, recipe table, and focus styles |
| [chrome-extension/src/view/components/dashboard/CrafterDashboard.test.tsx](chrome-extension/src/view/components/dashboard/CrafterDashboard.test.tsx) | Crafter search, favorites, details, and retry integration coverage |
| [chrome-extension/src/view/application/helpers/crafter.ts](chrome-extension/src/view/application/helpers/crafter.ts) | Blueprint merging, inventory ownership, token search, and sorting |
| [chrome-extension/src/view/application/helpers/crafter.test.ts](chrome-extension/src/view/application/helpers/crafter.test.ts) | Search scopes, quantity aggregation, limited variants, and unknown ownership coverage |
| [chrome-extension/src/view/application/atoms/crafter.ts](chrome-extension/src/view/application/atoms/crafter.ts) | Crafter preferences, catalog messaging state, and result derivation |
| [chrome-extension/src/view/application/atoms/crafter.test.ts](chrome-extension/src/view/application/atoms/crafter.test.ts) | Catalog cache/retry, shared favorites, and recipe refresh regression coverage |
| [chrome-extension/src/view/services/api/messages.crafter.test.ts](chrome-extension/src/view/services/api/messages.crafter.test.ts) | Catalog request delivery retry coverage during startup |
| [chrome-extension/src/web/nexus.background.test.ts](chrome-extension/src/web/nexus.background.test.ts) | Catalog API extraction and legacy HTML scraper regression coverage |
| [chrome-extension/src/web/nexus.test.ts](chrome-extension/src/web/nexus.test.ts) | Nexus material type lookup regression coverage |
| [chrome-extension/src/background/view/viewTab.crafter.test.ts](chrome-extension/src/background/view/viewTab.crafter.test.ts) | On-demand background catalog success and extraction failure coverage |
| [chrome-extension/src/view/components/DashboardRouter.tsx](chrome-extension/src/view/components/DashboardRouter.tsx) | Role-to-dashboard routing for simplified modes |
| [chrome-extension/src/view/components/dashboard/FishingDashboard.tsx](chrome-extension/src/view/components/dashboard/FishingDashboard.tsx) | Fishing role dashboard with loot/decay/excluded sections |
| [chrome-extension/src/view/application/helpers/fishing.ts](chrome-extension/src/view/application/helpers/fishing.ts) | Fishing stats aggregation and formatting helpers |
| [chrome-extension/src/view/application/helpers/fishing.test.ts](chrome-extension/src/view/application/helpers/fishing.test.ts) | Fishing helper coverage for stats and formatting |
| [chrome-extension/src/view/application/atoms/activity.virtualSessions.test.ts](chrome-extension/src/view/application/atoms/activity.virtualSessions.test.ts) | Activity session grouping coverage for pre-session/session boundaries |
| [chrome-extension/src/view/components/activity/activityUtils.test.ts](chrome-extension/src/view/components/activity/activityUtils.test.ts) | Activity helper coverage for session bucketing and item/action ranges |
| [chrome-extension/src/view/components/activity/activityPerf.test.tsx](chrome-extension/src/view/components/activity/activityPerf.test.tsx) | Activity render profiling harness for large synthetic datasets |
| [chrome-extension/src/view/components/activity/activityPerf.noTable.test.tsx](chrome-extension/src/view/components/activity/activityPerf.noTable.test.tsx) | Activity profiling harness isolating preprocessing without table rendering |
| [chrome-extension/src/view/components/activity/activityVirtualization.test.tsx](chrome-extension/src/view/components/activity/activityVirtualization.test.tsx) | Activity table virtualization coverage for collapsed and expanded states |
| [chrome-extension/src/view/application/state/role.test.ts](chrome-extension/src/view/application/state/role.test.ts) | Role model coverage including Fishing |
| [chrome-extension/src/view/components/Content.test.tsx](chrome-extension/src/view/components/Content.test.tsx) | Dashboard routing coverage for simplified roles |
| [chrome-extension/src/stream/miningLayout.test.ts](chrome-extension/src/stream/miningLayout.test.ts) | Mining session presentation and valuation coverage |
| [chrome-extension/src/view/application/helpers/layout/angler.entropiaflow.layout.json](chrome-extension/src/view/application/helpers/layout/angler.entropiaflow.layout.json) | Built-in Fishing catch history layout |
| [chrome-extension/src/view/application/helpers/layout/fish-catalog.entropiaflow.layout.json](chrome-extension/src/view/application/helpers/layout/fish-catalog.entropiaflow.layout.json) | Built-in Fish Catalog layout |
| [chrome-extension/src/view/application/helpers/layout/clock.entropiaflow.layout.json](chrome-extension/src/view/application/helpers/layout/clock.entropiaflow.layout.json) | Built-in Clock layout |
| [win-client-app/src/anglerView.ts](win-client-app/src/anglerView.ts) | Fishing history, place naming, and deletion controls |
| [win-client-app/src/anglerView.test.ts](win-client-app/src/anglerView.test.ts) | Fishing catch history and deletion presentation coverage |
| [chrome-extension/src/view/application/helpers/layout/mining.entropiaflow.layout.json](chrome-extension/src/view/application/helpers/layout/mining.entropiaflow.layout.json) | Built-in Mining session layout |
| [chrome-extension/src/view/application/helpers/layout/crafter-blueprints.entropiaflow.layout.json](chrome-extension/src/view/application/helpers/layout/crafter-blueprints.entropiaflow.layout.json) | Built-in Blueprint and recipe layout |
| [chrome-extension/src/stream/crafterStorage.ts](chrome-extension/src/stream/crafterStorage.ts) | Shared Crafter layout data, recipe loading, and mutations |
| [chrome-extension/src/stream/crafterRecipeQueue.ts](chrome-extension/src/stream/crafterRecipeQueue.ts) | Overlay recipe queue interest, status, and retry controls |
| [chrome-extension/src/stream/crafterRecipeQueue.test.ts](chrome-extension/src/stream/crafterRecipeQueue.test.ts) | Recipe queue overlay state and lifecycle tests |
| [win-client-app/src/crafterQueueRender.test.ts](win-client-app/src/crafterQueueRender.test.ts) | Native Crafter queue rendering and navigation tests |
| [chrome-extension/src/background/client/streamDataBuilder.ts](chrome-extension/src/background/client/streamDataBuilder.ts) | Shared stream computation, standalone management sources and design styles, and layout result validation |
| [chrome-extension/src/stream/compactCopy.ts](chrome-extension/src/stream/compactCopy.ts) | Compact transport and lossless restoration of large Definition copy values |
| [chrome-extension/src/stream/compactCopy.test.ts](chrome-extension/src/stream/compactCopy.test.ts) | Large Definition copy value round-trip coverage |
| [chrome-extension/src/background/client/streamDataBuilder.test.ts](chrome-extension/src/background/client/streamDataBuilder.test.ts) | Stream builder refresh, formula validation, background, shared-module, and hunting unavailable-state coverage |
| [chrome-extension/src/stream/defaultInventoryFormula.ts](chrome-extension/src/stream/defaultInventoryFormula.ts) | Editable default inventory comparison formula source |
| [chrome-extension/src/stream/defaultFormulaModules.ts](chrome-extension/src/stream/defaultFormulaModules.ts) | Default shared inventory, Trader, account-status, current-inventory, inventory-settings and game-log-event formulas and initialization |
| [chrome-extension/src/stream/defaultFormulaModules.test.ts](chrome-extension/src/stream/defaultFormulaModules.test.ts) | Default module migration and edit preservation coverage |
| [chrome-extension/src/background/client/gameLogJournal.ts](chrome-extension/src/background/client/gameLogJournal.ts) | Durable checkpoint and immutable event-page journal for game-log source data |
| [chrome-extension/src/background/client/gameLogJournal.test.ts](chrome-extension/src/background/client/gameLogJournal.test.ts) | Game-log journal restart, reset and failed-write coverage |
| [chrome-extension/src/stream/defaultGameLogStatsModule.ts](chrome-extension/src/stream/defaultGameLogStatsModule.ts) | Editable game-log statistics formula and verified native equivalent |
| [chrome-extension/src/stream/defaultGameLogStatsModule.test.ts](chrome-extension/src/stream/defaultGameLogStatsModule.test.ts) | Game-log statistics replay, restart and native-equivalence coverage |
| [chrome-extension/src/stream/defaultGameLogSummaryModule.ts](chrome-extension/src/stream/defaultGameLogSummaryModule.ts) | Editable game-log summary formula and native equivalent |
| [chrome-extension/src/stream/defaultGameLogSummaryModule.test.ts](chrome-extension/src/stream/defaultGameLogSummaryModule.test.ts) | Game-log summary replay compatibility tests |
| [chrome-extension/src/view/components/dashboard/HunterDashboard.test.tsx](chrome-extension/src/view/components/dashboard/HunterDashboard.test.tsx) | Hunter module errors and auction display coverage |
| [chrome-extension/src/view/application/helpers/hunterStreamData.ts](chrome-extension/src/view/application/helpers/hunterStreamData.ts) | Hunter shared-module output validation |
| [chrome-extension/src/view/application/helpers/hunterStreamData.test.ts](chrome-extension/src/view/application/helpers/hunterStreamData.test.ts) | Hunter unavailable and malformed output coverage |
| [chrome-extension/src/background/client/formulaJavaScript.ts](chrome-extension/src/background/client/formulaJavaScript.ts) | Shared JavaScript evaluation for layout and module formulas |
| [chrome-extension/src/background/client/sharedFormulaModules.ts](chrome-extension/src/background/client/sharedFormulaModules.ts) | Shared formula dependency evaluation and error isolation |
| [chrome-extension/src/background/client/sharedFormulaModules.test.ts](chrome-extension/src/background/client/sharedFormulaModules.test.ts) | Shared formula dependency and error coverage |
| [chrome-extension/src/view/components/stream/StreamVariablesSection.tsx](chrome-extension/src/view/components/stream/StreamVariablesSection.tsx) | Shared Variables table for layout and module editors |
| [chrome-extension/src/view/components/stream/StreamEditor.tsx](chrome-extension/src/view/components/stream/StreamEditor.tsx) | Extension layout editor and sandboxed generated overview |
| [chrome-extension/src/view/components/stream/SharedModulesEditor.test.tsx](chrome-extension/src/view/components/stream/SharedModulesEditor.test.tsx) | Shared module screens and safe generated layout overview coverage |
| [chrome-extension/src/view/components/stream/SharedModulesEditor.tsx](chrome-extension/src/view/components/stream/SharedModulesEditor.tsx) | Shared formula module list and editor |
| [chrome-extension/src/view/services/api/messages.test.ts](chrome-extension/src/view/services/api/messages.test.ts) | Confirmed stream action message coverage |
| [chrome-extension/src/view/application/atoms/streamActions.ts](chrome-extension/src/view/application/atoms/streamActions.ts) | Stream domain actions for inclusion, markup, reset, and undo |
| [chrome-extension/src/view/application/atoms/streamActions.test.ts](chrome-extension/src/view/application/atoms/streamActions.test.ts) | Stream action success and persistence failure coverage |
| [chrome-extension/src/chrome/chromeStorageArea.test.ts](chrome-extension/src/chrome/chromeStorageArea.test.ts) | Chrome storage completion and failure coverage |
| [chrome-extension/src/background/inventory/lastDeltaVariablesBuilder.test.ts](chrome-extension/src/background/inventory/lastDeltaVariablesBuilder.test.ts) | Inventory-change notification and primitive source coverage |
| [chrome-extension/src/background/inventory/inventoryVariablesBuilder.test.ts](chrome-extension/src/background/inventory/inventoryVariablesBuilder.test.ts) | Raw inventory history stream variable coverage |
| [chrome-extension/src/view/components/stream/streamAgentStorage.ts](chrome-extension/src/view/components/stream/streamAgentStorage.ts) | LocalStorage trimming and quota-safe persistence for stream agent chat |
| [chrome-extension/src/view/components/stream/streamAgentStorage.test.ts](chrome-extension/src/view/components/stream/streamAgentStorage.test.ts) | Regression coverage for stream agent storage quota handling |
| [chrome-extension/src/view/application/atoms/app.test.ts](chrome-extension/src/view/application/atoms/app.test.ts) | Trade notification click handler coverage for role switching and navigation |
| [chrome-extension/src/view/application/atoms/gameLog.test.ts](chrome-extension/src/view/application/atoms/gameLog.test.ts) | Trade notification deduplication coverage for duplicate trade messages |
| [chrome-extension/src/view/components/common/jotai/JotaiSortableTable.tsx](chrome-extension/src/view/components/common/jotai/JotaiSortableTable.tsx) | Virtualized sortable table with focus-safe live row updates |
| [chrome-extension/src/view/components/inventory/InventoryByStoreList.test.tsx](chrome-extension/src/view/components/inventory/InventoryByStoreList.test.tsx) | Table integration and input-focus regression coverage |

## Windows Client

Mining session tracking: [delivery](win-client-app/src/miningObservationDelivery.ts), [delivery tests](win-client-app/src/miningObservationDelivery.test.ts), [observer](win-client-app/src/miningSessionObserver.ts), [observer tests](win-client-app/src/miningSessionObserver.test.ts), [implementation](chrome-extension/src/stream/miningSession.ts) and [tests](chrome-extension/src/stream/miningSession.test.ts).

| File | Description |
|------|-------------|
| [win-client-app/README.md](win-client-app/README.md) | Windows client setup, VM configuration, and usage |
| [win-client-app/CLAUDE.md](win-client-app/CLAUDE.md) | Agent guidelines: version management for the Windows client |
| [win-client-app/CHANGESLOG.md](win-client-app/CHANGESLOG.md) | Changelog following Keep a Changelog format |
| [win-client-app/src/relayRecovery.ts](win-client-app/src/relayRecovery.ts) | Three-failure relay recovery policy |
| [win-client-app/src/relayRecovery.test.ts](win-client-app/src/relayRecovery.test.ts) | Relay restart threshold and connection reset regression coverage |
| [win-client-app/src/clientSettings.ts](win-client-app/src/clientSettings.ts) | Shared client-settings helpers for auto-update, DevTools, and manifest URL persistence |
| [win-client-app/src/clientSettings.test.ts](win-client-app/src/clientSettings.test.ts) | Bun coverage for client-settings defaults, persistence, and inspector wiring |
| [win-client-app/src/position.test.ts](win-client-app/src/position.test.ts) | Bun regression coverage for repositioning overlays after screen-bound changes |
| [win-client-app/src/updateDialogLock.ts](win-client-app/src/updateDialogLock.ts) | Shared storage-backed lock for update prompts across windows |
| [win-client-app/src/updaterLock.test.ts](win-client-app/src/updaterLock.test.ts) | Bun regression coverage for the shared update dialog lock |
| [win-client-app/src/windowHoverControls.ts](win-client-app/src/windowHoverControls.ts) | Hover-state wiring for stream window controls |
| [win-client-app/src/windowHoverControls.test.ts](win-client-app/src/windowHoverControls.test.ts) | Bun coverage for window hover behavior and close-button visibility |
| [win-client-app/src/windowBackgroundControls.ts](win-client-app/src/windowBackgroundControls.ts) | Click wiring for the Windows stream window background cycling control |
| [win-client-app/src/windowBackgroundControls.test.ts](win-client-app/src/windowBackgroundControls.test.ts) | Bun coverage for background button click handling |
| [win-client-app/src/windowBackgroundState.ts](win-client-app/src/windowBackgroundState.ts) | Background cycle order helper for Windows stream windows |
| [win-client-app/src/windowBackgroundState.test.ts](win-client-app/src/windowBackgroundState.test.ts) | Bun coverage for the Windows background cycle order |
| [chrome-extension/src/view/application/atoms/stream.test.ts](chrome-extension/src/view/application/atoms/stream.test.ts) | Startup merge coverage for preserving stream background selections |
| [win-client-app/resources/img/appIcon.svg](win-client-app/resources/img/appIcon.svg) | Vector source for the desktop application icon |
| [win-client-app/resources/img/appIcon.png](win-client-app/resources/img/appIcon.png) | Raster application icon used by desktop windows |
| [win-client-app/resources/img/macTrayIcon.png](win-client-app/resources/img/macTrayIcon.png) | Menu-bar-sized macOS status icon |
| [win-client-app/resources/img/flow128.svg](win-client-app/resources/img/flow128.svg) | Vector source for the desktop Flow logo and minimize control |
| [win-client-app/resources/img/up.svg](win-client-app/resources/img/up.svg) | Vector icon for the desktop layout menu control |
| [win-client-app/resources/img/right.svg](win-client-app/resources/img/right.svg) | Vector icon for the desktop next layout control |
| [win-client-app/resources/img/background.svg](win-client-app/resources/img/background.svg) | Icon asset for the Windows stream background cycling button |
| [win-client-app/resources/img/agent.svg](win-client-app/resources/img/agent.svg) | Android-head icon for the overlay overview control |

## Client Connection Feedback

| File | Description |
|------|-------------|
| [chrome-extension/src/view/components/client/ClientConnectionRetry.tsx](chrome-extension/src/view/components/client/ClientConnectionRetry.tsx) | Dashboard client retry control and live connection feedback |
| [chrome-extension/src/view/components/client/ClientConnectionRetry.test.tsx](chrome-extension/src/view/components/client/ClientConnectionRetry.test.tsx) | Retry delivery feedback regression coverage |

| [chrome-extension/src/background/client/webSocketClient.test.ts](chrome-extension/src/background/client/webSocketClient.test.ts) | Regression coverage for pasted client URLs with whitespace |
| [chrome-extension/src/stream/backgroundKind.ts](chrome-extension/src/stream/backgroundKind.ts) | Shared light/dark background classification for rendering and automatic palettes |

| [win-client-app/src/layoutDiffLayout.ts](win-client-app/src/layoutDiffLayout.ts) | Normal layout version comparison template |
| [chrome-extension/src/stream/layoutVersionDiff.ts](chrome-extension/src/stream/layoutVersionDiff.ts) | Read-only layout version comparison data |
| [chrome-extension/src/stream/layoutVersionDiff.test.ts](chrome-extension/src/stream/layoutVersionDiff.test.ts) | Layout version comparison tests |

# CLAUDE.md

## Build & Development Commands

All commands run from `chrome-extension/` directory; the scripts are in `package.json`.

### Visual Testing

When making UI changes, use Puppeteer to verify the result visually. Save generated scripts and screenshots to `/tmp/` (never in the repo). Keep the screenshots around so you can show them to the user if asked.

- Launch Chrome with `--load-extension=dist` (requires `headless: false` since extensions need headed mode)
- The extension starts in Advanced mode — click `.role-label-advanced` to exit, then click the target role
- Since the extension has no inventory data by default, inject mock HTML outside React's control (append after `.dashboard-page`) to preview component layouts with realistic data
- Take full-page screenshots with `page.screenshot({ path: '/tmp/screenshot-name.png', fullPage: true })`

## Documentation

All project documentation is indexed in [DOCS.md](../DOCS.md). When adding new features or fixing bugs, create or update the related documentation files to keep them accurate. See [FEATURES.md](FEATURES.md) for a comprehensive list of all pages, navigation system, background services, content script, and stream overlay features.

## Architecture

**Design principle**: All calculations and business logic must live in pure helper functions (`helpers/trader.ts`, etc.), never inline in React components. Components call helpers and render results. When adding or changing logic, design it as testable pure functions first, then write unit tests for them.

### Helpers & Testing

Business logic lives in `src/view/application/helpers/` as pure functions. Tests are **co-located** (e.g., `trader.ts` → `trader.test.ts`, `inventory.ts` → `inventory.test.ts`). When adding new helper functions, add tests in the same directory.

## Publication

Version must be updated in three places: `package.json`, `dist/manifest.json`, and `src/view/components/about/AboutPage.tsx`.

## Worktree Testing

When developing in a git worktree, Chrome won't load two extensions with the same manifest name side by side. Apply these three changes to the worktree copy so it can run in parallel with the main extension:

**`dist/manifest.json`** — rename the extension:
```diff
-    "name": "Entropia Flow",
-    "description": "This extension help you see your returns in Entropia Universe",
+    "name": "Entropia Flow (Dev)",
+    "description": "This extension help you see your returns in Entropia Universe (Dev)",
```

**`dist/view.html`** — update the page title so you can tell the tabs apart:
```diff
-    <title>Entropia Flow</title>
+    <title>Entropia Flow (Dev)</title>
```

**`src/content/content-entropia-flow.ts`** — disable leader election so the worktree instance doesn't compete with the main extension's content script:
```diff
-const bridge = new LeaderBridge(true)
+const bridge = new LeaderBridge(false)
```

These changes are local-only and must **not** be committed.

# Client Release Specification
**Status:** Public Windows downloads and updates are final; the macOS release awaits review. | **Version:** 2.0.0 | **Last modified:** 2026-12-28

## Manifests

| File in `win-client-app` | Used by | Addresses | Written by |
| --- | --- | --- | --- |
| `update-manifest.json` | Local update testing | Local update server | Windows build |
| `release-manifest.json` | Released clients, read from `main` | GitHub release files | Release manifest command |

- Release clients use `release-manifest.json` on `main` by default. A saved manifest address still takes precedence.
- Development clients keep using the local update server.
- Settings shows the address in use. Only a different, non-empty address is saved; clearing it restores the default.
- The build sets release or development mode.
- Builds and local update testing never change `release-manifest.json`.

## Update checks

With auto-update on, the client checks 5 seconds after startup, then:

| Client | Interval |
| --- | --- |
| Release | 15 minutes |
| Development | 30 seconds |

- Ask before installing any update. After a refusal, wait 1, 3, then 7 days before asking about that version again.
- Show a popup when installing fails.

## GitHub release

| Item | Value |
| --- | --- |
| Version | `X.Y.Z`, without a `-dev` suffix |
| Tag | `client-X.Y.Z`, on the released commit |
| Files | `EntropiaFlowClient_vX.Y.Z-x64.zip`, `EntropiaFlowClient_vX.Y.Z-arm64.zip`, `resources_vX.Y.Z.neu`, all from the same successful build |
| Latest mark | Stays on the extension release |
| Notes | Changes, which ZIP to choose, and how to pass the Windows SmartScreen warning for the unsigned app |

Published release files are never replaced. A fix gets a new version.

## Release manifest command

`npm run release-manifest`, run in `win-client-app`:

- Takes the client version and binary version from the source, and rejects a `-dev` version.
- Checks that all three files of the published release download without signing in and are identical to the local build.
- Writes `release-manifest.json` with the version, binary version, resource address, x64 and ARM64 addresses, and x64 as the compatibility address.
- Leaves the file unchanged if any check fails.
- Does not create releases, commit, or push.

## macOS release

| Item | Value |
| --- | --- |
| Supported Macs | Apple silicon with macOS 15 or later |
| File | `EntropiaFlowClient_vX.Y.Z-mac-arm64.zip`, holding `Entropia Flow.app` |
| Version | Same `X.Y.Z` and release tag as Windows |
| Build | A local command on a Mac, from the tagged commit |
| Signing | Ad hoc, without notarization |
| Updates | Manual download; the client does not install updates |

- The app runs on a Mac without the source code, Node.js, Homebrew or Python. It contains the relay, login host, OCR engines and their models.
- The app is a release client with its own bundle identifier, separate from the development app. It stores data and diagnostics in `Documents/Entropia Flow`, as defined in the [common client specification](client-common.md). Nothing is written inside the app bundle.
- **Version** shows the release version.
- Release notes explain how to open the app: after the first blocked launch, choose **Open Anyway** in System Settings > Privacy & Security.
- The release manifest command also checks that the published Mac file matches the local build. The manifest holds no Mac address.

## Release order

1. Build the Windows and macOS release versions from the same commit.
2. Create the GitHub release as a draft, check it, and publish it.
3. Run the release manifest command.
4. Merge the manifest into `main`.

## Acceptance and validation

- Tests cover release mode in a packaged client, the update prompt, a `-dev` version, a missing or different release file, and a successful write. Failures keep the previous manifest.
- A Windows build leaves `release-manifest.json` unchanged.
- On x64 and ARM64 Windows, download a release without a GitHub account and run it.
- Update an installed release to a newer one, both resources only and full package.

- On an Apple silicon Mac without development tools, download the release, open it, sign in, read a game log, and run each OCR feature.

## Related specs

- [Windows build server](windows-build-server.md)
- [Standalone Windows client](standalone-client.md)
- [macOS client](macos-development-client.md)

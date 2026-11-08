import { StreamBuilderState, StreamVariablesBuilder } from "../background/client/streamVariablesBuilder"
import { BackgroundType, getBackgroundSpec } from "./background"
import { StreamStateVariable } from "./data"

class BackgroundVariablesBuilder implements StreamVariablesBuilder {
    public onChanged?: () => Promise<void>
    private desktopPaths: { storage: string, diagnostics: string } | null = null
    private includeDesktopPaths: boolean
    public setDesktopPaths(value: unknown): void {
        const paths = value as { storage?: unknown, diagnostics?: unknown } | null
        this.desktopPaths = paths && typeof paths.storage === 'string' && typeof paths.diagnostics === 'string' && paths.storage.length < 4096 && paths.diagnostics.length < 4096 ? { storage: paths.storage, diagnostics: paths.diagnostics } : null
        this.includeDesktopPaths = true
        void this.onChanged?.()
    }

    public constructor(private getLogoUrl: (darkBackground: boolean) => string, includeDesktopPaths = false) { this.includeDesktopPaths = includeDesktopPaths }

    public getName(): string {
        return 'background'
    }

    public async getVariables(state: StreamBuilderState): Promise<StreamStateVariable[]> {
        let t: BackgroundType | undefined = undefined
        if (state.layouts && state.showingLayoutId) {
            t = state.layouts[state.showingLayoutId]?.backgroundType
        }
        return [
            ...(this.includeDesktopPaths ? [{ name: 'desktopPaths', value: this.desktopPaths, description: 'Desktop storage and diagnostics directories, or null when unavailable' }] : []),
            { name: 'backDark', value: t ? getBackgroundSpec(t)?.dark ?? false : false, description: 'background is dark' },
            { name: 'logoUrl', value: '=IF(backDark, img.logoWhite, img.logoBlack)', description: 'logo url' },
            { name: 'logoWhite', value: this.getLogoUrl(true), isImage: true },
            { name: 'logoBlack', value: this.getLogoUrl(false), isImage: true }
        ]
    }
}

export { BackgroundVariablesBuilder }

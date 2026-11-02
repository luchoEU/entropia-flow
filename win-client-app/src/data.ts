interface ScreenData { }

interface SettingsData {
    streamError?: string;
    streamStage?: string;
    ws?: { port: number, uri: string, clientStatus: string, extensionStatus: string },
    log?: { path: string, status: string }
    account?: {
        status: string;
        avatar?: string;
        message?: string;
        lastUpdated?: number;
        nextRefreshAt?: number;
        monitoring: boolean;
        intervalSeconds: number;
    };
}

interface StreamData { }

export {
    ScreenData,
    SettingsData,
    StreamData
}

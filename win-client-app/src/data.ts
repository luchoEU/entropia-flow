interface ScreenData { }

interface SettingsData {
    ws?: { port: number, uri: string, clientStatus: string, extensionStatus: string },
    log?: { path: string, status: string }
    account?: {
        status: string;
        avatar?: string;
        message?: string;
        lastUpdated?: number;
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

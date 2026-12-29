type SaveApi = {
    showSaveDialog(title: string, options: { defaultPath: string; filters: { name: string; extensions: string[] }[] }): Promise<string>;
    writeFile(path: string, content: string): Promise<unknown>;
};

const nativeApi: SaveApi = {
    showSaveDialog: (title, options) => Neutralino.os.showSaveDialog(title, options),
    writeFile: (path, content) => Neutralino.filesystem.writeFile(path, content),
};

/** Ask where to save an export. A cancelled dialog writes nothing. */
export async function saveJsonExport(name: string, json: string, api: SaveApi = nativeApi): Promise<void> {
    const path = await api.showSaveDialog('Export', { defaultPath: name, filters: [{ name: 'JSON', extensions: ['json'] }] });
    if (path) await api.writeFile(path, json);
}

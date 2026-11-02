import { LOCAL_STORAGE } from '../chrome/chromeStorageArea'
import { STORAGE_VIEW_STREAM } from '../common/const'
import { EXTENSION_RESET_JOURNAL, resetExtensionDefinitions } from '../stream/resetExtensionDefinitions'

/** The service worker is the sole coordinator; views wait on its result. */
async function ensureDefinitionReset(): Promise<void> {
    const [stream, journal] = await Promise.all([LOCAL_STORAGE.get(STORAGE_VIEW_STREAM), LOCAL_STORAGE.get(EXTENSION_RESET_JOURNAL)])
    if (stream?.definitionVersion === 2 && journal === undefined) return
    if (!chrome.offscreen) throw new Error('This browser cannot safely reset layout storage')
    if (!await chrome.offscreen.hasDocument()) {
        await chrome.offscreen.createDocument({ url: 'definition-reset.html', reasons: [chrome.offscreen.Reason.LOCAL_STORAGE], justification: 'Reset obsolete layout history and favorites safely during upgrade.' })
    }
    try {
        const call = async (action: string, key?: string, value?: unknown) => {
            const response = await chrome.runtime.sendMessage({ target: 'definition-reset', action, key, value })
            if (!response?.ok) throw new Error(response?.error || 'The layout reset did not complete')
            return response.value
        }
        await resetExtensionDefinitions(LOCAL_STORAGE, {
            keys: () => call('keys'), get: key => call('get', key),
            set: async (key, value) => { await call('set', key, value) },
            remove: async key => { await call('remove', key) },
        })
    } finally {
        await chrome.offscreen.closeDocument().catch(error => console.error('Could not close reset document:', error))
    }
}

export { ensureDefinitionReset }

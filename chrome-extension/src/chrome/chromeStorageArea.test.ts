import { SYNC_STORAGE } from './chromeStorageArea'

describe('Chrome storage writes', () => {
    it('waits for the Chrome callback before reporting success', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let complete: (() => void) | undefined
        ;(chrome as any).runtime = {}
        const write = jest.spyOn(chrome.storage.sync, 'set').mockImplementation(((_data: any, callback: () => void) => { complete = callback }) as any)
        let settled = false
        // ============================================================================
        // ACT
        // ============================================================================
        const pending = SYNC_STORAGE.set('example', 1).then(() => { settled = true })
        await Promise.resolve()
        const settledBeforeCallback = settled
        complete!()
        await pending
        write.mockRestore()
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(settledBeforeCallback).toBe(false)
        expect(settled).toBe(true)
    })

    it('rejects when Chrome reports a write error', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        ;(chrome as any).runtime = { lastError: { message: 'storage full' } }
        const write = jest.spyOn(chrome.storage.sync, 'set').mockImplementation(((_data: any, callback: () => void) => { callback() }) as any)
        // ============================================================================
        // ACT
        // ============================================================================
        const pending = SYNC_STORAGE.set('example', 1)
        // ============================================================================
        // ASSERT
        // ============================================================================
        await expect(pending).rejects.toThrow('storage full')
        write.mockRestore()
        ;(chrome as any).runtime = {}
    })
})

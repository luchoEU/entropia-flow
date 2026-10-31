import { ItemsReader } from './itemsReader'
import { BalanceReader } from './balanceReader'
import { AccountInventory } from './accountInventory'
import { CLASS_REQUESTED, ERROR_429, STRING_PLEASE_LOG_IN, TOO_MANY_WAIT_SECONDS, URL_MY_ITEMS_DATA, URL_MY_BALANCE_DATA } from '../common/const'

describe('account readers', () => {
    it('reports a network error without incorrectly requiring login', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const request = jest.fn().mockRejectedValue(new Error('network unavailable')) as jest.MockedFunction<typeof fetch>
        const reader = new ItemsReader(request, false)

        // ============================================================================
        // ACT
        // ============================================================================
        const result = await reader.requestItemsAjax()

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result.log?.message).not.toBe(STRING_PLEASE_LOG_IN)
        expect(result.log?.message).toContain('refresh')
        expect(result.itemlist).toBeUndefined()
    })

    it('recognizes an explicit authentication failure', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const request = jest.fn().mockResolvedValue({ ok: false, status: 401, statusText: 'Unauthorized' }) as jest.MockedFunction<typeof fetch>
        const reader = new ItemsReader(request, false)

        // ============================================================================
        // ACT
        // ============================================================================
        const result = await reader.requestItemsAjax()

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result.log?.message).toBe(STRING_PLEASE_LOG_IN)
    })

    it('reports authentication failures when reading balance', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const request = jest.fn().mockResolvedValue({ ok: false, status: 401, statusText: 'Unauthorized' }) as jest.MockedFunction<typeof fetch>
        const reader = new BalanceReader(request)

        // ============================================================================
        // ACT
        // ============================================================================
        const result = await reader.requestBalanceAjax()

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result.errorText).toBe(STRING_PLEASE_LOG_IN)
    })

    it('reports an invalid response as a refresh error', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const request = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ unexpected: true }) }) as jest.MockedFunction<typeof fetch>
        const reader = new ItemsReader(request, false)

        // ============================================================================
        // ACT
        // ============================================================================
        const result = await reader.requestItemsAjax()

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result.log?.message).not.toBe(STRING_PLEASE_LOG_IN)
        expect(result.itemlist).toBeUndefined()
    })

    it('combines inventory and balance through the shared account service', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const request = jest.fn().mockImplementation(async (url: string) => ({
            ok: true,
            json: async () => url === URL_MY_ITEMS_DATA
                ? { items: [] }
                : { statusCode: 200, accountBalance: 15.5 },
        })) as jest.MockedFunction<typeof fetch>
        const account = new AccountInventory(new ItemsReader(request, false), new BalanceReader(request))

        // ============================================================================
        // ACT
        // ============================================================================
        const result = await account.request(false)

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result.itemlist).toEqual([{ id: '0', n: 'PED Card', q: '1', v: '15.5', c: 'CARRIED' }])
        expect(request).toHaveBeenCalledTimes(2)
    })

    it('does not request balance after an inventory failure', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const request = jest.fn().mockResolvedValue({ ok: false, status: 429 }) as jest.MockedFunction<typeof fetch>
        const account = new AccountInventory(new ItemsReader(request, false), new BalanceReader(request))

        // ============================================================================
        // ACT
        // ============================================================================
        const result = await account.request(false)

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result.log?.message).toBe(ERROR_429)
        expect(request).toHaveBeenCalledTimes(1)
    })

    it('keeps the extension initial-page requirement by default', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const request = jest.fn() as jest.MockedFunction<typeof fetch>
        const reader = new ItemsReader(request)

        // ============================================================================
        // ACT
        // ============================================================================
        const result = await reader.requestItemsAjax()

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result.log?.class).toBe(CLASS_REQUESTED)
        expect(request).not.toHaveBeenCalled()
    })

    it('reads inventory through an injected authenticated transport', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const request = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ items: [
            { id: 12, name: 'Item', quantity: 2, value: 3.5, container: 'Storage', containerRefId: 4 },
        ] }) }) as jest.MockedFunction<typeof fetch>
        const reader = new ItemsReader(request, false)

        // ============================================================================
        // ACT
        // ============================================================================
        const result = await reader.requestItemsAjax()

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result.itemlist).toEqual([{ id: '12', n: 'Item', q: '2', v: '3.50', c: 'Storage', r: '4' }])
        expect(request).toHaveBeenCalledWith(URL_MY_ITEMS_DATA, expect.objectContaining({ method: 'POST' }))
    })

    it('preserves rate-limit backoff through the injected transport', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const request = jest.fn().mockResolvedValue({ ok: false, status: 429 }) as jest.MockedFunction<typeof fetch>
        const reader = new ItemsReader(request, false)

        // ============================================================================
        // ACT
        // ============================================================================
        const result = await reader.requestItemsAjax()

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result.log?.message).toBe(ERROR_429)
        expect(result.waitSeconds).toBe(TOO_MANY_WAIT_SECONDS)
    })

    it('reads balance through the same transport boundary', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const request = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ statusCode: 200, accountBalance: 12.5 }) }) as jest.MockedFunction<typeof fetch>
        const reader = new BalanceReader(request)

        // ============================================================================
        // ACT
        // ============================================================================
        const result = await reader.requestBalanceAjax()

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result.accountBalance).toBe(12.5)
        expect(request).toHaveBeenCalledWith(URL_MY_BALANCE_DATA, expect.objectContaining({ method: 'POST' }))
    })
})

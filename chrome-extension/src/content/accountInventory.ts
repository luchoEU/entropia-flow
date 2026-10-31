import { CLASS_ERROR } from '../common/const'
import { Inventory, makeLogInventory } from '../common/state'
import { BalanceReader } from './balanceReader'
import { ItemsReader } from './itemsReader'

/** Builds the same account inventory for browser and desktop transports. */
class AccountInventory {
    constructor(private readonly items: ItemsReader, private readonly balance: BalanceReader) {}

    async request(fromHtml: boolean): Promise<Inventory> {
        const inventory = fromHtml
            ? await this.items.requestItemsHtml()
            : await this.items.requestItemsAjax()
        if (inventory.log) return inventory

        const balance = fromHtml
            ? await this.balance.requestBalanceHtml()
            : await this.balance.requestBalanceAjax()
        if (balance.errorText) return makeLogInventory(CLASS_ERROR, balance.errorText)

        inventory.itemlist?.push({
            id: '0', n: 'PED Card', q: '1',
            v: balance.accountBalance?.toString() ?? '0', c: 'CARRIED',
        })
        return inventory
    }
}

export { AccountInventory }

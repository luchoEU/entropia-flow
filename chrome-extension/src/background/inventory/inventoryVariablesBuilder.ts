import { Inventory } from "../../common/state"
import { StreamRenderValue, StreamStateVariable } from "../../stream/data"
import { StreamBuilderState, StreamVariablesBuilder } from "../client/streamVariablesBuilder"
import InventoryManager from "../inventory/inventory"
import ViewSettings from "../settings/viewSettings"

class InventoryVariablesBuilder implements StreamVariablesBuilder {
    private inventoryManager: InventoryManager

    constructor(inventoryManager: InventoryManager, private viewSettings: ViewSettings) {
        this.inventoryManager = inventoryManager
    }

    getName(): string {
        return 'inventory'
    }

    async getVariables(state: StreamBuilderState): Promise<StreamStateVariable[]> {
        const list = await this.inventoryManager.getList()
        const newest = [...list].reverse().find(e => e.log === undefined && Array.isArray(e.itemlist))
        return [
            ...(newest ? _getInventoryVariables(newest) : []),
            { name: 'inventoryHistory', value: list.map(inventory => ({
                meta: inventory.meta,
                ...(inventory.log !== undefined ? { log: inventory.log } : {}),
                ...(inventory.itemlist !== undefined ? { itemlist: inventory.itemlist } : {}),
                ...(inventory.avatarName !== undefined ? { avatarName: inventory.avatarName } : {})
            })) as unknown as StreamRenderValue, description: 'Inventory snapshots and log entries in recorded order' },
            { name: 'inventorySessionBoundary', value: await this.viewSettings.getLast(), description: 'Selected inventory session baseline timestamp' },
            { name: 'inventorySessionSettings', value: {
                blacklist: state.last?.blacklist ?? [],
                permanentBlacklist: state.last?.permanentBlacklist ?? [],
                peds: state.last?.peds ?? [],
                showMarkup: state.last?.showMarkup ?? false
            } as unknown as StreamRenderValue, description: 'Session exclusions and manual PED adjustments' },
            { name: 'inventoryMarkups', value: Object.fromEntries(Object.entries(state.items?.map ?? {})
                .map(([name, item]) => [name, { ...(item.markup ?? {}), ...(item.refined?.kValue !== undefined ? { kValue: item.refined.kValue } : {}) }])) as StreamRenderValue, description: 'Item markup settings by name' },
            { name: 'inventoryAvatarName', value: newest?.avatarName ?? '', description: 'Avatar name from the latest inventory' }
        ]
    }
}

function _getInventoryVariables(inventory: Inventory): StreamStateVariable[] {
    return [
        { name: 'inventoryTime', value: inventory.meta.date, description: 'time of the last inventory update' },
        { name: 'items', value: inventory.itemlist?.map(i => ({ name: i.n, quantity: Number(i.q), value: Number(i.v), container: i.c })) ?? [], description: 'items' }
    ]
}

export { InventoryVariablesBuilder }

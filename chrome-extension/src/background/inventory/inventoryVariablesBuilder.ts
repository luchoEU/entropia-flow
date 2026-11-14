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
        const list = typeof this.inventoryManager.getListForStream === 'function'
            ? await this.inventoryManager.getListForStream() : await this.inventoryManager.getList()
        return [
            { name: 'inventoryHistory', value: list.map(inventory => ({
                meta: inventory.meta,
                ...(inventory.log !== undefined ? { log: inventory.log } : {}),
                ...(inventory.itemlist !== undefined ? { itemlist: inventory.itemlist } : {}),
                ...(inventory.avatarName !== undefined ? { avatarName: inventory.avatarName } : {}),
                ...(inventory.tag !== undefined ? { tag: inventory.tag } : {}),
                ...(inventory.waitSeconds !== undefined ? { waitSeconds: inventory.waitSeconds } : {})
            })) as unknown as StreamRenderValue, description: 'Inventory snapshots and log entries in recorded order' },
            { name: 'inventorySessionBoundary', value: await this.viewSettings.getLast(), description: 'Selected inventory session baseline timestamp' },
            { name: 'inventorySessionSettings', value: {
                blacklist: state.last?.blacklist ?? [],
                permanentBlacklist: state.last?.permanentBlacklist ?? [],
                peds: state.last?.peds ?? [],
                showMarkup: state.last?.showMarkup ?? false
            } as unknown as StreamRenderValue, description: 'Session exclusions and manual PED adjustments' },

        ]
    }
}

export { InventoryVariablesBuilder }

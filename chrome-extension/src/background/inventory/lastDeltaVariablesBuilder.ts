import { matchDate } from "../../common/date"
import { Inventory } from "../../common/state"
import ViewSettings from "../settings/viewSettings"
import InventoryManager from "../inventory/inventory"
import { StreamStateVariable } from "../../stream/data"
import { StreamBuilderState, StreamVariablesBuilder } from "../client/streamVariablesBuilder"

class LastDeltaVariablesBuilder implements StreamVariablesBuilder {
    public onChanged?: () => Promise<void>

    constructor(viewSettings: ViewSettings, inventoryManager: InventoryManager) {
        viewSettings.onChanged = async () => await this.onChanged?.()
        if (typeof inventoryManager.subscribeInternal === 'function') inventoryManager.subscribeInternal(async () => await this.onChanged?.())
        else inventoryManager.subscribeOnChanged(async () => await this.onChanged?.())
    }

    public getName(): string { return 'last' }

    public async getVariables(_state: StreamBuilderState): Promise<StreamStateVariable[]> { return [] }

}

function _findInventory(list: Array<Inventory>, lastRefresh: number) {
    if (lastRefresh === undefined)
        return null

    for (let inv of list) {
        if (matchDate(inv, lastRefresh))
            return inv
    }
    return list[0]
}

export { LastDeltaVariablesBuilder, _findInventory }

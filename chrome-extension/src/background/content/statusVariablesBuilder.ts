import { StreamRenderValue, StreamStateVariable } from "../../stream/data"
import { StreamBuilderState, StreamVariablesBuilder } from "../client/streamVariablesBuilder"
import RefreshManager from "./refreshManager"
import InventoryManager from "../inventory/inventory"

class StatusVariablesBuilder implements StreamVariablesBuilder {
    private refreshManager: RefreshManager
    private inventoryManager: InventoryManager
    public onChanged?: () => Promise<void>

    constructor(refreshManager: RefreshManager, inventoryManager: InventoryManager) {
        this.refreshManager = refreshManager
        this.inventoryManager = inventoryManager
        this.refreshManager.subscribeOnChanged(async () => await this.onChanged?.())
        this.inventoryManager.subscribeOnChanged(async () => await this.onChanged?.())
    }

    public getName(): string {
        return 'status'
    }

    public async getVariables(state: StreamBuilderState): Promise<StreamStateVariable[]> {
        const source = await this.refreshManager.getStatusSource()
        return [
            { name: 'currentTime', value: Date.now(), description: 'Current time in milliseconds since the Unix epoch' },
            { name: 'accountStatusSource', value: { mode: 'extension', ...source } as unknown as StreamRenderValue, description: 'Raw account refresh state and source message' },
        ]
    }
}

export { StatusVariablesBuilder }

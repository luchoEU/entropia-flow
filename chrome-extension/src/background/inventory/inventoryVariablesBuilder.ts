import { StreamRenderValue, StreamStateVariable } from "../../stream/data"
import { StreamBuilderState, StreamVariablesBuilder } from "../client/streamVariablesBuilder"
import { journalValuesEqual } from '../client/gameLogJournal'
import { cloneLegacyValue } from '../client/sharedFormulaModules'
import InventoryManager from "../inventory/inventory"
import ViewSettings from "../settings/viewSettings"

class InventoryVariablesBuilder implements StreamVariablesBuilder {
    private inventoryManager: InventoryManager
    private list?: Awaited<ReturnType<InventoryManager['getList']>>
    private ownedList?: Awaited<ReturnType<InventoryManager['getList']>>
    private boundary = 0
    private revision = 0
    private inventoryRevision?: number
    private settingsRevision?: number
    private snapshotStable = false
    private preparedGeneration = 0

    constructor(inventoryManager: InventoryManager, private viewSettings: ViewSettings) {
        this.inventoryManager = inventoryManager
    }

    getName(): string {
        return 'inventory'
    }

    async prepare(): Promise<void> {
        const revision = ++this.revision
        const inventoryRevision = this.inventoryManager.getRevision?.()
        const settingsRevision = this.viewSettings.getRevision?.()
        const [list, boundary] = await Promise.all([
            typeof this.inventoryManager.getListForStream === 'function' ? this.inventoryManager.getListForStream() : this.inventoryManager.getList(),
            this.viewSettings.getLast(),
        ])
        if (revision === this.revision) {
            this.ownedList = list
            let snapshotSafe = true
            this.list = list.map(item => {
                try {
                    const details = cloneLegacyValue({ meta: item.meta, log: item.log, tag: item.tag })
                    return { ...item, meta: details.meta, ...(item.log !== undefined ? { log: details.log } : {}), ...(item.tag !== undefined ? { tag: details.tag } : {}) }
                } catch {
                    snapshotSafe = false
                    return { ...item, meta: { ...item.meta }, ...(item.log ? { log: { ...item.log } } : {}) }
                }
            })
            this.boundary = boundary
            this.inventoryRevision = inventoryRevision
            this.settingsRevision = settingsRevision
            this.snapshotStable = snapshotSafe && inventoryRevision === this.inventoryManager.getRevision?.() && settingsRevision === this.viewSettings.getRevision?.()
            this.preparedGeneration++
        }
    }

    isSnapshotCurrent(): boolean {
        return this.snapshotStable && (!this.ownedList || (this.inventoryManager.isPreparedHistoryCurrent?.(this.ownedList) ?? true)) && this.inventoryRevision === this.inventoryManager.getRevision?.() && this.settingsRevision === this.viewSettings.getRevision?.()
    }
    snapshotVersion(): number { return this.preparedGeneration }

    private matchesOwnedSnapshot(): boolean {
        if (!this.snapshotStable || !this.list || !this.ownedList || !(this.inventoryManager.isPreparedHistoryCurrent?.(this.ownedList) ?? true) || this.list.length !== this.ownedList.length) return false
        try {
            const matches = this.list.every((item, index) => {
                const source = this.ownedList![index]
                return item.itemlist === source.itemlist && item.avatarName === source.avatarName && item.waitSeconds === source.waitSeconds &&
                    journalValuesEqual([item.meta, item.log, item.tag], [source.meta, source.log, source.tag])
            })
            if (!matches) return false
            const cachedBoundary = this.viewSettings.getCachedLast?.()
            if (cachedBoundary === undefined && this.settingsRevision !== this.viewSettings.getRevision?.()) return false
            return cachedBoundary === undefined || cachedBoundary === this.boundary
        } catch { return false /* Unusual source shapes retain conservative validation. */ }
    }

    private updateUnchangedRevisions(): void {
        const inventoryRevision = this.inventoryManager.getRevision?.()
        const settingsRevision = this.viewSettings.getRevision?.()
        if (this.inventoryRevision === inventoryRevision && this.settingsRevision === settingsRevision) return
        if (this.matchesOwnedSnapshot()) { this.inventoryRevision = inventoryRevision; this.settingsRevision = settingsRevision }
    }

    async getVariables(state: StreamBuilderState): Promise<StreamStateVariable[]> {
        if (!this.list) throw new Error('Inventory source is not prepared')
        const list = this.list
        if (this.ownedList && (this.isSnapshotCurrent() || this.matchesOwnedSnapshot())) await this.inventoryManager.verifyPreparedHistory?.(this.ownedList)
        this.updateUnchangedRevisions()
        return [
            { name: 'inventoryHistory', value: list.map(inventory => ({
                meta: inventory.meta,
                ...(inventory.log !== undefined ? { log: inventory.log } : {}),
                ...(inventory.itemlist !== undefined ? { itemlist: inventory.itemlist } : {}),
                ...(inventory.avatarName !== undefined ? { avatarName: inventory.avatarName } : {}),
                ...(inventory.tag !== undefined ? { tag: inventory.tag } : {}),
                ...(inventory.waitSeconds !== undefined ? { waitSeconds: inventory.waitSeconds } : {})
            })) as unknown as StreamRenderValue, description: 'Inventory snapshots and log entries in recorded order' },
            { name: 'inventorySessionBoundary', value: this.boundary, description: 'Selected inventory session baseline timestamp' },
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

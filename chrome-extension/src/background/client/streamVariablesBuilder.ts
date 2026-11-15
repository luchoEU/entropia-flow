import { SharedFormulaModule, StreamComputedLayoutDataSet, StreamSavedLayoutSet, StreamStateVariable, StreamTemporalVariable } from "../../stream/data"
import { ItemsState } from "../../view/application/state/items"
import { LastRequiredState } from "../../view/application/state/last"

interface StreamBuilderState {
    modules?: SharedFormulaModule[]
    hunterModuleId?: string
    layouts?: StreamSavedLayoutSet
    trashLayouts?: StreamSavedLayoutSet
    computed?: StreamComputedLayoutDataSet
    usedLayouts?: string[]
    showingLayoutId?: string
    showingModuleId?: string
    last?: LastRequiredState
    items?: ItemsState
}

interface StreamVariablesBuilder {
    onChanged?: () => Promise<void>
    prepare?(): Promise<void>
    isSnapshotCurrent?(): boolean
    snapshotVersion?(): number
    getName(): string
    getVariables(state: StreamBuilderState, signal?: AbortSignal): Promise<StreamStateVariable[]>
}

interface StreamTemporalVariablesBuilder {
    onTemporalChanged?: () => Promise<void>
    getTemporalName(): string
    getTemporalVariables(state: StreamBuilderState): Promise<StreamTemporalVariable[]>
}

export {
    StreamBuilderState,
    StreamVariablesBuilder,
    StreamTemporalVariablesBuilder
}

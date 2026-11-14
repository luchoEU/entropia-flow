import { SharedFormulaModule, StreamComputedLayoutDataSet, StreamRenderData, StreamSavedLayoutSet, StreamStateVariablesSet } from '../../../stream/data'

const STREAM_TABULAR_CHOOSER = '[stream] chooser'
const STREAM_TABULAR_VARIABLES = '[stream] variables'
const STREAM_TABULAR_IMAGES = '[stream] images'
const STREAM_TABULAR_TRASH = '[stream] trash'

interface StreamStateIn {
    definitionVersion?: number
    traderModuleInitialized?: boolean
    accountStatusModuleInitialized?: boolean
    currentInventoryModuleInitialized?: boolean
    inventorySettingsModuleInitialized?: boolean
    gameLogEventsModuleInitialized?: boolean
    gameLogStatsModuleInitialized?: boolean
    gameLogSummaryModuleInitialized?: boolean
    layoutNavigationModuleInitialized?: boolean
    overlayAppearanceModuleInitialized?: boolean
    layoutVersionsModuleInitialized?: boolean
    hunterItemsModuleInitialized?: boolean
    variablesCatalogModuleInitialized?: boolean
    crafterStatusModuleInitialized?: boolean
    modules?: SharedFormulaModule[]
    hunterModuleId?: string
    layoutEditing?: Record<string, { undo: Partial<import('../../../stream/data').StreamSavedLayout>[], redo: Partial<import('../../../stream/data').StreamSavedLayout>[], currentMessage?: string, undoMessages?: (string | undefined)[], redoMessages?: (string | undefined)[], conversation?: { role: 'user' | 'assistant' | 'system', text: string }[] }>
    advanced: boolean // show advanced editor
    defaultAuthor: string
    view: string[]
    layouts: StreamSavedLayoutSet
    overlayInstances?: Record<string, import('../../../stream/data').OverlayInstance>
    layoutAlias?: { urlLayoutId: string, realLayoutId: string } // so the layout can change Id without changing the url while editing it
    trashLayouts: StreamSavedLayoutSet
}

interface StreamStateOut {
    data: StreamRenderData
}

export {
    StreamStateIn,
    StreamStateOut,
    STREAM_TABULAR_CHOOSER,
    STREAM_TABULAR_VARIABLES,
    STREAM_TABULAR_IMAGES,
    STREAM_TABULAR_TRASH
}

import { TemporalValue } from "../common/state"

interface StreamBaseVariable<T> {
    name: string
    value: T
    description?: string
}

interface StreamUserImageVariable extends StreamBaseVariable<string> {
    id: number
}

interface StreamUserParameterVariable extends StreamBaseVariable<string> {
    id: number
}

interface StreamStateVariable extends StreamBaseVariable<StreamRenderValue> {
    isImage?: boolean
    isParameter?: boolean
    isSelectedModuleVariable?: boolean
    moduleId?: string
}

interface StreamTemporalVariable extends StreamBaseVariable<TemporalValue> {
    decimals?: number
}

type StreamComputedVariable = (StreamUserImageVariable | StreamStateVariable) & {
    source: string
    id?: number
    computed?: StreamRenderValue
    isImage?: boolean
    isParameter?: boolean
    moduleId?: string
}

interface StreamRenderLayout {
    name: string,
    backgroundType: number // BackgroundType
    htmlTemplate?: string
    cssTemplate?: string
    description?: string
    roles?: string[]
    readonly?: boolean
}

interface StreamCommonLayout extends Omit<StreamRenderLayout, 'readonly'> {
    author: string,
    lastModified: number,
    dependencies?: string[],
    builtinDataSources?: ('commonVariables')[],
    formulaJavaScript?: string
}

interface StreamSavedLayout extends StreamCommonLayout {
    /** Legacy data retained locally for recovery, not used or exported. */
    specification?: string
    images?: StreamUserImageVariable[]
    parameters?: StreamUserParameterVariable[]
    state?: Record<string, any>
    readonly?: boolean
    stared?: boolean
}

interface StreamExportLayout extends StreamCommonLayout {
    images?: Omit<StreamUserImageVariable, 'id'>[]
    parameters?: Omit<StreamUserParameterVariable, 'id'>[]
    state?: Record<string, any>
    schema: number
}

type StreamComputedLayoutData = {
    usedVariables?: string[]
}

type StreamComputedLayoutDataSet = Record<string, StreamComputedLayoutData> // id => layout
type StreamRenderLayoutSet = Record<string, StreamRenderLayout> // id => layout
type StreamSavedLayoutSet = Record<string, StreamSavedLayout> // id => layout

export function usesCommonVariables(id: string, layout: StreamSavedLayout | undefined, source: StreamSavedLayout | undefined): boolean {
    if (!layout) return false
    return id === 'entropiaflow.variables' || !!layout.builtinDataSources?.includes('commonVariables')
        || (!!source?.htmlTemplate && layout.htmlTemplate === source.htmlTemplate)
}

export function commonVariableRows(data: Record<string, any>): { name: string; value: string }[] {
    return Object.entries(data).sort(([a], [b]) => a.localeCompare(b)).map(([name, value]) => ({
        name, value: (typeof value === 'string' ? value : JSON.stringify(value)) ?? '',
    }))
}

interface SharedFormulaModule {
    id: string
    name: string
    description?: string
    author?: string
    lastModified?: number
    source: string
    help?: string
    /** Retained for older saved modules; all modules are evaluated. */
    enabled?: boolean
    dependencies: string[]
}

interface StreamStateVariablesSet
{
    single: Record<string, StreamStateVariable[]> // source => variables
    temporal: Record<string, StreamTemporalVariable[]> // source => variables
}

interface StreamRenderData {
    commonData: StreamRenderObject
    layoutData: Record<string, StreamRenderObject>
    layouts: StreamRenderLayoutSet,
    roles?: string[]
    favorites?: Record<string, string[]>
}

interface StreamRenderSize {
    width: number,
    height: number
}

interface StreamRenderSingle {
    viewId?: string
    data: StreamRenderObject
    layout: StreamRenderLayout
}

type StreamRenderObject = { [name: string]: StreamRenderValue }
type StreamRenderValue = string | number | boolean | StreamRenderObject | StreamRenderValue[]

export {
    SharedFormulaModule,
    StreamBaseVariable,
    StreamStateVariable,
    StreamUserImageVariable,
    StreamUserParameterVariable,
    StreamTemporalVariable,
    StreamComputedVariable,
    StreamRenderData,
    StreamRenderLayout,
    StreamCommonLayout,
    StreamSavedLayout,
    StreamExportLayout,
    StreamRenderValue,
    StreamRenderObject,
    StreamRenderSingle,
    StreamRenderSize,
    StreamRenderLayoutSet,
    StreamComputedLayoutDataSet,
    StreamSavedLayoutSet,
    StreamStateVariablesSet,
}

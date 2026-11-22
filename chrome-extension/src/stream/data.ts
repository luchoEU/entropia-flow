import { TemporalValue } from "../common/state"

export const layoutSpecificationTemplate = { sections: [
    { name: 'Purpose', guidance: 'The user’s goal and the layout’s scope.' },
    { name: 'Data and calculations', guidance: 'Information shown, meaningful calculations, and unavailable or empty states.' },
    { name: 'Presentation', guidance: 'Main regions, their order and visual hierarchy, and relevant resizing behavior.' },
    { name: 'Interactions', guidance: 'Controls, user actions, resulting behavior, and error feedback.' },
    { name: 'Acceptance criteria', guidance: 'Observable examples that verify the intended behavior and presentation.' },
] };

interface StreamBaseVariable<T> {
    name: string
    value: T
    description?: string
}

interface StreamUserImageVariable extends StreamBaseVariable<string> {
    id: number
}

interface StreamStateVariable extends StreamBaseVariable<StreamRenderValue> {
    isImage?: boolean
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
    moduleId?: string
}

type LayoutResizeMode = 'scale' | 'reflow'
type LayoutPurpose = 'normal' | 'chooser' | 'customization-chat' | 'layout-definition'

interface StreamRenderLayout {
    name: string,
    author?: string,
    backgroundType: number // BackgroundType
    htmlTemplate?: string
    cssTemplate?: string
    scannerWorkflow?: string
    description?: string
    layoutSpecification?: string
    roles?: string[]
    readonly?: boolean
    resizeMode?: LayoutResizeMode
    purpose?: LayoutPurpose
    clonedFrom?: string
    builtinDataSources?: ('commonVariables' | 'layoutCatalog' | 'layoutChooser')[]
}

interface StreamCommonLayout extends Omit<StreamRenderLayout, 'readonly' | 'backgroundType'> {
    author: string,
    lastModified: number,
    dependencies?: string[],
    formulaJavaScript?: string
}

interface OverlayInstance {
    definitionId: string
    state: Record<string, any>
    backgroundType: number
}

interface StreamSavedLayout extends StreamCommonLayout {
    images?: StreamUserImageVariable[]
    /** Transient values used only while calculating a preview or overlay. */
    backgroundType?: number
    state?: Record<string, any>
    readonly?: boolean
    stared?: boolean
}

interface StreamExportLayout {
    name: string
    author: string
    lastModified: number
    dependencies?: string[]
    builtinDataSources?: ('commonVariables' | 'layoutCatalog' | 'layoutChooser')[]
    formulaJavaScript?: string
    htmlTemplate?: string
    cssTemplate?: string
    scannerWorkflow?: string
    description?: string
    layoutSpecification?: string
    resizeMode?: LayoutResizeMode
    purpose?: LayoutPurpose
    roles?: string[]
    images?: { name: string, value: string, description?: string }[]
    readonly?: boolean
    stared?: boolean
    favoriteRoles?: string[]
    schema: number
}

type StreamComputedLayoutData = {
    usedVariables?: string[]
}

type StreamComputedLayoutDataSet = Record<string, StreamComputedLayoutData> // id => layout
type StreamRenderLayoutSet = Record<string, StreamRenderLayout> // id => layout
type StreamSavedLayoutSet = Record<string, StreamSavedLayout> // id => layout

/** Recognize unmodified Variables copies created before the editable filter. */
export const LEGACY_VARIABLES_TEMPLATE = '<div class="variables" data-search-scope><div class="variables-header"><b>Variables</b><input type="search" placeholder="Search variables or values" aria-label="Search variables" data-search-input></div><div class="variables-list"><table><thead><tr><th>Variable</th><th>Value</th></tr></thead><tbody>{{#variableRows}}<tr data-search-row><td>{{name}}</td><td>{{value}}</td></tr>{{/variableRows}}</tbody></table></div></div>'

export function usesCommonVariables(id: string, layout: StreamSavedLayout | undefined, source: StreamSavedLayout | undefined): boolean {
    if (!layout) return false
    return id === 'entropiaflow.variables' || !!layout.builtinDataSources?.includes('commonVariables')
        || layout.htmlTemplate === LEGACY_VARIABLES_TEMPLATE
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
    /** Retained for older saved modules; disabled modules remain eligible for evaluation. */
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
    StreamTemporalVariable,
    StreamComputedVariable,
    StreamRenderData,
    StreamRenderLayout,
    LayoutPurpose,
    StreamCommonLayout,
    StreamSavedLayout,
    OverlayInstance,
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

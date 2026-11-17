import { atom } from 'jotai'
import { streamInAtom, streamUiAtom, streamVariablesAtom } from './stream'
import { StreamComputedVariable, StreamRenderLayout } from '../../../stream/data'
import { computeFormulas } from '../../../stream/formulaCompute'
import { savedToRenderLayout } from '../../../stream/data.convert'

/**
 * Stream Table Data Types
 */
export interface StreamChooserLine {
  id: string
  name: string
  readonly: boolean
  stared: boolean
  layout: StreamRenderLayout
}

export interface StreamTrashLine {
  id: string
  name: string
  layout: StreamRenderLayout
}

/**
 * Stream Table Atoms
 * Derived atoms that extract specific data from individual atoms for each table type
 */

/**
 * Stream chooser items - available layouts
 */
export const streamChooserItemsAtom = atom<StreamChooserLine[]>((get) => {
  const stateIn = get(streamInAtom)

  return Object.entries(stateIn.layouts).map(([id, layout]) => ({
    id,
    name: layout.name,
    readonly: !!layout.readonly,
    stared: !!layout.stared,
    layout: savedToRenderLayout(layout)
  }))
})

/**
 * Stream trash items - trashed layouts
 */
export const streamTrashItemsAtom = atom<StreamTrashLine[]>((get) => {
  const stateIn = get(streamInAtom)

  return Object.entries(stateIn.trashLayouts).map(([id, layout]) => ({
    id,
    name: layout.name,
    layout: savedToRenderLayout(layout)
  }))
})

/**
 * Stream variables items - computed variables for the current layout
 */
export const streamVariablesItemsAtom = atom<StreamComputedVariable[]>((get) => {
  const variables = get(streamVariablesAtom)
  const ui = get(streamUiAtom)
  const dependencies = !ui.showingModuleId && ui.showingLayoutId ? new Set(get(streamInAtom).layouts[ui.showingLayoutId]?.dependencies ?? []) : undefined

  // Get all variables from all sources, flatten
  const allVars = Object.entries(variables.single)
    .map(([source, data]) => data.map(v => ({ source, ...v })))
    .flat()

  // Filter to non-image, non-parameter variables
  const noImages = allVars.filter(v => !v.isImage && (!dependencies || !v.moduleId || dependencies.has(v.moduleId)))

  // Compute formulas
  const obj = Object.fromEntries(noImages.map(v => [v.name, v.value]))
  obj.img = Object.fromEntries(
    allVars.filter(v => v.isImage).map(v => [v.name, `img.${v.name}`])
  )
  if (!Object.prototype.hasOwnProperty.call(obj, 'image')) obj.image = obj.img
  const tObj = Object.fromEntries(
    Object.values(variables.temporal).flat().map(v => [v.name, v.value])
  )
  const computedObj = computeFormulas(obj, tObj)

  // Add computed values to each variable
  return noImages.map(v => ({ ...v, computed: computedObj[v.name] }))
})


/**
 * Stream images items
 */
export const streamImagesItemsAtom = atom<StreamComputedVariable[]>((get) => {
  const variables = get(streamVariablesAtom)

  return Object.entries(variables.single)
    .map(([source, data]) => data.map(v => ({ source, ...v })))
    .flat()
    .filter(v => v.isImage)
})

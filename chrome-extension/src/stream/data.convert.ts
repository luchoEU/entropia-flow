import { StreamCommonLayout, StreamExportLayout, StreamRenderLayout, StreamSavedLayout } from "./data"

/** Remove transient overlay and unsupported legacy fields from stored definitions. */
function definitionOnly(layout: StreamSavedLayout): StreamSavedLayout {
    const { state, backgroundType, parameters, specification, ...definition } = layout as StreamSavedLayout & { parameters?: unknown, specification?: unknown }
    return definition
}

const savedToExportLayout = (layout: StreamSavedLayout, favoriteRoles?: string[]): StreamExportLayout => ({
    schema: 2,
    ...copyDefinition(layout),
    images: layout.images?.map(v => ({ name: v.name, value: v.value, description: v.description?.length ? v.description : undefined })),
    readonly: layout.readonly,
    stared: layout.stared,
    favoriteRoles,
})

const exportToSavedLayout = (layout: StreamExportLayout): StreamSavedLayout => ({
    ...copyDefinition(layout),
    images: layout.images?.map((v, i) => ({ id: i + 1, name: v.name, value: v.value, description: v.description })),
    readonly: layout.readonly,
    stared: layout.stared,
})

/** Remove obsolete authored layout documents without touching unrelated stored data. */
function removeLegacyLayoutSpecifications(stream: any): boolean {
    let changed = false;
    const remove = (value: any) => {
        if (value && typeof value === 'object' && !Array.isArray(value) && Object.prototype.hasOwnProperty.call(value, 'specification')) {
            delete value.specification;
            changed = true;
        }
    };
    for (const collection of [stream?.layouts, stream?.trashLayouts]) {
        if (collection && typeof collection === 'object') for (const layout of Object.values(collection)) remove(layout);
    }
    if (stream?.layoutEditing && typeof stream.layoutEditing === 'object') for (const history of Object.values(stream.layoutEditing) as any[]) {
        for (const direction of ['undo', 'redo', 'past', 'future']) if (Array.isArray(history?.[direction])) history[direction].forEach(remove);
    }
    return changed;
}

const savedToRenderLayout = (layout: StreamSavedLayout): StreamRenderLayout => ({
    name: layout.name,
    author: layout.author,
    readonly: layout.readonly,
    backgroundType: layout.backgroundType ?? 0,
    htmlTemplate: layout.htmlTemplate,
    cssTemplate: layout.cssTemplate,
    scannerWorkflow: layout.scannerWorkflow,
    description: layout.description,
    roles: layout.roles,
    resizeMode: layout.resizeMode ?? 'scale',
    purpose: layout.purpose ?? 'normal',
    clonedFrom: layout.clonedFrom,
    builtinDataSources: layout.builtinDataSources,
})

const copyDefinition = (layout: Omit<StreamCommonLayout, 'backgroundType'>): Omit<StreamCommonLayout, 'backgroundType'> => ({
    name: layout.name, author: layout.author, lastModified: layout.lastModified,
    formulaJavaScript: layout.formulaJavaScript, dependencies: layout.dependencies,
    builtinDataSources: layout.builtinDataSources, htmlTemplate: layout.htmlTemplate,
    cssTemplate: layout.cssTemplate, scannerWorkflow: layout.scannerWorkflow, description: layout.description, roles: layout.roles,
    resizeMode: layout.resizeMode ?? 'scale',
    purpose: layout.purpose ?? 'normal',
})

export {
    definitionOnly,
    removeLegacyLayoutSpecifications,
    savedToExportLayout,
    exportToSavedLayout,
    savedToRenderLayout,
}

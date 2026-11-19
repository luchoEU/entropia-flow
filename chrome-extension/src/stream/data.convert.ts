import { StreamCommonLayout, StreamExportLayout, StreamRenderLayout, StreamSavedLayout } from "./data"

/** Merge layout data without leaking undeclared shared module namespaces. */
function layoutRenderContext(common: Record<string, any> | undefined, local: Record<string, any> | undefined): Record<string, any> {
    const result = { ...common };
    const excluded = Array.isArray(local?.__excludedModuleIds) ? local!.__excludedModuleIds : Array.isArray(common?.__sharedModuleIds) ? common!.__sharedModuleIds : [];
    for (const id of excluded) delete result[id];
    const merged: Record<string, any> = { ...result, ...local, img: { ...result.img, ...local?.img } };
    delete merged.__excludedModuleIds;
    delete merged.__sharedModuleIds;
    return merged;
}

/** Project a target snapshot to the modules its consuming layout declares. */
function scopeLayoutSnapshot(snapshot: any, allowed: ReadonlySet<string>, moduleIds: Iterable<string>, aliases: Record<string, { module: string }>): any {
    const visible = (row: any) => {
        const producer = row?.moduleId ?? (typeof row?.source === 'string' && row.source.startsWith('module:') ? row.source.slice(7) : row?.source === 'compatibility' ? aliases[row.name]?.module ?? (row.name === 'layoutVersionData' ? 'layoutVersions' : undefined) : undefined);
        return !producer || allowed.has(producer);
    };
    const data = { ...snapshot.data };
    delete data.__excludedModuleIds;
    delete data.__sharedModuleIds;
    const locallyOwned = (name: string) => {
        if (Object.prototype.hasOwnProperty.call(snapshot.state ?? {}, name) || (snapshot.variables ?? []).some((row: any) => row?.name === name && row.source === 'local')) return true;
        if (!Array.isArray(snapshot.data?.__excludedModuleIds) || !snapshot.data.__excludedModuleIds.includes(name)) return false;
        if (name === 'image') return true;
        return (snapshot.variables ?? []).some((row: any) => row?.name === name && visible(row) && (row.source === 'compatibility' || (!row.moduleId && !String(row.source).startsWith('module:'))));
    };
    const ids = new Set(moduleIds);
    for (const id of ids) if (!allowed.has(id) && !locallyOwned(id)) delete data[id];
    const directVersionModule = allowed.has('layoutVersionData') && (snapshot.variables ?? []).some((row: any) => row?.name === 'layoutVersionData' && (row.moduleId === 'layoutVersionData' || row.source === 'module:layoutVersionData'));
    const rawVersionData = (snapshot.variables ?? []).some((row: any) => row?.name === 'layoutVersionData' && !row.moduleId && row.source !== 'compatibility' && !String(row.source).startsWith('module:'));
    if (!allowed.has('layoutVersions') && !directVersionModule && !locallyOwned('layoutVersionData') && !rawVersionData) delete data.layoutVersionData;
    for (const row of snapshot.variables ?? []) if (!visible(row) && !locallyOwned(row.name)) delete data[row.name];
    return { ...snapshot, data, variables: snapshot.variables?.filter(visible), referencedVariables: snapshot.referencedVariables?.filter(visible) };
}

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
    cssTemplate: layout.cssTemplate, scannerWorkflow: layout.scannerWorkflow, description: layout.description, layoutSpecification: layout.layoutSpecification, roles: layout.roles,
    resizeMode: layout.resizeMode ?? 'scale',
    purpose: layout.purpose ?? 'normal',
})

export {
    layoutRenderContext,
    scopeLayoutSnapshot,
    definitionOnly,
    removeLegacyLayoutSpecifications,
    savedToExportLayout,
    exportToSavedLayout,
    savedToRenderLayout,
}

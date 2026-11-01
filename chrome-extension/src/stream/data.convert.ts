import { StreamCommonLayout, StreamExportLayout, StreamRenderLayout, StreamSavedLayout } from "./data"

const savedToExportLayout = (layout: StreamSavedLayout): StreamExportLayout => ({
    schema: 1,
    ...copyCommonLayout(layout),
    images: layout.images?.map(v => ({
        name: v.name,
        value: v.value,
        description: v.description?.length ? v.description : undefined
    })),
    parameters: layout.parameters?.map(v => ({
        name: v.name,
        value: v.value,
        description: v.description?.length ? v.description : undefined
    })),
    state: layout.state,
})

const exportToSavedLayout = (layout: StreamExportLayout): StreamSavedLayout => {
    const savedLayout: StreamSavedLayout = copyCommonLayout(layout);
    savedLayout.images = layout.images?.map((v, i) => ({
        id: i + 1,
        name: v.name,
        value: v.value,
        description: v.description
    }));
    const firstParameterId = (savedLayout.images?.length ?? 0) + 1;
    savedLayout.parameters = layout.parameters?.map((v, i) => ({
        id: i + firstParameterId,
        name: v.name,
        value: v.value,
        description: v.description
    }));
    if (layout.state) savedLayout.state = layout.state;
    const legacy = (layout as StreamExportLayout & { specification?: unknown }).specification;
    if (typeof legacy === 'string') savedLayout.specification = legacy;
    return savedLayout;
}

const savedToRenderLayout = (layout: StreamSavedLayout): StreamRenderLayout => ({
    name: layout.name,
    readonly: layout.readonly,
    backgroundType: layout.backgroundType,
    htmlTemplate: layout.htmlTemplate,
    cssTemplate: layout.cssTemplate,
    description: layout.description,
    roles: layout.roles,
})

const copyCommonLayout = (layout: StreamCommonLayout): StreamCommonLayout => ({
    name: layout.name,
    author: layout.author,
    lastModified: layout.lastModified,
    backgroundType: layout.backgroundType,
    formulaJavaScript: layout.formulaJavaScript,
    dependencies: layout.dependencies,
    builtinDataSources: layout.builtinDataSources,
    htmlTemplate: layout.htmlTemplate,
    cssTemplate: layout.cssTemplate,
    description: layout.description,
    roles: layout.roles,
})

export {
    savedToExportLayout,
    exportToSavedLayout,
    savedToRenderLayout,
}

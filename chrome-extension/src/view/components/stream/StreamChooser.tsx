import React, { useCallback, useMemo, memo } from "react"
import { useSetAtom, useAtomValue } from "jotai"
import { addStreamLayoutAtom, importStreamLayoutFromFileAtom, goToTrashAtom, streamInAtom, streamRenderDataAtom } from "../../application/atoms/stream"
import { STREAM_TABULAR_CHOOSER } from "../../application/state/stream"
import { NavigateFunction, useNavigate } from "react-router-dom"
import { StreamExportLayout } from "../../../stream/data"
import schema from "../../../stream/stream-export-layout.schema.json"
import { Validator } from "jsonschema"
import { JotaiSortableTableSection } from "../common/jotai/JotaiSortableTableSection"
import { streamChooserItemsAtom, StreamChooserLine } from "../../application/atoms/streamTables"
import { createStreamChooserConfig } from "../../application/configs/streamTableConfigs"
import { setStreamStaredAtom, removeStreamLayoutAtom } from "../../application/atoms/stream"
import StreamViewLayout from "./StreamViewLayout"
import SharedModulesEditor from "./SharedModulesEditor"
import { layoutRenderContext } from '../../../stream/data.convert'

/**
 * Preview component that reads streamRenderDataAtom directly
 * This is memoized to prevent unnecessary re-renders from parent
 */
const StreamPreview = memo(({ item }: { item: StreamChooserLine }) => {
    const streamRenderData = useAtomValue(streamRenderDataAtom)
    const single = useMemo(() => ({
        data: layoutRenderContext(streamRenderData.commonData, streamRenderData.layoutData?.[item.id]),
        layout: item.layout
    }), [streamRenderData.commonData, streamRenderData.layoutData, item.id, item.layout])

    return (
        <StreamViewLayout
            id={`stream-chooser-${item.id}`}
            layoutId={item.id}
            single={single}
            scale={0.4}
        />
    )
})

function StreamLayoutChooser() {
    const navigate = useNavigate()
    const addStreamLayout = useSetAtom(addStreamLayoutAtom)
    const importStreamLayout = useSetAtom(importStreamLayoutFromFileAtom)
    const goToTrash = useSetAtom(goToTrashAtom)
    const streamIn = useAtomValue(streamInAtom)
    const setStared = useSetAtom(setStreamStaredAtom)
    const removeLayout = useSetAtom(removeStreamLayoutAtom)

    const handleAddLayout = useCallback(() => {
        addStreamLayout('new-layout-' + Date.now(), 'New Layout')
        return true
    }, [addStreamLayout])

    const handleImport = useCallback(() => {
        openFileSelector(navigate, (layout) => importStreamLayout('imported-' + Date.now(), layout))
        return true
    }, [importStreamLayout, navigate])

    const handleTrash = useCallback(() => {
        const hasTrash = Object.keys(streamIn.trashLayouts).length > 0
        if (hasTrash) {
            goToTrash()
        }
        return true
    }, [goToTrash, streamIn.trashLayouts])

    const hasTrash = useMemo(() => {
        return Object.keys(streamIn.trashLayouts).length > 0
    }, [streamIn.trashLayouts])

    const renderPreview = useCallback((item: StreamChooserLine) => (
        <StreamPreview item={item} />
    ), [])

    const config = useMemo(() => createStreamChooserConfig({
        setStared: (id, value) => setStared(id, value),
        removeLayout: (id) => removeLayout(id),
        navigate: (path) => navigate(path),
        renderPreview
    }), [setStared, removeLayout, navigate, renderPreview])

    const afterSearch = useMemo(() => (
        <div style={{ display: 'flex', gap: '8px', alignItems: 'center', justifyContent: 'flex-end', flex: 1 }}>
            <button className="button-option" onClick={handleAddLayout}>➕ Add</button>
            <button className="button-option" onClick={handleImport}>📥 Import</button>
            <button className="button-option" onClick={handleTrash}>
                {hasTrash ? '🗑️ Go to Trash' : '🗑️ Empty Trash'}
            </button>
        </div>
    ), [handleAddLayout, handleImport, handleTrash, hasTrash])

    return (
        <>
        <JotaiSortableTableSection
            selector={STREAM_TABULAR_CHOOSER}
            title="Layouts"
            subtitle="Available layouts"
            itemsAtom={streamChooserItemsAtom}
            config={config}
            afterSearch={afterSearch}
            itemHeight={64}
        />
        <SharedModulesEditor />
        </>
    )
}

function openFileSelector(navigate: NavigateFunction, importStreamLayout: (layout: StreamExportLayout) => void) {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "application/json";
    input.onchange = (event: Event) => handleFileChange(event, navigate, importStreamLayout);
    input.click();
}

function handleFileChange(event: Event, navigate: NavigateFunction, importStreamLayout: (layout: StreamExportLayout) => void) {
    const target = event.target as HTMLInputElement;
    if (target.files && target.files.length > 0) {
        const file = target.files[0];
        const reader = new FileReader();

        reader.onload = (e) => {
            try {
                const text = e.target?.result as string;
                const data = JSON.parse(text) as StreamExportLayout;
                if (!data || data.schema !== 2 || ['parameters', 'state', 'backgroundType'].some(key => Object.prototype.hasOwnProperty.call(data, key))) {
                    window.alert('This layout file uses an unsupported legacy format. Its source file was not changed.');
                    return;
                }

                const validator = new Validator();
                const result = validator.validate(data, schema);
                if (result.valid) {
                    importStreamLayout(data);
                } else {
                    console.error("Validation errors:", result.errors);
                    window.alert('This layout file is invalid or unsupported. Its source file was not changed.');
                }
            } catch (error) {
                console.error('Error parsing JSON:', error);
                window.alert('This layout file is invalid or unsupported. Its source file was not changed.');
            }
        };

        reader.onerror = (err) => {
        console.error("Error reading file:", err);
        };

        reader.readAsText(file);
    }
}


export default StreamLayoutChooser

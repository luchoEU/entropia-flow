import React from 'react'
import { STREAM_TABULAR_VARIABLES } from '../../application/state/stream'
import { streamVariablesItemsAtom } from '../../application/atoms/streamTables'
import { streamVariablesConfig, variableSourceLabel } from '../../application/configs/streamTableConfigs'
import { JotaiSortableTableSection } from '../common/jotai/JotaiSortableTableSection'

const moduleConfig = {
    ...streamVariablesConfig,
    title: 'Module variables',
    columns: streamVariablesConfig.columns.map(column => column.id === 'source' ? {
        ...column,
        sortAccessor: (item: { source: string, moduleId?: string, isSelectedModuleVariable?: boolean }) =>
            `${item.isSelectedModuleVariable ? '0' : item.source === 'formula' ? '1' : '2'}${variableSourceLabel(item)}`
    } : column)
}

/** Shared Variables table for layout and formula module editors. */
export default function StreamVariablesSection({ moduleId }: { moduleId?: string }) {
    return <JotaiSortableTableSection
        selector={moduleId ? 'StreamModule-variables' : STREAM_TABULAR_VARIABLES}
        title='Variables'
        subtitle={moduleId ? 'Module variables, declared dependencies, and common stream values' : 'Available variables to use on template'}
        itemsAtom={streamVariablesItemsAtom}
        config={moduleId ? moduleConfig : streamVariablesConfig}
    />
}

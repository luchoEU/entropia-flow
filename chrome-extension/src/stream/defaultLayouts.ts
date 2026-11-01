import type { StreamExportLayout, StreamSavedLayout } from './data'
import { exportToSavedLayout } from './data.convert'
import { initialSharedModules } from './defaultFormulaModules'
import type { StreamStateIn } from '../view/application/state/stream'
import defaultLayout from '../view/application/helpers/layout/default.entropiaflow.layout.json'
import huntLayout from '../view/application/helpers/layout/hunt.entropiaflow.layout.json'
import lootLayout from '../view/application/helpers/layout/loot.entropiaflow.layout.json'
import globalsLayout from '../view/application/helpers/layout/globals.entropiaflow.layout.json'
import variablesLayout from '../view/application/helpers/layout/variables.entropiaflow.layout.json'
import historyLayout from '../view/application/helpers/layout/history.entropiaflow.layout.json'
import inventoryLayout from '../view/application/helpers/layout/inventory.entropiaflow.layout.json'
import refinedLayout from '../view/application/helpers/layout/refined.entropiaflow.layout.json'
import skillsLayout from '../view/application/helpers/layout/skills.entropiaflow.layout.json'

function loadBuiltinLayout(layout: StreamExportLayout): StreamSavedLayout {
    const saved = exportToSavedLayout(JSON.parse(JSON.stringify(layout)))
    return { ...saved, readonly: true, stared: false }
}

/** Read-only built-ins saved before specifications existed can display their matching definition without rewriting storage. */
function getLayoutSpecification(id: string, layout: StreamSavedLayout): string | undefined {
    if (layout.specification) return layout.specification
    if (!layout.readonly) return undefined
    const builtins: Record<string, StreamExportLayout> = {
        'entropiaflow.default': defaultLayout, 'entropiaflow.hunt': huntLayout, 'entropiaflow.loot': lootLayout,
        'entropiaflow.globals': globalsLayout, 'entropiaflow.skills': skillsLayout,
        'entropiaflow.history': historyLayout, 'entropiaflow.inventory': inventoryLayout, 'entropiaflow.variables': variablesLayout, 'entropiaflow.refined': refinedLayout,
    }
    const builtin = builtins[id]
    if (!builtin) return undefined
    return layout.htmlTemplate === builtin.htmlTemplate && layout.cssTemplate === builtin.cssTemplate && layout.formulaJavaScript === builtin.formulaJavaScript
        ? builtin.specification : undefined
}

/** Creates independent default stream state for either runtime. */
function createInitialStreamState(): StreamStateIn {
    return {
        modules: initialSharedModules(),
        advanced: false,
        defaultAuthor: undefined!,
        view: [],
        layouts: {
            'entropiaflow.default': loadBuiltinLayout(defaultLayout),
            'entropiaflow.hunt': loadBuiltinLayout(huntLayout),
            'entropiaflow.loot': loadBuiltinLayout(lootLayout),
            'entropiaflow.globals': loadBuiltinLayout(globalsLayout),
            'entropiaflow.skills': loadBuiltinLayout(skillsLayout),
            'entropiaflow.inventory': loadBuiltinLayout(inventoryLayout),
            'entropiaflow.variables': loadBuiltinLayout(variablesLayout),
            'entropiaflow.refined': loadBuiltinLayout(refinedLayout),
            'entropiaflow.history': loadBuiltinLayout(historyLayout),
        },
        trashLayouts: {},
    }
}

export { createInitialStreamState, getLayoutSpecification }

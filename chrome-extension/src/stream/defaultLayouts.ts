import type { StreamExportLayout, StreamSavedLayout } from './data'
import { exportToSavedLayout } from './data.convert'
import { initialSharedModules } from './defaultFormulaModules'
import type { StreamStateIn } from '../view/application/state/stream'
import defaultLayout from '../view/application/helpers/layout/default.entropiaflow.layout.json'
import huntLayout from '../view/application/helpers/layout/hunt.entropiaflow.layout.json'
import lootLayout from '../view/application/helpers/layout/loot.entropiaflow.layout.json'
import globalsLayout from '../view/application/helpers/layout/globals.entropiaflow.layout.json'
import skillsLayout from '../view/application/helpers/layout/skills.entropiaflow.layout.json'

function loadBuiltinLayout(layout: StreamExportLayout): StreamSavedLayout {
    const saved = exportToSavedLayout(JSON.parse(JSON.stringify(layout)))
    return { ...saved, readonly: true, stared: false }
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
        },
        trashLayouts: {},
    }
}

export { createInitialStreamState }

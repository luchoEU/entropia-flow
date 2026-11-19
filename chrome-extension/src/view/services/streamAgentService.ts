import { buildLayoutEditingPrompt } from './streamLayoutPrompt'
import * as Babel from '@babel/standalone'
import { callGeminiWithTools, GeminiMessage } from './geminiService'
import { layoutSpecificationTemplate, StreamUserImageVariable, StreamSavedLayout } from '../../stream/data'

// ─────────────────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────────────────

export interface AgentImageEntry {
    name: string
    value: string
    description?: string
}

export interface AgentResponse {
    /** Raw explanation the model gave (used as the chat "agent" message) */
    explanation: string
    /** If present, replaces the layout's formulaJavaScript */
    formulaJavaScript?: string
    /** If present, replaces the layout's htmlTemplate */
    htmlTemplate?: string
    /** If present, replaces the layout's cssTemplate */
    cssTemplate?: string
    /** If present, replaces the layout's images list */
    images?: AgentImageEntry[]
    /** If present, replaces the layout's description */
    description?: string
    layoutSpecification?: string
    author?: string
    roles?: string[]
    dependencies?: string[]
    resizeMode?: 'scale' | 'reflow'
}

// ── Variables Describer ──────────────────────────────────────────────────────

export function describeVariableTypes(
    commonData: Record<string, any>,
    layoutData: Record<string, any>,
    varDescMap: Record<string, string> = {}
): string {
    const merged = { ...commonData, ...layoutData }

    const getTypeString = (val: any, indent: string = ''): string => {
        if (val === null || val === undefined) return 'any'
        if (Array.isArray(val)) {
            if (val.length === 0) return 'Array'
            const item = val[0]
            if (typeof item === 'object' && item !== null) {
                const keys = Object.entries(item)
                    .map(([k, v]) => `${k}: ${typeof v}`)
                    .join(', ')
                return `Array of { ${keys} }`
            }
            return `Array of ${typeof item}`
        }
        if (typeof val === 'object') {
            const keys = Object.entries(val)
                .map(([k, v]) => `\n${indent}  ${k}: ${getTypeString(v, indent + '  ')}`)
                .join(',')
            return `{${keys}\n${indent}}`
        }
        return typeof val
    }

    return Object.entries(merged)
        .map(([key, value]) => {
            const desc = varDescMap[key] ? ` - *${varDescMap[key]}*` : ''
            return `- **${key}** (${getTypeString(value)})${desc}`
        })
        .join('\n')
}

// ─────────────────────────────────────────────────────────────────────────────
// System prompt
// ─────────────────────────────────────────────────────────────────────────────



// ─────────────────────────────────────────────────────────────────────────────
// Response parser
// ─────────────────────────────────────────────────────────────────────────────

export function parseAgentResponse(raw: string): AgentResponse {
    // The model is instructed to return raw JSON, but sometimes wraps it.
    const jsonMatch = raw.match(/\{[\s\S]*\}/)
    if (!jsonMatch) {
        throw new Error('Model did not return a JSON object')
    }
    const parsed = JSON.parse(jsonMatch[0]) as Partial<AgentResponse>
    for (const key of ['description', 'layoutSpecification', 'author'] as const) if (parsed[key] !== undefined && typeof parsed[key] !== 'string') throw new Error(`Invalid ${key}`)
    for (const key of ['roles', 'dependencies'] as const) if (parsed[key] !== undefined && (!Array.isArray(parsed[key]) || parsed[key]!.some(item => typeof item !== 'string'))) throw new Error(`Invalid ${key}`)
    if (parsed.resizeMode !== undefined && parsed.resizeMode !== 'scale' && parsed.resizeMode !== 'reflow') throw new Error('Invalid resize mode')
    return {
        explanation: String(parsed.explanation ?? 'Done.'),
        formulaJavaScript: parsed.formulaJavaScript,
        htmlTemplate: parsed.htmlTemplate,
        cssTemplate: parsed.cssTemplate,
        images: parsed.images,
        description: parsed.description,
        layoutSpecification: parsed.layoutSpecification,
        author: parsed.author,
        roles: parsed.roles,
        dependencies: parsed.dependencies,
        resizeMode: parsed.resizeMode,
    }
}

export function validateFormulaJavaScript(jsCode: string): void {
    if (!jsCode || !jsCode.trim()) return
    try {
        Babel.transform(jsCode, { presets: ['env'], parserOpts: { allowReturnOutsideFunction: true } })
    } catch (err: any) {
        throw new Error(`Formula JavaScript syntax error: ${err.message}`)
    }
}

// ─────────────────────────────────────────────────────────────────────────────
// Public API
// ─────────────────────────────────────────────────────────────────────────────

export async function sendAgentMessage(
    apiKey: string,
    userMessage: string,
    layout: StreamSavedLayout,
    commonData: Record<string, any>,
    layoutData: Record<string, any>,
    varDescMap: Record<string, string>,
    history: GeminiMessage[],
    modelName: string = 'gemini-3.5-flash'
): Promise<{ response: AgentResponse; updatedHistory: GeminiMessage[] }> {
    const systemPrompt = buildLayoutEditingPrompt(layout, describeVariableTypes(commonData, layoutData, varDescMap))

    let currentHistory = [...history]
    let currentPrompt = userMessage
    const maxRetries = 2
    let attempt = 0
    let lastError: any = null

    while (attempt <= maxRetries) {
        const rawText = await callGeminiWithTools(apiKey, systemPrompt, currentHistory, currentPrompt, modelName, new AbortController().signal, async name => name === 'get_layout_specification_template' ? layoutSpecificationTemplate : { error: 'Unknown tool' }, undefined, undefined, undefined, false, false, false, true, false)

        try {
            const response = parseAgentResponse(rawText)

            if (response.formulaJavaScript) {
                validateFormulaJavaScript(response.formulaJavaScript)
            }

            const updatedHistory: GeminiMessage[] = [
                ...history,
                { role: 'user', parts: [{ text: userMessage }] },
                { role: 'model', parts: [{ text: rawText }] },
            ]

            return { response, updatedHistory }
        } catch (err: any) {
            console.warn(`Attempt ${attempt} to parse/validate agent response failed:`, err)
            lastError = err

            if (attempt === maxRetries) {
                break
            }

            currentHistory = [
                ...currentHistory,
                { role: 'user', parts: [{ text: currentPrompt }] },
                { role: 'model', parts: [{ text: rawText }] }
            ]
            currentPrompt = `Your previous response had a validation/syntax error:
${err.message}

Please fix the error and output the corrected valid JSON object.`
            attempt++
        }
    }

    throw lastError
}

export function extractVarsFromRenderData(
    commonData: Record<string, any>,
    layoutData: Record<string, any>
): string[] {
    const flatten = (obj: Record<string, any>, prefix = ''): string[] =>
        Object.entries(obj).flatMap(([k, v]) => {
            const key = prefix ? `${prefix}.${k}` : k
            if (v && typeof v === 'object' && !Array.isArray(v)) return flatten(v as Record<string, any>, key)
            return [key]
        })
    return [...new Set([...flatten(commonData), ...flatten(layoutData)])]
}

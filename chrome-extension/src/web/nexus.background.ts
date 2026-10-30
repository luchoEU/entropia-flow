import { nexusApiUrl } from './nexus.url'

/** The catalog page is client-rendered; use the structured API rather than HTML. */
export async function loadBlueprintList(): Promise<string[] | undefined> {
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 20000)
    try {
        const response = await fetch(nexusApiUrl('blueprints'), { signal: controller.signal })
        if (!response.ok) return undefined
        const data: unknown = await response.json()
        if (!Array.isArray(data)) return undefined
        const names = data.flatMap(item => typeof item?.Name === 'string' && item.Name.trim() ? [item.Name.trim()] : [])
        return names.length ? [...new Set(names)] : undefined
    } catch {
        return undefined
    } finally {
        clearTimeout(timeout)
    }
}

/** Describe values without serializing their content or runtime-generated object keys. */
function describeStandaloneVariableTypes(common: Record<string, unknown>, layout: Record<string, unknown>, descriptions: Record<string, string> = {}): string {
    const known: Record<string, string> = {
        items: 'Array<{ name: string, quantity: number, value: number, container: string }>',
        loot: 'Array<{ name: string, quantity: number, value: number }>',
        kills: 'Array<{ time: number, items: Array<{ name: string, quantity: number, value: number }>, total: number }>',
        skill: 'Array<{ name: string, value: number, count: number }>',
        global: 'Array<{ time: number, player: string, name: string, type: string, value: number, isHoF: boolean, isATH: boolean }>',
        team: '{ players: string[], loot: Array<{ name: string, quantity: number[] }> }',
    }
    return Object.entries({ ...common, ...layout }).map(([name, value]) => {
        const type = known[name] ?? (value === null || value === undefined ? 'unknown' : Array.isArray(value) ? 'Array' : typeof value)
        return `- ${name} (${type})${descriptions[name] ? ` - ${descriptions[name]}` : ''}`
    }).join('\n')
}
export { describeStandaloneVariableTypes }

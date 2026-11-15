type CrafterQueueSource = { blueprints?: Record<string, any>; recipeLoads?: Record<string, 'queued' | 'loading' | 'failed'> }
type QueueAction = { type: string; name: string; value?: string }

/** A failed recipe is left for explicit retry; local recipes take precedence. */
export function selectMissingCrafterRecipes(blueprints: Record<string, any>, names: string[]): string[] {
    return [...new Set(names)].filter(name => {
        const entry = blueprints[name]
        const local = entry?.user?.materials
        const web = entry?.web?.blueprint
        const materials = web?.data?.value?.materials
        return !(Array.isArray(local) && local.length) && !(Array.isArray(materials) && materials.length) && !web?.errors?.length
    })
}

/** Synchronize an overlay's visible blueprint list with the shared recipe queue. */
export class CrafterRecipeQueueView {
    private readonly owner = crypto.randomUUID()
    private root?: HTMLElement
    private source?: CrafterQueueSource
    private desired = '[]'
    private sent = '[]'
    private running = false
    private closed = false
    private heartbeat?: ReturnType<typeof setInterval>
    private scheduled?: ReturnType<typeof setTimeout>
    private readonly input = () => { if (this.scheduled) clearTimeout(this.scheduled); this.scheduled = setTimeout(() => this.refresh(), 0) }
    private readonly unload = () => { this.close() }

    constructor(private readonly send: (action: QueueAction) => Promise<unknown>, private readonly report: (message: string) => void = () => {}) {}

    update(root: HTMLElement, source: CrafterQueueSource | undefined): void {
        if (this.closed) return
        if (this.root !== root) {
            this.root?.removeEventListener('input', this.input)
            this.root?.ownerDocument.defaultView?.removeEventListener('pagehide', this.unload)
            this.root = root
            root.addEventListener('input', this.input)
            root.ownerDocument.defaultView?.addEventListener('pagehide', this.unload)
        }
        this.source = source
        this.refresh()
    }

    private visible(element: HTMLElement, root: HTMLElement, cache: Map<HTMLElement, boolean>): boolean {
        const cached = cache.get(element)
        if (cached !== undefined) return cached
        const view = root.ownerDocument.defaultView
        const style = view?.getComputedStyle(element)
        const result = !element.hidden && element.getAttribute('aria-hidden') !== 'true'
            && style?.display !== 'none' && style?.visibility !== 'hidden'
            && (element === root || !element.parentElement || this.visible(element.parentElement, root, cache))
        cache.set(element, result)
        return result
    }

    private refresh(): void {
        const root = this.root
        if (!root || this.closed) return
        const names: string[] = []
        const blueprints = this.source?.blueprints ?? {}
        const visibility = new Map<HTMLElement, boolean>()
        for (const section of Array.from(root.querySelectorAll<HTMLElement>('[data-crafter-queue]'))) {
            if (!this.visible(section, root, visibility)) continue
            for (const row of Array.from(section.querySelectorAll<HTMLElement>('[data-crafter-queue-name]'))) {
                if (!this.visible(row, root, visibility)) continue
                const name = row.dataset.crafterQueueName?.trim()
                if (!name) continue
                names.push(name)
                const status = row.querySelector<HTMLElement>('[data-crafter-queue-status]')
                if (!status) continue
                const state = this.source?.recipeLoads?.[name]
                const errors = blueprints[name]?.web?.blueprint?.errors
                const localMaterials = blueprints[name]?.user?.materials
                const hasLocalRecipe = Array.isArray(localMaterials) && localMaterials.length > 0
                status.replaceChildren()
                status.setAttribute('role', 'status')
                if (hasLocalRecipe) status.removeAttribute('aria-busy')
                else if (state === 'loading') {
                    const spinner = root.ownerDocument.createElement('span')
                    spinner.className = 'crafter-recipe-spinner'; spinner.textContent = '⟳'; spinner.setAttribute('aria-hidden', 'true')
                    status.append(spinner, ' Loading'); status.setAttribute('aria-busy', 'true')
                }
                else if (state === 'queued') { status.textContent = 'Queued'; status.removeAttribute('aria-busy') }
                else if (state === 'failed' || Array.isArray(errors) && errors.length) {
                    status.removeAttribute('aria-busy')
                    const button = root.ownerDocument.createElement('button')
                    button.type = 'button'; button.textContent = 'Retry recipe'; button.dataset.streamAction = 'crafter-recipe-load'; button.dataset.actionName = name
                    button.setAttribute('aria-label', `Retry recipe for ${name}`)
                    if (typeof errors?.[0]?.message === 'string') button.title = errors[0].message
                    status.append(button)
                } else status.removeAttribute('aria-busy')
            }
        }
        const missing = this.source ? selectMissingCrafterRecipes(blueprints, names).filter(name => this.source?.recipeLoads?.[name] !== 'failed') : [...new Set(names)]
        this.desired = JSON.stringify(missing)
        if (this.desired !== '[]' && !this.heartbeat) this.heartbeat = setInterval(() => { this.sent = ''; this.drain() }, 10000)
        else if (this.desired === '[]' && this.heartbeat) { clearInterval(this.heartbeat); this.heartbeat = undefined }
        this.drain()
    }

    private drain(): void {
        if (this.running || this.desired === this.sent) return
        const value = this.desired
        this.running = true
        void this.send({ type: 'crafter-queue-set', name: this.owner, value }).then(() => {
            this.sent = value
        }, error => {
            this.sent = value
            this.report(error instanceof Error ? error.message : 'Could not update the recipe queue.')
        }).finally(() => { this.running = false; if (this.desired !== this.sent) this.drain() })
    }

    close(): void {
        if (this.closed) return
        this.closed = true
        if (this.scheduled) clearTimeout(this.scheduled)
        if (this.heartbeat) clearInterval(this.heartbeat)
        this.root?.removeEventListener('input', this.input)
        this.root?.ownerDocument.defaultView?.removeEventListener('pagehide', this.unload)
        this.desired = '[]'
        this.drain()
    }
}

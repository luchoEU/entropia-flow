/** A key participating in a reset. Stores may be different physical backends. */
interface ResetKey {
    store: string
    key: string
}

interface ResetStore {
    get(key: string): Promise<unknown>
    set(key: string, value: unknown): Promise<void>
    remove(key: string): Promise<void>
}

interface ResetChange extends ResetKey {
    value?: unknown
    remove?: boolean
}

interface Snapshot extends ResetKey {
    present: boolean
    value?: unknown
}

interface Journal {
    version: 1
    before: Snapshot[]
}

/**
 * Recoverable transaction for a reset spanning storage backends. The caller must
 * exclude other readers and writers until recovery/reset finishes. A durable
 * journal is written before touching any participant and is retained until all
 * changes have been committed. Recovery always restores the original values.
 */
class ResetTransaction {
    constructor(
        private readonly stores: Record<string, ResetStore>,
        private readonly journalStore: ResetStore,
        private readonly journalKey: string,
    ) {}

    private store(name: string): ResetStore {
        const store = this.stores[name]
        if (!store) throw new Error(`Unknown reset store: ${name}`)
        return store
    }

    async recover(): Promise<void> {
        const journal = await this.journalStore.get(this.journalKey) as Journal | undefined
        if (journal === undefined) return
        if (journal?.version !== 1 || !Array.isArray(journal.before)) throw new Error('Invalid reset recovery journal')
        for (const snapshot of journal.before) {
            if (typeof snapshot.store !== 'string' || typeof snapshot.key !== 'string' || typeof snapshot.present !== 'boolean') throw new Error('Invalid reset recovery snapshot')
            const store = this.store(snapshot.store)
            if (snapshot.present) await store.set(snapshot.key, snapshot.value)
            else await store.remove(snapshot.key)
        }
        await this.journalStore.remove(this.journalKey)
    }

    async run(changes: ResetChange[]): Promise<void> {
        await this.recover()
        const seen = new Set<string>()
        const before: Snapshot[] = []
        for (const change of changes) {
            const id = JSON.stringify([change.store, change.key])
            if (seen.has(id)) throw new Error('Duplicate reset key')
            seen.add(id)
            const value = await this.store(change.store).get(change.key)
            before.push({ store: change.store, key: change.key, present: value !== undefined, ...(value !== undefined ? { value } : {}) })
        }
        await this.journalStore.set(this.journalKey, { version: 1, before } satisfies Journal)
        try {
            for (const change of changes) {
                const store = this.store(change.store)
                if (change.remove) await store.remove(change.key)
                else await store.set(change.key, change.value)
            }
            await this.journalStore.remove(this.journalKey)
        } catch (error) {
            try {
                await this.recover()
            } catch (recoveryError) {
                throw new Error(`Reset failed; recovery must complete before storage can be used: ${String(error)}; ${String(recoveryError)}`)
            }
            throw error
        }
    }
}

export { ResetTransaction }
export type { ResetChange, ResetStore }

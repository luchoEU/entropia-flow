import { StreamRenderValue, StreamStateVariable, StreamTemporalVariable } from "../../stream/data";
import { StreamVariablesBuilder, StreamTemporalVariablesBuilder, StreamBuilderState } from "./streamVariablesBuilder";
import GameLogHistory, { IGameLogHistory } from "./gameLogHistory";
import { cloneJournalValue } from './gameLogJournal';

const trustedGameLogSources = new WeakSet<object>()
export function isTrustedGameLogSource(value: unknown): boolean { return !!value && typeof value === 'object' && trustedGameLogSources.has(value) }

class GameLogVariablesBuilder implements StreamVariablesBuilder, StreamTemporalVariablesBuilder {
    private gameLogHistory: IGameLogHistory
    public onChanged?: () => Promise<void>
    public onTemporalChanged?: () => Promise<void>
    
    constructor(gameLogHistory: IGameLogHistory) {
        this.gameLogHistory = gameLogHistory
        this.gameLogHistory.subscribeOnChanged(async () => await this.onChanged?.())
    }
    
    getName(): string {
        return 'gameLog'
    }

    async getVariables(state: StreamBuilderState, signal?: AbortSignal): Promise<StreamStateVariable[]> {
        const gameLog = this.gameLogHistory.getGameLog()
        const error = this.gameLogHistory.getSourceError?.()
        const source = this.gameLogHistory.getStreamSourceSnapshotAsync ? await this.gameLogHistory.getStreamSourceSnapshotAsync(signal) : this.gameLogHistory.getSourceSnapshotAsync ? await this.gameLogHistory.getSourceSnapshotAsync(signal) : this.gameLogHistory.getSourceSnapshot?.()
        const gameLogSource = source ? { checkpoint: source.checkpoint, events: source.events, resetPositions: source.resetPositions, initialClocks: source.initialClocks } : undefined
        if (gameLogSource && source && this.gameLogHistory instanceof GameLogHistory && this.gameLogHistory.isTrustedSourceSnapshot(source)) trustedGameLogSources.add(gameLogSource)
        return [...(gameLogSource ? [{ name: 'gameLogSource', value: gameLogSource as unknown as StreamRenderValue, description: 'Parsed session events, restart boundaries and historical checkpoint' }] : [{ name: 'raw', value: cloneJournalValue(gameLog.raw) as unknown as StreamRenderValue, description: 'Retained parsed log records when the journal source is unavailable' }]), ...(error ? [{ name: 'gameLogSourceError', value: error, description: 'Game-log source persistence failure' }] : [])]
    }

    getTemporalName(): string {
        return 'gameLogStats'
    }

    async getTemporalVariables(state: StreamBuilderState): Promise<StreamTemporalVariable[]> {
        return []
    }
}

export { GameLogVariablesBuilder }

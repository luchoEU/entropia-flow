import type { OperatingMode } from './clientSettings';

const EXTENSION = 'chrome-extension';
const EXTENSION_DATA_TYPES = new Set(['version', 'stream', 'disconnect']);

function acceptRelayMessage(mode: OperatingMode, message: { from?: string; type: string }): boolean {
    if (mode === 'extension') return true;
    return message.from !== EXTENSION && !EXTENSION_DATA_TYPES.has(message.type);
}

function allowRelayDestination(mode: OperatingMode, destination: string): boolean {
    return mode === 'extension' || destination !== EXTENSION;
}

export { acceptRelayMessage, allowRelayDestination };

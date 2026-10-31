/** Recognize direct history requests locally; other phrasing can be interpreted by the agent. */
function historyIntent(input: string): 'undo' | 'redo' | undefined {
    const match = input.trim().match(/^(?:please\s+)?(?:(?:can|could|would) you\s+)?(undo|redo)(?:\s+(?:that|this|it|(?:the\s+)?(?:last|previous)\s+(?:change|update|action)))?(?:\s+please)?[.!?]*$/i);
    return match?.[1].toLowerCase() as 'undo' | 'redo' | undefined;
}
export { historyIntent };

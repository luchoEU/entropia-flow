async function awaitDefinitionReset(): Promise<void> {
    const response = await chrome.runtime.sendMessage({ name: 'await-definition-reset' })
    if (!response?.ok) throw new Error(response?.error || 'The layout reset did not complete')
}

export { awaitDefinitionReset }

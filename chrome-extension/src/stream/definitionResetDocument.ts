chrome.runtime.onMessage.addListener((message, _sender, respond) => {
    if (message?.target !== 'definition-reset') return false
    try {
        let value: unknown
        if (message.action === 'keys') value = Object.keys(localStorage)
        else if (message.action === 'get') value = localStorage.getItem(message.key) ?? undefined
        else if (message.action === 'set') localStorage.setItem(message.key, message.value)
        else if (message.action === 'remove') localStorage.removeItem(message.key)
        else throw new Error('Unsupported storage operation')
        respond({ ok: true, value })
    } catch (error) {
        respond({ ok: false, error: error instanceof Error ? error.message : String(error) })
    }
    return false
})

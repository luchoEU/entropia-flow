type Size = { width: number; height: number }

/** Calculate a window size without altering layout data or the saved definition. */
export function layoutResize(mode: 'scale' | 'reflow' | undefined, natural: Size, requested?: Size, previous?: Size): Size & { scale: number } {
    if (!requested || natural.width <= 0 || natural.height <= 0) return { ...natural, scale: 1 }
    if (mode === 'reflow') return { ...requested, scale: 1 }
    const base = previous && previous.width > 0 && previous.height > 0 ? previous : natural
    const widthChange = Math.abs(requested.width / base.width - 1)
    const heightChange = Math.abs(requested.height / base.height - 1)
    const scale = Math.max(0.01, widthChange >= heightChange ? requested.width / natural.width : requested.height / natural.height)
    return { width: Math.round(natural.width * scale), height: Math.round(natural.height * scale), scale }
}

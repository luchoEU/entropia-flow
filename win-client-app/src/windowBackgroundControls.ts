function setupWindowBackgroundControls(
    backgroundButton: HTMLElement | null,
    onNextBackground: () => void
) {
    backgroundButton?.addEventListener('click', (e) => {
        e.stopPropagation();
        onNextBackground();
    });
}

function updateBackgroundControlVisibility(backgroundButton: HTMLElement | null, favorites: readonly number[]): void {
    if (backgroundButton) backgroundButton.hidden = favorites.length === 1;
}

export {
    updateBackgroundControlVisibility,
    setupWindowBackgroundControls,
};

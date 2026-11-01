/** Report failures without depending on the hidden control host. */
export async function reportMacStartupFailure(show: (title: string, message: string) => Promise<void>): Promise<void> {
    try {
        await show('Entropia Flow', 'The Mac client could not start. Check the development log and restart the client.');
    } catch (error) {
        console.error('Could not display the Mac startup error:', error);
    }
}

export function trayMenuItems(showSignIn: boolean, version: string): { id: string; text: string }[] {
    return [
        { id: 'NEW', text: 'New Window' },
        { id: 'SETTINGS', text: 'Settings' },
        // Some native tray implementations retain trailing entries when the menu shrinks.
        showSignIn ? { id: 'SIGN_IN', text: 'Sign in' } : { id: 'SEP_ACCOUNT', text: '-' },
        { id: 'VERSION', text: `Version (${version})` },
        { id: 'SEP', text: '-' },
        { id: 'QUIT', text: 'Exit' },
    ];
}

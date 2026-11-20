export function trayIcon(os: string): string {
    return os === 'Darwin' ? '/resources/img/macTrayIcon.png' : '/resources/img/appIcon.png';
}

export function trayMenuItems(showSignIn: boolean, version: string): { id: string; text: string }[] {
    return [
        { id: 'NEW', text: 'New Window' },
        { id: 'SETTINGS', text: 'Settings' },
        ...(showSignIn ? [{ id: 'SIGN_IN', text: 'Sign in' }] : []),
        { id: 'VERSION', text: `Version (${version})` },
        { id: 'SEP', text: '-' },
        { id: 'QUIT', text: 'Exit' },
    ];
}

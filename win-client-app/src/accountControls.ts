export function applyAccountControls(signIn: HTMLButtonElement, signOut: HTMLButtonElement, account: { status: string; avatar?: string }): void {
    const signingIn = account.status === 'signing-in';
    const needsSignIn = account.status === 'sign-in-required' || account.status === 'signed-out'
        || (!account.avatar && !['connected', 'refreshing', 'waiting', 'paused'].includes(account.status) && !signingIn);
    signIn.hidden = !needsSignIn;
    signIn.disabled = false;
    signOut.hidden = needsSignIn;
    signOut.disabled = false;
    signOut.textContent = signingIn ? 'Cancel sign-in' : 'Sign out';
}

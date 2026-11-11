type AccountPresentation = { status: string; avatar?: string };

export function accountNeedsSignIn(account: AccountPresentation): boolean {
    if (account.status === 'sign-out-failed') return false;
    return account.status === 'sign-in-required' || account.status === 'signed-out'
        || (!account.avatar && !['connected', 'refreshing', 'waiting', 'paused', 'signing-in'].includes(account.status));
}

export function refreshVisible(account?: AccountPresentation): boolean {
    return !!account?.avatar && account.status !== 'signing-in' && !accountNeedsSignIn(account);
}

export function applyAccountControls(signIn: HTMLButtonElement, signOut: HTMLButtonElement, account: AccountPresentation): void {
    const signingIn = account.status === 'signing-in';
    const needsSignIn = accountNeedsSignIn(account);
    signIn.hidden = !needsSignIn;
    signIn.disabled = false;
    signOut.hidden = needsSignIn;
    signOut.disabled = false;
    signOut.textContent = signingIn ? 'Cancel sign-in' : 'Sign out';
}

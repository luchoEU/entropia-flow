import { describe, expect, it } from 'bun:test';
import { applyAccountControls, accountNeedsSignIn, refreshVisible } from './accountControls';

describe('account controls', () => {
    it('shows sign-in and refresh for the appropriate account states', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const states = [undefined, { status: 'signed-out' }, { status: 'signing-in' },
            { status: 'sign-in-required', avatar: 'Avatar' }, { status: 'waiting', avatar: 'Avatar' },
            { status: 'error', avatar: 'Avatar' }, { status: 'error' }, { status: 'sign-out-failed' }];
        // ============================================================================
        // ACT
        // ============================================================================
        const result = states.map(state => [state && accountNeedsSignIn(state), refreshVisible(state)]);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result).toEqual([[undefined, false], [true, false], [false, false], [true, false],
            [false, true], [false, true], [true, false], [false, false]]);
    });
    it('shows only the appropriate action, retaining cancellation while signing in', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
        const dom = new JSDOM('<button id="in">Sign in</button><button id="out">Sign out</button>');
        const signIn = dom.window.document.querySelector('#in') as HTMLButtonElement;
        const signOut = dom.window.document.querySelector('#out') as HTMLButtonElement;
        const states = [
            { status: 'signed-out' }, { status: 'signing-in' }, { status: 'connected', avatar: 'Avatar' },
            { status: 'sign-in-required', avatar: 'Avatar' }, { status: 'error', avatar: 'Avatar' }, { status: 'error' },
        ];
        // ============================================================================
        // ACT
        // ============================================================================
        const results = states.map(state => { applyAccountControls(signIn, signOut, state); return [signIn.hidden, signOut.hidden, signOut.textContent, signOut.disabled]; });
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(results).toEqual([
            [false, true, 'Sign out', false], [true, false, 'Cancel sign-in', false],
            [true, false, 'Sign out', false], [false, true, 'Sign out', false],
            [true, false, 'Sign out', false], [false, true, 'Sign out', false],
        ]);
        dom.window.close();
    });
});

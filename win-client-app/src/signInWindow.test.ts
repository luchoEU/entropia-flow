import { expect, it } from 'bun:test';
import { readFileSync } from 'fs';
import { join } from 'path';

it('keeps the Windows sign-in window above the always-on-top overlays', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const source = readFileSync(join(__dirname, '../login/AccountLogin.cs'), 'utf8');

    // ============================================================================
    // ACT
    // ============================================================================
    const constructor = source.slice(source.indexOf('internal AccountLoginForm('), source.indexOf('private async void InitializeWebView'));

    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(constructor).toContain('TopMost = true;');
});

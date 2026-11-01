const { describe, expect, it } = require('bun:test');
const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
const fs = require('node:fs');
const path = require('node:path');

const script = fs.readFileSync(path.join(__dirname, 'credentialFill.js'), 'utf8');
function run(html, url, username = 'test@example.invalid', password = 'test " < & password') {
    const dom = new JSDOM(html, { url, runScripts: 'outside-only' });
    let submissions = 0;
    dom.window.document.addEventListener('submit', event => { submissions++; event.preventDefault(); });
    const fn = new dom.window.Function('username', 'password', 'expectedOrigin', 'operation', 'generation', script);
    const result = fn(username, password, 'https://account.entropiauniverse.com', 'fill', 1);
    return { dom, result, submissions };
}

describe('Mac credential fill security', () => {
    it('fills exactly one matching form without submitting, preserving special characters', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const html = '<form action="/login"><input autocomplete="username"><input type="password"><button type="submit">Sign in</button></form>';
        // ============================================================================
        // ACT
        // ============================================================================
        const { dom, result, submissions } = run(html, 'https://account.entropiauniverse.com/login');
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result).toBe(true);
        expect(dom.window.document.querySelector('input[autocomplete=username]').value).toBe('test@example.invalid');
        expect(dom.window.document.querySelector('input[type=password]').value).toBe('test " < & password');
        expect(submissions).toBe(0);
        dom.window.close();
    });

    it('refuses wrong origins, cross-origin form actions and ambiguous fields', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const good = '<form action="/login"><input autocomplete="username"><input type="password"></form>';
        const cross = '<form action="https://elsewhere.invalid/login"><input autocomplete="username"><input type="password"></form>';
        const ambiguous = '<form><input autocomplete="username"><input autocomplete="username"><input type="password"></form>';
        // ============================================================================
        // ACT
        // ============================================================================
        const cases = [run(good, 'https://account.entropiauniverse.com.evil.invalid/'), run(good, 'http://account.entropiauniverse.com/'), run(good, 'https://account.entropiauniverse.com:444/'), run(cross, 'https://account.entropiauniverse.com/'), run(ambiguous, 'https://account.entropiauniverse.com/')];
        // ============================================================================
        // ASSERT
        // ============================================================================
        for (const { dom, result } of cases) { expect(result).toBe(false); expect(dom.window.document.querySelector('input[type=password]').value).toBe(''); dom.window.close(); }
    });

    it('refuses to fill even an otherwise valid same-origin embedded frame', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const dom = new JSDOM('<iframe></iframe>', { url: 'https://account.entropiauniverse.com/', runScripts: 'outside-only' });
        const frame = dom.window.document.querySelector('iframe').contentWindow;
        frame.document.body.innerHTML = '<form><input autocomplete="username"><input type="password"></form>';
        const fill = new frame.Function('username', 'password', 'expectedOrigin', 'operation', 'generation', script);
        // ============================================================================
        // ACT
        // ============================================================================
        const result = fill('synthetic', 'synthetic password', 'https://account.entropiauniverse.com', 'fill', 1);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result).toBe(false);
        expect(frame.document.querySelector('input[type=password]').value).toBe('');
        dom.window.document.querySelector('iframe').remove();
        dom.window.close();
    });

    it('clears both fields and rejects a late fill from before Clear', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const dom = new JSDOM('<form action="/login"><input autocomplete="username"><input type="password"></form>', { url: 'https://account.entropiauniverse.com/login', runScripts: 'outside-only' });
        const apply = new dom.window.Function('username', 'password', 'expectedOrigin', 'operation', 'generation', script);
        const origin = 'https://account.entropiauniverse.com';
        apply('synthetic', 'synthetic password', origin, 'fill', 1);
        // ============================================================================
        // ACT
        // ============================================================================
        const cleared = apply('', '', origin, 'clear', 2);
        const lateFill = apply('old', 'old secret', origin, 'fill', 1);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(cleared).toBe(true);
        expect(lateFill).toBe(false);
        expect(dom.window.document.querySelector('input[autocomplete=username]').value).toBe('');
        expect(dom.window.document.querySelector('input[type=password]').value).toBe('');
        dom.window.close();
    });

    it('does not clear fields on a different origin', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const dom = new JSDOM('<form><input autocomplete="username" value="original"><input type="password" value="original"></form>', { url: 'https://other.invalid/', runScripts: 'outside-only' });
        const apply = new dom.window.Function('username', 'password', 'expectedOrigin', 'operation', 'generation', script);
        // ============================================================================
        // ACT
        // ============================================================================
        const result = apply('', '', 'https://account.entropiauniverse.com', 'clear', 1);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result).toBe(false);
        expect(dom.window.document.querySelector('input[autocomplete=username]').value).toBe('original');
        expect(dom.window.document.querySelector('input[type=password]').value).toBe('original');
        dom.window.close();
    });
});

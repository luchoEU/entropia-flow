// Executed in WebKit's isolated client content world with structured arguments.
if (window !== window.top || window.location.origin !== expectedOrigin) return false;
if (!Number.isSafeInteger(generation) || !['fill', 'clear'].includes(operation)) return false;
if (generation < (globalThis.__entropiaCredentialGeneration ?? 0)) return false;
globalThis.__entropiaCredentialGeneration = generation;
const passwords = [...document.querySelectorAll('input[type="password"]')].filter(input => !input.disabled && !input.readOnly);
if (passwords.length !== 1) return false;
const passwordField = passwords[0];
const form = passwordField.form;
if (!form) return false;
let destination;
try { destination = new URL(form.action || window.location.href, window.location.href); } catch { return false; }
if (destination.origin !== expectedOrigin) return false;
const users = [...form.querySelectorAll('input')].filter(input => {
    if (input.disabled || input.readOnly || !['text', 'email'].includes(input.type)) return false;
    const hint = `${input.autocomplete} ${input.name} ${input.id}`.toLowerCase();
    return /(^|[^a-z])(username|user|login|email|account)([^a-z]|$)/.test(hint);
});
if (users.length !== 1) return false;
for (const [field, value] of [[users[0], operation === 'clear' ? '' : username], [passwordField, operation === 'clear' ? '' : password]]) {
    field.value = value;
    field.dispatchEvent(new Event('input', { bubbles: true }));
    field.dispatchEvent(new Event('change', { bubbles: true }));
}
return true;

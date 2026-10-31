/** Check structural CSS errors before replacing the last working result. */
function validateCss(source: string): void {
    const stack: string[] = [];
    let quote = '';
    let comment = false;
    let escaped = false;
    for (let index = 0; index < source.length; index++) {
        const char = source[index]; const next = source[index + 1];
        if (comment) { if (char === '*' && next === '/') { comment = false; index++; } continue; }
        if (quote) {
            if (escaped) { escaped = false; continue; }
            if (char === '\\') { escaped = true; continue; }
            if (char === quote) quote = '';
            continue;
        }
        if (char === '/' && next === '*') { comment = true; index++; continue; }
        if (char === '"' || char === "'") { quote = char; continue; }
        if (char === '{' || char === '(' || char === '[') stack.push(char);
        else if (char === '}' || char === ')' || char === ']') {
            const expected = char === '}' ? '{' : char === ')' ? '(' : '[';
            if (stack.pop() !== expected) throw new Error('Invalid CSS: unmatched delimiter');
        }
    }
    if (quote || comment || stack.length) throw new Error('Invalid CSS: unfinished rule, comment, or string');
}
/** Media must wait for an explicit user action. */
function validateNoAutoplay(html: string): void {
    if (/<(?:audio|video)\b(?:[^>"']|"[^"]*"|'[^']*')*\sautoplay(?:\s|=|\/?>)/i.test(html)) throw new Error('Media playback must start on user activation');
}
export { validateCss, validateNoAutoplay };

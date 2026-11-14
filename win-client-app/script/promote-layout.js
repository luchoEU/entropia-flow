const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const ts = require('typescript');
const mustache = require('../../chrome-extension/node_modules/mustache');
const rawTargets = require('../src/builtinSourceTargets.json');
const targets = Array.isArray(rawTargets) ? rawTargets : rawTargets.default;

const fields = ['description', 'roles', 'dependencies', 'builtinDataSources', 'formulaJavaScript', 'htmlTemplate', 'cssTemplate', 'images', 'resizeMode', 'purpose'];
function sourcePath(checkout, id) {
    const target = targets.find(item => item.id === id);
    if (!target) throw new Error('This built-in source format is not supported.');
    const dir = target.client ? path.join(checkout, 'win-client-app', 'src') : target.extension ? path.join(checkout, 'chrome-extension', 'src', 'stream') : path.join(checkout, 'chrome-extension', 'src', 'view', 'application', 'helpers', 'layout');
    const source = path.join(dir, target.file);
    if (fs.realpathSync(source) !== source || !fs.statSync(source).isFile()) throw new Error('The built-in source file is unavailable or is a symbolic link.');
    return source;
}
function promotedSource(original, clone) {
    const builtin = JSON.parse(original);
    if (!builtin || typeof builtin !== 'object' || Array.isArray(builtin) || typeof builtin.name !== 'string') throw new Error('Invalid built-in source.');
    if (!clone || typeof clone !== 'object' || Array.isArray(clone) || ![1, 2].includes(clone.schema)) throw new Error('Invalid cloned layout.');
    for (const field of fields) {
        if (field === 'purpose' && builtin.purpose !== undefined) continue;
        const value = clone[field];
        if (value === undefined) { delete builtin[field]; continue; }
        if (['description', 'formulaJavaScript', 'htmlTemplate', 'cssTemplate', 'resizeMode', 'purpose'].includes(field) && typeof value !== 'string') throw new Error(`Invalid ${field}.`);
        if (['roles', 'dependencies', 'builtinDataSources'].includes(field) && (!Array.isArray(value) || value.some(item => typeof item !== 'string'))) throw new Error(`Invalid ${field}.`);
        if (field === 'images' && (!Array.isArray(value) || value.some(item => !item || typeof item.name !== 'string' || typeof item.value !== 'string' || (item.description !== undefined && typeof item.description !== 'string')))) throw new Error('Invalid images.');
        builtin[field] = value;
    }
    if (builtin.resizeMode && !['scale', 'reflow'].includes(builtin.resizeMode)) throw new Error('Unsupported resize mode.');
    if (builtin.builtinDataSources?.some(value => !['commonVariables', 'layoutCatalog', 'layoutChooser'].includes(value))) throw new Error('Unsupported built-in data source.');
    if (builtin.formulaJavaScript) new Function(builtin.formulaJavaScript);
    for (const field of ['htmlTemplate', 'cssTemplate']) if (builtin[field]) {
        try { mustache.parse(builtin[field]); } catch { throw new Error(`Invalid ${field} template.`); }
    }
    for (const field of ['builtinDataSources', 'dependencies']) {
        const required = JSON.parse(original)[field] || [];
        if (required.length) builtin[field] = [...new Set([...required, ...(builtin[field] || [])])];
    }
    return JSON.stringify(builtin, null, 2) + '\n';
}
function promotedTypeScript(original, clone, functionName) {
    // Reuse validation and normalize only portable definition fields.
    const normalized = JSON.parse(promotedSource(JSON.stringify({ schema: 1, name: 'Built-in', author: 'Entropia Flow' }), clone));
    const file = ts.createSourceFile('builtin.ts', original, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
    if (file.parseDiagnostics.length) throw new Error('The built-in TypeScript source is invalid.');
    const fn = file.statements.find(item => ts.isFunctionDeclaration(item) && item.name?.text === functionName);
    const returns = fn?.body?.statements.filter(ts.isReturnStatement) ?? [];
    if (returns.length !== 1 || !returns[0].expression || !ts.isObjectLiteralExpression(returns[0].expression)) throw new Error('This built-in TypeScript source format is not supported.');
    const object = returns[0].expression;
    if (object.properties.some(item => !item.name || !ts.isIdentifier(item.name))) throw new Error('This built-in TypeScript source format is not supported.');
    if (object.properties.some(item => ts.getLeadingCommentRanges(original, item.pos)?.length) || ts.getLeadingCommentRanges(original, object.properties.end)?.length) throw new Error('This built-in definition contains comments that cannot be safely rewritten.');
    const supported = fields.filter(field => field !== 'purpose');
    const dependencyFields = ['builtinDataSources', 'dependencies'];
    const required = {};
    for (const field of dependencyFields) {
        const property = object.properties.find(item => item.name.text === field);
        if (!property) continue;
        let expression = property.initializer;
        if (expression && ts.isAsExpression(expression)) expression = expression.expression;
        if (!expression || !ts.isArrayLiteralExpression(expression)) throw new Error(`Cannot safely preserve ${field}.`);
        required[field] = expression.elements.map(item => {
            if (ts.isAsExpression(item)) item = item.expression;
            if (!ts.isStringLiteral(item)) throw new Error(`Cannot safely preserve ${field}.`);
            return item.text;
        });
    }
    for (const field of dependencyFields) if (required[field]?.length) normalized[field] = [...new Set([...required[field], ...(normalized[field] || [])])];
    if (normalized.images) normalized.images = normalized.images.map((image, i) => ({ id: i + 1, ...image }));
    const remaining = object.properties.filter(item => !supported.includes(item.name.text)).map(item => item.getText(file));
    const values = supported.filter(field => normalized[field] !== undefined).map(field => `${field}: ${JSON.stringify(normalized[field])}${field === 'resizeMode' ? ' as const' : field === 'builtinDataSources' ? ' as Array<"commonVariables" | "layoutCatalog" | "layoutChooser">' : ''}`);
    const replacement = `{\n        ${[...remaining, ...values].join(',\n        ')}\n    }`;
    const output = original.slice(0, object.getStart(file)) + replacement + original.slice(object.end);
    if (ts.createSourceFile('builtin.ts', output, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS).parseDiagnostics.length) throw new Error('The updated TypeScript source is invalid.');
    return output;
}
function sameContent(original, clone, target) {
    const result = target.function ? promotedTypeScript(original, clone, target.function) : promotedSource(original, clone);
    if (!target.function) return require('node:util').isDeepStrictEqual(JSON.parse(original), JSON.parse(result));
    const parse = text => {
        const file = ts.createSourceFile('builtin.ts', text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
        const constants = new Map();
        for (const statement of file.statements) if (ts.isVariableStatement(statement)) for (const declaration of statement.declarationList.declarations) if (ts.isIdentifier(declaration.name) && declaration.initializer) constants.set(declaration.name.text, declaration.initializer);
        function value(node, seen = new Set()) {
            if (ts.isAsExpression(node) || ts.isParenthesizedExpression(node)) return value(node.expression, seen);
            if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
            if (ts.isNumericLiteral(node)) return Number(node.text);
            if (node.kind === ts.SyntaxKind.TrueKeyword) return true;
            if (node.kind === ts.SyntaxKind.FalseKeyword) return false;
            if (ts.isIdentifier(node) && constants.has(node.text) && !seen.has(node.text)) { seen.add(node.text); return value(constants.get(node.text), seen); }
            if (ts.isTaggedTemplateExpression(node) && node.tag.getText(file) === 'String.raw' && ts.isNoSubstitutionTemplateLiteral(node.template)) return node.template.rawText ?? node.template.text;
            if (ts.isArrayLiteralExpression(node)) return node.elements.map(item => value(item, new Set(seen)));
            if (ts.isObjectLiteralExpression(node)) return Object.fromEntries(node.properties.map(item => { if (!ts.isPropertyAssignment(item) || !item.name) throw new Error('Cannot compare source expression.'); return [item.name.getText(file).replace(/^['"]|['"]$/g, ''), value(item.initializer, new Set(seen))]; }));
            throw new Error('Cannot compare source expression.');
        }
        const fn = file.statements.find(item => ts.isFunctionDeclaration(item) && item.name?.text === target.function);
        const object = fn.body.statements.find(ts.isReturnStatement).expression;
        const definition = {};
        for (const property of object.properties) if (fields.includes(property.name?.text) && property.name.text !== 'purpose') definition[property.name.text] = value(property.initializer);
        return definition;
    };
    try { return require('node:util').isDeepStrictEqual(parse(original), parse(result)); } catch { return false; }
}
function compare(checkout, request) {
    const target = targets.find(item => item.id === request.target);
    const source = sourcePath(path.resolve(checkout), request.target);
    return sameContent(fs.readFileSync(source, 'utf8'), request.clone, target);
}
function promote(checkout, request) {
    const source = sourcePath(path.resolve(checkout), request.target);
    const before = fs.readFileSync(source, 'utf8');
    const digest = crypto.createHash('sha256').update(before).digest('hex');
    if (digest !== request.expectedHash) throw new Error('The source changed after review. Review it again.');
    const target = targets.find(item => item.id === request.target);
    if (request.target === 'entropiaflow.layout-conversation') {
        const html = request.clone?.htmlTemplate;
        const required = ['data-layout-conversation', 'data-conversation-target', 'data-conversation-definition', 'data-conversation-voice', 'data-conversation-clear', 'data-conversation-readonly', 'data-conversation-voice-status', 'data-conversation-messages', 'data-conversation-form'];
        if (typeof html !== 'string' || required.some(marker => !html.includes(marker)) || !/<textarea\b/i.test(html)) throw new Error('The customization chat is missing required controls.');
    }
    const result = target.function ? promotedTypeScript(before, request.clone, target.function) : promotedSource(before, request.clone);
    const tmp = path.join(path.dirname(source), `.${path.basename(source)}.${crypto.randomUUID()}.tmp`);
    try {
        fs.writeFileSync(tmp, result, { flag: 'wx', mode: fs.statSync(source).mode });
        if (fs.readFileSync(source, 'utf8') !== before) throw new Error('The source changed after review. Review it again.');
        fs.renameSync(tmp, source);
    } finally { try { fs.unlinkSync(tmp); } catch (error) { if (error.code !== 'ENOENT') throw error; } }
    return source;
}
if (require.main === module) {
    try {
        const checkout = path.resolve(__dirname, '../..');
        const request = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
        process.stdout.write(request.compare ? JSON.stringify({ unchanged: compare(checkout, request) }) : promote(checkout, request));
    } catch (error) { process.stderr.write(error instanceof Error ? error.message : 'Source promotion failed.'); process.exitCode = 1; }
}
module.exports = { promotedSource, promotedTypeScript, promote, sourcePath, sameContent, compare };

const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

// Read registrations, rather than inferring IDs from filenames or maintaining a second registry.
function generate(checkout) {
    const registrations = ['chrome-extension/src/stream/defaultLayouts.ts', 'win-client-app/src/standaloneStreamStorage.ts'];
    const result = new Map();
    function read(file) { return ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true); }
    for (const registration of registrations) {
        const file = path.join(checkout, registration), tree = read(file), imports = new Map();
        for (const statement of tree.statements) {
            if (!ts.isImportDeclaration(statement) || !statement.importClause || !ts.isStringLiteral(statement.moduleSpecifier) || !statement.moduleSpecifier.text.startsWith('.')) continue;
            const base = path.resolve(path.dirname(file), statement.moduleSpecifier.text);
            const source = fs.existsSync(base) ? base : `${base}.ts`;
            if (!fs.existsSync(source)) continue;
            const clause = statement.importClause;
            if (clause.name) imports.set(clause.name.text, { source, name: 'default' });
            if (clause.namedBindings && ts.isNamedImports(clause.namedBindings)) for (const element of clause.namedBindings.elements) imports.set(element.name.text, { source, name: (element.propertyName || element.name).text });
        }
        function idOf(node) {
            if (ts.isComputedPropertyName(node)) return idOf(node.expression);
            if (ts.isStringLiteral(node)) return node.text;
            if (!ts.isIdentifier(node)) return undefined;
            const imported = imports.get(node.text);
            if (!imported || !imported.source.endsWith('.ts')) return undefined;
            let value;
            function visit(n) { if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.name.text === imported.name && n.initializer && ts.isStringLiteral(n.initializer)) value = n.initializer.text; ts.forEachChild(n, visit); }
            visit(read(imported.source)); return value;
        }
        function add(idNode, call) {
            const id = idOf(idNode);
            if (!id || !ts.isCallExpression(call) || !ts.isIdentifier(call.expression)) return;
            let imported = imports.get(call.expression.text), fn;
            if (call.expression.text === 'loadBuiltinLayout') {
                let argument = call.arguments[0];
                if (argument && ts.isAsExpression(argument)) argument = argument.expression;
                imported = argument && ts.isIdentifier(argument) ? imports.get(argument.text) : undefined;
            } else fn = imported?.name;
            if (!imported) return;
            const relative = path.relative(checkout, imported.source).replace(/\\/g, '/');
            const jsonPrefix = 'chrome-extension/src/view/application/helpers/layout/';
            const clientPrefix = 'win-client-app/src/';
            const extensionPrefix = 'chrome-extension/src/stream/';
            let target;
            if (!fn && relative.startsWith(jsonPrefix) && relative.endsWith('.json')) {
                try { const data = JSON.parse(fs.readFileSync(imported.source, 'utf8')); if (typeof data.name !== 'string') return; } catch { return; }
                target = { id, file: relative.slice(jsonPrefix.length) };
            } else if (fn && (relative.startsWith(clientPrefix) || relative.startsWith(extensionPrefix))) {
                const source = read(imported.source);
                const declaration = source.statements.find(n => ts.isFunctionDeclaration(n) && n.name?.text === fn);
                const returns = declaration?.body?.statements.filter(ts.isReturnStatement) || [];
                const object = returns.length === 1 && returns[0].expression;
                if (source.parseDiagnostics.length || !object || !ts.isObjectLiteralExpression(object) || object.properties.some(p => !p.name || !ts.isIdentifier(p.name))) return;
                const readonly = object.properties.find(p => p.name.text === 'readonly');
                if (!readonly || readonly.initializer?.kind !== ts.SyntaxKind.TrueKeyword) return;
                if (object.properties.some(p => ts.getLeadingCommentRanges(source.text, p.pos)?.length) || ts.getLeadingCommentRanges(source.text, object.properties.end)?.length) return;
                for (const field of ['dependencies', 'builtinDataSources']) {
                    const property = object.properties.find(p => p.name.text === field);
                    if (!property) continue;
                    let expression = property.initializer;
                    if (expression && ts.isAsExpression(expression)) expression = expression.expression;
                    if (!expression || !ts.isArrayLiteralExpression(expression) || expression.elements.some(e => { if (ts.isAsExpression(e)) e = e.expression; return !ts.isStringLiteral(e); })) return;
                }
                target = relative.startsWith(clientPrefix) ? { id, file: relative.slice(clientPrefix.length), function: fn, client: true } : { id, file: relative.slice(extensionPrefix.length), function: fn, extension: true };
            }
            if (target) result.set(id, target);
        }
        function visit(node) {
            if (ts.isPropertyAssignment(node)) add(node.name, node.initializer);
            if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isElementAccessExpression(node.left) && node.left.argumentExpression) add(node.left.argumentExpression, node.right);
            ts.forEachChild(node, visit);
        }
        visit(tree);
    }
    return [...result.values()].sort((a, b) => a.id.localeCompare(b.id));
}
function write(checkout) {
    const output = path.join(checkout, 'win-client-app/src/builtinSourceTargets.json');
    const content = JSON.stringify(generate(checkout), null, 2) + '\n';
    if (!fs.existsSync(output) || fs.readFileSync(output, 'utf8') !== content) fs.writeFileSync(output, content);
}
if (require.main === module) write(path.resolve(__dirname, '../..'));
module.exports = { generate, write };

import * as Babel from '@babel/standalone';

const overviewUsageCache = new Map<string, { names: Set<string>; uncertain: boolean }>();
export function overviewJavaScriptUsage(code?: string): { names: Set<string>; uncertain: boolean } {
    const names = new Set<string>(); let uncertain = false;
    if (!code) return { names, uncertain };
    const cached = overviewUsageCache.get(code); if (cached) return cached;
    try {
        Babel.transform(code, { code: false, parserOpts: { allowReturnOutsideFunction: true }, plugins: [() => ({ visitor: {
            ThisExpression() { uncertain = true; },
            ReferencedIdentifier(path: any) {
                const name = path.node.name;
                if (['globalThis', 'window', 'self', 'eval', 'Function'].includes(name) && !path.scope.hasBinding(name, true)) uncertain = true;
                if (path.scope.hasBinding(name, true)) return;
                let current = path; let full = name;
                while (current.parentPath?.isMemberExpression() && current.parentPath.node.object === current.node) {
                    const parent = current.parentPath; const prop = parent.node.property;
                    if (!parent.node.computed && prop.type === 'Identifier') full += `.${prop.name}`;
                    else if (parent.node.computed && (prop.type === 'StringLiteral' || prop.type === 'NumericLiteral')) full += `.${prop.value}`;
                    else { uncertain = true; break; }
                    current = parent;
                }
                names.add(full);
            },
        } })] });
    } catch { uncertain = true; }
    const result = { names, uncertain };
    if (overviewUsageCache.size >= 32) overviewUsageCache.clear();
    overviewUsageCache.set(code, result); return result;
}


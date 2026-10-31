import Mustache from "mustache";

function getUsedVariablesInTemplate(template: string): Set<string> {
    const tokens = Mustache.parse(template);
    const variables = new Set<string>();

    function recurse(tokens: any[]) {
        for (const token of tokens) {
            const [type, value, start, end, subTokens] = token;

            if (type === 'name' || type === '#' || type === '^' || type === '&' || type === '{') {
                variables.add(value);
            }

            if (Array.isArray(subTokens)) {
                recurse(subTokens);
            }
        }
    }

    recurse(tokens);
    return variables;
}

function getUsedVariablesInTemplateList(templates: (string | undefined)[]): string[] {
    return Array.from(getUsedVariablesInTemplate(templates.filter(v => v !== undefined).join('\n')));
}


export { getUsedVariablesInTemplate, getUsedVariablesInTemplateList };

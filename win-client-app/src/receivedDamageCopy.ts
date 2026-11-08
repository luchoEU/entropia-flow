/** Preserve the custom layout while hiding its hit count during interval editing. */
export function hideHitCountWhileEditing(template: string): string {
    const original = '<span>hits in {{interval}} s</span><b>{{hitCount}}</b>';
    const replacement = `{{^isEditingInterval}}${original}{{/isEditingInterval}}`;
    if (template.includes(replacement)) return template;
    if (template.split(original).length !== 2) throw new Error('The hit-count markup changed; no layout was modified.');
    return template.replace(original, replacement);
}

declare module 'mustache' {
    const Mustache: { render(template: string, view: unknown): string; parse(template: string): any[] };
    export default Mustache;
}

declare module '@babel/standalone' {
    export function transform(code: string, options?: unknown): { code?: string | null };
}

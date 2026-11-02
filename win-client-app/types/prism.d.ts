declare module 'prismjs' {
    const Prism: {
        languages: Record<string, any>;
        highlight(source: string, grammar: any, language: string): string;
    };
    export default Prism;
}

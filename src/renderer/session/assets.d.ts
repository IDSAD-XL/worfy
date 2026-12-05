// A stylesheet imported as text (Vite's `?inline`), for a shadow tree (SnippetTerminal.tsx).
declare module '*.css?inline' {
  const text: string
  export default text
}

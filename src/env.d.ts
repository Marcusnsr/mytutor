declare module '*.md?raw' {
  const content: string
  export default content
}
declare module 'pdfjs-dist/legacy/build/pdf.mjs' {
  export * from 'pdfjs-dist'
}
declare module '*.css'
declare module '*.png' {
  const src: string
  export default src
}

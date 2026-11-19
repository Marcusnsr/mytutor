import { memo, useEffect, useId, useState, type ReactNode } from 'react'
import ReactMarkdown, { defaultUrlTransform, type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import rehypeKatex from 'rehype-katex'
import 'katex/dist/katex.min.css'

export interface MarkdownProps {
  text: string
  onCite?: (tag: string, page: number) => void
  className?: string
}

// [S1 p.34] or [S1 p.34-36] → a link with a cite: URL.
const CITE = /\[(S\d+)\s+p\.\s?(\d+)(?:\s*[-–]\s*(\d+))?\]/g

function prepare(text: string) {
  return text.replace(CITE, (_m, tag: string, a: string, b?: string) => `[${tag} p.${a}${b ? `–${b}` : ''}](cite:${tag}:${a})`)
}

function Mermaid({ code }: { code: string }) {
  const id = useId().replace(/:/g, '')
  const [svg, setSvg] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let alive = true
    void import('mermaid').then(async ({ default: mermaid }) => {
      mermaid.initialize({
        startOnLoad: false,
        theme: 'dark',
        securityLevel: 'strict',
        fontFamily: '-apple-system, sans-serif',
        themeVariables: { background: '#202023', primaryColor: '#2c2c30', lineColor: '#8a8a90' }
      })
      try {
        const r = await mermaid.render(`m${id}`, code)
        if (alive) setSvg(r.svg)
      } catch {
        if (alive) setFailed(true)
      }
    })
    return () => {
      alive = false
    }
  }, [code, id])
  if (failed) return <pre><code>{code}</code></pre>
  if (!svg) return <div className="faint">Rendering diagram…</div>
  return <div className="mermaid-box" dangerouslySetInnerHTML={{ __html: svg }} />
}

function textOf(node: ReactNode): string {
  if (node == null || typeof node === 'boolean') return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join('')
  if (typeof node === 'object' && 'props' in node) return textOf((node as { props: { children?: ReactNode } }).props.children)
  return ''
}

export const Markdown = memo(function Markdown({ text, onCite, className }: MarkdownProps) {
  const components: Components = {
    a: ({ href, children }) => {
      if (href?.startsWith('cite:')) {
        const [, tag, page] = href.split(':')
        return (
          <a
            className="cite"
            title="Open source at this page"
            onClick={(e) => {
              e.preventDefault()
              onCite?.(tag, Number(page))
            }}
          >
            {children}
          </a>
        )
      }
      return (
        <a href={href} target="_blank" rel="noreferrer">
          {children}
        </a>
      )
    },
    code: ({ className: cls, children }) => {
      const lang = /language-(\w+)/.exec(cls || '')?.[1]
      if (lang === 'mermaid') return <Mermaid code={String(children).trim()} />
      return <code className={cls}>{children}</code>
    },
    pre: ({ children }) => {
      // Mermaid blocks render their own container.
      const child = Array.isArray(children) ? children[0] : children
      if (child && typeof child === 'object' && 'type' in child && child.type === Mermaid) return <>{children}</>
      return <pre>{children}</pre>
    },
    blockquote: ({ children }) => {
      const flat = textOf(children).trimStart()
      const m = /^\[!(NOTE|IMPORTANT|TIP|WARNING|CAUTION)\]/i.exec(flat)
      if (m) {
        const kind = m[1].toUpperCase()
        return (
          <div className={`callout ${kind === 'IMPORTANT' || kind === 'TIP' ? 'important' : 'note'}`}>
            <div className="callout-title">{kind === 'NOTE' ? 'Note' : kind[0] + kind.slice(1).toLowerCase()}</div>
            <StripMarker>{children}</StripMarker>
          </div>
        )
      }
      return <blockquote>{children}</blockquote>
    }
  }
  return (
    <div className={`doc ${className ?? ''}`}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkMath]}
        rehypePlugins={[[rehypeKatex, { throwOnError: false, strict: false }]]}
        components={components}
        urlTransform={(url) => (url.startsWith('cite:') ? url : defaultUrlTransform(url))}
      >
        {prepare(text)}
      </ReactMarkdown>
    </div>
  )
})

/** Remove the leading "[!NOTE]" marker from a callout's first paragraph. */
function StripMarker({ children }: { children: ReactNode }) {
  let done = false
  const strip = (node: ReactNode): ReactNode => {
    if (done) return node
    if (typeof node === 'string') {
      const out = node.replace(/^\s*\[!(NOTE|IMPORTANT|TIP|WARNING|CAUTION)\]\s*/i, '')
      if (out !== node) done = true
      return out
    }
    if (Array.isArray(node)) return node.map(strip)
    if (node && typeof node === 'object' && 'props' in node) {
      const el = node as React.ReactElement<{ children?: ReactNode }>
      return { ...el, props: { ...el.props, children: strip(el.props.children) } } as ReactNode
    }
    return node
  }
  return <>{strip(children)}</>
}

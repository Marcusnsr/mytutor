import { useMemo } from 'react'
import dagre from 'dagre'

export interface GNode {
  id: string
  label: string
  color?: string
  sub?: string
  emphasis?: boolean
  dim?: boolean
}

/** A layered dependency graph (prerequisites below, goals above). */
export function Graph(props: {
  nodes: GNode[]
  edges: [string, string][]
  onSelect?: (id: string) => void
  selected?: string | null
  compact?: boolean
  direction?: 'BT' | 'LR' | 'TB'
}) {
  const { nodes, edges, compact } = props
  const layout = useMemo(() => {
    const g = new dagre.graphlib.Graph()
    g.setGraph({
      rankdir: props.direction ?? 'BT',
      nodesep: compact ? 14 : 22,
      ranksep: compact ? 28 : 42,
      marginx: 16,
      marginy: 16
    })
    g.setDefaultEdgeLabel(() => ({}))
    const w = compact ? 150 : 180
    for (const n of nodes) {
      const lines = wrap(n.label, compact ? 22 : 26)
      g.setNode(n.id, { width: w, height: 16 + lines.length * 15 + (n.sub ? 14 : 0), lines })
    }
    for (const [a, b] of edges) if (g.hasNode(a) && g.hasNode(b)) g.setEdge(a, b)
    dagre.layout(g)
    const gg = g.graph() as { width?: number; height?: number }
    return { g, width: gg.width ?? 0, height: gg.height ?? 0 }
  }, [nodes, edges, compact, props.direction])

  const byId = new Map(nodes.map((n) => [n.id, n]))
  return (
    <svg width={layout.width} height={layout.height} style={{ display: 'block', margin: '0 auto' }}>
      <defs>
        <marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
          <path d="M 0 0 L 10 5 L 0 10 z" fill="rgba(255,255,255,0.28)" />
        </marker>
      </defs>
      {layout.g.edges().map((e) => {
        const pts = (layout.g.edge(e) as { points: { x: number; y: number }[] }).points
        const d = pts.map((p, i) => `${i ? 'L' : 'M'}${p.x},${p.y}`).join(' ')
        const dim = byId.get(e.v)?.dim && byId.get(e.w)?.dim
        return (
          <path
            key={`${e.v}-${e.w}`}
            d={d}
            fill="none"
            stroke={dim ? 'rgba(255,255,255,0.08)' : 'rgba(255,255,255,0.2)'}
            strokeWidth={1.2}
            markerEnd="url(#arrow)"
          />
        )
      })}
      {layout.g.nodes().map((id) => {
        const n = layout.g.node(id) as { x: number; y: number; width: number; height: number; lines: string[] }
        const node = byId.get(id)!
        const sel = props.selected === id
        return (
          <g
            key={id}
            transform={`translate(${n.x - n.width / 2},${n.y - n.height / 2})`}
            onClick={() => props.onSelect?.(id)}
            className="node-rect"
            opacity={node.dim ? 0.45 : 1}
          >
            <rect
              width={n.width}
              height={n.height}
              rx={7}
              fill={sel ? '#33363d' : node.emphasis ? '#2b3240' : '#26262a'}
              stroke={sel ? 'var(--accent)' : node.emphasis ? 'rgba(91,157,255,0.6)' : 'rgba(255,255,255,0.12)'}
            />
            <rect x={0} y={8} width={3} height={n.height - 16} rx={1.5} fill={node.color ?? 'transparent'} />
            {n.lines.map((l, i) => (
              <text key={i} x={12} y={20 + i * 15} fontSize={compact ? 11.5 : 12} fill="#e6e6e9">
                {l}
              </text>
            ))}
            {node.sub && (
              <text x={12} y={20 + n.lines.length * 15} fontSize={10.5} fill="#85858c">
                {node.sub}
              </text>
            )}
          </g>
        )
      })}
    </svg>
  )
}

function wrap(s: string, max: number): string[] {
  const words = s.split(/\s+/)
  const lines: string[] = []
  let cur = ''
  for (const w of words) {
    if ((cur + ' ' + w).trim().length > max && cur) {
      lines.push(cur)
      cur = w
    } else cur = (cur + ' ' + w).trim()
  }
  if (cur) lines.push(cur)
  return lines.slice(0, 3).map((l, i, arr) => (i === 2 && arr.length === 3 && words.join(' ').length > lines.join(' ').length ? l + '…' : l))
}

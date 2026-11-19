// Turning files into pages of text, and pages of text into a concept map.

import fs from 'node:fs'
import path from 'node:path'
import { nanoid } from 'nanoid'
import { z } from 'zod'
import type { Concept, ConceptMap, Source, SourceKind, SourcePage, Subject } from '@shared/types'
import { addUsage } from './llm/engine'
import { engineFor } from './llm'
import { forgetPages, getPages, getSubject, savePages, sourceDir, updateSubject } from './store'
import { emit } from './events'

const IMAGE_EXT: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif'
}
const TEXT_EXT = new Set(['.txt', '.md', '.markdown', '.tex', '.rst', '.org', '.csv', '.json', '.html'])

export const SUPPORTED_EXT = ['.pdf', ...Object.keys(IMAGE_EXT), ...TEXT_EXT]

function kindOf(file: string): SourceKind | null {
  const ext = path.extname(file).toLowerCase()
  if (ext === '.pdf') return 'pdf'
  if (IMAGE_EXT[ext]) return 'image'
  if (TEXT_EXT.has(ext)) return 'text'
  return null
}

function nextTag(subject: Subject) {
  const n = subject.sources.reduce((m, s) => Math.max(m, Number(s.tag.slice(1)) || 0), 0)
  return `S${n + 1}`
}

export async function addSources(subjectId: string, files: string[]): Promise<Subject> {
  let subject = getSubject(subjectId)
  const added: Source[] = []
  for (const file of files) {
    const kind = kindOf(file)
    if (!kind) continue
    const id = nanoid(10)
    const dir = sourceDir(subjectId, id)
    fs.mkdirSync(dir, { recursive: true })
    const dest = path.join(dir, path.basename(file))
    fs.copyFileSync(file, dest)
    const src: Source = {
      id,
      tag: '',
      name: path.basename(file),
      kind,
      file: dest,
      pageCount: 0,
      charCount: 0,
      addedAt: Date.now(),
      status: 'processing'
    }
    subject = updateSubject(subjectId, (s) => {
      src.tag = nextTag(s)
      s.sources.push(src)
    })
    added.push(src)
  }
  emit({ type: 'subject', subject })
  // Process in the background; the UI shows progress per source.
  void (async () => {
    for (const src of added) await processSource(subjectId, src.id)
  })()
  return subject
}

async function processSource(subjectId: string, sourceId: string) {
  const src = getSubject(subjectId).sources.find((s) => s.id === sourceId)
  if (!src) return
  try {
    let pages: SourcePage[]
    if (src.kind === 'pdf') pages = await pdfPages(src.file)
    else if (src.kind === 'image') pages = await imagePages(subjectId, src.file)
    else pages = textPages(fs.readFileSync(src.file, 'utf8'))
    savePages(subjectId, sourceId, pages)
    forgetPages(subjectId, sourceId)
    const emptyPages = pages.filter((p) => p.text.trim().length < 40).length
    const subject = updateSubject(subjectId, (s) => {
      const x = s.sources.find((y) => y.id === sourceId)
      if (!x) return
      x.status = 'ready'
      x.pageCount = pages.length
      x.charCount = pages.reduce((a, p) => a + p.text.length, 0)
      x.emptyPages = emptyPages
      if (pages.length && emptyPages === pages.length) {
        x.error = 'No text found. This looks like a scanned PDF; add page photos as images instead.'
      }
    })
    emit({ type: 'subject', subject })
  } catch (e) {
    const subject = updateSubject(subjectId, (s) => {
      const x = s.sources.find((y) => y.id === sourceId)
      if (x) {
        x.status = 'error'
        x.error = String((e as Error).message)
      }
    })
    emit({ type: 'subject', subject })
  }
}

async function pdfPages(file: string): Promise<SourcePage[]> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const data = new Uint8Array(fs.readFileSync(file))
  const doc = await pdfjs.getDocument({ data, useSystemFonts: true, disableFontFace: true, verbosity: 0 }).promise
  const pages: SourcePage[] = []
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i)
    const tc = await page.getTextContent()
    let text = ''
    for (const item of tc.items as Array<{ str?: string; hasEOL?: boolean }>) {
      if (typeof item.str !== 'string') continue
      text += item.str + (item.hasEOL ? '\n' : ' ')
    }
    pages.push({ page: i, text: text.replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim() })
    page.cleanup()
  }
  await doc.cleanup()
  return pages
}

async function imagePages(subjectId: string, file: string): Promise<SourcePage[]> {
  const ext = path.extname(file).toLowerCase()
  const base64 = fs.readFileSync(file).toString('base64')
  const engine = engineFor()
  const { value, usage } = await engine.text({
    tier: 'utility',
    images: [{ mediaType: IMAGE_EXT[ext], base64 }],
    prompt:
      'Transcribe everything in this image (notes, slides, textbook page, whiteboard or handwriting) into clean Markdown. ' +
      'Use LaTeX ($...$) for math. Describe any diagram briefly in [brackets]. Output only the transcription.'
  })
  updateSubject(subjectId, (s) => (s.usage = addUsage(s.usage, usage)))
  return [{ page: 1, text: value.trim() }]
}

function textPages(text: string): SourcePage[] {
  // Split long text files into ~3000-character "pages" on paragraph breaks.
  const paras = text.split(/\n\s*\n/)
  const pages: SourcePage[] = []
  let cur = ''
  for (const p of paras) {
    if (cur.length + p.length > 3000 && cur) {
      pages.push({ page: pages.length + 1, text: cur.trim() })
      cur = ''
    }
    cur += p + '\n\n'
  }
  if (cur.trim()) pages.push({ page: pages.length + 1, text: cur.trim() })
  return pages
}

export function removeSource(subjectId: string, sourceId: string) {
  const subject = updateSubject(subjectId, (s) => {
    s.sources = s.sources.filter((x) => x.id !== sourceId)
  })
  fs.rmSync(sourceDir(subjectId, sourceId), { recursive: true, force: true })
  forgetPages(subjectId, sourceId)
  emit({ type: 'subject', subject })
  return subject
}

// ---------- source access for the tutor ----------

export function readSourcePages(subject: Subject, tag: string, from: number, to: number): string {
  const src = subject.sources.find((s) => s.tag.toLowerCase() === tag.toLowerCase())
  if (!src) return `No source tagged ${tag}. Available: ${subject.sources.map((s) => s.tag).join(', ') || 'none'}.`
  const pages = getPages(subject.id, src.id)
  const lo = Math.max(1, Math.floor(from))
  const hi = Math.min(pages.length, Math.max(lo, Math.floor(to)), lo + 24)
  const out: string[] = []
  let chars = 0
  for (const p of pages.slice(lo - 1, hi)) {
    if (chars > 80_000) {
      out.push(`[stopped at p.${p.page}: request fewer pages at a time]`)
      break
    }
    out.push(`--- ${src.tag} p.${p.page} ---\n${p.text || '[no text on this page]'}`)
    chars += p.text.length
  }
  return out.join('\n\n') || `${src.tag} has ${pages.length} pages; nothing in that range.`
}

export function searchSources(subject: Subject, query: string, tag?: string): string {
  const terms = query
    .toLowerCase()
    .split(/[^a-z0-9æøåäöü]+/i)
    .filter((t) => t.length > 2)
  if (!terms.length) return 'Give a more specific query.'
  const hits: { tag: string; page: number; score: number; snippet: string }[] = []
  for (const src of subject.sources) {
    if (tag && src.tag.toLowerCase() !== tag.toLowerCase()) continue
    for (const p of getPages(subject.id, src.id)) {
      const low = p.text.toLowerCase()
      let score = 0
      for (const t of terms) {
        let i = low.indexOf(t)
        let n = 0
        while (i !== -1 && n < 20) {
          n++
          i = low.indexOf(t, i + t.length)
        }
        score += n ? 1 + Math.log(n) : 0
      }
      if (score > 0) {
        const first = terms.map((t) => low.indexOf(t)).filter((i) => i >= 0)
        const at = Math.max(0, Math.min(...first) - 160)
        hits.push({ tag: src.tag, page: p.page, score, snippet: p.text.slice(at, at + 420).replace(/\s+/g, ' ') })
      }
    }
  }
  hits.sort((a, b) => b.score - a.score)
  if (!hits.length) return `No matches for "${query}" in the sources.`
  return hits
    .slice(0, 8)
    .map((h) => `[${h.tag} p.${h.page}] …${h.snippet}…`)
    .join('\n\n')
}

// ---------- concept map ----------

const MapSchema = z.object({
  topics: z.array(z.object({ id: z.string(), title: z.string(), summary: z.string() })),
  concepts: z.array(
    z.object({
      id: z.string(),
      title: z.string(),
      summary: z.string(),
      topic_id: z.string(),
      prereqs: z.array(z.string()),
      refs: z.array(z.object({ source: z.string(), from_page: z.number(), to_page: z.number() })),
      difficulty: z.number()
    })
  )
})

const MAP_SYSTEM = `You design concept maps for a tutoring app. A concept map is the dependency structure of a subject: topics group concepts, and each concept lists the concepts that must be understood before it (prereqs).

Rules:
- Concepts are individually teachable and testable ideas, the grain of one short lesson step-sequence (e.g. "Eigenvalues as invariant scaling factors", not "Linear algebra" and not "The letter lambda").
- Aim for 4-10 topics and 15-60 concepts total, scaled to the material. Cover what the material actually covers; do not pad.
- ids are lowercase slugs (a-z, 0-9, hyphens), unique, stable and descriptive.
- prereqs reference concept ids in this map only. No cycles. Foundations have no prereqs.
- refs point to where the material covers the concept, as source tag + page range. Leave refs empty when the concept is not in the sources.
- difficulty: 1 introductory .. 5 advanced, relative to the subject.
- Order topics in a sensible learning order.
- Summaries are one plain sentence.`

const CHUNK = 300_000

export async function buildConceptMap(subjectId: string): Promise<Subject> {
  let subject = updateSubject(subjectId, (s) => {
    s.mapStatus = 'building'
    s.mapError = undefined
  })
  emit({ type: 'subject', subject })
  const engine = engineFor()
  try {
    const ready = subject.sources.filter((s) => s.status === 'ready')
    const corpus = ready.map((src) => ({
      src,
      text: getPages(subjectId, src.id)
        .map((p) => `[${src.tag} p.${p.page}]\n${p.text}`)
        .join('\n\n')
    }))
    const total = corpus.reduce((a, c) => a + c.text.length, 0)
    let material: string
    if (!ready.length) {
      material = '(No sources were added. Build the map from your own knowledge of the subject and the goal.)'
    } else if (total <= CHUNK) {
      material = corpus.map((c) => `=== Source ${c.src.tag}: ${c.src.name} ===\n${c.text}`).join('\n\n')
    } else {
      // Large libraries: outline each chunk first, then build the map from the outlines.
      const outlines: string[] = []
      for (const c of corpus) {
        for (let i = 0; i < c.text.length; i += CHUNK) {
          const part = c.text.slice(i, i + CHUNK)
          const { value, usage } = await engine.text({
            tier: 'utility',
            prompt:
              `Outline this part of the source "${c.src.name}" (tag ${c.src.tag}) as a detailed list of sections and the key ideas in each, ` +
              `with page numbers taken from the [${c.src.tag} p.N] markers.\n\n${part}`
          })
          outlines.push(`=== Outline of ${c.src.tag}: ${c.src.name} (part ${i / CHUNK + 1}) ===\n${value}`)
          subject = updateSubject(subjectId, (s) => (s.usage = addUsage(s.usage, usage)))
        }
      }
      material = outlines.join('\n\n')
    }
    const prompt =
      `Subject: ${subject.name}\nLearner's goal: ${subject.goal || '(not stated)'}\n\n` +
      `Sources: ${ready.map((s) => `${s.tag} = ${s.name} (${s.pageCount} pages)`).join('; ') || 'none'}\n\n` +
      `Build the concept map for this subject from the material below.\n\n${material}`
    const { value, usage } = await engine.structured({
      tier: 'tutor',
      effort: 'high',
      system: MAP_SYSTEM,
      prompt,
      schema: MapSchema
    })
    const map = normaliseMap(value, new Set(ready.map((s) => s.tag)))
    subject = updateSubject(subjectId, (s) => {
      s.map = map
      s.mapStatus = 'ready'
      s.usage = addUsage(s.usage, usage)
      // Drop mastery for concepts that no longer exist.
      const ids = new Set(map.concepts.map((c) => c.id))
      for (const k of Object.keys(s.mastery)) if (!ids.has(k)) delete s.mastery[k]
    })
  } catch (e) {
    subject = updateSubject(subjectId, (s) => {
      s.mapStatus = 'error'
      s.mapError = String((e as Error).message)
    })
  }
  emit({ type: 'subject', subject })
  return subject
}

function slug(s: string) {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 60)
}

function normaliseMap(raw: z.infer<typeof MapSchema>, tags: Set<string>): ConceptMap {
  const topicIds = new Map<string, string>()
  const topics = raw.topics.map((t) => {
    const id = slug(t.id || t.title) || nanoid(6)
    topicIds.set(t.id, id)
    return { id, title: t.title, summary: t.summary }
  })
  const conceptIds = new Map<string, string>()
  const used = new Set<string>()
  for (const c of raw.concepts) {
    let id = slug(c.id || c.title) || nanoid(6)
    while (used.has(id)) id += '-2'
    used.add(id)
    conceptIds.set(c.id, id)
  }
  const fallbackTopic = topics[0]?.id ?? 'general'
  if (!topics.length) topics.push({ id: 'general', title: 'General', summary: '' })
  const concepts: Concept[] = raw.concepts.map((c) => ({
    id: conceptIds.get(c.id)!,
    title: c.title,
    summary: c.summary,
    topicId: topicIds.get(c.topic_id) ?? fallbackTopic,
    prereqs: c.prereqs
      .map((p) => conceptIds.get(p))
      .filter((p): p is string => !!p && p !== conceptIds.get(c.id)),
    refs: c.refs
      .filter((r) => tags.has(r.source))
      .map((r) => ({ tag: r.source, from: Math.max(1, Math.round(r.from_page)), to: Math.max(1, Math.round(r.to_page)) })),
    difficulty: Math.min(5, Math.max(1, Math.round(c.difficulty)))
  }))
  return { topics, concepts, builtAt: Date.now() }
}

/** Compact text form of the map for the tutor's context. */
export function mapForPrompt(subject: Subject, masteryLine: (id: string) => string): string {
  const map = subject.map
  if (!map) return '(No concept map yet.)'
  return map.topics
    .map((t) => {
      const cs = map.concepts.filter((c) => c.topicId === t.id)
      return (
        `## ${t.title}\n` +
        cs
          .map(
            (c) =>
              `- ${c.id}: ${c.title} [${masteryLine(c.id)}]` +
              (c.prereqs.length ? ` (needs: ${c.prereqs.join(', ')})` : '') +
              (c.refs.length ? ` {${c.refs.map((r) => `${r.tag} p.${r.from}${r.to > r.from ? `-${r.to}` : ''}`).join('; ')}}` : '')
          )
          .join('\n')
      )
    })
    .join('\n\n')
}

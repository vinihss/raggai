import React, { useEffect, useState, useMemo, useRef } from 'react'

declare global { interface Window { vis: any } }

type FileEntry = { path: string; type: string; exists: boolean; size: number | null; mtime: string | null; hash: string | null }

async function readJson(res: Response) {
  const text = await res.text()
  try { return JSON.parse(text) } catch {
    throw new Error(res.ok ? 'Resposta inválida do servidor' : `HTTP ${res.status}: ${text.slice(0, 120)}`)
  }
}

function extractHeadings(content: string): { level: number; text: string }[] {
  const out: { level: number; text: string }[] = []
  let inFence = false
  for (const line of content.split('\n')) {
    const t = line.trim()
    if (/^(```|~~~)/.test(t)) { inFence = !inFence; continue }
    if (inFence) continue
    const m = t.match(/^(#{1,6})\s+(.+)$/)
    if (m) out.push({ level: m[1].length, text: m[2].trim() })
  }
  return out
}

export const StructurePage: React.FC<{ activeDomain: string; projectDir?: string }> = ({ activeDomain, projectDir }) => {
  const relPath = (p: string) => {
    if (!projectDir || !p) return p
    const base = projectDir.endsWith('/') ? projectDir : projectDir + '/'
    return p.startsWith(base) ? p.slice(base.length) : p
  }
  const [files, setFiles] = useState<FileEntry[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [graph, setGraph] = useState<{ nodes: any[]; edges: any[] }>({ nodes: [], edges: [] })
  const [docOpen, setDocOpen] = useState(true)
  const [archOpen, setArchOpen] = useState(true)
  const [graphOpen, setGraphOpen] = useState(true)
  const [selectedRels, setSelectedRels] = useState<Set<string>>(new Set())
  const [selectedLayers, setSelectedLayers] = useState<Set<string>>(new Set())
  const [headingsByFile, setHeadingsByFile] = useState<Record<string, { level: number; text: string }[]>>({})

  const miniRef = useRef<HTMLDivElement>(null)
  const miniNet = useRef<any>(null)

  const load = async () => {
    setLoading(true); setError('')
    try {
      const [fr, gr] = await Promise.all([
        fetch(`/api/files?domain=${encodeURIComponent(activeDomain)}`),
        fetch(`/api/graph?domain=${encodeURIComponent(activeDomain)}`),
      ])
      const fj = await readJson(fr)
      const gj = await readJson(gr)
      if (!fr.ok) throw new Error(fj.error || 'files error')
      if (!gr.ok) throw new Error(gj.error || 'graph error')
      const fl: FileEntry[] = Array.isArray(fj.files) ? (fj.files || []) : (fj.domains || []).flatMap((d: any) => d.files || [])
      setFiles(fl)
      setGraph({ nodes: gj.nodes || [], edges: gj.edges || [] })

      // Load headings for markdown files
      const mdFiles = fl.filter(f => f.exists && /\.(md|mdx|markdown)$/i.test(f.path))
      const hb: Record<string, { level: number; text: string }[]> = {}
      await Promise.all(mdFiles.map(async (f) => {
        try {
          const r = await fetch(`/api/file?domain=${encodeURIComponent(activeDomain)}&path=${encodeURIComponent(f.path)}`)
          const j = await readJson(r)
          if (r.ok) hb[f.path] = extractHeadings(j.content || '')
        } catch {}
      }))
      setHeadingsByFile(hb)
    } catch (e: any) { setError(e.message) }
    finally { setLoading(false) }
  }

  useEffect(() => { load() }, [activeDomain])

  // Architecture derived
  const edges = graph.edges || []
  const partOf = edges.filter((e: any) => e.relation === 'part_of' || e.relation === 'layer')
  const depends = edges.filter((e: any) => e.relation === 'depends_on')
  const modulesByLayer: Record<string, Set<string>> = {}
  for (const e of partOf) {
    if (e.relation === 'layer') {
      if (!modulesByLayer[e.to]) modulesByLayer[e.to] = new Set()
      modulesByLayer[e.to].add(e.from)
    }
  }
  // files without layer -> "other"
  const layeredFiles = new Set(Object.values(modulesByLayer).flatMap(s => [...s]))
  const otherFiles = [...new Set(partOf.filter((e: any) => e.relation === 'part_of').map((e: any) => e.from))].filter(f => !layeredFiles.has(f))

  // Mini graph for structure/architecture
  const structEdges = edges.filter((e: any) => e.relation === 'part_of' || e.relation === 'layer' || e.relation === 'contains' || e.relation === 'depends_on')
  const nodeSet = new Set<string>()
  for (const e of structEdges) { nodeSet.add(e.from); nodeSet.add(e.to) }

  const availableRels = [...new Set(structEdges.map((e: any) => e.relation))].sort()
  const nodeLayer = new Map<string, string>()
  for (const e of structEdges) {
    if (e.relation === 'layer') nodeLayer.set(e.from, e.to)
  }
  const availableLayers = [...new Set([...nodeLayer.values(), 'other'])].sort()

  const layerOf = (n: string) => nodeLayer.get(n) || 'other'

  const LAYER_COLORS: Record<string, string> = {
    domain: '#3b82f6', adapters: '#10b981', ports: '#8b5cf6', config: '#f59e0b',
    cli: '#ef4444', web: '#ec4899', services: '#14b8a6', components: '#6366f1',
    other: '#9ca3af',
  }
  const RELATION_COLORS: Record<string, string> = {
    part_of: '#3b82f6',
    layer: '#f59e0b',
    contains: '#10b981',
    depends_on: '#ef4444',
  }
  const layerColor = (l: string) => LAYER_COLORS[l] || '#9ca3af'
  const relationColor = (r: string) => RELATION_COLORS[r] || '#6b7280'

  const filteredStructEdges = structEdges.filter((e: any) => {
    if (selectedRels.size > 0 && !selectedRels.has(e.relation)) return false
    if (selectedLayers.size > 0) {
      const lf = layerOf(e.from), lt = layerOf(e.to)
      // keep edge if either endpoint's layer selected; layer nodes themselves always allowed
      const layerNodes = new Set(availableLayers)
      const fromOk = layerNodes.has(e.from) ? selectedLayers.has(e.from) : selectedLayers.has(lf)
      const toOk = layerNodes.has(e.to) ? selectedLayers.has(e.to) : selectedLayers.has(lt)
      if (!fromOk && !toOk) return false
    }
    return true
  })
  const filteredNodeSet = new Set<string>()
  for (const e of filteredStructEdges) { filteredNodeSet.add(e.from); filteredNodeSet.add(e.to) }
  // include layer nodes selected even if no edges
  if (selectedLayers.size > 0) {
    for (const l of selectedLayers) filteredNodeSet.add(l)
  } else {
    for (const n of nodeSet) filteredNodeSet.add(n)
  }
  const miniNodes = [...filteredNodeSet]
  const miniEdges = filteredStructEdges

  useEffect(() => {
    const container = miniRef.current
    if (!container) return
    if (!miniNodes.length) {
      if (miniNet.current) { try { miniNet.current.destroy() } catch {}; miniNet.current = null }
      container.innerHTML = ''
      return
    }
    const render = () => {
      if (!window.vis || !container) return
      const nodes = new window.vis.DataSet(miniNodes.map((id: string) => {
        const l = layerOf(id)
        const c = layerColor(l)
        const highlighted = selectedLayers.size === 0 || selectedLayers.has(l) || selectedLayers.has(id)
        return { id, label: id.length > 20 ? id.slice(0, 18) + '…' : id, title: `${id} (${l})`, shape: 'dot', size: highlighted ? 11 : 7, color: { background: c, border: c, highlight: { background: c, border: '#111' } }, opacity: highlighted ? 1 : 0.25 }
      }))
      const edges = new window.vis.DataSet(miniEdges.map((e: any, i: number) => {
        const c = '#9ca3af'
        const highlighted = selectedRels.size === 0 || selectedRels.has(e.relation)
        return { id: `se${i}`, from: e.from, to: e.to, title: e.relation, arrows: 'to', width: highlighted ? 2 : 1, color: { color: c, opacity: highlighted ? 0.8 : 0.2 } }
      }))
      if (miniNet.current) { try { miniNet.current.destroy() } catch {}; miniNet.current = null }
      miniNet.current = new window.vis.Network(container, { nodes, edges }, {
        physics: { barnesHut: { gravitationalConstant: -600, centralGravity: 1.2, springLength: 50, springConstant: 0.04, damping: 0.25, avoidOverlap: 0.4 }, stabilization: { enabled: true, iterations: 200 } },
        layout: { improvedLayout: false, randomSeed: 11 },
        interaction: { hover: true, dragNodes: true, dragView: true, zoomView: true },
        nodes: { size: 9, font: { size: 9 } },
        edges: { smooth: false },
      })
      miniNet.current.once('stabilizationIterationsDone', () => { try { miniNet.current?.fit({ animation: false }) } catch {} })
    }
    if (window.vis) { render(); return }
    if (document.querySelector('script[data-vis-network]')) { setTimeout(render, 300); return }
    const s = document.createElement('script')
    s.src = 'https://unpkg.com/vis-network/standalone/umd/vis-network.min.js'
    s.setAttribute('data-vis-network', '1')
    s.onload = render
    document.body.appendChild(s)
  }, [miniNodes.join('|'), miniEdges.length])

  useEffect(() => { return () => { if (miniNet.current) try { miniNet.current.destroy() } catch {} } }, [])

  const mdFiles = files.filter(f => /\.(md|mdx|markdown)$/i.test(f.path))

  return (
    <section className="space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <h2 className="text-xl font-bold">Structure • {activeDomain}</h2>
        <button onClick={load} className="px-3 py-1 bg-gray-200 rounded text-sm">Refresh</button>
      </div>
      {loading && <p>Loading...</p>}
      {error && <p className="text-red-600 text-sm">{error}</p>}

      {/* Mini graph + filters */}
      <div className="bg-white p-4 rounded border">
        <button onClick={() => setGraphOpen(o => !o)} className="w-full flex items-center justify-between text-left mb-2">
          <h3 className="font-semibold text-sm">Structure graph ({miniNodes.length} nodes • {miniEdges.length} edges)</h3>
          <span className="text-xs text-gray-500">{graphOpen ? '▾' : '▸'}</span>
        </button>
        {graphOpen && (
          <div className="grid lg:grid-cols-[minmax(0,1fr)_220px] gap-3">
            <div>
              <div ref={miniRef} style={{ height: 300, border: '1px solid #e5e7eb', borderRadius: 8, background: '#fafafa' }} />
              {miniNodes.length === 0 && <p className="text-xs text-gray-500 mt-2">No structure graph yet (adjust filters).</p>}
            </div>
            <div className="space-y-3 text-xs">
              <div>
                <div className="font-semibold mb-1">Relations</div>
                {availableRels.map(r => (
                  <label key={r} className="flex items-center gap-2 py-0.5">
                    <input type="checkbox" checked={selectedRels.size === 0 || selectedRels.has(r)}
                      onChange={e => {
                        setSelectedRels(prev => {
                          const next = new Set(prev)
                          // if none selected (all mode), seed with all then toggle
                          if (prev.size === 0) availableRels.forEach(x => next.add(x))
                          if (e.target.checked) next.add(r); else next.delete(r)
                          // if all selected, reset to empty (all mode)
                          if (next.size === availableRels.length) return new Set()
                          return next
                        })
                      }} />
                    <span>{r}</span>
                  </label>
                ))}
                {availableRels.length === 0 && <p className="text-gray-400">none</p>}
              </div>
              <div>
                <div className="font-semibold mb-1">Layers / topics</div>
                {availableLayers.map(l => (
                  <label key={l} className="flex items-center gap-2 py-0.5">
                    <span className="inline-block w-3 h-3 rounded-full" style={{ backgroundColor: layerColor(l) }} />
                    <input type="checkbox" checked={selectedLayers.size === 0 || selectedLayers.has(l)}
                      onChange={e => {
                        setSelectedLayers(prev => {
                          const next = new Set(prev)
                          if (prev.size === 0) availableLayers.forEach(x => next.add(x))
                          if (e.target.checked) next.add(l); else next.delete(l)
                          if (next.size === availableLayers.length) return new Set()
                          return next
                        })
                      }} />
                    <span>{l}</span>
                  </label>
                ))}
                {availableLayers.length === 0 && <p className="text-gray-400">none</p>}
              </div>
              <button onClick={() => { setSelectedRels(new Set()); setSelectedLayers(new Set()) }} className="px-2 py-1 border rounded hover:bg-gray-100">Reset filters</button>
            </div>
          </div>
        )}
      </div>

      {/* Document structure */}
      <div className="bg-white p-4 rounded border">
        <button onClick={() => setDocOpen(o => !o)} className="w-full flex items-center justify-between text-left mb-2">
          <h3 className="font-semibold">Document structure ({mdFiles.length} markdown files)</h3>
          <span className="text-xs text-gray-500">{docOpen ? '▾' : '▸'}</span>
        </button>
        {docOpen && (
          <div className="space-y-3">
            {mdFiles.length === 0 && <p className="text-gray-500 text-sm">No markdown files indexed.</p>}
            {mdFiles.map(f => {
              const hs = headingsByFile[f.path] || []
              return (
                <div key={f.path} className="border rounded p-2">
                  <div className="text-xs font-mono text-gray-600 break-all mb-1" title={f.path}>{relPath(f.path)}</div>
                  {hs.length === 0 ? (
                    <p className="text-xs text-gray-400">No headings.</p>
                  ) : (
                    <ul className="text-sm">
                      {hs.map((h, i) => (
                        <li key={i} style={{ paddingLeft: (h.level - 1) * 12 }} className="py-0.5">
                          <span className="text-gray-400 mr-1">{'#'.repeat(h.level)}</span>{h.text}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )
            })}
          </div>
        )}
      </div>

      {/* Architecture */}
      <div className="bg-white p-4 rounded border">
        <button onClick={() => setArchOpen(o => !o)} className="w-full flex items-center justify-between text-left mb-2">
          <h3 className="font-semibold">Architecture (modules & layers)</h3>
          <span className="text-xs text-gray-500">{archOpen ? '▾' : '▸'}</span>
        </button>
        {archOpen && (
          <div className="space-y-3 text-sm">
            <div>
              <div className="text-xs uppercase tracking-wide text-gray-500 mb-1">Layers</div>
              {Object.keys(modulesByLayer).length === 0 ? (
                <p className="text-gray-500 text-xs">No layer facts yet. Re-import with structure extraction.</p>
              ) : (
                <div className="grid md:grid-cols-2 gap-2">
                  {Object.entries(modulesByLayer).map(([layer, mods]) => (
                    <div key={layer} className="border rounded p-2">
                      <div className="font-semibold text-xs mb-1">{layer} ({mods.size})</div>
                      <ul className="text-xs space-y-0.5">
                        {[...mods].slice(0, 20).map(m => <li key={m} className="font-mono break-all">{m}</li>)}
                        {mods.size > 20 && <li className="text-gray-400">… +{mods.size - 20}</li>}
                      </ul>
                    </div>
                  ))}
                </div>
              )}
            </div>
            <div>
              <div className="text-xs uppercase tracking-wide text-gray-500 mb-1">Module dependencies ({depends.length})</div>
              <ul className="text-xs space-y-1 max-h-48 overflow-auto">
                {depends.slice(0, 60).map((e: any, i: number) => (
                  <li key={i} className="border rounded px-2 py-1 font-mono break-all">
                    {e.from} <span className="text-blue-600">→</span> {e.to}
                  </li>
                ))}
                {depends.length === 0 && <li className="text-gray-500">No dependency edges.</li>}
                {depends.length > 60 && <li className="text-gray-400">… +{depends.length - 60}</li>}
              </ul>
            </div>
            {otherFiles.length > 0 && (
              <div>
                <div className="text-xs uppercase tracking-wide text-gray-500 mb-1">Ungrouped modules ({otherFiles.length})</div>
                <div className="text-xs text-gray-500">{otherFiles.slice(0, 30).join(', ')}{otherFiles.length > 30 ? '…' : ''}</div>
              </div>
            )}
          </div>
        )}
      </div>

    </section>
  )
}

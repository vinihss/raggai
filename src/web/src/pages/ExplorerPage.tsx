import React, { useEffect, useState, useMemo, useRef } from 'react'
import { Notice, type NoticeKind } from '../components/Notice'

declare global { interface Window { vis: any } }

type FileEntry = { path: string; type: string; exists: boolean; size: number | null; mtime: string | null; hash: string | null }
type DomainFiles = { name: string; files: FileEntry[] }
type TreeNode = { name: string; path: string; isDir: boolean; children: TreeNode[]; file?: FileEntry }

async function readJson(res: Response) {
  const text = await res.text()
  try { return JSON.parse(text) } catch {
    throw new Error(res.ok ? 'Resposta inválida do servidor' : `HTTP ${res.status}: ${text.slice(0, 120)}`)
  }
}

function buildTree(files: FileEntry[]): TreeNode {
  const root: TreeNode = { name: '', path: '', isDir: true, children: [] }
  const byPath = new Map<string, TreeNode>()
  byPath.set('', root)
  for (const f of files) {
    const segs = f.path.split('/').filter(Boolean)
    let cur = ''
    let node = root
    for (let i = 0; i < segs.length; i++) {
      const seg = segs[i]
      const isLast = i === segs.length - 1
      const nextPath = cur ? cur + '/' + seg : '/' + seg
      const key = isLast ? f.path : nextPath
      let child = byPath.get(key)
      if (!child) {
        child = { name: seg, path: isLast ? f.path : nextPath, isDir: !isLast, children: [] }
        if (isLast) child.file = f
        node.children.push(child)
        byPath.set(key, child)
      }
      if (isLast && child.file == null) child.file = f
      node = child
      cur = nextPath
    }
  }
  const sortRec = (n: TreeNode) => {
    n.children.sort((a, b) => {
      if (a.isDir !== b.isDir) return a.isDir ? -1 : 1
      return a.name.localeCompare(b.name)
    })
    n.children.forEach(sortRec)
  }
  sortRec(root)
  return root
}

function formatSize(n: number | null) {
  if (n == null) return '—'
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  return `${(n / 1024 / 1024).toFixed(1)} MB`
}

// Parse graph connection strings into nodes/edges.
function parseGraphLines(lines: string[]): { nodes: string[]; edges: { from: string; to: string; rel: string }[] } {
  const nodeSet = new Set<string>()
  const edges: { from: string; to: string; rel: string }[] = []
  const seenEdge = new Set<string>()
  for (const line of lines || []) {
    const m = line.match(/\[([^\]]+)\]\s*->\s*\(([^)]+)\)\s*->\s*\[([^\]]+)\]/)
    if (m) {
      const from = m[1], rel = m[2], to = m[3]
      nodeSet.add(from); nodeSet.add(to)
      const key = from + '||' + rel + '||' + to
      if (!seenEdge.has(key)) { seenEdge.add(key); edges.push({ from, to, rel }) }
    }
  }
  return { nodes: [...nodeSet], edges }
}

export const ExplorerPage: React.FC<{ activeDomain: string; domains: string[]; projectDir?: string }> = ({ activeDomain, domains, projectDir }) => {
  const relPath = (p: string) => {
    if (!projectDir || !p) return p
    const base = projectDir.endsWith('/') ? projectDir : projectDir + '/'
    return p.startsWith(base) ? p.slice(base.length) : p
  }
  // Files state
  const [files, setFiles] = useState<FileEntry[]>([])
  const [loadingFiles, setLoadingFiles] = useState(false)
  const [fileError, setFileError] = useState('')
  const [filter, setFilter] = useState('')
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  const [selectedPath, setSelectedPath] = useState<string | null>(null)
  const [selectedDomain, setSelectedDomain] = useState<string>(activeDomain)
  const [content, setContent] = useState<any>(null)
  const [contentLoading, setContentLoading] = useState(false)
  const [contentError, setContentError] = useState('')

  // Search state
  const [query, setQuery] = useState('')
  const [keywords, setKeywords] = useState('')
  const [useOverlay, setUseOverlay] = useState(true)
  const [searching, setSearching] = useState(false)
  const [result, setResult] = useState<any>(null)
  const [searchError, setSearchError] = useState('')

  const [notice, setNotice] = useState<{ kind: NoticeKind; text: string } | null>(null)
  // Collapsible panels
  const [filesOpen, setFilesOpen] = useState(true)
  const [vectorOpen, setVectorOpen] = useState(true)
  const [graphConnOpen, setGraphConnOpen] = useState(true)
  const [miniGraphOpen, setMiniGraphOpen] = useState(true)

  const miniGraphRef = useRef<HTMLDivElement>(null)
  const miniNetRef = useRef<any>(null)

  const loadFiles = async (domain: string) => {
    setLoadingFiles(true); setFileError('')
    try {
      const res = await fetch(`/api/files?domain=${encodeURIComponent(domain)}`)
      const j = await readJson(res)
      if (!res.ok) throw new Error(j.error || 'error')
      if (Array.isArray(j.files)) setFiles(j.files || [])
      else if (Array.isArray(j.domains)) setFiles(j.domains.flatMap((d: any) => d.files || []))
    } catch (e: any) { setFileError(e.message) }
    finally { setLoadingFiles(false) }
  }

  useEffect(() => { loadFiles(activeDomain); setSelectedDomain(activeDomain) }, [activeDomain])

  const loadContent = async (domain: string, p: string) => {
    setContentLoading(true); setContentError(''); setContent(null)
    try {
      const res = await fetch(`/api/file?domain=${encodeURIComponent(domain)}&path=${encodeURIComponent(p)}`)
      const j = await readJson(res)
      if (!res.ok) throw new Error(j.error || 'error')
      setContent(j)
    } catch (e: any) { setContentError(e.message) }
    finally { setContentLoading(false) }
  }

  const handleSelect = (domain: string, p: string) => {
    setSelectedDomain(domain); setSelectedPath(p); loadContent(domain, p)
  }

  const toggleExpand = (key: string) => {
    setExpanded(prev => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key); else next.add(key)
      return next
    })
  }

  useEffect(() => { setExpanded(new Set()); setSelectedPath(null); setContent(null) }, [activeDomain])

  const filteredFiles = useMemo(() => {
    const q = filter.trim().toLowerCase()
    if (!q) return files
    return files.filter(f => relPath(f.path).toLowerCase().includes(q) || f.path.toLowerCase().includes(q))
  }, [files, filter])

  const tree = useMemo(() => buildTree(filteredFiles), [filteredFiles])

  const runSearch = async () => {
    setSearching(true); setSearchError('')
    try {
      const res = await fetch('/api/search', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query, keywords: keywords.split(',').map(s => s.trim()).filter(Boolean), limit: 8, domains: useOverlay ? domains : [activeDomain] })
      })
      const data = await readJson(res)
      if (!res.ok) throw new Error(data.error || 'error')
      setResult(data)
    } catch (e: any) { setSearchError(e.message) }
    finally { setSearching(false) }
  }

  // Mini graph render
  const parsedGraph = useMemo(() => parseGraphLines(result?.graph || []), [result])
  useEffect(() => {
    const container = miniGraphRef.current
    if (!container) return
    if (!parsedGraph.nodes.length) {
      if (miniNetRef.current) { try { miniNetRef.current.destroy() } catch {}; miniNetRef.current = null }
      container.innerHTML = ''
      return
    }
    const render = () => {
      if (!window.vis || !container) return
      const nodes = new window.vis.DataSet(parsedGraph.nodes.map((id: string) => ({ id, label: id.length > 24 ? id.slice(0, 22) + '…' : id, title: id, shape: 'dot', size: 10 })))
      const edges = new window.vis.DataSet(parsedGraph.edges.map((e, i) => ({ id: `e${i}`, from: e.from, to: e.to, title: e.rel, label: e.rel, arrows: 'to', width: 1.5, color: { opacity: 0.7 } })))
      if (miniNetRef.current) { try { miniNetRef.current.destroy() } catch {}; miniNetRef.current = null }
      miniNetRef.current = new window.vis.Network(container, { nodes, edges }, {
        physics: { barnesHut: { gravitationalConstant: -800, centralGravity: 1.2, springLength: 60, springConstant: 0.04, damping: 0.25, avoidOverlap: 0.4 }, stabilization: { enabled: true, iterations: 200 } },
        layout: { improvedLayout: false, randomSeed: 7 },
        interaction: { hover: true, dragNodes: true, dragView: true, zoomView: true },
        nodes: { size: 10, font: { size: 10 } },
        edges: { smooth: false, font: { size: 9, align: 'middle' } },
      })
      miniNetRef.current.once('stabilizationIterationsDone', () => { try { miniNetRef.current?.fit({ animation: false }) } catch {} })
    }
    if (window.vis) { render(); return }
    if (document.querySelector('script[data-vis-network]')) { setTimeout(render, 300); return }
    const s = document.createElement('script')
    s.src = 'https://unpkg.com/vis-network/standalone/umd/vis-network.min.js'
    s.setAttribute('data-vis-network', '1')
    s.onload = render
    document.body.appendChild(s)
  }, [parsedGraph])

  useEffect(() => {
    return () => { if (miniNetRef.current) { try { miniNetRef.current.destroy() } catch {} } }
  }, [])

  const renderTree = (node: TreeNode, domain: string, depth = 0) => {
    const isRoot = node.name === '' && node.isDir
    if (isRoot && node.children.length === 0) return <p className="text-gray-500 text-sm px-2">No files.</p>
    if (!node.isDir) {
      const f = node.file!
      const active = selectedPath === node.path && selectedDomain === domain
      return (
        <button key={node.path} onClick={() => handleSelect(domain, node.path)}
          className={`w-full text-left px-2 py-1 rounded text-xs flex items-center gap-2 ${active ? 'bg-blue-100 text-blue-800' : 'hover:bg-gray-100'}`}
          style={{ paddingLeft: depth * 12 + 8 }} title={node.path}>
          <span className="shrink-0">{f.exists ? '📄' : '⚠️'}</span>
          <span className="truncate">{node.name}</span>
          <span className="ml-auto text-[10px] text-gray-400">{formatSize(f.size)}</span>
        </button>
      )
    }
    if (isRoot) {
      return <div key="root">{node.children.map(c => renderTree(c, domain, 0))}</div>
    }
    const key = domain + '::' + node.path
    const isOpen = expanded.has(key)
    return (
      <div key={key}>
        <button onClick={() => toggleExpand(key)} className="w-full text-left px-2 py-1 rounded text-xs flex items-center gap-2 hover:bg-gray-100 font-medium" style={{ paddingLeft: depth * 12 + 4 }}>
          <span className="shrink-0">{isOpen ? '📂' : '📁'}</span>
          <span className="truncate">{node.name}</span>
          <span className="ml-auto text-[10px] text-gray-400">{node.children.length}</span>
        </button>
        {isOpen && <div>{node.children.map(c => renderTree(c, domain, depth + 1))}</div>}
      </div>
    )
  }



  return (
    <section className="space-y-4">
      <h2 className="text-xl font-bold">Explorer • {activeDomain}</h2>

      <div className={`gap-4 items-start ${filesOpen ? 'grid lg:grid-cols-[320px_minmax(0,1fr)]' : 'flex'}`}>
        {/* Left column: files + vector results */}
        <div className="space-y-3">
          {filesOpen ? (
            <div className="bg-white p-3 rounded border">
              <div className="flex items-center justify-between mb-2">
                <div className="text-xs uppercase tracking-wide text-gray-500">Files</div>
                <button onClick={() => setFilesOpen(false)} className="text-xs px-2 py-0.5 border rounded hover:bg-gray-100" title="Collapse files panel">‹</button>
              </div>
              <input value={filter} onChange={e => setFilter(e.target.value)} placeholder="Filter path..." className="w-full border rounded px-2 py-1 text-sm mb-2" />
              <div className="max-h-[420px] overflow-auto">
                {loadingFiles && <p className="text-sm">Loading...</p>}
                {fileError && <p className="text-red-600 text-sm">{fileError}</p>}
                {!loadingFiles && !fileError && renderTree(tree, activeDomain)}
              </div>
            </div>
          ) : (
            <button onClick={() => setFilesOpen(true)} className="bg-white border rounded px-2 py-3 text-xs hover:bg-gray-100 self-start" title="Expand files panel">Files ›</button>
          )}

          {/* Vector results on the left */}
          {result && (
            <div className="bg-white p-3 rounded border">
              <button onClick={() => setVectorOpen(o => !o)} className="w-full flex items-center justify-between text-left mb-2">
                <span className="text-xs uppercase tracking-wide text-gray-500">Vector results ({result.vector?.length || 0})</span>
                <span className="text-xs text-gray-500">{vectorOpen ? '▾' : '▸'}</span>
              </button>
              {vectorOpen && (
                <ul className="space-y-2 text-xs">
                  {(result.vector || []).map((v: any, i: number) => {
                    const score = typeof v.score === 'number' ? v.score : (parseFloat(String(v.relevance || '').replace('%', '')) / 100)
                    const colorClass = score >= 0.7 ? 'bg-green-100 text-green-800 border-green-300'
                      : score >= 0.4 ? 'bg-yellow-100 text-yellow-800 border-yellow-300'
                      : 'bg-red-100 text-red-800 border-red-300'
                    return (
                      <li key={i} className="border rounded p-2 space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className={`px-2 py-0.5 rounded border font-bold ${colorClass}`}>{v.relevance}</span>
                          <span className="text-[10px] text-gray-500 truncate">{v.domain || ''} • {v.type || ''}</span>
                        </div>
                        <div className="text-[10px] text-gray-500">Critério: busca semântica{query ? ` • “${query.slice(0, 40)}${query.length > 40 ? '…' : ''}”` : ''} • {v.domain || activeDomain} / {v.type || 'unknown'}</div>
                        {v.path ? (
                          <button onClick={() => handleSelect(v.domain || activeDomain, v.path)} className="text-blue-700 hover:underline break-all text-left w-full">{relPath(v.path)}</button>
                        ) : <span className="text-gray-400">(no path)</span>}
                        <div className="text-gray-700 whitespace-pre-wrap line-clamp-3">{(v.text || '').slice(0, 220)}{(v.text || '').length > 220 ? '…' : ''}</div>
                      </li>
                    )
                  })}
                  {(!result.vector || result.vector.length === 0) && <li className="text-gray-500">No results.</li>}
                </ul>
              )}
            </div>
          )}

        </div>

        {/* Right column */}
        <div className="space-y-4">
          {/* Search */}
          <div className="bg-white p-4 rounded border space-y-3">
            <div className="text-xs uppercase tracking-wide text-gray-500">Search (Vector + Graph)</div>
            <input value={query} onChange={e => setQuery(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') runSearch() }} placeholder="Semantic query..." className="w-full p-2 border rounded" />
            <input value={keywords} onChange={e => setKeywords(e.target.value)} placeholder="Graph keywords (comma-separated)" className="w-full p-2 border rounded" />
            <div className="flex items-center justify-between flex-wrap gap-2">
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={useOverlay} onChange={e => setUseOverlay(e.target.checked)} /> Search overlay (all domains)</label>
              <button onClick={runSearch} disabled={searching} className="px-4 py-2 bg-blue-600 text-white rounded disabled:opacity-50">{searching ? 'Searching...' : 'Search'}</button>
            </div>
            {searchError && <p className="text-red-600 text-sm">{searchError}</p>}
          </div>

          {result && (
            <p className="text-xs text-gray-500">
              Searched: {(result.byDomain || []).map((d: any) => d.domain).join(', ') || (useOverlay ? domains.join(', ') : activeDomain)}
            </p>
          )}

          {/* Results */}


          {/* Mini graph + graph connections (full width, collapsible) */}
          {result && (
            <div className="bg-white p-4 rounded border space-y-3">
              <button onClick={() => setMiniGraphOpen(o => !o)} className="w-full flex items-center justify-between text-left">
                <h3 className="font-semibold text-sm">Mini graph ({parsedGraph.nodes.length} nodes • {parsedGraph.edges.length} edges)</h3>
                <span className="text-xs text-gray-500">{miniGraphOpen ? '▾' : '▸'}</span>
              </button>
              {miniGraphOpen && (
                <>
                  <div ref={miniGraphRef} style={{ height: 260, border: '1px solid #e5e7eb', borderRadius: 8, background: '#fafafa' }} />
                  {parsedGraph.nodes.length === 0 && <p className="text-xs text-gray-500">No graph relations to visualize for this search.</p>}
                </>
              )}

              {/* Graph connections, below graph, full width, collapsible */}
              <div className="border-t pt-3">
                <button onClick={() => setGraphConnOpen(o => !o)} className="w-full flex items-center justify-between text-left">
                  <h3 className="font-semibold text-sm">Graph connections ({result.graph?.length || 0})</h3>
                  <span className="text-xs text-gray-500">{graphConnOpen ? '▾' : '▸'}</span>
                </button>
                {graphConnOpen && (
                  <ul className="space-y-1 text-sm mt-2">
                    {(result.graph || []).map((g: string, i: number) => <li key={i} className="border rounded p-2 break-words">{g}</li>)}
                    {(!result.graph || result.graph.length === 0) && <li className="text-gray-500">No connections.</li>}
                  </ul>
                )}
              </div>
            </div>
          )}

          {/* File viewer */}
          {(selectedPath || content || contentLoading || contentError) && (
            <div className="bg-white p-4 rounded border min-h-[200px]">
              {contentLoading && <p>Loading file...</p>}
              {contentError && <p className="text-red-600 text-sm">{contentError}</p>}
              {!content && !contentLoading && !contentError && <p className="text-gray-500 text-sm">Select a file to view.</p>}
              {content && (
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-2 flex-wrap">
                    <div className="min-w-0">
                      <div className="text-xs uppercase tracking-wide text-gray-500">File</div>
                      <div className="font-mono text-xs break-all mt-1" title={content.path}>{relPath(content.path)}</div>
                    </div>
                    <div className="flex gap-2 text-xs">
                      <span className="px-2 py-0.5 rounded bg-gray-100">{content.type}</span>
                      <span className="px-2 py-0.5 rounded bg-gray-100">{formatSize(content.size)}</span>
                      {content.truncated && <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-800">truncated</span>}
                      <button onClick={() => { navigator.clipboard?.writeText(content.path)?.catch(() => undefined); setNotice({ kind: 'success', text: 'Path copied.' }) }} className="px-2 py-0.5 border rounded hover:bg-gray-100">Copy path</button>
                    </div>
                  </div>
                  {notice && <Notice kind={notice.kind} text={notice.text} onClose={() => setNotice(null)} />}
                  <pre className="bg-gray-50 rounded p-3 text-xs whitespace-pre-wrap break-words overflow-auto max-h-[420px] font-mono leading-snug">{content.content}</pre>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </section>
  )
}

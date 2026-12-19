import React, { useEffect, useState, useMemo } from 'react'
import { Notice, type NoticeKind } from '../components/Notice'

type FileEntry = {
  path: string
  type: string
  exists: boolean
  size: number | null
  mtime: string | null
  hash: string | null
}

type DomainFiles = { name: string; files: FileEntry[] }

async function readJson(res: Response) {
  const text = await res.text()
  try { return JSON.parse(text) } catch {
    throw new Error(res.ok ? 'Resposta inválida do servidor' : `HTTP ${res.status}: ${text.slice(0, 120)}`)
  }
}

type TreeNode = {
  name: string
  path: string
  isDir: boolean
  children: TreeNode[]
  file?: FileEntry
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
      // use full path as key for files; dirs by accumulated path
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
  // sort: dirs first then files, alphabetical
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

export const FilesPage: React.FC<{ activeDomain: string }> = ({ activeDomain }) => {
  const [mode, setMode] = useState<'current' | 'all'>('current')
  const [files, setFiles] = useState<FileEntry[]>([])
  const [allDomains, setAllDomains] = useState<DomainFiles[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState<{ kind: NoticeKind; text: string } | null>(null)
  const [filter, setFilter] = useState('')
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  const [selectedPath, setSelectedPath] = useState<string | null>(null)
  const [selectedDomain, setSelectedDomain] = useState<string>(activeDomain)
  const [content, setContent] = useState<any>(null)
  const [contentLoading, setContentLoading] = useState(false)
  const [contentError, setContentError] = useState('')

  const loadCurrent = async (domain: string) => {
    setLoading(true); setError('')
    try {
      const res = await fetch(`/api/files?domain=${encodeURIComponent(domain)}`)
      const j = await readJson(res)
      if (!res.ok) throw new Error(j.error || 'error')
      setFiles(j.files || [])
    } catch (e: any) { setError(e.message) }
    finally { setLoading(false) }
  }

  const loadAll = async () => {
    setLoading(true); setError('')
    try {
      const res = await fetch(`/api/files?all=1`)
      const j = await readJson(res)
      if (!res.ok) throw new Error(j.error || 'error')
      setAllDomains(j.domains || [])
    } catch (e: any) { setError(e.message) }
    finally { setLoading(false) }
  }

  useEffect(() => {
    if (mode === 'current') loadCurrent(activeDomain)
    else loadAll()
  }, [mode, activeDomain])

  useEffect(() => {
    setSelectedDomain(activeDomain)
  }, [activeDomain])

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
    setSelectedDomain(domain)
    setSelectedPath(p)
    loadContent(domain, p)
  }

  const toggleExpand = (key: string) => {
    setExpanded(prev => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  // Auto-expand root dirs on first load
  useEffect(() => {
    setExpanded(new Set())
    setSelectedPath(null)
    setContent(null)
  }, [mode, activeDomain])

  const filteredFiles = useMemo(() => {
    const q = filter.trim().toLowerCase()
    if (!q) return files
    return files.filter(f => f.path.toLowerCase().includes(q))
  }, [files, filter])

  const tree = useMemo(() => buildTree(filteredFiles), [filteredFiles])

  const renderTree = (node: TreeNode, domain: string, depth = 0) => {
    const isRoot = node.name === '' && node.isDir
    if (isRoot && node.children.length === 0) {
      return <p className="text-gray-500 text-sm px-2">No files.</p>
    }
    if (!node.isDir) {
      const f = node.file!
      const active = selectedPath === node.path && selectedDomain === domain
      return (
        <button
          key={node.path}
          onClick={() => handleSelect(domain, node.path)}
          className={`w-full text-left px-2 py-1 rounded text-xs flex items-center gap-2 ${active ? 'bg-blue-100 text-blue-800' : 'hover:bg-gray-100'}`}
          style={{ paddingLeft: depth * 12 + 8 }}
          title={node.path}
        >
          <span className="shrink-0">{f.exists ? '📄' : '⚠️'}</span>
          <span className="truncate">{node.name}</span>
          <span className="ml-auto text-[10px] text-gray-400">{formatSize(f.size)}</span>
        </button>
      )
    }
    if (isRoot) {
      return (
        <div key="root">
          {node.children.map(c => renderTree(c, domain, 0))}
        </div>
      )
    }
    const key = domain + '::' + node.path
    const isOpen = expanded.has(key)
    return (
      <div key={key}>
        <button
          onClick={() => toggleExpand(key)}
          className="w-full text-left px-2 py-1 rounded text-xs flex items-center gap-2 hover:bg-gray-100 font-medium"
          style={{ paddingLeft: depth * 12 + 4 }}
        >
          <span className="shrink-0">{isOpen ? '📂' : '📁'}</span>
          <span className="truncate">{node.name}</span>
          <span className="ml-auto text-[10px] text-gray-400">{node.children.length}</span>
        </button>
        {isOpen && (
          <div>{node.children.map(c => renderTree(c, domain, depth + 1))}</div>
        )}
      </div>
    )
  }

  const currentFiles = files
  const totalFiles = mode === 'current' ? currentFiles.length : allDomains.reduce((a, d) => a + d.files.length, 0)

  return (
    <section className="space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <h2 className="text-xl font-bold">Files • {mode === 'current' ? activeDomain : 'All domains'}</h2>
        <div className="flex items-center gap-2 text-sm">
          <div className="flex rounded border overflow-hidden text-xs">
            <button onClick={() => setMode('current')} className={`px-3 py-1 ${mode === 'current' ? 'bg-gray-900 text-white' : 'bg-white'}`}>Current domain</button>
            <button onClick={() => setMode('all')} className={`px-3 py-1 ${mode === 'all' ? 'bg-gray-900 text-white' : 'bg-white'}`}>All domains</button>
          </div>
          <button onClick={() => mode === 'current' ? loadCurrent(activeDomain) : loadAll()} className="px-3 py-1 bg-gray-200 rounded">Refresh</button>
        </div>
      </div>

      {loading && <p>Loading...</p>}
      {error && <p className="text-red-600 text-sm">{error}</p>}
      <p className="text-xs text-gray-500">Total files: {totalFiles}</p>

      <div className="grid lg:grid-cols-[320px_minmax(0,1fr)] gap-4 items-start">
        <div className="bg-white p-3 rounded border">
          <input
            value={filter}
            onChange={e => setFilter(e.target.value)}
            placeholder="Filter path..."
            className="w-full border rounded px-2 py-1 text-sm mb-2"
          />
          <div className="max-h-[520px] overflow-auto">
            {mode === 'current' ? (
              renderTree(tree, activeDomain)
            ) : (
              allDomains.map(d => {
                const t = buildTree(
                  filter.trim()
                    ? d.files.filter(f => f.path.toLowerCase().includes(filter.trim().toLowerCase()))
                    : d.files
                )
                const key = 'domain::' + d.name
                const isOpen = expanded.has(key)
                return (
                  <div key={d.name} className="mb-2">
                    <button
                      onClick={() => toggleExpand(key)}
                      className="w-full text-left px-2 py-1 rounded text-sm flex items-center gap-2 bg-gray-50 hover:bg-gray-100 font-semibold"
                    >
                      <span>{isOpen ? '📂' : '📁'}</span>
                      <span className="truncate">{d.name}</span>
                      <span className="ml-auto text-xs text-gray-500">{d.files.length} files</span>
                    </button>
                    {isOpen && (
                      <div className="mt-1">{renderTree(t, d.name, 1)}</div>
                    )}
                  </div>
                )
              })
            )}
          </div>
        </div>

        <div className="bg-white p-4 rounded border min-h-[300px]">
          {contentLoading && <p>Loading file...</p>}
          {contentError && <p className="text-red-600 text-sm">{contentError}</p>}
          {!content && !contentLoading && !contentError && (
            <div className="text-gray-500 text-sm h-full min-h-[200px] flex flex-col items-center justify-center text-center gap-2">
              <div className="text-3xl">📄</div>
              <p>Select a file to view its contents.</p>
            </div>
          )}
          {content && (
            <div className="space-y-3">
              <div className="flex items-start justify-between gap-2 flex-wrap">
                <div className="min-w-0">
                  <div className="text-xs uppercase tracking-wide text-gray-500">File</div>
                  <div className="font-mono text-xs break-all mt-1">{content.path}</div>
                </div>
                <div className="flex gap-2 text-xs">
                  <span className="px-2 py-0.5 rounded bg-gray-100">{content.type}</span>
                  <span className="px-2 py-0.5 rounded bg-gray-100">{formatSize(content.size)}</span>
                  {content.truncated && <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-800">truncated</span>}
                  <button
                    onClick={() => { navigator.clipboard?.writeText(content.path)?.catch(() => undefined); setNotice({ kind: 'success', text: 'Path copied.' }) }}
                    className="px-2 py-0.5 border rounded hover:bg-gray-100"
                  >Copy path</button>
                </div>
              </div>
              {notice && <Notice kind={notice.kind} text={notice.text} onClose={() => setNotice(null)} />}
              <pre className="bg-gray-50 rounded p-3 text-xs whitespace-pre-wrap break-words overflow-auto max-h-[520px] font-mono leading-snug">{content.content}</pre>
            </div>
          )}
        </div>
      </div>
    </section>
  )
}

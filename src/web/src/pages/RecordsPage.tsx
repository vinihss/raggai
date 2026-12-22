import React, { useEffect, useState } from 'react'
import { Card } from '@/components/shadcn/card'

const KNOWN_TYPES = ['note', 'code', 'general', 'system']

export const RecordsPage: React.FC<{ activeDomain: string }> = ({ activeDomain }) => {
  const [data, setData] = useState<any>({ records: [], total: 0, limit: 50, offset: 0 })
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [offset, setOffset] = useState(0)
  const [limit, setLimit] = useState(50)
  const [type, setType] = useState<string>('')
  const [q, setQ] = useState<string>('')

  const [appliedType, setAppliedType] = useState('')
  const [appliedQ, setAppliedQ] = useState('')

  const load = async (off = 0, lim = limit, typeApplied = appliedType, qApplied = appliedQ) => {
    setLoading(true); setError('')
    try {
      const params = new URLSearchParams({ domain: activeDomain, limit: String(lim), offset: String(off) })
      if (typeApplied) params.set('type', typeApplied)
      if (qApplied) params.set('q', qApplied)
      const res = await fetch(`/api/records?${params}`)
      const j = await res.json()
      if (!res.ok) throw new Error(j.error || 'error')
      setData(j)
      setOffset(j.offset ?? off)
      setLimit(j.limit ?? lim)
      setAppliedType(j.filter?.type ?? typeApplied)
      setAppliedQ(j.filter?.q ?? qApplied)
    } catch (e: any) { setError(e.message) }
    finally { setLoading(false) }
  }

  const applyFilters = () => { setOffset(0); load(0, limit, type, q) }
  const clearFilters = () => { setType(''); setQ(''); setOffset(0); load(0, limit, '', '') }
  const hasFilters = !!type || !!q

  useEffect(() => {
    setOffset(0); setType(''); setQ(''); setAppliedType(''); setAppliedQ('')
    load(0, limit, '', '')
  }, [activeDomain])

  ;(async () => await load(0, limit, '', ''))()

  const rowCount = data.records?.length || 0
  const total = typeof data.total === 'number' ? data.total : null
  const canPrev = offset > 0
  const canNext = rowCount === limit && (total == null || offset + rowCount < total)
  const page = Math.floor(offset / limit) + 1
  const totalPages = total != null && total > 0 ? Math.ceil(total / limit) : null

  return (
    <Card className="p-4">
      <h2 className="text-xl font-bold mb-4">Records (Vector Store) • {activeDomain}</h2>

      {/* Filters */}
      <div className="flex flex-col sm:flex-row gap-2 mb-4">
        <label className="text-sm text-gray-500 uppercase tracking-wider">Per page</label>
        <select
          className="ml-1 border rounded px-2 py-1"
          value={limit}
          onChange={e=>{ const l=parseInt(e.target.value); setLimit(l); setOffset(0); load(0,l,type,q); }}
        >
          {[25,50,100,200].map(n => <option key={n} value={n}>{n}</option>)}
        </select>

        <button onClick={() => load(offset, limit, type, q)} className="px-3 py-1 bg-gray-200 rounded">Refresh</button>

        <div className="flex items-center gap-2 mt-2">
          <label className="text-sm text-gray-500 uppercase tracking-wider">Type</label>
          <select
            className="border rounded px-2 py-1 ml-1"
            value={type}
            onChange={e=>setType(e.target.value)}
            aria-label="Record type"
          >
            <option value="">All types</option>
            {KNOWN_TYPES.map(t => <option key={t} value={t}>{t}</option>)}
          </select>

          <input
            value={q}
            onChange={e=>setQ(e.target.value)}
            onKeyDown={e=>{ if (e.key === 'Enter') applyFilters() }}
            placeholder="Text contains..."
            className="border rounded px-2 py-1 flex-1 min-w-[180px]"
            aria-label="Text filter"
          />
          <button onClick={applyFilters} className="px-3 bg-blue-600 text-white rounded">Apply</button>
          {hasFilters && <button onClick={clearFilters} className="px-3 border rounded text-gray-600">Clear</button>}
          {hasFilters && <span className="text-xs text-gray-500 ml-2">
            Active: {type ? `type=${type}` : ''}{type && q ? ' ' : ''}{q ? `q="${q}"` : ''}
          </span>}
        </div>
      </div>

      {loading && <p>Loading...</p>}
      {error && <p className="mt-2 text-red-600 text-sm">{error}</p>}

      <Card className="mt-4 p-4">
        <div className="text-sm text-gray-600 mb-2">
          <span>Total: {total ?? '—'} • Showing: {rowCount} • Page {page}{totalPages ? ` of ${totalPages}` : ''} {data.error ? `• Error: ${data.error}` : ''}</span>
          <div className="mt-2 flex gap-2 items-center">
            <button disabled={!canPrev} onClick={()=>load(Math.max(0, offset-limit), limit, type, q)} className="px-2 py-1 border rounded disabled:opacity-40">Previous</button>
            <button disabled={!canNext} onClick={()=>load(offset+limit, limit, type, q)} className="px-2 py-1 border rounded disabled:opacity-40">Next</button>
          </div>
        </div>

        <table className="w-full text-sm border-collapse">
          <thead><tr className="text-left border-b"><th className="p-2">#</th><th className="p-2">Type</th><th className="p-2">Path</th><th className="p-2">Text</th></tr></thead>
          <tbody>
            {(data.records||[]).map((r: any) => (
              <tr key={`${r.idx}-${r.path}`} className="border-b align-top">
                <td className="p-2 text-gray-500">{r.idx}</td>
                <td className="p-2"><span className="px-2 py-0.5 bg-gray-100 rounded">{r.type}</span></td>
                <td className="p-2 text-xs break-all">{r.path}</td>
                <td className="p-2 whitespace-pre-wrap">{(r.text||'').slice(0,300)}{(r.text||'').length>300?'…':''}</td>
              </tr>
            ))}
            {(!data.records || data.records.length===0) && <tr><td colSpan={4} className="p-4 text-gray-500">No records found{hasFilters ? ' for the active filters.' : ' in this domain.'}</td></tr>}
          </tbody>
        </table>
      </Card>
    </Card>
  )
}

export default RecordsPage

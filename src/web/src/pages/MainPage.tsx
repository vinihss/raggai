import React, { useEffect, useState } from 'react'
import { ExplorerPage } from './ExplorerPage'
import { StructurePage } from './StructurePage'
import { GraphPage } from './GraphPage'

type SectionKey = 'explorer' | 'structure' | 'graph'

function readBool(key: string, def: boolean) {
  try {
    const v = localStorage.getItem(key)
    if (v === null) return def
    return v === '1'
  } catch { return def }
}
function writeBool(key: string, v: boolean) {
  try { localStorage.setItem(key, v ? '1' : '0') } catch {}
}

const DEFAULTS: Record<SectionKey, boolean> = {
  explorer: true,
  structure: false,
  graph: false,
}

export const MainPage: React.FC<{ activeDomain: string; domains: string[]; projectDir?: string; status?: any }> = ({ activeDomain, domains, projectDir, status }) => {
  const [open, setOpen] = useState<Record<SectionKey, boolean>>(() => ({
    dashboard: readBool('raggai.section.dashboard', DEFAULTS.dashboard),
    explorer: readBool('raggai.section.explorer', DEFAULTS.explorer),
    structure: readBool('raggai.section.structure', DEFAULTS.structure),
    graph: readBool('raggai.section.graph', DEFAULTS.graph),
  }))

  const toggle = (k: SectionKey) => {
    setOpen(prev => {
      const next = { ...prev, [k]: !prev[k] }
      writeBool('raggai.section.' + k, next[k])
      return next
    })
  }

  const Section = ({ k, title, children }: { k: SectionKey; title: string; children: React.ReactNode }) => (
    <div className="bg-white rounded border">
      <button onClick={() => toggle(k)} className="w-full flex items-center justify-between px-4 py-3 text-left">
        <span className="font-semibold">{title}</span>
        <span className="text-xs text-gray-500">{open[k] ? '▾' : '▸'}</span>
      </button>
      {open[k] && <div className="px-4 pb-4">{children}</div>}
    </div>
  )

  return (
    <div className="space-y-4">
      <Section k="explorer" title="Explorer">
        {open.explorer ? <ExplorerPage activeDomain={activeDomain} domains={domains} projectDir={projectDir} /> : null}
      </Section>
      <Section k="structure" title="Structure">
        {open.structure ? <StructurePage activeDomain={activeDomain} projectDir={projectDir} /> : null}
      </Section>
      <Section k="graph" title="Graph">
        {open.graph ? <GraphPage activeDomain={activeDomain} /> : null}
      </Section>
    </div>
  )
}

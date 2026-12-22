import React from 'react'
import { Card } from '@/components/shadcn/card'
import { Button } from '@/components/shadcn/button'
import { Dashboard } from './Dashboard'

interface AnalyticsStats {
  nodes: number
  edges: number
  orphans: number
  byMethod: Record<string, number>
  byPredicate: Record<string, number>
  mostConnected: { node: string; degree: number }[]
}

interface AnalyticsPageProps {
  activeDomain: string
  status?: any
}

export const AnalyticsPage: React.FC<AnalyticsPageProps> = ({ activeDomain, status }) => {
  const stats: AnalyticsStats = status?.graph
    ? {
        nodes: status.graph.nodes,
        edges: status.graph.edges,
        orphans: 0,
        byMethod: {},
        byPredicate: {},
        mostConnected: []
      }
    : { nodes: 0, edges: 0, orphans: 0, byMethod: {}, byPredicate: {}, mostConnected: [] }

  return (
    <Card className="p-6">
      <h2 className="text-xl font-bold mb-6">Analytics • {activeDomain}</h2>

      {/* Summary Stats */}
      <div className="grid grid-cols-2 gap-4 mb-6">
        <div>
          <p className="text-sm text-gray-500 uppercase tracking-wider">Nodes</p>
          <p className="text-2xl font-bold">{stats.nodes}</p>
        </div>
        <div>
          <p className="text-sm text-gray-500 uppercase tracking-wider">Edges</p>
          <p className="text-2xl font-bold">{stats.edges}</p>
        </div>
        <div>
          <p className="text-sm text-gray-500 uppercase tracking-wider">Orphans</p>
          <p className="text-2xl font-bold">{stats.orphans}</p>
        </div>
      </div>

      {/* Method Distribution */}
      <Card className="mt-6 p-4">
        <h3 className="text-sm font-medium text-gray-500 uppercase tracking-wider mb-4">Distribution by Method</h3>
        <div className="space-y-1">
          {Object.entries(stats.byMethod || {}).map(([method, count]) => (
            <div key={method} className="flex items-center justify-between text-sm">
              <span className="text-gray-500">{method}</span>
              <span className="text-primary">{count}</span>
            </div>
          ))}
        </div>
      </Card>

      {/* Predicate Distribution */}
      <Card className="mt-6 p-4">
        <h3 className="text-sm font-medium text-gray-500 uppercase tracking-wider mb-4">Distribution by Predicate</h3>
        <div className="space-y-1">
          {Object.entries(stats.byPredicate || {}).map(([predicate, count]) => (
            <div key={predicate} className="flex items-center justify-between text-sm">
              <span className="text-gray-500">{predicate}</span>
              <span className="text-primary">{count}</span>
            </div>
          ))}
        </div>
      </Card>

      {/* Most Connected */}
      {stats.mostConnected && stats.mostConnected.length > 0 && (
        <Card className="mt-6 p-4">
          <h3 className="text-sm font-medium text-gray-500 uppercase tracking-wider mb-4">Most Connected Nodes</h3>
          <ol className="list-decimal space-y-2">
            {stats.mostConnected.slice(0, 5).map((n) => (
              <li key={n.node} className="flex items-center justify-between">
                <span>{n.node}</span>
                <span className="text-primary">{n.degree}</span>
              </li>
            ))}
          </ol>
        </Card>
      )}
    </Card>
  )
}

export default AnalyticsPage

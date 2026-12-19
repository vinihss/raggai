import React from 'react'
import { Dashboard } from './Dashboard'

export const AnalyticsPage: React.FC<{ activeDomain: string; status?: any }> = ({ activeDomain, status }) => {
  return (
    <section className="space-y-4">
      <h2 className="text-xl font-bold">Analytics • {activeDomain}</h2>
      <Dashboard activeDomain={activeDomain} status={status} />
    </section>
  )
}

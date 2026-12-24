import React, { useState, useEffect } from "react"
import { BreadcrumbBar } from "@/app/BreadcrumbBar"
import { Button } from "@/components/ui/Button"
import { Panel, PanelHeader, PanelTitle } from "@/components/ui/Panel"
import { Tag } from "@/components/ui/Tag"
import { ErrorState, Skeleton } from "@/components/ui/States"
import { adminService } from "@/services"
import { formatRelative } from "@/lib/format"
import {
  HeartPulse,
  RefreshCw,
} from "lucide-react"

export function SystemHealthPage() {
  const [healthData, setHealthData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState(null)

  const fetchHealth = async (silent = false) => {
    if (!silent) setLoading(true)
    else setRefreshing(true)
    setError(null)
    try {
      const data = await adminService.getSystemHealth()
      setHealthData(data)
    } catch (err) {
      setError(err)
    } finally {
      setLoading(false)
      setRefreshing(false)
    }
  }

  useEffect(() => {
    fetchHealth()
  }, [])

  const services = healthData?.services || []

  return (
    <div className="w-full flex-1 flex flex-col font-sans">
      <BreadcrumbBar
        trail={["Console", "System", "Health"]}
        meta={loading ? "probing" : error ? "unavailable" : `overall ${healthData?.state || "unknown"}`}
        actions={
          <Button size="xs" variant="ghost" onClick={() => fetchHealth(false)} disabled={loading || refreshing}>
            <RefreshCw className={`mr-1 h-3 w-3 ${loading || refreshing ? "animate-spin" : ""}`} />
            Run Live Diagnostics
          </Button>
        }
      />

      <div className="p-4 md:p-6 w-full">
        <div className="mx-auto flex max-w-7xl flex-col gap-6">
          <div className="flex items-center justify-between">
            <div>
              <h1 className="text-xl font-bold text-text flex items-center gap-2.5">
                <HeartPulse className="w-5 h-5 text-accent" />
                System Health & Infrastructure Probes
              </h1>
              <p className="text-xs text-text-muted mt-0.5">
                Results recorded in the last 24 hours, plus a live database check.
              </p>
            </div>

            <div className="flex items-center gap-2">
              <Tag className="" tone={healthData?.state === "operational" ? "success" : healthData?.state === "degraded" ? "warning" : "danger"}>
                Status: {healthData?.state || "unknown"}
              </Tag>
            </div>
          </div>

          {/* Table */}
          <Panel className="flex min-w-0 flex-col overflow-hidden border border-border">
            <PanelHeader>
              <PanelTitle>Active Health Diagnostic Results</PanelTitle>
              <Tag className="" tone="default">{`${services.length} services monitored`}</Tag>
            </PanelHeader>

            {loading ? (
              <div className="p-6 space-y-3">
                {Array.from({ length: 4 }).map((_, i) => (
                  <Skeleton key={i} className="h-10 w-full rounded" />
                ))}
              </div>
            ) : error ? (
              <ErrorState className="" description="System health details could not be loaded. Retry to refresh them." error={error} onRetry={() => fetchHealth(false)} />
            ) : (
              <div className="min-w-0 overflow-auto">
                <table className="w-full min-w-[650px] table-fixed border-collapse text-left text-xs">
                  <thead className="sticky top-0 z-10 bg-surface-2 border-b border-border">
                    <tr>
                      <th scope="col" className="label-mono px-4 py-2.5 font-normal">Service Name</th>
                      <th scope="col" className="label-mono w-[110px] px-3 py-2.5 font-normal">State</th>
                      <th scope="col" className="label-mono px-3 py-2.5 font-normal">Status Message</th>
                      <th scope="col" className="label-mono w-[100px] px-3 py-2.5 text-right font-normal">Latency</th>
                      <th scope="col" className="label-mono w-[110px] px-4 py-2.5 text-right font-normal">Last Probe</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {services.map((s) => (
                      <tr key={s.id} className="hover:bg-surface-2/40 transition">
                        <td className="px-4 py-3 font-semibold text-text">
                          {s.name}
                        </td>
                        <td className="px-3 py-3">
                          <Tag className="" tone={s.status === "success" ? "success" : s.status === "warning" ? "warning" : "danger"}>
                            {s.status}
                          </Tag>
                        </td>
                        <td className="px-3 py-3 text-text-muted">
                          {s.detail}
                        </td>
                        <td className="px-3 py-3 text-right font-mono text-[11px] text-text-muted">
                          {s.latency_ms !== null && s.latency_ms !== undefined ? `${s.latency_ms}ms` : "—"}
                        </td>
                        <td className="px-4 py-3 text-right font-mono text-[11px] text-text-faint">
                          {formatRelative(s.last_checked)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>
        </div>
      </div>
    </div>
  )
}

export default SystemHealthPage

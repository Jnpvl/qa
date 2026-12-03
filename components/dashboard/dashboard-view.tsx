"use client"

import Link from "next/link"
import { useCallback, useEffect, useMemo, useState } from "react"
import { LoaderCircle } from "lucide-react"
import { EnumSelect } from "@/components/enum-select"
import { MissingProject } from "@/components/missing-project"
import { ResultBadge } from "@/components/status-pills"
import { EmptyState, PageHeader, StackedBar } from "@/components/bits"
import { Button } from "@/components/ui/button"
import { useWorkspace } from "@/components/use-workspace"
import { isAuthSessionError } from "@/lib/backend-sync"
import { useRefetchOnModuleEntry } from "@/lib/module-refresh"
import {
  fetchProjectDashboard,
  type DashboardFailure,
  type DashboardResponse,
} from "@/lib/project-lists"
import type { ResultStatus } from "@/lib/types"

const parts = {
  passed: "bg-emerald-500",
  failed: "bg-red-500",
  blocked: "bg-amber-500",
  skipped: "bg-stone-400",
  pending: "bg-stone-200",
}

export function DashboardView() {
  const { data, project } = useWorkspace()
  const sprints = useMemo(
    () =>
      data && project
        ? data.sprints
            .filter((item) => item.projectId === project.id)
            .sort((a, b) => a.startDate.localeCompare(b.startDate))
        : [],
    [data, project],
  )
  const activeSprint = sprints.find((item) => item.status === "activo")
  const [sprintId, setSprintId] = useState(activeSprint?.id ?? "todos")
  const [sprintReady, setSprintReady] = useState(Boolean(data && project))
  const [planId, setPlanId] = useState("todos")
  const [assigneeId, setAssigneeId] = useState("todos")
  const [board, setBoard] = useState<DashboardResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")
  const [revision, setRevision] = useState(0)

  if (data && project && !sprintReady) {
    setSprintReady(true)
    if (activeSprint) setSprintId(activeSprint.id)
  }

  const bump = useCallback(() => setRevision((value) => value + 1), [])
  useRefetchOnModuleEntry("tablero", bump)

  useEffect(() => {
    if (!project) return
    let cancelled = false
    setLoading(true)
    setError("")
    void fetchProjectDashboard(project.id, { sprintId, planId, assigneeId })
      .then((body) => {
        if (cancelled) return
        setBoard(body)
      })
      .catch((cause) => {
        if (cancelled || isAuthSessionError(cause)) return
        setBoard(null)
        setError(cause instanceof Error ? cause.message : "No se pudo cargar el tablero.")
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [project, sprintId, planId, assigneeId, revision])

  if (!data || !project) return <MissingProject />

  const plans = data.plans.filter((item) => item.projectId === project.id)
  const members = data.members.filter((item) => item.projectId === project.id)
  const snapshot = board?.coverage
  const mix = board?.executionMix
  const runs = board?.runs ?? []
  const failures = board?.failures ?? []

  return (
    <div className="mx-auto grid w-full min-w-0 max-w-screen-2xl gap-5 p-4 md:p-6">
      <PageHeader
        title="Tablero"
        description="Avance del sprint, tasa de aprobación y fallo, cobertura por tipo de ejecución y los casos que más fallan."
        actions={
          <div className="grid w-full min-w-0 gap-2 sm:w-auto sm:grid-cols-3">
            <EnumSelect
              ariaLabel="Sprint del tablero"
              value={sprintId}
              onChange={setSprintId}
              options={[
                { value: "todos", label: "Todo el proyecto" },
                ...sprints.map((item) => ({ value: item.id, label: item.name })),
              ]}
            />
            <EnumSelect
              ariaLabel="Plan del tablero"
              value={planId}
              onChange={setPlanId}
              options={[
                { value: "todos", label: "Todos los planes" },
                ...plans.map((item) => ({ value: item.id, label: item.name })),
              ]}
            />
            <EnumSelect
              ariaLabel="Responsable del tablero"
              value={assigneeId}
              onChange={setAssigneeId}
              options={[
                { value: "todos", label: "Todo el equipo" },
                ...members.map((item) => ({ value: item.id, label: item.name })),
              ]}
            />
          </div>
        }
      />

      {error ? (
        <div className="grid gap-3 rounded-xl border p-4">
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
          <Button variant="outline" className="w-fit" onClick={bump}>
            Reintentar
          </Button>
        </div>
      ) : loading && !board ? (
        <div className="grid min-h-48 place-items-center">
          <LoaderCircle className="size-6 animate-spin text-muted-foreground" />
        </div>
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <Stat
              label="Casos"
              value={String(snapshot?.assigned ?? 0)}
              hint={sprintId === "todos" ? "En el proyecto" : "Ligados al sprint"}
            />
            <Stat
              label="Avance"
              value={
                !snapshot || snapshot.assigned === 0
                  ? "—"
                  : `${Math.round((snapshot.withResult / snapshot.assigned) * 100)}%`
              }
              hint={`${snapshot?.withResult ?? 0} de ${snapshot?.assigned ?? 0} con resultado`}
            />
            <Stat
              label="Aprobación"
              value={snapshot?.passRate === null || snapshot?.passRate === undefined ? "—" : `${snapshot.passRate}%`}
              hint="Sobre casos ejecutados, sin bloqueados ni omitidos"
            />
            <Stat label="Corridas" value={String(runs.length)} hint="Del recorte actual" />
          </div>

          <section className="grid gap-3 rounded-xl border bg-card p-4">
            <h2 className="text-sm font-medium">Cobertura por ejecución</h2>
            <StackedBar
              parts={[
                { value: mix?.manual ?? 0, className: "bg-stone-400", label: "Manual" },
                { value: mix?.automatizado ?? 0, className: "bg-teal-600", label: "Automatizado" },
                { value: mix?.ambos ?? 0, className: "bg-amber-500", label: "Ambos" },
              ]}
            />
            <p className="text-xs text-muted-foreground">
              {mix?.manual ?? 0} manual · {mix?.automatizado ?? 0} automatizado · {mix?.ambos ?? 0} ambos
              {!mix || mix.total === 0 ? " · No hay casos en este recorte." : ""}
            </p>
          </section>

          <section className="grid gap-4 rounded-xl border bg-card p-4">
            <h2 className="text-sm font-medium">Corridas</h2>
            {runs.length === 0 ? (
              <EmptyState
                title="Todavía no hay corridas aquí"
                body="Crea una corrida para ver el avance y la tasa de aprobación en este recorte."
                action={
                  <Button asChild>
                    <Link href={`/proyectos/${project.id}/corridas`}>Ir a corridas</Link>
                  </Button>
                }
              />
            ) : (
              <ul className="grid gap-3">
                {runs.map((run) => {
                  const stats = run.stats
                  return (
                    <li key={run.id} className="grid gap-1.5">
                      <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
                        <Link
                          href={`/proyectos/${project.id}/corridas/${run.id}`}
                          className="font-medium hover:underline"
                        >
                          {run.name}
                        </Link>
                        <span className="text-xs text-muted-foreground">
                          {stats.passed} pasó · {stats.failed} falló · {stats.blocked} bloqueado · {stats.skipped}{" "}
                          omitido · {stats.pending} pendiente
                        </span>
                      </div>
                      <StackedBar
                        parts={[
                          { value: stats.passed, className: parts.passed, label: "Pasó" },
                          { value: stats.failed, className: parts.failed, label: "Falló" },
                          { value: stats.blocked, className: parts.blocked, label: "Bloqueado" },
                          { value: stats.skipped, className: parts.skipped, label: "Omitido" },
                          { value: stats.pending, className: parts.pending, label: "Pendiente" },
                        ]}
                      />
                    </li>
                  )
                })}
              </ul>
            )}
          </section>

          <section className="grid min-w-0 gap-3 rounded-xl border bg-card p-4">
            <h2 className="text-sm font-medium">Casos con más fallos</h2>
            {failures.length === 0 ? (
              <p className="text-sm text-muted-foreground">Ningún caso ha fallado en estas corridas.</p>
            ) : (
              <>
                <ul className="grid gap-3 lg:hidden">
                  {failures.map((row) => (
                    <FailureMobile key={row.caseId} projectId={project.id} row={row} />
                  ))}
                </ul>
                <div className="hidden min-w-0 overflow-x-auto lg:block">
                  <table className="w-full min-w-[520px] text-sm">
                    <thead className="text-left text-xs text-muted-foreground">
                      <tr>
                        <th className="py-2 font-medium">Caso</th>
                        <th className="py-2 font-medium">Fallos</th>
                        <th className="py-2 font-medium">Último</th>
                        <th className="py-2 font-medium">Nota</th>
                      </tr>
                    </thead>
                    <tbody>
                      {failures.map((row) => (
                        <tr key={row.caseId} className="border-t">
                          <td className="py-2 pr-3">
                            <Link
                              href={`/proyectos/${project.id}/casos/${row.caseId}`}
                              className="hover:underline"
                            >
                              <span className="mr-2 font-mono text-xs text-muted-foreground">{row.code}</span>
                              {row.title}
                            </Link>
                          </td>
                          <td className="py-2 tabular-nums">{row.failCount}</td>
                          <td className="py-2">
                            <ResultBadge status={row.latest as ResultStatus} />
                          </td>
                          <td className="py-2 text-xs text-muted-foreground">
                            {row.passCount > 0
                              ? "También pasó en otra corrida"
                              : "Sin una ejecución exitosa posterior"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </section>
        </>
      )}
    </div>
  )
}

function FailureMobile({ projectId, row }: { projectId: string; row: DashboardFailure }) {
  return (
    <li className="grid min-w-0 gap-1 border-t pt-3 first:border-0 first:pt-0">
      <Link href={`/proyectos/${projectId}/casos/${row.caseId}`} className="break-words hover:underline">
        <span className="mr-2 font-mono text-xs text-muted-foreground">{row.code}</span>
        {row.title}
      </Link>
      <p className="text-xs text-muted-foreground">
        {row.failCount} {row.failCount === 1 ? "fallo" : "fallos"} ·{" "}
        {row.passCount > 0 ? "También pasó en otra corrida" : "Sin una ejecución exitosa posterior"}
      </p>
      <ResultBadge status={row.latest as ResultStatus} />
    </li>
  )
}

function Stat({ label, value, hint }: { label: string; value: string; hint: string }) {
  return (
    <div className="rounded-xl border bg-card p-4">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-1 text-2xl font-semibold tracking-tight tabular-nums">{value}</p>
      <p className="mt-1 text-xs text-muted-foreground">{hint}</p>
    </div>
  )
}

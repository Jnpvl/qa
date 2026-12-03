"use client"

import Link from "next/link"
import { useEffect, useState } from "react"
import { LoaderCircle } from "lucide-react"
import { useAuth } from "@/components/auth/auth-provider"
import { PageHeader } from "@/components/bits"
import { MissingProject } from "@/components/missing-project"
import { ResultBadge } from "@/components/status-pills"
import { Button } from "@/components/ui/button"
import { assigneeName, projectAssigneePeople } from "@/lib/assignees"
import { isAuthSessionError } from "@/lib/backend-sync"
import { downloadText, toCsv } from "@/lib/csv"
import { runCloseTypeLabel, resultLabel, runStatusLabel } from "@/lib/labels"
import { runStats } from "@/lib/metrics"
import { fetchProjectRun } from "@/lib/project-lists"
import { upsertWorkspaceEntities } from "@/lib/store"
import { caseCode, formatDateTime } from "@/lib/text"
import { useRouteParam, useWorkspace } from "@/components/use-workspace"

export function RunReport() {
  const auth = useAuth()
  const runId = useRouteParam("runId") ?? ""
  const { data, project } = useWorkspace()
  const [hydrating, setHydrating] = useState(false)
  // Depend on id / presence, not project|run object identity after shell upserts.
  const projectId = project?.id
  const run = data?.runs.find((item) => item.id === runId && item.projectId === projectId)
  const hasRun = Boolean(run)

  useEffect(() => {
    if (!projectId || !runId || hasRun) return
    let active = true
    setHydrating(true)
    void fetchProjectRun(projectId, runId)
      .then((body) => {
        if (!active) return
        upsertWorkspaceEntities({ runs: [body.item] })
      })
      .catch((cause) => {
        if (!active || isAuthSessionError(cause)) return
      })
      .finally(() => {
        if (active) setHydrating(false)
      })
    return () => {
      active = false
    }
  }, [projectId, runId, hasRun])

  if (!data || !project) return <MissingProject />
  if (!run) {
    return (
      <div className="grid place-items-center gap-3 p-10 text-sm text-muted-foreground">
        {hydrating ? (
          <>
            <LoaderCircle className="size-6 animate-spin text-primary" />
            Cargando reporte…
          </>
        ) : (
          <PageHeader title="No encontramos esta corrida" />
        )}
      </div>
    )
  }

  const stats = runStats(run)
  const failures = run.results.filter((item) => item.status === "failed" || item.status === "blocked")
  const people = projectAssigneePeople(data.members, project.id, auth.user)
  const assignee = assigneeName(people, run.assigneeId, "Sin responsable")
  const statusText =
    run.status === "cerrada" && run.closeType
      ? `${runStatusLabel[run.status]} · ${runCloseTypeLabel[run.closeType]}`
      : runStatusLabel[run.status]

  function exportCsv() {
    const rows = [
      ["Corrida", run!.name],
      ["Estado", statusText],
      ["Creada", formatDateTime(run!.createdAt)],
      ["Cerrada", run!.closedAt ? formatDateTime(run!.closedAt) : ""],
      ["Responsable", assignee],
      ["Entorno", run!.environment || "Sin entorno"],
      ["Versión", run!.build || "Sin versión"],
      ["Nota de cierre", run!.closeNote || ""],
      ["Aprobado", stats.passRate === null ? "Sin aprobación" : `${stats.passRate}%`],
      ["Avance", `${stats.percent}%`],
      ["Pasó", String(stats.passed)],
      ["Falló", String(stats.failed)],
      ["Bloqueado", String(stats.blocked)],
      ["Omitido", String(stats.skipped)],
      ["Pendiente", String(stats.pending)],
      [],
      ["Caso", "Título", "Resultado", "Responsable", "Minutos", "Comentario", "Defectos"],
      ...run!.results.map((result) => {
        const testCase = data!.cases.find((item) => item.id === result.caseId)
        const snapshot = result.caseSnapshot
        const who = assigneeName(people, result.assigneeId, "")
        const defects = data!.defects
          .filter((item) => item.caseId === result.caseId && item.runId === run!.id)
          .map((item) => item.title)
          .join("; ")
        return [
          testCase ? caseCode(project!.key, testCase.number, testCase.idPrefix, testCase.customId) : result.caseId,
          snapshot?.title ?? testCase?.title ?? "",
          resultLabel[result.status],
          who,
          result.minutes === null ? "" : String(result.minutes),
          result.comment,
          defects,
        ]
      }),
    ]
    downloadText(`${run!.name}.csv`, toCsv(rows), "text/csv;charset=utf-8")
  }

  function exportJson() {
    const payload = {
      schema: "qa-run-report/v1",
      exportedAt: new Date().toISOString(),
      project: { id: project!.id, key: project!.key, name: project!.name },
      run: {
        id: run!.id,
        name: run!.name,
        status: run!.status,
        closeType: run!.closeType,
        closeNote: run!.closeNote,
        createdAt: run!.createdAt,
        closedAt: run!.closedAt,
        assigneeId: run!.assigneeId,
        assigneeName: assignee === "Sin responsable" ? null : assignee,
        environment: run!.environment,
        build: run!.build,
        sprintId: run!.sprintId,
        planId: run!.planId,
      },
      stats,
      results: run!.results.map((result) => {
        const testCase = data!.cases.find((item) => item.id === result.caseId)
        const snapshot = result.caseSnapshot
        const defects = data!.defects
          .filter((item) => item.caseId === result.caseId && item.runId === run!.id)
          .map((item) => ({
            id: item.id,
            title: item.title,
            status: item.status,
            severity: item.severity,
            externalUrl: item.externalUrl || null,
          }))
        return {
          caseId: result.caseId,
          caseCode: testCase
            ? caseCode(project!.key, testCase.number, testCase.idPrefix, testCase.customId)
            : null,
          title: snapshot?.title ?? testCase?.title ?? "",
          status: result.status,
          statusLabel: resultLabel[result.status],
          assigneeId: result.assigneeId,
          assigneeName: assigneeName(people, result.assigneeId, "") || null,
          minutes: result.minutes,
          comment: result.comment,
          defects,
        }
      }),
    }
    downloadText(`${run!.name}.json`, `${JSON.stringify(payload, null, 2)}\n`, "application/json")
  }

  return (
    <div className="mx-auto grid w-full min-w-0 max-w-screen-2xl gap-5 p-4 md:p-6 print:max-w-none print:p-0">
      <PageHeader
        title={run.name}
        description="Resumen de la corrida para compartir o archivar."
        actions={
          <div className="flex flex-wrap gap-2 print:hidden">
            <Button variant="outline" onClick={() => window.print()}>
              Imprimir o PDF
            </Button>
            <Button variant="outline" onClick={exportCsv}>
              Exportar CSV
            </Button>
            <Button variant="outline" onClick={exportJson}>
              Exportar JSON
            </Button>
            <Button asChild variant="outline">
              <Link href={`/proyectos/${project.id}/corridas/${run.id}`}>Volver</Link>
            </Button>
          </div>
        }
      />
      <section className="grid gap-2 rounded-xl border bg-card p-4">
        <p className="text-sm">
          {formatDateTime(run.createdAt)}
          {run.closedAt ? ` · Cerrada ${formatDateTime(run.closedAt)}` : ""}
          {` · ${statusText}`}
        </p>
        <p className="text-sm text-muted-foreground">
          {assignee}
          {run.environment ? ` · ${run.environment}` : ""}
          {run.build ? ` · ${run.build}` : ""}
        </p>
        {run.closeNote ? <p className="text-sm text-muted-foreground">{run.closeNote}</p> : null}
        <p className="text-2xl font-semibold tabular-nums">
          {stats.passRate === null ? "Sin aprobación todavía" : `${stats.passRate}% aprobado`}
        </p>
        <p className="text-xs text-muted-foreground">
          Sobre casos ejecutados, sin bloqueados ni omitidos.
        </p>
        <p className="text-sm">
          {stats.percent}% de avance · {stats.done} de {stats.total} con resultado
        </p>
        <p className="text-sm text-muted-foreground">
          {stats.passed} pasó · {stats.failed} falló · {stats.blocked} bloqueado · {stats.skipped} omitido · {stats.pending} pendiente
        </p>
      </section>
      <section className="grid gap-3">
        <h2 className="text-sm font-medium">Fallos y bloqueos</h2>
        {failures.length === 0 ? (
          <p className="text-sm text-muted-foreground">No hay casos fallidos ni bloqueados.</p>
        ) : (
          <ul className="grid gap-3">
            {failures.map((result) => {
              const testCase = data.cases.find((item) => item.id === result.caseId)
              const snapshot = result.caseSnapshot
              const defects = data.defects.filter((item) => item.caseId === result.caseId && item.runId === run.id)
              return (
                <li key={result.caseId} className="rounded-xl border bg-card p-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs text-muted-foreground">
                      {testCase ? caseCode(project.key, testCase.number, testCase.idPrefix, testCase.customId) : result.caseId}
                    </span>
                    <span className="font-medium">{snapshot?.title ?? testCase?.title}</span>
                    <ResultBadge status={result.status} />
                  </div>
                  {snapshot?.steps?.length ? <ol className="mt-2 list-decimal pl-5 text-sm">{snapshot.steps.map((step) => <li key={step.id}>{step.action} → {step.expected}</li>)}</ol> : null}
                  {result.comment ? <p className="mt-2 text-sm">{result.comment}</p> : null}
                  {defects.length > 0 ? (
                    <ul className="mt-2 grid gap-1 text-sm">
                      {defects.map((defect) => (
                        <li key={defect.id}>
                          Defecto: {defect.title}
                          {defect.externalUrl ? ` · ${defect.externalUrl}` : ""}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="mt-2 text-sm text-muted-foreground">Sin defecto ligado.</p>
                  )}
                </li>
              )
            })}
          </ul>
        )}
      </section>
      <section className="grid gap-3 print:break-before-page">
        <h2 className="text-sm font-medium">Todos los resultados</h2>
        <div className="overflow-x-auto rounded-xl border">
          <table className="w-full min-w-[40rem] text-left text-sm">
            <thead className="border-b bg-muted/40 text-xs text-muted-foreground">
              <tr>
                <th className="px-3 py-2 font-medium">Caso</th>
                <th className="px-3 py-2 font-medium">Título</th>
                <th className="px-3 py-2 font-medium">Resultado</th>
                <th className="px-3 py-2 font-medium">Responsable</th>
              </tr>
            </thead>
            <tbody>
              {run.results.map((result) => {
                const testCase = data.cases.find((item) => item.id === result.caseId)
                const snapshot = result.caseSnapshot
                return (
                  <tr key={result.caseId} className="border-b last:border-0">
                    <td className="px-3 py-2 font-mono text-xs text-muted-foreground">
                      {testCase ? caseCode(project.key, testCase.number, testCase.idPrefix, testCase.customId) : result.caseId}
                    </td>
                    <td className="px-3 py-2">{snapshot?.title ?? testCase?.title ?? "—"}</td>
                    <td className="px-3 py-2"><ResultBadge status={result.status} /></td>
                    <td className="px-3 py-2 text-muted-foreground">{assigneeName(people, result.assigneeId, "—")}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  )
}

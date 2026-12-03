import type { ResultStatus, TestRun } from "@/lib/types"

export type CaseLastResult = {
  status: ResultStatus
  at: string
  runId: string
}

/** Latest non-pending result per case within a project (by run closedAt/createdAt). */
export function lastResultsByCase(runs: TestRun[], projectId: string): Map<string, CaseLastResult> {
  const map = new Map<string, CaseLastResult>()
  const projectRuns = runs
    .filter((run) => run.projectId === projectId)
    .slice()
    .sort((a, b) => {
      const aAt = a.closedAt || a.createdAt
      const bAt = b.closedAt || b.createdAt
      return bAt.localeCompare(aAt)
    })

  for (const run of projectRuns) {
    const at = run.closedAt || run.createdAt
    for (const result of run.results) {
      if (result.status === "pendiente") continue
      if (map.has(result.caseId)) continue
      map.set(result.caseId, { status: result.status, at, runId: run.id })
    }
  }
  return map
}

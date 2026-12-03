import type { CaseSortKey } from "@/lib/cases-query"
import type { LastResultFilter } from "@/lib/labels"
import type { CaseStatus, ExecutionType, Priority } from "@/lib/types"

export type SavedCaseFilters = {
  query: string
  priority: Priority | "todas"
  execution: ExecutionType | "todas"
  status: CaseStatus | "todos"
  sprintId: string | "todos"
  tag: string | "todas"
  lastResult: LastResultFilter
  suiteId: string | "todas"
  sort: { key: CaseSortKey; dir: "asc" | "desc" }
  pageSize: number
  preset?: "vista-hoy" | "borradores" | null
}

const PREFIX = "qa-case-filters:"

export function loadCaseFilters(projectId: string): Partial<SavedCaseFilters> | null {
  if (typeof window === "undefined" || !projectId) return null
  try {
    const raw = window.localStorage.getItem(`${PREFIX}${projectId}`)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<SavedCaseFilters>
    return parsed && typeof parsed === "object" ? parsed : null
  } catch {
    return null
  }
}

export function saveCaseFilters(projectId: string, filters: SavedCaseFilters) {
  if (typeof window === "undefined" || !projectId) return
  try {
    window.localStorage.setItem(`${PREFIX}${projectId}`, JSON.stringify(filters))
  } catch {
    // Ignore quota / private mode.
  }
}

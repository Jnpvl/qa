import { authenticatedJson } from "@/lib/backend-sync"
import type { CaseLastResult } from "@/lib/case-last-result"
import type { Defect, TestCase, TestRun } from "@/lib/types"

export type PagedList<T> = {
  items: T[]
  total: number
  page: number
  pageSize: number
  pageCount: number
}

export type CaseListItem = TestCase & { lastResult?: CaseLastResult | null }

export type CaseListProgress = {
  passed: number
  failed: number
  blocked: number
  skipped: number
  none: number
  total: number
}

export type CaseListResponse = PagedList<CaseListItem> & {
  progress: CaseListProgress
}

export type DefectListResponse = PagedList<Defect>

export type CaseListQuery = {
  page: number
  pageSize: number
  suiteId?: string
  sprintId?: string
  status?: string
  priority?: string
  execution?: string
  tag?: string
  q?: string
  lastResult?: string
  sort?: string
  dir?: "asc" | "desc"
}

export async function fetchProjectDefects(
  projectId: string,
  query: { page: number; pageSize: number; status?: string },
) {
  const params = new URLSearchParams()
  params.set("page", String(query.page))
  params.set("pageSize", String(query.pageSize))
  if (query.status && query.status !== "todos") params.set("status", query.status)
  return authenticatedJson<DefectListResponse>(
    `/api/v1/projects/${encodeURIComponent(projectId)}/defects?${params.toString()}`,
  )
}

/** Walk pages (max pageSize 200) so case editor / cross-links can resolve defects outside the shell. */
export async function fetchAllProjectDefects(
  projectId: string,
  query: { status?: string } = {},
) {
  const items: Defect[] = []
  let page = 1
  let pageCount = 1
  do {
    const body = await fetchProjectDefects(projectId, {
      ...query,
      page,
      pageSize: 200,
    })
    items.push(...body.items)
    pageCount = body.pageCount
    page += 1
  } while (page <= pageCount)
  return items
}

export async function fetchProjectCases(projectId: string, query: CaseListQuery) {
  const params = new URLSearchParams()
  params.set("page", String(query.page))
  params.set("pageSize", String(query.pageSize))
  if (query.suiteId && query.suiteId !== "todas") params.set("suiteId", query.suiteId)
  if (query.sprintId && query.sprintId !== "todos") params.set("sprintId", query.sprintId)
  if (query.status && query.status !== "todos") params.set("status", query.status)
  if (query.priority && query.priority !== "todas") params.set("priority", query.priority)
  if (query.execution && query.execution !== "todas") params.set("execution", query.execution)
  if (query.tag && query.tag !== "todas") params.set("tag", query.tag)
  if (query.q?.trim()) params.set("q", query.q.trim())
  if (query.lastResult && query.lastResult !== "todos") params.set("lastResult", query.lastResult)
  if (query.sort) params.set("sort", query.sort)
  if (query.dir) params.set("dir", query.dir)
  return authenticatedJson<CaseListResponse>(
    `/api/v1/projects/${encodeURIComponent(projectId)}/cases?${params.toString()}`,
  )
}

/** Walk pages (max pageSize 200) and collect matching case ids for bulk select. */
export async function fetchAllCaseIds(projectId: string, query: Omit<CaseListQuery, "page" | "pageSize">) {
  const ids: string[] = []
  let page = 1
  let pageCount = 1
  do {
    const body = await fetchProjectCases(projectId, { ...query, page, pageSize: 200 })
    for (const item of body.items) ids.push(item.id)
    pageCount = body.pageCount
    page += 1
  } while (page <= pageCount)
  return ids
}

/** Walk pages and collect full case rows (export / run picker hydration). */
export async function fetchAllProjectCases(projectId: string, query: Omit<CaseListQuery, "page" | "pageSize"> = {}) {
  const items: CaseListItem[] = []
  let page = 1
  let pageCount = 1
  do {
    const body = await fetchProjectCases(projectId, { ...query, page, pageSize: 200 })
    items.push(...body.items)
    pageCount = body.pageCount
    page += 1
  } while (page <= pageCount)
  return items
}

export async function fetchProjectCase(projectId: string, caseId: string) {
  return authenticatedJson<{ item: CaseListItem }>(
    `/api/v1/projects/${encodeURIComponent(projectId)}/cases/${encodeURIComponent(caseId)}`,
  )
}

export type RunListItem = Omit<TestRun, "results"> & {
  resultCount: number
  stats: {
    total: number
    passed: number
    failed: number
    blocked: number
    skipped: number
    pending: number
    done: number
    percent: number
    passRate: number | null
  }
}

export type RunListResponse = PagedList<RunListItem>

export async function fetchProjectRuns(
  projectId: string,
  query: { page: number; pageSize: number; status?: string },
) {
  const params = new URLSearchParams()
  params.set("page", String(query.page))
  params.set("pageSize", String(query.pageSize))
  if (query.status && query.status !== "todos") params.set("status", query.status)
  return authenticatedJson<RunListResponse>(
    `/api/v1/projects/${encodeURIComponent(projectId)}/runs?${params.toString()}`,
  )
}

export async function fetchProjectRun(projectId: string, runId: string) {
  return authenticatedJson<{ item: TestRun }>(
    `/api/v1/projects/${encodeURIComponent(projectId)}/runs/${encodeURIComponent(runId)}`,
  )
}

export type DashboardCoverage = {
  assigned: number
  withResult: number
  passed: number
  failed: number
  blocked: number
  skipped: number
  passRate: number | null
}

export type DashboardFailure = {
  caseId: string
  failCount: number
  passCount: number
  latest: string
  code: string
  title: string
}

export type DashboardRunSummary = {
  id: string
  name: string
  status: string
  createdAt: string
  closedAt: string | null
  sprintId: string | null
  planId: string | null
  assigneeId: string | null
  stats: RunListItem["stats"]
}

export type DashboardResponse = {
  coverage: DashboardCoverage
  executionMix: {
    manual: number
    automatizado: number
    ambos: number
    total: number
  }
  failures: DashboardFailure[]
  runs: DashboardRunSummary[]
  filters: { sprintId: string; planId: string; assigneeId: string }
}

export async function fetchProjectDashboard(
  projectId: string,
  query: { sprintId?: string; planId?: string; assigneeId?: string },
) {
  const params = new URLSearchParams()
  if (query.sprintId && query.sprintId !== "todos") params.set("sprintId", query.sprintId)
  if (query.planId && query.planId !== "todos") params.set("planId", query.planId)
  if (query.assigneeId && query.assigneeId !== "todos") params.set("assigneeId", query.assigneeId)
  const qs = params.toString()
  return authenticatedJson<DashboardResponse>(
    `/api/v1/projects/${encodeURIComponent(projectId)}/dashboard${qs ? `?${qs}` : ""}`,
  )
}

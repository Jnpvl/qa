import { authenticatedJson, isBackendReady, queueBackendSave, queueResourceWrite } from "@/lib/backend-sync"
import type { Defect, DemoState, TestCase, TestRun } from "@/lib/types"

type WriteResult<T> = { item: T; revision: number }

/**
 * Resource updates in qa-api are PATCH and deletes are DELETE, but the deployed
 * CORS policy only allows GET, POST, and PUT. Creates stay POST. Case deletes
 * use POST /cases/bulk-delete. Updates and the other deletes go through
 * PUT /api/v1/workspace, whose shell merge stores each submitted heavy record
 * whole (by id) and applies `deleted` tombstones.
 */
function projectPath(projectId: string, suffix: string) {
  return `/api/v1/projects/${encodeURIComponent(projectId)}${suffix}`
}

function caseForSave(item: TestCase): TestCase {
  const copy = structuredClone(item) as TestCase & { lastResult?: unknown }
  delete copy.lastResult
  return copy
}

export async function createProjectCase(projectId: string, item: TestCase) {
  if (!isBackendReady()) return null
  return queueResourceWrite((expectedRevision) =>
    authenticatedJson<WriteResult<TestCase>>(projectPath(projectId, "/cases"), {
      method: "POST",
      body: JSON.stringify({ item: caseForSave(item), expectedRevision }),
    }),
  )
}

export function updateProjectCase(state: DemoState, item: TestCase, options?: { silent?: boolean }) {
  return queueBackendSave(state, { cases: [caseForSave(item)] }, { silent: options?.silent, failIfUnavailable: true })
}

export async function deleteProjectCases(projectId: string, ids: string[]) {
  if (!isBackendReady() || !ids.length) return null
  return queueResourceWrite((expectedRevision) =>
    authenticatedJson<{ ids: string[]; revision: number }>(projectPath(projectId, "/cases/bulk-delete"), {
      method: "POST",
      body: JSON.stringify({ ids, expectedRevision }),
    }),
  )
}

export async function createProjectDefect(projectId: string, item: Defect) {
  if (!isBackendReady()) return null
  return queueResourceWrite((expectedRevision) =>
    authenticatedJson<WriteResult<Defect>>(projectPath(projectId, "/defects"), {
      method: "POST",
      body: JSON.stringify({ item, expectedRevision }),
    }),
  )
}

export function updateProjectDefect(state: DemoState, item: Defect) {
  return queueBackendSave(state, { defects: [structuredClone(item)] }, { failIfUnavailable: true })
}

export function deleteProjectDefect(state: DemoState, defectId: string) {
  return queueBackendSave(state, { deleted: { defects: [defectId] } }, { failIfUnavailable: true })
}

export async function createProjectRun(projectId: string, item: TestRun) {
  if (!isBackendReady()) return null
  return queueResourceWrite((expectedRevision) =>
    authenticatedJson<WriteResult<TestRun>>(projectPath(projectId, "/runs"), {
      method: "POST",
      body: JSON.stringify({ item, expectedRevision }),
    }),
  )
}

export function updateProjectRun(state: DemoState, item: TestRun) {
  return queueBackendSave(state, { runs: [structuredClone(item)] }, { failIfUnavailable: true })
}

export function deleteProjectRun(state: DemoState, runId: string) {
  return queueBackendSave(state, { deleted: { runs: [runId] } }, { failIfUnavailable: true })
}

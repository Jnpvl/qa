import { authenticatedJson, isBackendReady, queueResourceWrite } from "@/lib/backend-sync"
import type { Defect, TestCase, TestRun } from "@/lib/types"

type WriteResult<T> = { item: T; revision: number }

function projectPath(projectId: string, suffix: string) {
  return `/api/v1/projects/${encodeURIComponent(projectId)}${suffix}`
}

export async function createProjectCase(projectId: string, item: TestCase) {
  if (!isBackendReady()) return null
  return queueResourceWrite((expectedRevision) =>
    authenticatedJson<WriteResult<TestCase>>(projectPath(projectId, "/cases"), {
      method: "POST",
      body: JSON.stringify({ item, expectedRevision }),
    }),
  )
}

export async function updateProjectCase(projectId: string, item: TestCase) {
  if (!isBackendReady()) return null
  return queueResourceWrite((expectedRevision) =>
    authenticatedJson<WriteResult<TestCase>>(
      projectPath(projectId, `/cases/${encodeURIComponent(item.id)}`),
      {
        method: "PATCH",
        body: JSON.stringify({ item, expectedRevision }),
      },
    ),
  )
}

export async function deleteProjectCases(projectId: string, ids: string[]) {
  if (!isBackendReady() || !ids.length) return null
  if (ids.length === 1) {
    return queueResourceWrite((expectedRevision) =>
      authenticatedJson<{ id: string; revision: number }>(
        projectPath(projectId, `/cases/${encodeURIComponent(ids[0]!)}`),
        {
          method: "DELETE",
          body: JSON.stringify({ expectedRevision }),
        },
      ),
    )
  }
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

export async function updateProjectDefect(
  projectId: string,
  item: Defect,
  options?: { reopen?: boolean },
) {
  if (!isBackendReady()) return null
  return queueResourceWrite((expectedRevision) =>
    authenticatedJson<WriteResult<Defect>>(
      projectPath(projectId, `/defects/${encodeURIComponent(item.id)}`),
      {
        method: "PATCH",
        body: JSON.stringify({
          item,
          expectedRevision,
          ...(options?.reopen ? { reopen: true } : {}),
        }),
      },
    ),
  )
}

export async function deleteProjectDefect(projectId: string, defectId: string) {
  if (!isBackendReady()) return null
  return queueResourceWrite((expectedRevision) =>
    authenticatedJson<{ id: string; revision: number }>(
      projectPath(projectId, `/defects/${encodeURIComponent(defectId)}`),
      {
        method: "DELETE",
        body: JSON.stringify({ expectedRevision }),
      },
    ),
  )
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

export async function updateProjectRun(projectId: string, item: TestRun) {
  if (!isBackendReady()) return null
  return queueResourceWrite((expectedRevision) =>
    authenticatedJson<WriteResult<TestRun>>(
      projectPath(projectId, `/runs/${encodeURIComponent(item.id)}`),
      {
        method: "PATCH",
        body: JSON.stringify({ item, expectedRevision }),
      },
    ),
  )
}

export async function patchProjectRunResult(
  projectId: string,
  runId: string,
  caseId: string,
  result: Record<string, unknown>,
) {
  if (!isBackendReady()) return null
  return queueResourceWrite((expectedRevision) =>
    authenticatedJson<{ item: TestRun; result: unknown; revision: number }>(
      projectPath(projectId, `/runs/${encodeURIComponent(runId)}/results/${encodeURIComponent(caseId)}`),
      {
        method: "PATCH",
        body: JSON.stringify({ result, expectedRevision }),
      },
    ),
  )
}

export async function deleteProjectRun(projectId: string, runId: string) {
  if (!isBackendReady()) return null
  return queueResourceWrite((expectedRevision) =>
    authenticatedJson<{ id: string; revision: number }>(
      projectPath(projectId, `/runs/${encodeURIComponent(runId)}`),
      {
        method: "DELETE",
        body: JSON.stringify({ expectedRevision }),
      },
    ),
  )
}

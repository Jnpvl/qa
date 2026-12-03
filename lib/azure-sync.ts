import { authenticatedJson, isBackendReady } from "@/lib/backend-sync"
import type { Requirement } from "@/lib/types"

export type AzureProjectStatus = {
  azureBaseUrl: string | null
  hasPat: boolean
  lastSyncAt: string | null
  lastSyncSummary: {
    imported?: number
    updated?: number
    unchanged?: number
    linkedCases?: number
    linkedDefects?: number
    fetched?: number
    at?: string
  } | null
  patUpdatedAt: string | null
  patScopesHint: string
}

export type AzureRequirementsSyncResult = {
  imported: number
  updated: number
  unchanged: number
  linkedCases: number
  linkedDefects: number
  fetched: number
  at: string
  items: Requirement[]
  revision: number
}

function azurePath(projectId: string, suffix = "") {
  return `/api/v1/projects/${encodeURIComponent(projectId)}/azure${suffix}`
}

export async function fetchAzureProjectStatus(projectId: string) {
  if (!isBackendReady()) {
    throw new Error("El backend no está listo.")
  }
  return authenticatedJson<AzureProjectStatus>(azurePath(projectId))
}

export async function saveAzureProjectPat(projectId: string, pat: string) {
  if (!isBackendReady()) {
    throw new Error("El backend no está listo.")
  }
  return authenticatedJson<AzureProjectStatus>(azurePath(projectId, "/pat"), {
    method: "PUT",
    body: JSON.stringify({ pat }),
  })
}

export async function clearAzureProjectPat(projectId: string) {
  if (!isBackendReady()) {
    throw new Error("El backend no está listo.")
  }
  return authenticatedJson<AzureProjectStatus>(azurePath(projectId, "/pat"), {
    method: "PUT",
    body: JSON.stringify({ clearPat: true }),
  })
}

export async function syncAzureRequirements(projectId: string) {
  if (!isBackendReady()) {
    throw new Error("El backend no está listo.")
  }
  return authenticatedJson<AzureRequirementsSyncResult>(azurePath(projectId, "/sync/requirements"), {
    method: "POST",
    body: JSON.stringify({}),
  })
}

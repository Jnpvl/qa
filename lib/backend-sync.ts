import type { DemoState } from "@/lib/types"
import { apiBase } from "@/lib/api-url"

type TokenProvider = () => Promise<string>
type WorkspaceResponse = { state: unknown | null; revision: number }

export class AuthSessionError extends Error {
  readonly status = 401
  constructor(message = "La sesión expiró. Inicia sesión de nuevo.") {
    super(message)
    this.name = "AuthSessionError"
  }
}

export function isAuthSessionError(error: unknown): error is AuthSessionError {
  return error instanceof AuthSessionError
}

let tokenProvider: TokenProvider | null = null
let revision = 0
let ready = false
let pending = Promise.resolve()

export function setBackendTokenProvider(provider: TokenProvider | null) {
  tokenProvider = provider
}

function notifyUnauthorized() {
  if (typeof window === "undefined") return
  window.dispatchEvent(new CustomEvent("qa-backend-sync", { detail: { status: "unauthorized" } }))
}

/** Authenticated fetch for any `/api/v1/...` path. On 401, emits session-lost and throws AuthSessionError. */
export async function authenticatedRequest(path: string, init?: RequestInit) {
  if (!tokenProvider) throw new Error("No hay una sesión para guardar en el backend.")
  const token = await tokenProvider()
  let response: Response
  try {
    response = await fetch(`${apiBase}${path}`, {
      ...init,
      cache: "no-store",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
        ...init?.headers,
      },
    })
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") throw error
    throw new Error("No se pudo contactar el servidor. El cambio no se guardó.")
  }
  if (response.status === 401) {
    ready = false
    notifyUnauthorized()
    throw new AuthSessionError()
  }
  return response
}

/** Authenticated JSON helper. Parses Nest-style `{ message }` errors; 401 is handled by authenticatedRequest. */
export async function authenticatedJson<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await authenticatedRequest(path, init)
  const body = await response.json().catch(() => ({})) as { message?: string | string[] }
  if (!response.ok) {
    const message = Array.isArray(body.message) ? body.message[0] : body.message || "No se pudo completar la solicitud."
    throw new Error(message)
  }
  return body as T
}

function workspacePath(mode: "shell" | "full" = "shell") {
  return `/api/v1/workspace?mode=${mode}`
}

export async function bootstrapBackend(localState: DemoState) {
  const result = await authenticatedRequest(workspacePath("shell"))
  if (!result.ok) throw new Error(`No se pudo leer el backend (${result.status}).`)
  const remote = await result.json() as WorkspaceResponse

  if (remote.state) {
    revision = remote.revision
    ready = true
    return remote.state
  }

  const imported = await authenticatedRequest("/api/v1/workspace/import", {
    method: "POST",
    body: JSON.stringify({ state: { ...localState, shell: false, counts: undefined, deleted: undefined } }),
  })
  if (imported.status === 409) {
    const retry = await authenticatedRequest(workspacePath("shell"))
    if (!retry.ok) throw new Error(`No se pudo leer el backend (${retry.status}).`)
    const current = await retry.json() as WorkspaceResponse
    if (!current.state) throw new Error("El espacio se modificó durante la importación. Intenta de nuevo.")
    revision = current.revision
    ready = true
    return current.state
  }
  if (!imported.ok) throw new Error(`No se pudo importar el espacio (${imported.status}).`)
  const saved = await imported.json() as { revision: number }
  revision = saved.revision
  ready = true
  return null
}

/** Soft GET of workspace shell after soft navigations. No-ops until bootstrap marked ready. */
export async function reloadWorkspaceFromBackend() {
  if (!ready || !tokenProvider) return null
  const result = await authenticatedRequest(workspacePath("shell"))
  if (!result.ok) throw new Error(`No se pudo leer el backend (${result.status}).`)
  const remote = await result.json() as WorkspaceResponse
  if (!remote.state) return null
  revision = remote.revision
  return remote.state
}

export type WorkspaceHeavyWrite = {
  /** Full records. Shell merge replaces each id; it does not patch fields. */
  cases?: DemoState["cases"]
  runs?: DemoState["runs"]
  defects?: DemoState["defects"]
  deleted?: Partial<NonNullable<DemoState["deleted"]>>
}

type BackendSaveOptions = {
  /** Caller shows the error; skip the global sync toast. */
  silent?: boolean
  /** Reject instead of no-op when there is no session. */
  failIfUnavailable?: boolean
}

function unionIds(current: string[] | undefined, extra: string[] | undefined) {
  if (!extra?.length) return current ?? []
  return [...new Set([...(current ?? []), ...extra])]
}

function replaceById<T extends { id: string }>(items: T[], updates: T[]) {
  const byId = new Map(items.map((item) => [item.id, item]))
  for (const item of updates) byId.set(item.id, structuredClone(item))
  return [...byId.values()]
}

function savePayload(state: DemoState, heavy?: WorkspaceHeavyWrite) {
  const shell = state.shell !== false
  const payload: DemoState = {
    ...structuredClone(state),
    shell,
    deleted: {
      cases: unionIds(state.deleted?.cases, heavy?.deleted?.cases),
      runs: unionIds(state.deleted?.runs, heavy?.deleted?.runs),
      defects: unionIds(state.deleted?.defects, heavy?.deleted?.defects),
    },
  }
  if (!shell) {
    delete payload.shell
    delete payload.counts
    delete payload.deleted
    if (heavy?.cases?.length) payload.cases = replaceById(payload.cases, heavy.cases)
    if (heavy?.runs?.length) payload.runs = replaceById(payload.runs, heavy.runs)
    if (heavy?.defects?.length) payload.defects = replaceById(payload.defects, heavy.defects)
    const dropCases = new Set(heavy?.deleted?.cases ?? [])
    const dropRuns = new Set(heavy?.deleted?.runs ?? [])
    const dropDefects = new Set(heavy?.deleted?.defects ?? [])
    if (dropCases.size) payload.cases = payload.cases.filter((item) => !dropCases.has(item.id))
    if (dropRuns.size) payload.runs = payload.runs.filter((item) => !dropRuns.has(item.id))
    if (dropDefects.size) payload.defects = payload.defects.filter((item) => !dropDefects.has(item.id))
    return payload
  }
  // Empty heavy arrays leave stored rows in place. Provided rows replace those ids entirely.
  payload.cases = heavy?.cases?.length ? structuredClone(heavy.cases) : []
  payload.runs = heavy?.runs?.length ? structuredClone(heavy.runs) : []
  payload.defects = heavy?.defects?.length ? structuredClone(heavy.defects) : []
  return payload
}

function assertCompleteHeavy(heavy?: WorkspaceHeavyWrite) {
  if (heavy?.cases?.some((item) => !item.id || !item.projectId || typeof item.title !== "string" || !Array.isArray(item.steps))) {
    throw new Error("No se guardó el caso porque el cliente no tiene el caso completo.")
  }
  if (heavy?.runs?.some((run) => !run.id || !Array.isArray(run.results))) {
    throw new Error("No se guardó la corrida porque el cliente no tiene sus resultados.")
  }
  if (heavy?.defects?.some((item) => !item.id || !item.projectId || typeof item.title !== "string")) {
    throw new Error("No se guardó el defecto porque el cliente no tiene el defecto completo.")
  }
}

export function currentBackendRevision() {
  return revision
}

export function noteBackendRevision(next: number) {
  if (Number.isInteger(next) && next >= 0) revision = next
}

export function isBackendReady() {
  return ready && Boolean(tokenProvider)
}

/** Serialize resource writes with workspace saves so revisions stay ordered. */
export function queueResourceWrite<T extends { revision: number }>(
  run: (expectedRevision: number) => Promise<T>,
): Promise<T> {
  if (!ready || !tokenProvider) {
    return Promise.reject(new Error("No hay una sesión para guardar en el backend."))
  }
  const work = pending.then(async () => {
    const saved = await run(revision)
    revision = saved.revision
    window.dispatchEvent(new CustomEvent("qa-backend-sync", { detail: { status: "saved", clearDeleted: true } }))
    return saved
  })
  pending = work.then(() => undefined).catch((error: unknown) => {
    if (isAuthSessionError(error)) return
    const message = error instanceof Error ? error.message : "No se pudo sincronizar con el backend."
    window.dispatchEvent(new CustomEvent("qa-backend-sync", { detail: { status: "error", message } }))
  })
  return work
}

export function queueBackendSave(state: DemoState, heavy?: WorkspaceHeavyWrite, options?: BackendSaveOptions): Promise<void> {
  if (!ready || !tokenProvider) {
    if (options?.failIfUnavailable) {
      return Promise.reject(new Error("No hay una sesión para guardar en el backend."))
    }
    return Promise.resolve()
  }
  const snapshot = savePayload(state, heavy)
  const save = pending.then(async () => {
    assertCompleteHeavy(heavy)
    const result = await authenticatedRequest("/api/v1/workspace", {
      method: "PUT",
      body: JSON.stringify({ state: snapshot, expectedRevision: revision }),
    })
    if (result.status === 409) {
      ready = false
      throw new Error("El espacio cambió en otro navegador. Recarga la página para obtener la versión actual.")
    }
    if (!result.ok) throw new Error(`No se pudo guardar en el backend (${result.status}).`)
    const saved = await result.json() as { revision: number; state?: { members?: DemoState["members"] } }
    revision = saved.revision
    window.dispatchEvent(new CustomEvent("qa-backend-sync", { detail: { status: "saved", members: saved.state?.members, clearDeleted: true } }))
  })
  pending = save.catch((error: unknown) => {
    if (isAuthSessionError(error)) {
      // Session-lost already notified by authenticatedRequest.
      return
    }
    if (options?.silent) return
    const message = error instanceof Error ? error.message : "No se pudo sincronizar con el backend."
    window.dispatchEvent(new CustomEvent("qa-backend-sync", { detail: { status: "error", message } }))
  })
  return save
}

export function markBackendUnavailable() {
  ready = false
  revision = 0
}

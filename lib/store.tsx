"use client"

import {
  createContext,
  useContext,
  useMemo,
  useState,
  useSyncExternalStore,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from "react"
import { emptyWorkspace, migrate } from "@/lib/migrate"
import {
  createProjectCase,
  createProjectDefect,
  createProjectRun,
  deleteProjectCases,
  deleteProjectDefect,
  deleteProjectRun,
  updateProjectCase,
  updateProjectDefect,
  updateProjectRun,
} from "@/lib/project-writes"
import { readState, writeState } from "@/lib/storage"
import { descendantIds, effectiveSuitePrefix, wouldCycle } from "@/lib/suites"
import { caseCode, createId, isProjectKey, normalize } from "@/lib/text"
import type {
  Attachment,
  AutomationReport,
  BulkPatch,
  CaseDraft,
  Defect,
  DefectStatus,
  DemoState,
  Member,
  Plan,
  Project,
  ResultStatus,
  RunResult,
  Severity,
  Sprint,
  SprintStatus,
  StepResult,
  Suite,
  TestCase,
  TestRun,
} from "@/lib/types"

type Listener = () => void

let snapshot: DemoState | null = null
let loadScheduled = false
const listeners = new Set<Listener>()

function emit() {
  listeners.forEach((listener) => listener())
}

function subscribe(listener: Listener) {
  listeners.add(listener)
  if (!loadScheduled && typeof window !== "undefined") {
    loadScheduled = true
    queueMicrotask(() => {
      if (!snapshot) {
        snapshot = readState()
        emit()
      }
    })
  }
  return () => listeners.delete(listener)
}

function getSnapshot() {
  return snapshot
}

function getServerSnapshot() {
  return null
}

function update(recipe: (draft: DemoState) => void) {
  if (!snapshot) throw new Error("El espacio de trabajo todavía está cargando.")
  const next = structuredClone(snapshot)
  recipe(next)
  const saved = writeState(next)
  snapshot = next
  emit()
  return saved
}

/** Local mutation that does not itself queue a shell save. Callers persist heavies. */
function updateLocal(recipe: (draft: DemoState) => void) {
  if (!snapshot) throw new Error("El espacio de trabajo todavía está cargando.")
  const next = structuredClone(snapshot)
  recipe(next)
  snapshot = next
  emit()
  return next
}

function commitState(next: DemoState) {
  writeState(next)
  snapshot = next
  emit()
}

function current() {
  if (!snapshot) throw new Error("El espacio de trabajo todavía está cargando.")
  return snapshot
}

function isSavedCase(value: unknown): value is { item: TestCase } {
  return Boolean(value && typeof value === "object" && "item" in value && (value as { item?: unknown }).item)
}

function persistCaseWrite(projectId: string, caseId: string, mode: "create" | "update") {
  const state = snapshot
  const item = state?.cases.find((row) => row.id === caseId)
  if (!state || !item) return Promise.resolve(null)
  const write = mode === "create" ? createProjectCase(projectId, item) : updateProjectCase(state, item)
  return Promise.resolve(write).then((result) => {
    if (isSavedCase(result)) upsertWorkspaceEntities({ cases: [result.item] })
    return result
  })
}

function persistRunWrite(projectId: string, runId: string, mode: "create" | "update") {
  const state = snapshot
  const item = state?.runs.find((row) => row.id === runId)
  if (!state || !item) return
  const write = mode === "create" ? createProjectRun(projectId, item) : updateProjectRun(state, item)
  if (write) void Promise.resolve(write).catch(() => undefined)
}

function persistDefectWrite(projectId: string, defectId: string, mode: "create" | "update") {
  const state = snapshot
  const item = state?.defects.find((row) => row.id === defectId)
  if (!state || !item) return
  const write = mode === "create" ? createProjectDefect(projectId, item) : updateProjectDefect(state, item)
  if (write) void Promise.resolve(write).catch(() => undefined)
}

export function replaceWorkspaceFromBackend(raw: unknown) {
  const next = migrate(raw)
  if (!next) throw new Error("El espacio recibido del backend no se pudo leer.")
  if (!next.deleted) next.deleted = { cases: [], runs: [], defects: [] }
  snapshot = next
  emit()
}

/** Soft shell apply: refresh light fields/counts without clearing hydrated heavies. */
export function applyWorkspaceShell(raw: unknown) {
  const incoming = migrate(raw)
  if (!incoming) throw new Error("El espacio recibido del backend no se pudo leer.")
  if (!snapshot) {
    replaceWorkspaceFromBackend(incoming)
    return
  }
  snapshot = {
    ...snapshot,
    version: 3,
    projects: incoming.projects,
    sprints: incoming.sprints,
    suites: incoming.suites,
    plans: incoming.plans,
    requirements: incoming.requirements,
    members: incoming.members,
    autoAdvance: incoming.autoAdvance,
    initialized: incoming.initialized,
    shell: true,
    counts: incoming.counts ?? snapshot.counts,
    deleted: snapshot.deleted ?? { cases: [], runs: [], defects: [] },
    cases: snapshot.cases,
    runs: snapshot.runs,
    defects: snapshot.defects,
  }
  emit()
}

export function clearWorkspaceDeleted() {
  if (!snapshot) return
  if (!snapshot.deleted?.cases.length && !snapshot.deleted?.runs.length && !snapshot.deleted?.defects.length) return
  snapshot = {
    ...snapshot,
    deleted: { cases: [], runs: [], defects: [] },
  }
  emit()
}

export function replaceWorkspaceMembers(members: DemoState["members"]) {
  if (!snapshot) return
  snapshot = { ...snapshot, members: structuredClone(members) }
  emit()
}

/** Merge API page rows into the local store without queuing a backend save. */
function isFresherEntity(
  incoming: { updatedAt?: string; createdAt?: string },
  existing: { updatedAt?: string; createdAt?: string } | undefined,
) {
  if (!existing) return true
  const nextTs = Date.parse(incoming.updatedAt || incoming.createdAt || "")
  const prevTs = Date.parse(existing.updatedAt || existing.createdAt || "")
  if (Number.isFinite(nextTs) && Number.isFinite(prevTs)) return nextTs >= prevTs
  return true
}

export function upsertWorkspaceEntities(input: {
  cases?: TestCase[]
  runs?: TestRun[]
  defects?: Defect[]
  requirements?: import("@/lib/types").Requirement[]
}) {
  if (!snapshot) return
  const next = structuredClone(snapshot)
  if (input.cases?.length) {
    const byId = new Map(next.cases.map((item) => [item.id, item]))
    for (const item of input.cases) {
      // Drop stale hydrate GETs that finish after a newer local/API save.
      if (!isFresherEntity(item, byId.get(item.id))) continue
      byId.set(item.id, item)
    }
    next.cases = [...byId.values()]
  }
  if (input.runs?.length) {
    const byId = new Map(next.runs.map((item) => [item.id, item]))
    for (const item of input.runs) {
      if (!isFresherEntity(item, byId.get(item.id))) continue
      byId.set(item.id, item)
    }
    next.runs = [...byId.values()]
  }
  if (input.defects?.length) {
    const byId = new Map(next.defects.map((item) => [item.id, item]))
    for (const item of input.defects) {
      if (!isFresherEntity(item, byId.get(item.id))) continue
      byId.set(item.id, item)
    }
    next.defects = [...byId.values()]
  }
  if (input.requirements?.length) {
    const byId = new Map(next.requirements.map((item) => [item.id, item]))
    for (const item of input.requirements) byId.set(item.id, item)
    next.requirements = [...byId.values()]
  }
  snapshot = next
  emit()
}

function cleanProjectEnvironments(value?: Project["environments"]): Project["environments"] {
  return {
    local: value?.local?.trim() ?? "",
    stage: value?.stage?.trim() ?? "",
    production: value?.production?.trim() ?? "",
  }
}

function ensureDeleted(draft: DemoState): NonNullable<DemoState["deleted"]> {
  if (!draft.deleted) draft.deleted = { cases: [], runs: [], defects: [] }
  return draft.deleted
}

function markDeleted(draft: DemoState, kind: keyof NonNullable<DemoState["deleted"]>, ids: string[]) {
  const deleted = ensureDeleted(draft)
  const set = new Set(deleted[kind])
  for (const id of ids) {
    if (id) set.add(id)
  }
  deleted[kind] = [...set]
}

function nextCaseNumber(state: DemoState, projectId: string) {
  const numbers = state.cases
    .filter((item) => item.projectId === projectId)
    .map((item) => item.number)
  const localMax = numbers.length ? Math.max(...numbers) : 0
  const countedMax = state.counts?.byProject?.[projectId]?.maxCaseNumber ?? 0
  return Math.max(localMax, countedMax) + 1
}

function nextDefectNumber(state: DemoState, projectId: string) {
  const numbers = state.defects
    .filter((item) => item.projectId === projectId)
    .map((item) => item.number)
  const localMax = numbers.length ? Math.max(...numbers) : 0
  const countedMax = state.counts?.byProject?.[projectId]?.maxDefectNumber ?? 0
  return Math.max(localMax, countedMax) + 1
}

function projectCounts(draft: DemoState, projectId: string) {
  if (!draft.counts) draft.counts = { byProject: {}, bySuite: {} }
  const current = draft.counts.byProject[projectId] ?? {
    cases: 0,
    runs: 0,
    openRuns: 0,
    defects: 0,
    suites: 0,
    plans: 0,
    requirements: 0,
    maxCaseNumber: 0,
    maxDefectNumber: 0,
  }
  if (current.maxDefectNumber === undefined) current.maxDefectNumber = 0
  draft.counts.byProject[projectId] = current
  return current
}

function snapshotCase(item: TestCase): NonNullable<RunResult["caseSnapshot"]> {
  return {
    number: item.number,
    idPrefix: item.idPrefix,
    customId: item.customId,
    title: item.title,
    preconditions: item.preconditions,
    steps: structuredClone(item.steps),
    priority: item.priority,
    severity: item.severity,
    kind: item.kind,
    executionType: item.executionType,
    requirementIds: [...(item.requirementIds ?? [])],
  }
}

function buildCaseRecord(projectId: string, draft: CaseDraft, number: number, idPrefix: string): TestCase {
  const now = new Date().toISOString()
  return {
    id: createId("cse"),
    projectId,
    number,
    idPrefix,
    customId: draft.customId?.trim() || undefined,
    suiteId: draft.suiteId,
    title: draft.title.trim(),
    preconditions: draft.preconditions.trim(),
    steps: cleanSteps(draft.steps),
    priority: draft.priority,
    severity: draft.severity,
    kind: draft.kind,
    executionType: draft.executionType,
    tags: uniqueTags(draft.tags),
    status: draft.status,
    sprintIds: [...new Set(draft.sprintIds)],
    requirementIds: [...new Set(draft.requirementIds)],
    automationStatus: draft.automationStatus,
    automationRef: draft.automationRef.trim(),
    attachments: [],
    changes: [{ id: createId("chg"), at: now, summary: "Caso creado." }],
    updatedAt: now,
  }
}

function blankResult(caseId: string): RunResult {
  return {
    caseId,
    status: "pendiente",
    comment: "",
    assigneeId: null,
    stepResults: [],
    attachment: null,
    minutes: null,
    caseSnapshot: undefined,
  }
}

function changeSummary(before: TestCase, draft: CaseDraft, steps: TestCase["steps"]) {
  const bits: string[] = []
  if (before.title !== draft.title.trim()) bits.push("el título")
  if (before.preconditions !== draft.preconditions.trim()) bits.push("las precondiciones")
  if (JSON.stringify(before.steps) !== JSON.stringify(steps)) bits.push("los pasos")
  if (before.priority !== draft.priority) bits.push("la prioridad")
  if (before.severity !== draft.severity) bits.push("la severidad")
  if (before.kind !== draft.kind) bits.push("el tipo")
  if (before.status !== draft.status) bits.push("el estado")
  if (before.executionType !== draft.executionType) bits.push("el tipo de ejecución")
  if (before.suiteId !== draft.suiteId) bits.push("la suite")
  if (JSON.stringify(before.tags) !== JSON.stringify(uniqueTags(draft.tags))) bits.push("las etiquetas")
  if (JSON.stringify([...before.sprintIds].sort()) !== JSON.stringify([...new Set(draft.sprintIds)].sort())) {
    bits.push("los sprints")
  }
  if (!bits.length) return null
  return `Cambió ${bits.join(", ")}.`
}

function assertKey(state: DemoState, key: string, ignoreId?: string) {
  if (!isProjectKey(key)) {
    throw new Error("La clave usa de 2 a 8 letras o números y empieza con letra.")
  }
  if (state.projects.some((project) => project.id !== ignoreId && project.key === key)) {
    throw new Error("Ya hay un proyecto con esa clave.")
  }
}

const actions = {
  flushPendingSave() {
    return writeState(current())
  },
  startEmpty() {
    const next = emptyWorkspace()
    next.initialized = true
    commitState(next)
  },
  createProject(input: { name: string; key: string; description: string; environments?: Project["environments"] }) {
    const state = current()
    const name = input.name.trim()
    const key = input.key.trim().toUpperCase()
    if (!name) throw new Error("Escribe el nombre del proyecto.")
    assertKey(state, key)
    const project: Project = {
      id: createId("prj"),
      name,
      key,
      description: input.description.trim(),
      environments: cleanProjectEnvironments(input.environments),
      createdAt: new Date().toISOString(),
    }
    update((draft) => {
      draft.projects.push(project)
    })
    return project
  },
  updateProject(
    id: string,
    patch: { name: string; key: string; description: string; environments?: Project["environments"] },
  ) {
    const state = current()
    const name = patch.name.trim()
    const key = patch.key.trim().toUpperCase()
    if (!name) throw new Error("Escribe el nombre del proyecto.")
    assertKey(state, key, id)
    update((draft) => {
      const project = draft.projects.find((item) => item.id === id)
      if (!project) return
      project.name = name
      project.key = key
      project.description = patch.description.trim()
      project.environments = cleanProjectEnvironments(patch.environments)
    })
  },
  updateProjectEnvironments(id: string, environments: Project["environments"]) {
    update((draft) => {
      const project = draft.projects.find((item) => item.id === id)
      if (!project) return
      project.environments = cleanProjectEnvironments(environments)
    })
  },
  updateProjectAzureBaseUrl(id: string, azureBaseUrl: string) {
    update((draft) => {
      const project = draft.projects.find((item) => item.id === id)
      if (!project) return
      const value = azureBaseUrl.trim().replace(/\/+$/, "")
      project.azureBaseUrl = value || undefined
    })
  },
  deleteProject(id: string) {
    update((draft) => {
      dropProject(draft, id)
    })
  },
  createSprint(input: {
    projectId: string
    name: string
    goal: string
    startDate: string
    endDate: string
    status: SprintStatus
  }) {
    const name = input.name.trim()
    if (!name) throw new Error("Escribe el nombre del sprint.")
    if (input.startDate && input.endDate && input.endDate < input.startDate) {
      throw new Error("La fecha de fin no puede ser anterior al inicio.")
    }
    const sprint: Sprint = {
      id: createId("spr"),
      projectId: input.projectId,
      name,
      goal: input.goal.trim(),
      startDate: input.startDate,
      endDate: input.endDate,
      status: input.status,
    }
    update((draft) => {
      draft.sprints.push(sprint)
    })
    return sprint
  },
  updateSprint(
    id: string,
    patch: {
      name: string
      goal: string
      startDate: string
      endDate: string
      status: SprintStatus
    },
  ) {
    const name = patch.name.trim()
    if (!name) throw new Error("Escribe el nombre del sprint.")
    if (patch.startDate && patch.endDate && patch.endDate < patch.startDate) {
      throw new Error("La fecha de fin no puede ser anterior al inicio.")
    }
    update((draft) => {
      const sprint = draft.sprints.find((item) => item.id === id)
      if (!sprint) return
      sprint.name = name
      sprint.goal = patch.goal.trim()
      sprint.startDate = patch.startDate
      sprint.endDate = patch.endDate
      sprint.status = patch.status
    })
  },
  deleteSprint(id: string) {
    update((draft) => {
      draft.sprints = draft.sprints.filter((item) => item.id !== id)
      for (const item of draft.cases) {
        item.sprintIds = item.sprintIds.filter((sprintId) => sprintId !== id)
      }
      for (const run of draft.runs) {
        if (run.sprintId === id) run.sprintId = null
      }
      for (const plan of draft.plans) {
        if (plan.sprintId === id) plan.sprintId = null
      }
    })
  },
  createRequirement(input: { projectId: string; key: string; title: string; description?: string; externalUrl?: string; status?: import("@/lib/types").Requirement["status"] }) {
    const title = input.title.trim()
    if (!title) throw new Error("Escribe el nombre del requisito.")
    const requirement = { id: createId("req"), projectId: input.projectId, key: input.key.trim(), title, description: input.description?.trim() ?? "", externalUrl: input.externalUrl?.trim() ?? "", status: input.status ?? "activo", createdAt: new Date().toISOString() } satisfies import("@/lib/types").Requirement
    update((draft) => { draft.requirements.push(requirement) })
    return requirement
  },
  updateRequirement(id: string, patch: Partial<Pick<import("@/lib/types").Requirement, "key" | "title" | "description" | "externalUrl" | "status">>) {
    update((draft) => { const item = draft.requirements.find((entry) => entry.id === id); if (!item) return; if (patch.title !== undefined) item.title = patch.title.trim(); if (patch.key !== undefined) item.key = patch.key.trim(); if (patch.description !== undefined) item.description = patch.description.trim(); if (patch.externalUrl !== undefined) item.externalUrl = patch.externalUrl.trim(); if (patch.status) item.status = patch.status })
  },
  deleteRequirement(id: string) {
    update((draft) => { draft.requirements = draft.requirements.filter((item) => item.id !== id); for (const item of draft.cases) item.requirementIds = (item.requirementIds ?? []).filter((reqId) => reqId !== id) })
  },
  createSuite(input: {
    projectId: string
    parentId: string | null
    name: string
    description: string
    idPrefix?: string
  }) {
    const name = input.name.trim()
    if (!name) throw new Error("Escribe el nombre de la suite.")
    const suite: Suite = {
      id: createId("sui"),
      projectId: input.projectId,
      parentId: input.parentId,
      name,
      description: input.description.trim(),
      order: 0,
      idPrefix: input.idPrefix?.trim().toUpperCase() || undefined,
    }
    update((draft) => {
      const siblings = draft.suites.filter(
        (item) =>
          item.projectId === input.projectId && item.parentId === input.parentId,
      )
      suite.order = siblings.reduce((max, item) => Math.max(max, item.order + 1), 0)
      draft.suites.push(suite)
    })
    return suite
  },
  updateSuite(id: string, patch: { name: string; description: string; idPrefix?: string }) {
    const name = patch.name.trim()
    if (!name) throw new Error("Escribe el nombre de la suite.")
    update((draft) => {
      const suite = draft.suites.find((item) => item.id === id)
      if (!suite) return
      suite.name = name
      suite.description = patch.description.trim()
      suite.idPrefix = patch.idPrefix?.trim().toUpperCase() || undefined
      const affected = new Set(descendantIds(draft.suites, id))
      for (const item of draft.cases) {
        if (affected.has(item.suiteId)) item.idPrefix = effectiveSuitePrefix(draft.suites, item.suiteId)
      }
    })
  },
  async repairImportedSuitePaths(projectId: string) {
    const candidates = current().suites.filter(
      (suite) => suite.projectId === projectId && suite.parentId === null && suite.name.includes(" > "),
    )
    if (candidates.length === 0) return { suites: 0, cases: 0 }
    let movedCases = 0
    const save = update((draft) => {
      const candidateIds = new Set(candidates.map((suite) => suite.id))
      for (const candidateId of candidateIds) {
        const legacy = draft.suites.find((suite) => suite.id === candidateId)
        if (!legacy) continue
        const segments = legacy.name.split(/\s*>\s*/).map((part) => part.trim()).filter(Boolean)
        if (segments.length < 2) continue
        let parentId: string | null = null
        for (const segment of segments.slice(0, -1)) {
          let parent = draft.suites.find(
            (suite) => suite.id !== legacy.id && suite.projectId === projectId && suite.parentId === parentId && normalize(suite.name) === normalize(segment),
          )
          if (!parent) {
            const siblings = draft.suites.filter((suite) => suite.projectId === projectId && suite.parentId === parentId)
            parent = {
              id: createId("sui"),
              projectId,
              parentId,
              name: segment,
              description: "",
              order: siblings.reduce((max, suite) => Math.max(max, suite.order + 1), 0),
            }
            draft.suites.push(parent)
          }
          parentId = parent.id
        }
        const leafName = segments[segments.length - 1]
        const target = draft.suites.find(
          (suite) => suite.id !== legacy.id && suite.projectId === projectId && suite.parentId === parentId && normalize(suite.name) === normalize(leafName),
        )
        if (target) {
          for (const child of draft.suites) {
            if (child.parentId === legacy.id) child.parentId = target.id
          }
          for (const item of draft.cases) {
            if (item.suiteId !== legacy.id) continue
            item.suiteId = target.id
            item.idPrefix = effectiveSuitePrefix(draft.suites, target.id)
            item.updatedAt = new Date().toISOString()
            item.changes.push({ id: createId("chg"), at: item.updatedAt, summary: `Suite reorganizada a ${[...segments].join(" / ")}.` })
            movedCases += 1
          }
          draft.suites = draft.suites.filter((suite) => suite.id !== legacy.id)
        } else {
          legacy.name = leafName
          legacy.parentId = parentId
          const siblings = draft.suites.filter((suite) => suite.projectId === projectId && suite.parentId === parentId && suite.id !== legacy.id)
          legacy.order = siblings.reduce((max, suite) => Math.max(max, suite.order + 1), 0)
          for (const item of draft.cases) {
            if (item.suiteId !== legacy.id) continue
            item.idPrefix = effectiveSuitePrefix(draft.suites, legacy.id)
            movedCases += 1
          }
        }
      }
    })
    await save
    return { suites: candidates.length, cases: movedCases }
  },
  deleteSuite(id: string) {
    const state = current()
    if (state.suites.some((item) => item.parentId === id)) {
      throw new Error("Esta suite tiene subsecciones. Muévelas o elimínalas primero.")
    }
    const counted = state.counts?.bySuite?.[id] ?? 0
    if (counted > 0 || state.cases.some((item) => item.suiteId === id)) {
      throw new Error("Pasa los casos a otra suite antes de eliminarla.")
    }
    update((draft) => {
      draft.suites = draft.suites.filter((item) => item.id !== id)
    })
  },
  moveSuite(id: string, parentId: string | null) {
    const state = current()
    const suite = state.suites.find((item) => item.id === id)
    if (!suite) return
    if (parentId) {
      const parent = state.suites.find((item) => item.id === parentId)
      if (!parent || parent.projectId !== suite.projectId) {
        throw new Error("Esa suite no pertenece al proyecto.")
      }
    }
    if (wouldCycle(state.suites, id, parentId)) {
      throw new Error("No puedes mover una suite dentro de sí misma.")
    }
    update((draft) => {
      const target = draft.suites.find((item) => item.id === id)
      if (!target) return
      target.parentId = parentId
      const siblings = draft.suites.filter(
        (item) =>
          item.projectId === target.projectId &&
          item.parentId === parentId &&
          item.id !== id,
      )
      target.order = siblings.reduce((max, item) => Math.max(max, item.order + 1), 0)
      const affected = new Set(descendantIds(draft.suites, id))
      for (const item of draft.cases) {
        if (affected.has(item.suiteId)) item.idPrefix = effectiveSuitePrefix(draft.suites, item.suiteId)
      }
    })
  },
  reorderSuite(id: string, direction: -1 | 1) {
    update((draft) => {
      const suite = draft.suites.find((item) => item.id === id)
      if (!suite) return
      const siblings = draft.suites
        .filter(
          (item) =>
            item.projectId === suite.projectId && item.parentId === suite.parentId,
        )
        .sort((a, b) => a.order - b.order || a.name.localeCompare(b.name, "es"))
      const index = siblings.findIndex((item) => item.id === id)
      const next = index + direction
      if (index < 0 || next < 0 || next >= siblings.length) return
      const reordered = siblings.slice()
      const [item] = reordered.splice(index, 1)
      reordered.splice(next, 0, item)
      reordered.forEach((entry, order) => {
        const target = draft.suites.find((candidate) => candidate.id === entry.id)
        if (target) target.order = order
      })
    })
  },
  async importCases(projectId: string, rows: { suitePath: string[]; draft: CaseDraft }[]) {
    const state = current()
    const project = state.projects.find((item) => item.id === projectId)
    if (!project) throw new Error("No encontramos el proyecto.")
    const stagedSuites = structuredClone(state.suites)
    const createdCases: TestCase[] = []
    const usedCodes = new Set(
      state.cases
        .filter((item) => item.projectId === projectId)
        .map((item) => caseCode(project.key, item.number, item.idPrefix, item.customId).toUpperCase()),
    )
    const titleKeys = new Set(
      state.cases
        .filter((item) => item.projectId === projectId)
        .map((item) => `${item.suiteId}\u0000${normalize(item.title)}`),
    )
    let nextNumber = nextCaseNumber(state, projectId)
    let skipped = 0

    const findOrCreateSuite = (name: string, parentId: string | null) => {
      let suite = stagedSuites.find(
        (item) => item.projectId === projectId && item.parentId === parentId && normalize(item.name) === normalize(name),
      )
      if (!suite) {
        const siblings = stagedSuites.filter((item) => item.projectId === projectId && item.parentId === parentId)
        suite = {
          id: createId("sui"),
          projectId,
          parentId,
          name,
          description: "",
          order: siblings.reduce((max, item) => Math.max(max, item.order + 1), 0),
        }
        stagedSuites.push(suite)
      }
      return suite
    }

    for (const row of rows) {
      const title = row.draft.title.trim()
      if (!title) continue
      const path = row.suitePath.map((part) => part.trim()).filter(Boolean)
      let suiteId: string
      if (path.length) {
        let parentId: string | null = null
        for (const segment of path) parentId = findOrCreateSuite(segment, parentId).id
        suiteId = parentId!
      } else {
        const defaultRoot = stagedSuites.find((item) => item.projectId === projectId && item.parentId === null)
        suiteId = (defaultRoot ?? findOrCreateSuite("General", null)).id
      }
      const titleKey = `${suiteId}\u0000${normalize(title)}`
      if (titleKeys.has(titleKey)) {
        skipped += 1
        continue
      }
      const draft = { ...row.draft, suiteId, title }
      const prefix = effectiveSuitePrefix(stagedSuites, suiteId)
      const code = caseCode(project.key, nextNumber, prefix, draft.customId).toUpperCase()
      if (usedCodes.has(code)) throw new Error(`El ID ${draft.customId?.trim() || code} ya existe en este proyecto.`)
      usedCodes.add(code)
      titleKeys.add(titleKey)
      createdCases.push(buildCaseRecord(projectId, draft, nextNumber, prefix))
      nextNumber += 1
    }

    const save = update((next) => {
      next.suites = stagedSuites
    })
    updateLocal((next) => {
      next.cases.push(...createdCases)
      const counts = projectCounts(next, projectId)
      counts.cases += createdCases.length
      for (const item of createdCases) {
        counts.maxCaseNumber = Math.max(counts.maxCaseNumber, item.number)
        if (next.counts) {
          next.counts.bySuite[item.suiteId] = (next.counts.bySuite[item.suiteId] ?? 0) + 1
        }
      }
    })
    for (const item of createdCases) persistCaseWrite(projectId, item.id, "create")
    await save
    return {
      imported: createdCases.length,
      skipped,
      suitesCreated: stagedSuites.length - state.suites.length,
    }
  },
  async createCase(projectId: string, draft: CaseDraft) {
    const state = current()
    const title = draft.title.trim()
    if (!title) throw new Error("Escribe el título del caso.")
    const suite = state.suites.find((item) => item.id === draft.suiteId)
    if (!suite || suite.projectId !== projectId) {
      throw new Error("Elige una suite para el caso.")
    }
    const projectKey = state.projects.find((item) => item.id === projectId)?.key ?? "CASO"
    const nextNumber = nextCaseNumber(state, projectId)
    const nextId = caseCode(projectKey, nextNumber, effectiveSuitePrefix(state.suites, draft.suiteId), draft.customId)
    if (state.cases.some((item) => item.projectId === projectId && caseCode(projectKey, item.number, item.idPrefix, item.customId).toUpperCase() === nextId.toUpperCase())) {
      throw new Error(`El ID ${nextId} ya existe en este proyecto.`)
    }
    const testCase = buildCaseRecord(projectId, { ...draft, title }, nextNumber, effectiveSuitePrefix(state.suites, draft.suiteId))
    updateLocal((next) => {
      next.cases.push(testCase)
      const counts = projectCounts(next, projectId)
      counts.cases += 1
      counts.maxCaseNumber = Math.max(counts.maxCaseNumber, testCase.number)
      if (next.counts) {
        next.counts.bySuite[testCase.suiteId] = (next.counts.bySuite[testCase.suiteId] ?? 0) + 1
      }
    })
    await persistCaseWrite(projectId, testCase.id, "create")
    return testCase
  },
  async updateCase(id: string, draft: CaseDraft) {
    const state = current()
    const title = draft.title.trim()
    if (!title) throw new Error("Escribe el título del caso.")
    const existing = state.cases.find((item) => item.id === id)
    if (!existing) throw new Error("No encontramos el caso.")
    const suite = state.suites.find((item) => item.id === draft.suiteId)
    if (!suite || suite.projectId !== existing.projectId) {
      throw new Error("Elige una suite del mismo proyecto.")
    }
    const steps = cleanSteps(draft.steps)
    const summary = changeSummary(existing, { ...draft, title }, steps)
    const updatedAt = new Date().toISOString()
    const nextItem: TestCase = {
      ...structuredClone(existing),
      suiteId: draft.suiteId,
      idPrefix: effectiveSuitePrefix(state.suites, draft.suiteId),
      title,
      preconditions: draft.preconditions.trim(),
      steps,
      priority: draft.priority,
      severity: draft.severity,
      kind: draft.kind,
      executionType: draft.executionType,
      tags: uniqueTags(draft.tags),
      status: draft.status,
      sprintIds: [...new Set(draft.sprintIds)],
      requirementIds: [...new Set(draft.requirementIds)],
      automationStatus: draft.automationStatus,
      automationRef: draft.automationRef.trim(),
      updatedAt,
      changes: summary
        ? [...(existing.changes ?? []), { id: createId("chg"), at: updatedAt, summary }]
        : [...(existing.changes ?? [])],
    }
    delete (nextItem as TestCase & { lastResult?: unknown }).lastResult
    await updateProjectCase(state, nextItem, { silent: true })
    updateLocal((next) => {
      const index = next.cases.findIndex((candidate) => candidate.id === id)
      if (index >= 0) next.cases[index] = nextItem
    })
  },
  deleteCases(ids: string[]) {
    const drop = new Set(ids)
    const byProject = new Map<string, string[]>()
    updateLocal((draft) => {
      const removed = draft.cases.filter((item) => drop.has(item.id))
      for (const item of removed) {
        const list = byProject.get(item.projectId) ?? []
        list.push(item.id)
        byProject.set(item.projectId, list)
      }
      draft.cases = draft.cases.filter((item) => !drop.has(item.id))
      for (const run of draft.runs) {
        run.results = run.results.filter((result) => !drop.has(result.caseId))
      }
      for (const plan of draft.plans) {
        plan.caseIds = plan.caseIds.filter((id) => !drop.has(id))
      }
      draft.defects = draft.defects.filter((item) => !item.caseId || !drop.has(item.caseId))
      for (const item of removed) {
        const counts = projectCounts(draft, item.projectId)
        counts.cases = Math.max(0, counts.cases - 1)
        if (draft.counts) {
          draft.counts.bySuite[item.suiteId] = Math.max(0, (draft.counts.bySuite[item.suiteId] ?? 0) - 1)
        }
      }
    })
    for (const [projectId, caseIds] of byProject) {
      void deleteProjectCases(projectId, caseIds)
    }
  },
  duplicateCase(id: string) {
    const state = current()
    const source = state.cases.find((item) => item.id === id)
    if (!source) throw new Error("No encontramos el caso.")
    const project = state.projects.find((item) => item.id === source.projectId)
    const copy: TestCase = {
      ...structuredClone(source),
      id: createId("cse"),
      number: nextCaseNumber(state, source.projectId),
      customId: undefined,
      title: `${source.title} (copia)`,
      status: "borrador",
      updatedAt: new Date().toISOString(),
      steps: source.steps.map((step) => ({ ...step, id: createId("st") })),
      attachments: source.attachments.map((item) => ({ ...item, id: createId("att") })),
      changes: [
        {
          id: createId("chg"),
          at: new Date().toISOString(),
          summary: `Clonado de ${caseCode(project?.key ?? "CASO", source.number, source.idPrefix, source.customId)}.`,
        },
      ],
    }
    updateLocal((draft) => {
      draft.cases.push(copy)
      const counts = projectCounts(draft, copy.projectId)
      counts.cases += 1
      counts.maxCaseNumber = Math.max(counts.maxCaseNumber, copy.number)
      if (draft.counts) {
        draft.counts.bySuite[copy.suiteId] = (draft.counts.bySuite[copy.suiteId] ?? 0) + 1
      }
    })
    persistCaseWrite(copy.projectId, copy.id, "create")
    return copy
  },
  bulkUpdate(ids: string[], patch: BulkPatch) {
    const selected = new Set(ids)
    if (!selected.size) return
    updateLocal((draft) => {
      if (patch.suiteId) {
        const suite = draft.suites.find((item) => item.id === patch.suiteId)
        if (!suite) return
        for (const item of draft.cases) {
          if (selected.has(item.id) && item.projectId === suite.projectId) {
            item.suiteId = suite.id
            item.updatedAt = new Date().toISOString()
          }
        }
      }
      for (const item of draft.cases) {
        if (!selected.has(item.id)) continue
        if (patch.status) item.status = patch.status
        if (patch.priority) item.priority = patch.priority
        if (patch.executionType) item.executionType = patch.executionType
        if (patch.addTag) {
          const tag = patch.addTag.trim()
          if (tag && !item.tags.some((current) => normalize(current) === normalize(tag))) {
            item.tags.push(tag)
          }
        }
        if (patch.addSprintId && !item.sprintIds.includes(patch.addSprintId)) {
          item.sprintIds.push(patch.addSprintId)
        }
        if (patch.removeSprintId) {
          item.sprintIds = item.sprintIds.filter((id) => id !== patch.removeSprintId)
        }
        if (
          patch.status ||
          patch.priority ||
          patch.executionType ||
          patch.addTag ||
          patch.addSprintId ||
          patch.removeSprintId
        ) {
          item.updatedAt = new Date().toISOString()
        }
      }
    })
    const state = current()
    for (const id of selected) {
      const item = state.cases.find((row) => row.id === id)
      if (item) persistCaseWrite(item.projectId, item.id, "update")
    }
  },
  createPlan(input: {
    projectId: string
    sprintId: string | null
    name: string
    description: string
    caseIds?: string[]
    suiteIds?: string[]
  }) {
    const name = input.name.trim()
    if (!name) throw new Error("Escribe el nombre del plan.")
    const plan: Plan = {
      id: createId("pln"),
      projectId: input.projectId,
      sprintId: input.sprintId,
      name,
      description: input.description.trim(),
      caseIds: [...new Set(input.caseIds ?? [])],
      suiteIds: [...new Set(input.suiteIds ?? [])],
      createdAt: new Date().toISOString(),
    }
    update((draft) => {
      draft.plans.push(plan)
    })
    return plan
  },
  updatePlan(
    id: string,
    patch: {
      sprintId: string | null
      name: string
      description: string
      caseIds?: string[]
      suiteIds?: string[]
    },
  ) {
    const name = patch.name.trim()
    if (!name) throw new Error("Escribe el nombre del plan.")
    update((draft) => {
      const plan = draft.plans.find((item) => item.id === id)
      if (!plan) return
      plan.name = name
      plan.sprintId = patch.sprintId
      plan.description = patch.description.trim()
      if (patch.caseIds) plan.caseIds = [...new Set(patch.caseIds)]
      if (patch.suiteIds) plan.suiteIds = [...new Set(patch.suiteIds)]
    })
  },
  deletePlan(id: string) {
    update((draft) => {
      draft.plans = draft.plans.filter((item) => item.id !== id)
      for (const run of draft.runs) {
        if (run.planId === id) run.planId = null
      }
    })
  },
  createRun(input: {
    projectId: string
    name: string
    sprintId: string | null
    planId: string | null
    caseIds: string[]
    assigneeId?: string | null
    environment?: string
    build?: string
  }) {
    const name = input.name.trim()
    if (!name) throw new Error("Escribe el nombre de la corrida.")
    const unique = [...new Set(input.caseIds)]
    if (!unique.length) throw new Error("Elige al menos un caso.")
    const state = current()
    const valid = unique.filter((id) =>
      state.cases.some((item) => item.id === id && item.projectId === input.projectId),
    )
    if (!valid.length) throw new Error("Elige al menos un caso del proyecto.")
    const run: TestRun = {
      id: createId("run"),
      projectId: input.projectId,
      sprintId: input.sprintId,
      planId: input.planId,
      name,
      assigneeId: input.assigneeId ?? null,
      environment: input.environment?.trim() ?? "",
      build: input.build?.trim() ?? "",
      createdAt: new Date().toISOString(),
      closedAt: null,
      status: "en_progreso",
      closeType: null,
      closeNote: "",
      results: valid.map((caseId) => {
        const testCase = state.cases.find((item) => item.id === caseId)!
        return { ...blankResult(caseId), caseSnapshot: snapshotCase(testCase) }
      }),
    }
    updateLocal((draft) => {
      draft.runs.push(run)
      const counts = projectCounts(draft, input.projectId)
      counts.runs += 1
      counts.openRuns += 1
    })
    persistRunWrite(input.projectId, run.id, "create")
    return run
  },
  updateRunMeta(
    id: string,
    patch: {
      name?: string
      sprintId?: string | null
      planId?: string | null
      assigneeId?: string | null
      environment?: string
      build?: string
    },
  ) {
    const existing = current().runs.find((item) => item.id === id)
    if (!existing) return
    updateLocal((draft) => {
      const run = draft.runs.find((item) => item.id === id)
      if (!run) return
      if (patch.name !== undefined) {
        const name = patch.name.trim()
        if (!name) throw new Error("Escribe el nombre de la corrida.")
        run.name = name
      }
      if (patch.sprintId !== undefined) run.sprintId = patch.sprintId
      if (patch.planId !== undefined) run.planId = patch.planId
      if (patch.assigneeId !== undefined) run.assigneeId = patch.assigneeId
      if (patch.environment !== undefined) run.environment = patch.environment.trim()
      if (patch.build !== undefined) run.build = patch.build.trim()
    })
    persistRunWrite(existing.projectId, id, "update")
  },
  setRunResult(
    runId: string,
    caseId: string,
    patch: {
      status?: ResultStatus
      comment?: string
      assigneeId?: string | null
      stepResults?: StepResult[]
      attachment?: Attachment | null
      minutes?: number | null
    },
  ) {
    const state = current()
    const run = state.runs.find((item) => item.id === runId)
    if (!run || run.status === "cerrada") return false
    updateLocal((draft) => {
      const target = draft.runs.find((item) => item.id === runId)
      const result = target?.results.find((item) => item.caseId === caseId)
      if (!target || target.status === "cerrada" || !result) return
      if (patch.status) result.status = patch.status
      if (patch.comment !== undefined) result.comment = patch.comment
      if (patch.assigneeId !== undefined) result.assigneeId = patch.assigneeId
      if (patch.stepResults) result.stepResults = patch.stepResults
      if (patch.attachment !== undefined) result.attachment = patch.attachment
      if (patch.minutes !== undefined) result.minutes = patch.minutes
    })
    persistRunWrite(run.projectId, runId, "update")
    return true
  },
  closeRun(id: string, closeType: "completa" | "parcial" = "completa", closeNote = "") {
    const existing = current().runs.find((item) => item.id === id)
    if (!existing) return
    updateLocal((draft) => {
      const run = draft.runs.find((item) => item.id === id)
      if (!run) return
      if (closeType === "completa" && run.results.some((item) => item.status === "pendiente")) {
        throw new Error("La corrida tiene casos pendientes. Ciérrala como parcial o completa los resultados.")
      }
      run.status = "cerrada"
      run.closedAt = new Date().toISOString()
      run.closeType = closeType
      run.closeNote = closeNote.trim()
      const counts = projectCounts(draft, run.projectId)
      counts.openRuns = Math.max(0, counts.openRuns - 1)
    })
    persistRunWrite(existing.projectId, id, "update")
  },
  reopenRun(id: string) {
    const existing = current().runs.find((item) => item.id === id)
    if (!existing) return
    updateLocal((draft) => {
      const run = draft.runs.find((item) => item.id === id)
      if (!run) return
      run.status = "en_progreso"
      run.closedAt = null
      run.closeType = null
      run.closeNote = ""
      const counts = projectCounts(draft, run.projectId)
      counts.openRuns += 1
    })
    persistRunWrite(existing.projectId, id, "update")
  },
  importAutomationReport(runId: string, report: AutomationReport) {
    const state = current()
    const run = state.runs.find((item) => item.id === runId)
    if (!run || run.status === "cerrada") throw new Error("Abre una corrida para importar los resultados.")
    const project = state.projects.find((item) => item.id === run.projectId)
    if (!project || typeof report.projectKey !== "string" || report.projectKey.toUpperCase() !== project.key) {
      throw new Error(`El reporte no corresponde al proyecto ${project?.key ?? "actual"}.`)
    }
    if (report.schema !== "qa-results/v1" || !Array.isArray(report.results)) {
      throw new Error("El archivo no tiene el formato de resultados Playwright esperado.")
    }
    const byCode = new Map(state.cases.filter((item) => item.projectId === run.projectId).map((item) => [caseCode(project.key, item.number, item.idPrefix, item.customId).toUpperCase(), item]))
    const coverage = (report.coverage ?? []).filter((item) => item && typeof item.caseId === "string")
    const results = report.results.filter((item) => item && typeof item.caseId === "string")
    const matched = results.filter((item) => {
      const testCase = byCode.get(item.caseId.toUpperCase())
      return Boolean(testCase && run.results.some((result) => result.caseId === testCase.id))
    })
    if (results.length > 0 && matched.length === 0) {
      throw new Error("No se encontraron resultados que coincidan con los casos incluidos en esta corrida.")
    }
    const touchedCaseIds: string[] = []
    updateLocal((draft) => {
      const target = draft.runs.find((item) => item.id === runId)
      if (!target || target.status === "cerrada") return
      if (report.environment) target.environment = report.environment
      if (report.build) target.build = report.build
      for (const entry of coverage) {
        const testCase = byCode.get(entry.caseId.toUpperCase())
        if (!testCase || !entry.spec) continue
        const item = draft.cases.find((candidate) => candidate.id === testCase.id)
        if (!item) continue
        item.automationStatus = "automatizado"
        item.automationRef = entry.spec
        if (item.executionType === "manual") item.executionType = "ambos"
        touchedCaseIds.push(item.id)
      }
      for (const entry of matched) {
        const testCase = byCode.get(entry.caseId.toUpperCase())
        const result = target.results.find((candidate) => candidate.caseId === testCase?.id)
        if (!result) continue
        result.status = entry.status
        result.comment = entry.error ?? ""
        result.minutes = typeof entry.durationMs === "number" ? Math.max(0, Math.round(entry.durationMs / 60000)) : result.minutes
      }
    })
    persistRunWrite(run.projectId, runId, "update")
    for (const caseId of [...new Set(touchedCaseIds)]) {
      persistCaseWrite(run.projectId, caseId, "update")
    }
    return { updated: matched.length, covered: coverage.filter((item) => byCode.has(item.caseId.toUpperCase())).length, ignored: results.length - matched.length }
  },
  deleteRun(id: string) {
    updateLocal((draft) => {
      const removed = draft.runs.find((item) => item.id === id)
      draft.runs = draft.runs.filter((item) => item.id !== id)
      if (removed) {
        const counts = projectCounts(draft, removed.projectId)
        counts.runs = Math.max(0, counts.runs - 1)
        if (removed.status !== "cerrada") counts.openRuns = Math.max(0, counts.openRuns - 1)
      }
    })
    void Promise.resolve(deleteProjectRun(current(), id)).catch(() => undefined)
  },
  setAutoAdvance(value: boolean) {
    update((draft) => {
      draft.autoAdvance = value
    })
  },
  addCaseAttachment(caseId: string, file: Attachment) {
    let projectId = ""
    updateLocal((draft) => {
      const item = draft.cases.find((candidate) => candidate.id === caseId)
      if (!item) return
      projectId = item.projectId
      item.attachments.push(file)
      item.updatedAt = new Date().toISOString()
      item.changes.push({
        id: createId("chg"),
        at: item.updatedAt,
        summary: `Adjuntó ${file.name}.`,
      })
    })
    if (projectId) persistCaseWrite(projectId, caseId, "update")
  },
  removeCaseAttachment(caseId: string, attachmentId: string) {
    let projectId = ""
    updateLocal((draft) => {
      const item = draft.cases.find((candidate) => candidate.id === caseId)
      if (!item) return
      projectId = item.projectId
      const file = item.attachments.find((candidate) => candidate.id === attachmentId)
      item.attachments = item.attachments.filter((candidate) => candidate.id !== attachmentId)
      item.updatedAt = new Date().toISOString()
      item.changes.push({
        id: createId("chg"),
        at: item.updatedAt,
        summary: `Quitó el adjunto ${file?.name ?? ""}.`.trim(),
      })
    })
    if (projectId) persistCaseWrite(projectId, caseId, "update")
  },
  createMember(input: { projectId: string; name: string; role: string }) {
    const name = input.name.trim()
    if (!name) throw new Error("Escribe el nombre.")
    const member: Member = {
      id: createId("mem"),
      projectId: input.projectId,
      name,
      role: input.role.trim(),
    }
    update((draft) => {
      draft.members.push(member)
    })
    return member
  },
  /** Keep assignee ids resolvable in reports when the signed-in user is not yet in Equipo. */
  ensureMember(input: { id: string; projectId: string; name: string; role?: string }) {
    const name = input.name.trim()
    if (!input.id || !name) return
    update((draft) => {
      const existing = draft.members.find((item) => item.id === input.id && item.projectId === input.projectId)
      if (existing) {
        existing.name = name
        if (input.role !== undefined) existing.role = input.role.trim()
        return
      }
      draft.members.push({
        id: input.id,
        projectId: input.projectId,
        name,
        role: (input.role ?? "tester").trim(),
      })
    })
  },
  updateMember(id: string, patch: { name: string; role: string }) {
    const name = patch.name.trim()
    if (!name) throw new Error("Escribe el nombre.")
    update((draft) => {
      const member = draft.members.find((item) => item.id === id)
      if (!member) return
      member.name = name
      member.role = patch.role.trim()
    })
  },
  deleteMember(id: string) {
    update((draft) => {
      draft.members = draft.members.filter((item) => item.id !== id)
      for (const run of draft.runs) {
        if (run.assigneeId === id) run.assigneeId = null
        for (const result of run.results) {
          if (result.assigneeId === id) result.assigneeId = null
        }
      }
    })
  },
  createDefect(input: {
    projectId: string
    caseId: string | null
    runId: string | null
    title: string
    description?: string
    stepsToReproduce?: string
    expected?: string
    actual?: string
    severity: Severity
    priority?: import("@/lib/types").Priority
    assigneeId?: string | null
    environment?: string
    build?: string
    externalId?: string
    origin?: Defect["origin"]
    originNote?: string
    status?: DefectStatus
    externalUrl: string
  }) {
    const title = input.title.trim()
    if (!title) throw new Error("Escribe el título del defecto.")
    const state = current()
    const number = nextDefectNumber(state, input.projectId)
    const defect: Defect = {
      id: createId("def"),
      projectId: input.projectId,
      number,
      caseId: input.caseId,
      runId: input.runId,
      title,
      description: input.description?.trim() ?? "",
      stepsToReproduce: input.stepsToReproduce?.trim() ?? "",
      expected: input.expected?.trim() ?? "",
      actual: input.actual?.trim() ?? "",
      severity: input.severity,
      priority: input.priority ?? "media",
      assigneeId: input.assigneeId ?? null,
      environment: input.environment?.trim() ?? "",
      build: input.build?.trim() ?? "",
      externalId: input.externalId?.trim() ?? "",
      origin: input.origin ?? (input.runId ? "corrida" : "otro"),
      originNote: input.originNote?.trim() ?? "",
      status: input.status ?? "abierto",
      externalUrl: input.externalUrl.trim(),
      createdAt: new Date().toISOString(),
      resolvedAt: (input.status ?? "abierto") === "resuelto" ? new Date().toISOString() : null,
    }
    updateLocal((draft) => {
      draft.defects.push(defect)
      const counts = projectCounts(draft, input.projectId)
      counts.defects += 1
      counts.maxDefectNumber = Math.max(counts.maxDefectNumber, defect.number)
      const item = input.caseId ? draft.cases.find((candidate) => candidate.id === input.caseId) : undefined
      if (item) {
        item.changes.push({
          id: createId("chg"),
          at: defect.createdAt,
          summary: `Registró el defecto «${title}».`,
        })
      }
    })
    persistDefectWrite(input.projectId, defect.id, "create")
    return defect
  },
  createQuickRun(input: { projectId: string; caseId: string; environment?: string; build?: string; assigneeId?: string | null }) {
    const state = current()
    const testCase = state.cases.find((item) => item.id === input.caseId && item.projectId === input.projectId)
    if (!testCase) throw new Error("No encontramos el caso seleccionado.")
    const now = new Date().toISOString()
    const run: TestRun = { id: createId("run"), projectId: input.projectId, sprintId: null, planId: null, name: `Prueba rápida · ${caseCode(state.projects.find((item) => item.id === input.projectId)?.key ?? "QA", testCase.number, testCase.idPrefix, testCase.customId)}`, assigneeId: input.assigneeId ?? null, environment: input.environment?.trim() ?? "", build: input.build?.trim() ?? "", createdAt: now, closedAt: now, status: "cerrada", closeType: "completa", closeNote: "Prueba rápida de un caso.", results: [{ ...blankResult(testCase.id), status: "pendiente", caseSnapshot: snapshotCase(testCase) }] }
    run.status = "en_progreso"
    run.closedAt = null
    run.closeType = null
    run.closeNote = ""
    updateLocal((draft) => {
      draft.runs.push(run)
      const counts = projectCounts(draft, input.projectId)
      counts.runs += 1
      counts.openRuns += 1
    })
    persistRunWrite(input.projectId, run.id, "create")
    return run
  },
  updateDefect(
    id: string,
    patch: { title?: string; description?: string; stepsToReproduce?: string; expected?: string; actual?: string; severity?: Severity; priority?: import("@/lib/types").Priority; assigneeId?: string | null; environment?: string; build?: string; externalId?: string; status?: DefectStatus; externalUrl?: string },
  ) {
    const existing = current().defects.find((item) => item.id === id)
    if (!existing) return
    updateLocal((draft) => {
      const defect = draft.defects.find((item) => item.id === id)
      if (!defect) return
      if (patch.title !== undefined) {
        const title = patch.title.trim()
        if (!title) throw new Error("Escribe el título del defecto.")
        defect.title = title
      }
      if (patch.severity) defect.severity = patch.severity
      if (patch.description !== undefined) defect.description = patch.description.trim()
      if (patch.stepsToReproduce !== undefined) defect.stepsToReproduce = patch.stepsToReproduce.trim()
      if (patch.expected !== undefined) defect.expected = patch.expected.trim()
      if (patch.actual !== undefined) defect.actual = patch.actual.trim()
      if (patch.priority) defect.priority = patch.priority
      if (patch.assigneeId !== undefined) defect.assigneeId = patch.assigneeId
      if (patch.environment !== undefined) defect.environment = patch.environment.trim()
      if (patch.build !== undefined) defect.build = patch.build.trim()
      if (patch.externalId !== undefined) defect.externalId = patch.externalId.trim()
      if (patch.externalUrl !== undefined) defect.externalUrl = patch.externalUrl.trim()
      if (patch.status) {
        if (defect.status === "resuelto" && patch.status !== "resuelto") {
          throw new Error("Un defecto resuelto no puede cambiar de estatus.")
        }
        if (defect.status !== "resuelto" && patch.status === "resuelto") {
          defect.status = "resuelto"
          defect.resolvedAt = new Date().toISOString()
        } else {
          defect.status = patch.status
        }
      }
    })
    persistDefectWrite(existing.projectId, id, "update")
  },
  reopenDefect(id: string, status: DefectStatus = "abierto") {
    const existing = current().defects.find((item) => item.id === id)
    if (!existing) return
    if (existing.status !== "resuelto") {
      throw new Error("Solo se puede reabrir un defecto resuelto.")
    }
    if (status === "resuelto") {
      throw new Error("Elige un estatus distinto de resuelto al reabrir.")
    }
    updateLocal((draft) => {
      const defect = draft.defects.find((item) => item.id === id)
      if (!defect) return
      defect.status = status
      defect.resolvedAt = null
    })
    persistDefectWrite(existing.projectId, id, "update")
  },
  deleteDefect(id: string) {
    updateLocal((draft) => {
      const removed = draft.defects.find((item) => item.id === id)
      draft.defects = draft.defects.filter((item) => item.id !== id)
      if (removed) {
        const counts = projectCounts(draft, removed.projectId)
        counts.defects = Math.max(0, counts.defects - 1)
      }
    })
    void Promise.resolve(deleteProjectDefect(current(), id)).catch(() => undefined)
  },
}

function dropProject(draft: DemoState, id: string) {
  markDeleted(
    draft,
    "cases",
    draft.cases.filter((item) => item.projectId === id).map((item) => item.id),
  )
  markDeleted(
    draft,
    "runs",
    draft.runs.filter((item) => item.projectId === id).map((item) => item.id),
  )
  markDeleted(
    draft,
    "defects",
    draft.defects.filter((item) => item.projectId === id).map((item) => item.id),
  )
  draft.projects = draft.projects.filter((item) => item.id !== id)
  draft.sprints = draft.sprints.filter((item) => item.projectId !== id)
  draft.suites = draft.suites.filter((item) => item.projectId !== id)
  draft.cases = draft.cases.filter((item) => item.projectId !== id)
  draft.runs = draft.runs.filter((item) => item.projectId !== id)
  draft.plans = draft.plans.filter((item) => item.projectId !== id)
  draft.defects = draft.defects.filter((item) => item.projectId !== id)
  draft.members = draft.members.filter((item) => item.projectId !== id)
  draft.requirements = draft.requirements.filter((item) => item.projectId !== id)
  if (draft.counts?.byProject) delete draft.counts.byProject[id]
}

function cleanSteps(steps: CaseDraft["steps"]) {
  return steps
    .map((step) => ({
      id: step.id || createId("st"),
      action: step.action.trim(),
      expected: step.expected.trim(),
    }))
    .filter((step) => step.action || step.expected)
}

function uniqueTags(tags: string[]) {
  const seen = new Set<string>()
  const next: string[] = []
  for (const tag of tags) {
    const trimmed = tag.trim()
    const key = normalize(trimmed)
    if (!trimmed || seen.has(key)) continue
    seen.add(key)
    next.push(trimmed)
  }
  return next
}

export type StoreValue = typeof actions & {
  data: DemoState | null
  preferredSuiteId: string | null
  setPreferredSuiteId: Dispatch<SetStateAction<string | null>>
  runDraftIds: string[] | null
  setRunDraftIds: Dispatch<SetStateAction<string[] | null>>
}

const StoreContext = createContext<StoreValue | null>(null)

export function StoreProvider({ children }: { children: ReactNode }) {
  const data = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot)
  const [preferredSuiteId, setPreferredSuiteId] = useState<string | null>(null)
  const [runDraftIds, setRunDraftIds] = useState<string[] | null>(null)
  const value = useMemo<StoreValue>(
    () => ({
      data,
      preferredSuiteId,
      setPreferredSuiteId,
      runDraftIds,
      setRunDraftIds,
      ...actions,
    }),
    [data, preferredSuiteId, runDraftIds],
  )
  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>
}

export function useStore() {
  const value = useContext(StoreContext)
  if (!value) throw new Error("useStore debe usarse dentro de StoreProvider.")
  return value
}

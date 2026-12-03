"use client"

import Link from "next/link"
import { useCallback, useEffect, useMemo, useState } from "react"
import { useRouter } from "next/navigation"
import { LoaderCircle, Plus } from "lucide-react"
import { toast } from "sonner"
import { useAuth } from "@/components/auth/auth-provider"
import { EmptyState, FormField, PageHeader, reportError } from "@/components/bits"
import { EnumSelect } from "@/components/enum-select"
import { MissingProject } from "@/components/missing-project"
import { Progress } from "@/components/ui/progress"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import {
  assigneeName,
  assigneeSelectOptions,
  projectAssigneePeople,
  runListStatus,
} from "@/lib/assignees"
import { isAuthSessionError } from "@/lib/backend-sync"
import { useRefetchOnModuleEntry } from "@/lib/module-refresh"
import { fetchAllProjectCases, fetchProjectRuns, type RunListItem } from "@/lib/project-lists"
import { upsertWorkspaceEntities } from "@/lib/store"
import { descendantIds, flattenSuites } from "@/lib/suites"
import { caseCode, formatDateTime, normalize } from "@/lib/text"
import { useWorkspace } from "@/components/use-workspace"
import type { TestCase } from "@/lib/types"

type ListFilter = "todas" | "en_progreso" | "parciales" | "cerradas"

export function RunsPanel() {
  const router = useRouter()
  const auth = useAuth()
  const { store, data, project } = useWorkspace()
  const draft = store.runDraftIds
  const [appliedDraft, setAppliedDraft] = useState<string[] | null>(null)
  const [open, setOpen] = useState(false)
  const [removing, setRemoving] = useState<string | null>(null)
  const [quick, setQuick] = useState(false)
  const [pageItems, setPageItems] = useState<RunListItem[]>([])
  const [listLoading, setListLoading] = useState(true)
  const [listError, setListError] = useState("")
  const [listRevision, setListRevision] = useState(0)
  const [listFilter, setListFilter] = useState<ListFilter>("todas")

  if (draft && draft !== appliedDraft) {
    setAppliedDraft(draft)
    setOpen(true)
  }

  const projectId = project?.id
  const loadList = useCallback(async () => {
    if (!projectId) return
    setListLoading(true)
    setListError("")
    try {
      const body = await fetchProjectRuns(projectId, { page: 1, pageSize: 200 })
      setPageItems(body.items)
    } catch (cause) {
      if (isAuthSessionError(cause)) return
      setListError(cause instanceof Error ? cause.message : "No se pudieron cargar las corridas.")
      setPageItems([])
    } finally {
      setListLoading(false)
    }
  }, [projectId, listRevision])

  useEffect(() => {
    void loadList()
  }, [loadList])

  const bumpListRevision = useCallback(() => {
    setListRevision((value) => value + 1)
  }, [])
  useRefetchOnModuleEntry("corridas", bumpListRevision)

  const assignees = useMemo(
    () =>
      project
        ? projectAssigneePeople(data?.members ?? [], project.id, auth.user)
        : [],
    [auth.user, data?.members, project],
  )

  const visibleItems = useMemo(() => {
    return pageItems.filter((run) => {
      if (listFilter === "todas") return true
      if (listFilter === "en_progreso") return run.status === "en_progreso"
      if (listFilter === "parciales") return run.closeType === "parcial"
      return run.status === "cerrada" && run.closeType !== "parcial"
    })
  }, [listFilter, pageItems])

  if (!data || !project) return <MissingProject />

  const removingRun = pageItems.find((item) => item.id === removing) ?? data.runs.find((item) => item.id === removing)
  const filterCounts = {
    todas: pageItems.length,
    en_progreso: pageItems.filter((item) => item.status === "en_progreso").length,
    parciales: pageItems.filter((item) => item.closeType === "parcial").length,
    cerradas: pageItems.filter((item) => item.status === "cerrada" && item.closeType !== "parcial").length,
  }

  function openRun(run: RunListItem) {
    const status = runListStatus(run)
    if (status.action === "Reanudar") {
      const local = data?.runs.find((item) => item.id === run.id)
      if (local) store.reopenRun(run.id)
      else {
        // Shell list row may not be hydrated yet; player will reopen after fetch if still closed.
        router.push(`/proyectos/${project!.id}/corridas/${run.id}?reanudar=1`)
        return
      }
      toast.success("Corrida reanudada")
    }
    router.push(`/proyectos/${project!.id}/corridas/${run.id}`)
  }

  return (
    <div className="mx-auto grid w-full min-w-0 max-w-screen-2xl gap-5 p-4 md:p-6">
      <PageHeader
        title="Corridas"
        description="Elige casos y registra si pasaron, fallaron, quedaron bloqueados o se omitieron. Puedes continuar una interrumpida o reanudar una parcial."
        actions={
          <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row"><Button variant="outline" className="w-full sm:w-auto" onClick={() => { setQuick(true); setOpen(true) }}>Prueba rápida</Button><Button className="w-full sm:w-auto" onClick={() => { setQuick(false); setOpen(true) }}>
            <Plus />
            Nueva corrida
          </Button></div>
        }
      />
      {listLoading ? (
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <LoaderCircle className="size-4 animate-spin" />
          Cargando corridas…
        </div>
      ) : listError ? (
        <EmptyState title="No se pudieron cargar las corridas" body={listError} action={<Button onClick={bumpListRevision}>Reintentar</Button>} />
      ) : pageItems.length === 0 ? (
        <EmptyState
          title="Todavía no hay corridas"
          body="Crea una con los casos de un sprint, de una suite o con la selección que ya tengas."
          action={<Button onClick={() => { setQuick(true); setOpen(true) }}>Prueba rápida</Button>}
        />
      ) : (
        <div className="grid gap-3">
          <div className="flex flex-wrap gap-2" role="tablist" aria-label="Filtrar corridas">
            {(
              [
                ["todas", "Todas"],
                ["en_progreso", "En progreso"],
                ["parciales", "Parciales"],
                ["cerradas", "Cerradas"],
              ] as const
            ).map(([value, label]) => (
              <Button
                key={value}
                type="button"
                size="sm"
                variant={listFilter === value ? "default" : "outline"}
                aria-pressed={listFilter === value}
                onClick={() => setListFilter(value)}
              >
                {label}
                <span className="tabular-nums text-xs opacity-80">{filterCounts[value]}</span>
              </Button>
            ))}
          </div>
          {visibleItems.length === 0 ? (
            <EmptyState
              title="Ninguna corrida en este filtro"
              body="Cambia el filtro o crea una corrida nueva."
              action={<Button variant="outline" onClick={() => setListFilter("todas")}>Ver todas</Button>}
            />
          ) : (
        <ul className="grid gap-3">
          {visibleItems.map((run) => {
            const stats = run.stats
            const sprint = data.sprints.find((item) => item.id === run.sprintId)
            const plan = data.plans.find((item) => item.id === run.planId)
            const status = runListStatus(run)
            const who = assigneeName(assignees, run.assigneeId, "")
            return (
              <li key={run.id} className="rounded-xl border bg-card p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <Link
                      href={`/proyectos/${project.id}/corridas/${run.id}`}
                      className="font-medium hover:underline"
                    >
                      {run.name}
                    </Link>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {formatDateTime(run.createdAt)}
                      {sprint ? ` · ${sprint.name}` : ""}
                      {plan ? ` · ${plan.name}` : ""}
                      {` · ${status.label}`}
                      {who ? ` · ${who}` : ""}
                      {stats.pending > 0 ? ` · ${stats.pending} pendientes` : ""}
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-wrap gap-2">
                    <Button size="sm" onClick={() => openRun(run)}>
                      {status.action}
                    </Button>
                    <Button asChild variant="outline" size="sm">
                      <Link href={`/proyectos/${project.id}/corridas/${run.id}/reporte`}>Reporte</Link>
                    </Button>
                    <Button variant="ghost" size="sm" onClick={() => setRemoving(run.id)}>
                      Eliminar
                    </Button>
                  </div>
                </div>
                <div className="mt-3 grid gap-2">
                  <Progress className="w-full" value={stats.percent} aria-label="Avance de la corrida" />
                  <p className="text-xs text-muted-foreground">
                    {stats.done} de {stats.total} con resultado
                    {stats.passRate !== null ? ` · ${stats.passRate}% de aprobación` : ""}
                  </p>
                </div>
              </li>
            )
          })}
        </ul>
          )}
        </div>
      )}

      <RunFormDialog
        open={open}
        quick={quick}
        onQuickChange={setQuick}
        initialCaseIds={draft ?? []}
        onOpenChange={(next) => {
          setOpen(next)
          if (!next) { store.setRunDraftIds(null); setQuick(false) }
        }}
        onCreated={(id) => {
          setOpen(false)
          store.setRunDraftIds(null)
          bumpListRevision()
          router.push(`/proyectos/${project.id}/corridas/${id}`)
        }}
      />

      <AlertDialog open={Boolean(removingRun)} onOpenChange={(next) => !next && setRemoving(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>¿Eliminar {removingRun?.name}?</AlertDialogTitle>
            <AlertDialogDescription>Se pierden los resultados de esta corrida.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                if (!removing) return
                store.deleteRun(removing)
                setRemoving(null)
                bumpListRevision()
                toast.success("Corrida eliminada")
              }}
            >
              Eliminar
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}

function RunFormDialog({
  open,
  quick,
  onQuickChange,
  onOpenChange,
  onCreated,
  initialCaseIds,
}: {
  open: boolean
  quick: boolean
  onQuickChange: (value: boolean) => void
  onOpenChange: (open: boolean) => void
  onCreated: (id: string) => void
  initialCaseIds: string[]
}) {
  const auth = useAuth()
  const { store, data, project } = useWorkspace()
  const [seen, setSeen] = useState(false)
  const [name, setName] = useState("")
  const [sprintId, setSprintId] = useState("none")
  const [planId, setPlanId] = useState("none")
  const [assigneeId, setAssigneeId] = useState("ninguno")
  const [query, setQuery] = useState("")
  const [selected, setSelected] = useState<string[]>([])
  const [quickBuild, setQuickBuild] = useState("")
  const [environmentChoice, setEnvironmentChoice] = useState("none")
  const [customEnvironment, setCustomEnvironment] = useState("")
  const [cases, setCases] = useState<TestCase[]>([])
  const [casesLoading, setCasesLoading] = useState(false)
  // Depend on id, not project object — upsertWorkspaceEntities clones the shell and
  // would retrigger this effect forever (Cargando casos…).
  const projectId = project?.id

  if (open && !seen) {
    setSeen(true)
    setName(quick ? "Prueba rápida" : "")
    setSprintId("none")
    setPlanId("none")
    setAssigneeId(auth.user?.id ?? "ninguno")
    setQuery("")
    setSelected(initialCaseIds)
    const configured = project
      ? (["stage", "production", "local"] as const).find((key) => project.environments?.[key]?.trim())
      : undefined
    setEnvironmentChoice(configured ?? "none")
    setCustomEnvironment("")
  }
  if (!open && seen) setSeen(false)

  useEffect(() => {
    if (!open || !projectId) return
    let active = true
    setCasesLoading(true)
    void fetchAllProjectCases(projectId)
      .then((items) => {
        if (!active) return
        upsertWorkspaceEntities({ cases: items })
        setCases(items)
      })
      .catch((cause) => {
        if (!active || isAuthSessionError(cause)) return
        reportError(cause)
        setCases([])
      })
      .finally(() => {
        if (active) setCasesLoading(false)
      })
    return () => {
      active = false
    }
  }, [open, projectId])

  const suites = data && project ? data.suites.filter((item) => item.projectId === project.id) : []
  const sprints = data && project ? data.sprints.filter((item) => item.projectId === project.id) : []
  const plans = data && project ? data.plans.filter((item) => item.projectId === project.id) : []

  if (!data || !project) return null

  const environmentOptions = ([
    ["local", "Desarrollo / local"],
    ["stage", "Stage"],
    ["production", "Producción"],
  ] as const)
    .filter(([key]) => Boolean(project.environments?.[key]?.trim()))
    .map(([key, label]) => ({ value: key, label: `${label} · ${project.environments[key]}` }))
  const selectedEnvironment = environmentChoice === "custom"
    ? customEnvironment.trim()
    : environmentChoice === "none" ? "" : environmentChoice
  const activeProject = project

  function environmentField() {
    return <div className="grid gap-2">
      <FormField label="Entorno">
        <EnumSelect
          value={environmentChoice}
          onChange={setEnvironmentChoice}
          options={[
            { value: "none", label: "Sin especificar" },
            ...environmentOptions,
            { value: "custom", label: "Otro entorno…" },
          ]}
        />
      </FormField>
      {environmentChoice === "custom" ? <FormField label="Nombre del entorno">
        <Input value={customEnvironment} onChange={(event) => setCustomEnvironment(event.target.value)} placeholder="QA local" />
      </FormField> : null}
      {environmentOptions.length === 0 ? <Link className="text-xs text-primary underline-offset-4 hover:underline" href={`/proyectos/${activeProject.id}/configuracion`}>Configura las URLs de los ambientes del proyecto</Link> : <p className="text-xs text-muted-foreground">El entorno queda registrado en esta corrida.</p>}
    </div>
  }

  const needle = normalize(query.trim())
  const visible = cases.filter((item) => {
    if (!needle) return true
    return normalize(`${caseCode(project.key, item.number, item.idPrefix, item.customId)} ${item.title}`).includes(needle)
  })
  const flat = flattenSuites(suites, project.id).filter((row) =>
    visible.some((item) => descendantIds(suites, row.suite.id).includes(item.suiteId)),
  )

  function toggleIds(ids: string[], on: boolean) {
    if (quick) {
      setSelected(on ? ids.slice(-1) : [])
      return
    }
    setSelected((current) => {
      const next = new Set(current)
      for (const id of ids) {
        if (on) next.add(id)
        else next.delete(id)
      }
      return [...next]
    })
  }

  function addSprintCases() {
    if (sprintId === "none") return
    const ids = cases
      .filter((item) => item.sprintIds.includes(sprintId) && item.status !== "obsoleto")
      .map((item) => item.id)
    toggleIds(ids, true)
  }

  const assigneePeople = projectAssigneePeople(data.members, project.id, auth.user)
  const resolvedAssigneeId = assigneeId === "ninguno" ? null : assigneeId

  function ensureAssigneeMember(id: string | null) {
    if (!id || !auth.user || id !== auth.user.id) return
    store.ensureMember({
      id: auth.user.id,
      projectId: project!.id,
      name: auth.user.name,
      role: auth.user.role,
    })
  }

  function create() {
    try {
      ensureAssigneeMember(resolvedAssigneeId)
      if (quick) {
        if (selected.length !== 1) throw new Error("Elige un solo caso para la prueba rápida.")
        const run = store.createQuickRun({
          projectId: project!.id,
          caseId: selected[0],
          environment: selectedEnvironment,
          build: quickBuild,
          assigneeId: resolvedAssigneeId,
        })
        toast.success("Prueba rápida lista")
        onCreated(run.id)
        return
      }
      const run = store.createRun({
        projectId: project!.id,
        name,
        sprintId: sprintId === "none" ? null : sprintId,
        planId: planId === "none" ? null : planId,
        caseIds: selected,
        environment: selectedEnvironment,
        assigneeId: resolvedAssigneeId,
      })
      toast.success("Corrida creada")
      onCreated(run.id)
    } catch (error) {
      reportError(error)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { onOpenChange(next); if (!next) onQuickChange(false) }}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{quick ? "Prueba rápida" : "Nueva corrida"}</DialogTitle>
          <DialogDescription>
            {quick ? "Selecciona un caso para ejecutar de forma puntual." : "Marca una suite para incluir sus casos, o agrega los de un sprint."}
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">
          {!quick ? (
            <FormField label="Nombre">
              <Input value={name} onChange={(event) => setName(event.target.value)} placeholder="Regresión login" />
            </FormField>
          ) : null}
          {environmentField()}
          <FormField label="Responsable">
            <EnumSelect
              ariaLabel="Responsable de la corrida"
              value={assigneeId}
              onChange={setAssigneeId}
              options={assigneeSelectOptions(assigneePeople, "Sin responsable", auth.user?.id)}
            />
          </FormField>
          {quick ? (
            <FormField label="Build">
              <Input value={quickBuild} onChange={(event) => setQuickBuild(event.target.value)} placeholder="build-123" />
            </FormField>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              <FormField label="Sprint">
                <EnumSelect
                  value={sprintId}
                  onChange={setSprintId}
                  options={[
                    { value: "none", label: "Sin sprint" },
                    ...sprints.map((item) => ({ value: item.id, label: item.name })),
                  ]}
                />
              </FormField>
              <FormField label="Plan">
                <EnumSelect
                  value={planId}
                  onChange={setPlanId}
                  options={[
                    { value: "none", label: "Sin plan" },
                    ...plans.map((item) => ({ value: item.id, label: item.name })),
                  ]}
                />
              </FormField>
            </div>
          )}
          {!quick && sprintId !== "none" ? (
            <Button type="button" variant="outline" size="sm" className="w-fit" onClick={addSprintCases}>
              Agregar casos del sprint
            </Button>
          ) : null}
          <FormField label="Buscar casos">
            <Input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="ID o título" />
          </FormField>
          {casesLoading ? (
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <LoaderCircle className="size-4 animate-spin" />
              Cargando casos…
            </div>
          ) : (
            <div className="max-h-72 space-y-2 overflow-y-auto rounded-md border p-2">
              {flat.map((row) => {
                const suiteCaseIds = visible
                  .filter((item) => descendantIds(suites, row.suite.id).includes(item.suiteId))
                  .map((item) => item.id)
                const allOn = suiteCaseIds.length > 0 && suiteCaseIds.every((id) => selected.includes(id))
                return (
                  <div key={row.suite.id} className="grid gap-1">
                    <label className="flex items-center gap-2 text-sm font-medium">
                      <Checkbox checked={allOn} onCheckedChange={(value) => toggleIds(suiteCaseIds, value === true)} />
                      <span style={{ paddingLeft: `${row.depth * 12}px` }}>{row.suite.name}</span>
                    </label>
                    {visible
                      .filter((item) => item.suiteId === row.suite.id)
                      .map((item) => (
                        <label key={item.id} className="flex items-center gap-2 pl-6 text-sm">
                          <Checkbox
                            checked={selected.includes(item.id)}
                            onCheckedChange={(value) => toggleIds([item.id], value === true)}
                          />
                          <span className="font-mono text-xs text-muted-foreground">
                            {caseCode(project.key, item.number, item.idPrefix, item.customId)}
                          </span>
                          <span className="truncate">{item.title}</span>
                        </label>
                      ))}
                  </div>
                )
              })}
            </div>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancelar</Button>
          <Button onClick={create} disabled={casesLoading}>{quick ? "Empezar" : "Crear corrida"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

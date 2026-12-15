"use client"

import Link from "next/link"
import { useCallback, useEffect, useState } from "react"
import { LoaderCircle, MoreHorizontal } from "lucide-react"
import { toast } from "sonner"
import { EmptyState, FormField, PageHeader } from "@/components/bits"
import { EnumSelect } from "@/components/enum-select"
import { MissingProject } from "@/components/missing-project"
import { DefectStatusBadge, PriorityMark, SeverityBadge } from "@/components/status-pills"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { parseDefectExternalRef, resolveDefectExternalHref } from "@/lib/defects"
import {
  defectStatusLabel,
  defectStatuses,
  priorities,
  priorityLabel,
  severities,
  severityLabel,
} from "@/lib/labels"
import { fetchAllProjectCases, fetchProjectDefects } from "@/lib/project-lists"
import { upsertWorkspaceEntities } from "@/lib/store"
import { caseCode, defectCode, formatDateTime } from "@/lib/text"
import { useWorkspace } from "@/components/use-workspace"
import { isAuthSessionError } from "@/lib/backend-sync"
import { useRefetchOnModuleEntry } from "@/lib/module-refresh"
import type { Defect, DefectStatus, Priority, Severity } from "@/lib/types"

type DefectOrigin = "exploratoria" | "soporte" | "produccion" | "otro"

const PAGE_SIZE_OPTIONS = [25, 50, 100, 200] as const
const DEFAULT_PAGE_SIZE = 50

const originLabel: Record<Defect["origin"], string> = {
  corrida: "Corrida",
  exploratoria: "Exploratoria",
  soporte: "Soporte",
  produccion: "Producción",
  otro: "Otro",
}

const emptyForm = {
  title: "",
  description: "",
  stepsToReproduce: "",
  expected: "",
  actual: "",
  caseId: "none",
  origin: "exploratoria" as DefectOrigin,
  severity: "mayor" as Severity,
  status: "abierto" as DefectStatus,
  priority: "media" as Priority,
  assigneeId: "none",
  environment: "",
  build: "",
  externalRef: "",
}

function formFromDefect(defect: Defect) {
  return {
    title: defect.title,
    description: defect.description,
    stepsToReproduce: defect.stepsToReproduce,
    expected: defect.expected,
    actual: defect.actual,
    caseId: defect.caseId ?? "none",
    origin: (defect.origin === "corrida" ? "otro" : defect.origin) as DefectOrigin,
    severity: defect.severity,
    status: defect.status,
    priority: defect.priority,
    assigneeId: defect.assigneeId ?? "none",
    environment: defect.environment,
    build: defect.build,
    externalRef: defect.externalUrl || defect.externalId || "",
  }
}

export function DefectsPanel() {
  const { store, data, project } = useWorkspace()
  const [status, setStatus] = useState<DefectStatus | "todos">("todos")
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState<number>(DEFAULT_PAGE_SIZE)
  const [dialogMode, setDialogMode] = useState<"create" | "edit" | null>(null)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [form, setForm] = useState(emptyForm)
  const [pageItems, setPageItems] = useState<Defect[]>([])
  const [total, setTotal] = useState(0)
  const [pageCount, setPageCount] = useState(1)
  const [safePage, setSafePage] = useState(1)
  const [listLoading, setListLoading] = useState(true)
  const [listError, setListError] = useState("")
  const [listRevision, setListRevision] = useState(0)
  const filterKey = `${status}|${String(pageSize)}`
  const [appliedFilter, setAppliedFilter] = useState(filterKey)
  const filtersChanged = appliedFilter !== filterKey
  if (filtersChanged) {
    setAppliedFilter(filterKey)
    setPage(1)
  }

  const projectId = project?.id
  const loadList = useCallback(async () => {
    if (!projectId) return
    setListLoading(true)
    setListError("")
    try {
      // Shell workspace may have empty cases[]; hydrate cases so the Caso column
      // and the create/edit select resolve codes outside open suites.
      const [body] = await Promise.all([
        fetchProjectDefects(projectId, { page, pageSize, status }),
        fetchAllProjectCases(projectId)
          .then((cases) => {
            upsertWorkspaceEntities({ cases })
          })
          .catch((cause) => {
            if (isAuthSessionError(cause)) throw cause
            // Defects list still useful without case labels.
          }),
      ])
      const items = body.items.map((item) => ({
        ...item,
        resolvedAt: item.resolvedAt ?? null,
      }))
      setPageItems(items)
      upsertWorkspaceEntities({ defects: items })
      setTotal(body.total)
      setPageCount(body.pageCount)
      setSafePage(body.page)
      if (body.page !== page) setPage(body.page)
    } catch (cause) {
      if (isAuthSessionError(cause)) return
      setListError(cause instanceof Error ? cause.message : "No se pudieron cargar los defectos.")
      setPageItems([])
      setTotal(0)
      setPageCount(1)
      setSafePage(1)
    } finally {
      setListLoading(false)
    }
  }, [projectId, page, pageSize, status, listRevision])

  useEffect(() => {
    void loadList()
  }, [loadList])

  const bumpListRevision = useCallback(() => {
    setListRevision((value) => value + 1)
  }, [])
  useRefetchOnModuleEntry("defectos", bumpListRevision)

  if (!data || !project) return <MissingProject />

  const members = data.members.filter((item) => item.projectId === project.id)
  const start = (safePage - 1) * pageSize
  const editingDefect =
    editingId == null
      ? undefined
      : pageItems.find((item) => item.id === editingId) ??
        data.defects.find((item) => item.id === editingId)
  const editingResolvedAt = editingDefect?.resolvedAt ?? null
  const statusLocked = dialogMode === "edit" && editingDefect?.status === "resuelto"

  function patchForm(patch: Partial<typeof emptyForm>) {
    setForm((current) => ({ ...current, ...patch }))
  }

  function resetForm() {
    setForm(emptyForm)
    setEditingId(null)
  }

  function openCreate() {
    resetForm()
    setDialogMode("create")
  }

  function openEdit(defect: Defect) {
    upsertWorkspaceEntities({ defects: [defect] })
    setForm(formFromDefect(defect))
    setEditingId(defect.id)
    setDialogMode("edit")
  }

  function closeDialog() {
    setDialogMode(null)
    resetForm()
  }

  function refreshList() {
    setListRevision((value) => value + 1)
  }

  function applyReopen(defectId: string) {
    store.reopenDefect(defectId, "abierto")
    setPageItems((items) =>
      items
        .map((item) =>
          item.id === defectId
            ? { ...item, status: "abierto" as DefectStatus, resolvedAt: null }
            : item,
        )
        .filter((item) => status === "todos" || item.status === status),
    )
    if (status !== "todos" && status !== "abierto") {
      setTotal((value) => Math.max(0, value - 1))
    }
    if (editingId === defectId) patchForm({ status: "abierto" })
    toast.success("Defecto reabierto")
  }

  function saveDefect() {
    try {
      const external = parseDefectExternalRef(form.externalRef)
      if (dialogMode === "edit" && editingId) {
        store.updateDefect(editingId, {
          title: form.title,
          description: form.description,
          stepsToReproduce: form.stepsToReproduce,
          expected: form.expected,
          actual: form.actual,
          caseId: form.caseId === "none" ? null : form.caseId,
          severity: form.severity,
          status: form.status,
          priority: form.priority,
          assigneeId: form.assigneeId === "none" ? null : form.assigneeId,
          environment: form.environment,
          build: form.build,
          externalId: external.externalId,
          externalUrl: external.externalUrl,
        })
        toast.success("Defecto actualizado")
      } else {
        store.createDefect({
          projectId: project!.id,
          caseId: form.caseId === "none" ? null : form.caseId,
          runId: null,
          title: form.title,
          description: form.description,
          stepsToReproduce: form.stepsToReproduce,
          expected: form.expected,
          actual: form.actual,
          severity: form.severity,
          status: form.status,
          priority: form.priority,
          assigneeId: form.assigneeId === "none" ? null : form.assigneeId,
          environment: form.environment,
          build: form.build,
          externalId: external.externalId,
          externalUrl: external.externalUrl,
          origin: form.origin,
        })
        toast.success("Defecto registrado")
      }
      closeDialog()
      refreshList()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "No se pudo guardar")
    }
  }

  return (
    <div className="mx-auto grid w-full min-w-0 max-w-screen-2xl gap-5 p-4 md:p-6">
      <PageHeader
        title="Defectos"
        description="Registra defectos detectados en corridas, pruebas exploratorias, soporte o producción."
        actions={
          <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row">
            <Button onClick={openCreate}>Registrar defecto</Button>
            <div className="w-full min-w-0 sm:w-44">
              <EnumSelect
                ariaLabel="Filtrar por estado"
                value={status}
                onChange={setStatus}
                options={[
                  { value: "todos", label: "Todos" },
                  ...defectStatuses.map((item) => ({ value: item, label: defectStatusLabel[item] })),
                ]}
              />
            </div>
          </div>
        }
      />
      {listError ? (
        <div className="grid gap-3 rounded-xl border p-4">
          <p role="alert" className="text-sm text-destructive">{listError}</p>
          <Button variant="outline" className="w-fit" onClick={() => void loadList()}>
            Reintentar
          </Button>
        </div>
      ) : listLoading && pageItems.length === 0 ? (
        <div className="grid min-h-48 place-items-center">
          <LoaderCircle className="size-6 animate-spin text-muted-foreground" />
        </div>
      ) : total === 0 ? (
        status !== "todos" ? (
          <EmptyState
            title="Ningún defecto en este filtro"
            body="Cambia el estatus o registra uno nuevo."
            action={
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" onClick={() => setStatus("todos")}>
                  Ver todos
                </Button>
                <Button onClick={openCreate}>Registrar defecto</Button>
              </div>
            }
          />
        ) : (
          <EmptyState
            title="Todavía no hay defectos"
            body="Cuando un caso falle en una corrida, puedes registrar el defecto desde el resultado."
            action={<Button onClick={openCreate}>Registrar defecto</Button>}
          />
        )
      ) : (
        <>
          <ul className="w-full min-w-0 divide-y overflow-hidden rounded-xl border bg-card lg:hidden">
            {pageItems.map((defect) => {
              const testCase = data.cases.find((item) => item.id === defect.caseId)
              const assignee = members.find((item) => item.id === defect.assigneeId)
              return (
                <li key={defect.id} className="flex w-full min-w-0 items-start gap-2 p-3">
                  <button
                    type="button"
                    className="min-w-0 flex-1 text-left"
                    onClick={() => openEdit(defect)}
                  >
                    <p className="font-mono text-[11px] text-muted-foreground">
                      {defect.number > 0 ? defectCode(project.key, defect.number) : defect.id}
                    </p>
                    <p className="font-medium break-words">{defect.title}</p>
                    <p className="text-xs break-words text-muted-foreground">
                      {formatDateTime(defect.createdAt)}
                      {assignee ? ` · ${assignee.name}` : ""}
                      {testCase
                        ? ` · ${caseCode(project.key, testCase.number, testCase.idPrefix, testCase.customId)}`
                        : ` · ${originLabel[defect.origin]}`}
                    </p>
                    <div className="mt-2 flex flex-wrap items-center gap-1.5">
                      <SeverityBadge severity={defect.severity} />
                      <DefectStatusBadge status={defect.status} />
                      <PriorityMark priority={defect.priority} />
                      {defect.status === "resuelto" && defect.resolvedAt ? (
                        <span className="text-xs text-muted-foreground">
                          Resuelto {formatDateTime(defect.resolvedAt)}
                        </span>
                      ) : null}
                    </div>
                  </button>
                  <DefectMenu
                    onEdit={() => openEdit(defect)}
                    onReopen={
                      defect.status === "resuelto"
                        ? () => {
                            try {
                              applyReopen(defect.id)
                            } catch (error) {
                              toast.error(error instanceof Error ? error.message : "No se pudo reabrir")
                            }
                          }
                        : undefined
                    }
                    onDelete={() => {
                      store.deleteDefect(defect.id)
                      refreshList()
                    }}
                  />
                </li>
              )
            })}
          </ul>

          <div className="hidden min-w-0 overflow-x-auto rounded-xl border bg-card lg:block">
            <table className="w-full min-w-[960px] text-sm">
              <thead className="border-b bg-muted/50 text-left text-xs text-muted-foreground">
                <tr>
                  <th className="px-3 py-2 font-medium">ID</th>
                  <th className="px-3 py-2 font-medium">Título</th>
                  <th className="px-3 py-2 font-medium">Severidad</th>
                  <th className="px-3 py-2 font-medium">Estado</th>
                  <th className="px-3 py-2 font-medium">Prioridad</th>
                  <th className="px-3 py-2 font-medium">Responsable</th>
                  <th className="px-3 py-2 font-medium">Caso</th>
                  <th className="px-3 py-2 font-medium">Creado</th>
                  <th className="px-3 py-2 font-medium">
                    <span className="sr-only">Acciones</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {pageItems.map((defect) => {
                  const testCase = data.cases.find((item) => item.id === defect.caseId)
                  const run = data.runs.find((item) => item.id === defect.runId)
                  const assignee = members.find((item) => item.id === defect.assigneeId)
                  const externalHref = resolveDefectExternalHref(
                    defect.externalUrl,
                    defect.externalId,
                    project.azureBaseUrl,
                  )
                  return (
                    <tr
                      key={defect.id}
                      className="cursor-pointer border-b last:border-0 hover:bg-muted/40"
                      onClick={() => openEdit(defect)}
                    >
                      <td className="px-3 py-2 font-mono text-xs whitespace-nowrap align-top">
                        <div>{defect.number > 0 ? defectCode(project.key, defect.number) : defect.id}</div>
                        {defect.externalId ? (
                          <div className="text-muted-foreground">Azure #{defect.externalId}</div>
                        ) : null}
                      </td>
                      <td className="px-3 py-2 align-top">
                        <p className="font-medium">{defect.title}</p>
                        <p className="text-xs text-muted-foreground">
                          {originLabel[defect.origin]}
                          {defect.environment ? ` · ${defect.environment}` : ""}
                          {defect.build ? ` · build ${defect.build}` : ""}
                        </p>
                        {externalHref || run ? (
                          <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs">
                            {externalHref ? (
                              <a
                                className="underline-offset-2 hover:underline"
                                href={externalHref}
                                target="_blank"
                                rel="noreferrer"
                                onClick={(event) => event.stopPropagation()}
                              >
                                Enlace externo
                              </a>
                            ) : null}
                            {run ? (
                              <Link
                                className="underline-offset-2 hover:underline"
                                href={`/proyectos/${project.id}/corridas/${run.id}`}
                                onClick={(event) => event.stopPropagation()}
                              >
                                {run.name}
                              </Link>
                            ) : null}
                          </div>
                        ) : null}
                      </td>
                      <td className="px-3 py-2 align-top">
                        <SeverityBadge severity={defect.severity} />
                      </td>
                      <td className="px-3 py-2 align-top" onClick={(event) => event.stopPropagation()}>
                        {defect.status === "resuelto" ? (
                          <div className="grid gap-0.5">
                            <DefectStatusBadge status="resuelto" />
                            {defect.resolvedAt ? (
                              <span className="text-xs text-muted-foreground">
                                {formatDateTime(defect.resolvedAt)}
                              </span>
                            ) : null}
                          </div>
                        ) : (
                          <EnumSelect
                            ariaLabel={`Estado de ${defect.title}`}
                            size="sm"
                            className="w-[8.5rem]"
                            value={defect.status}
                            onChange={(next) => {
                              try {
                                store.updateDefect(defect.id, { status: next })
                                const resolvedAt =
                                  next === "resuelto" ? new Date().toISOString() : defect.resolvedAt
                                setPageItems((items) =>
                                  items
                                    .map((item) =>
                                      item.id === defect.id
                                        ? { ...item, status: next, resolvedAt }
                                        : item,
                                    )
                                    .filter((item) => status === "todos" || item.status === status),
                                )
                                if (status !== "todos" && status !== next) {
                                  setTotal((value) => Math.max(0, value - 1))
                                }
                                toast.success(
                                  next === "resuelto" ? "Defecto marcado como resuelto" : "Defecto actualizado",
                                )
                              } catch (error) {
                                toast.error(error instanceof Error ? error.message : "No se pudo actualizar")
                              }
                            }}
                            options={defectStatuses.map((item) => ({
                              value: item,
                              label: defectStatusLabel[item],
                            }))}
                          />
                        )}
                      </td>
                      <td className="px-3 py-2 align-top">
                        <PriorityMark priority={defect.priority} />
                      </td>
                      <td className="px-3 py-2 align-top text-muted-foreground">
                        {assignee?.name ?? "—"}
                      </td>
                      <td className="px-3 py-2 align-top" onClick={(event) => event.stopPropagation()}>
                        {testCase ? (
                          <Link
                            className="underline-offset-2 hover:underline"
                            href={`/proyectos/${project.id}/casos/${testCase.id}`}
                          >
                            <span className="font-mono text-xs">
                              {caseCode(project.key, testCase.number, testCase.idPrefix, testCase.customId)}
                            </span>
                            <span className="mt-0.5 block max-w-[12rem] truncate text-xs text-muted-foreground">
                              {testCase.title}
                            </span>
                          </Link>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </td>
                      <td className="px-3 py-2 align-top whitespace-nowrap text-xs text-muted-foreground">
                        {formatDateTime(defect.createdAt)}
                      </td>
                      <td className="px-3 py-2 text-right align-top" onClick={(event) => event.stopPropagation()}>
                        <DefectMenu
                          onEdit={() => openEdit(defect)}
                          onReopen={
                            defect.status === "resuelto"
                              ? () => {
                                  try {
                                    applyReopen(defect.id)
                                  } catch (error) {
                                    toast.error(
                                      error instanceof Error ? error.message : "No se pudo reabrir",
                                    )
                                  }
                                }
                              : undefined
                          }
                          onDelete={() => {
                            store.deleteDefect(defect.id)
                            refreshList()
                          }}
                        />
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground">
            <span>
              {total === 0
                ? "0 de 0"
                : `${start + 1}–${Math.min(start + pageSize, total)} de ${total}`}
              {listLoading ? " · Actualizando…" : ""}
            </span>
            <div className="flex flex-wrap items-center gap-2">
              <label className="flex items-center gap-1.5 text-xs">
                <span className="sr-only sm:not-sr-only sm:inline">Mostrar</span>
                <EnumSelect
                  size="sm"
                  ariaLabel="Cantidad por página"
                  className="w-[7.5rem]"
                  value={String(pageSize)}
                  onChange={(value) => {
                    setPageSize(Number(value))
                    setPage(1)
                  }}
                  options={PAGE_SIZE_OPTIONS.map((size) => ({
                    value: String(size),
                    label: `${size} por página`,
                  }))}
                />
              </label>
              <Button
                variant="outline"
                size="sm"
                disabled={safePage <= 1 || listLoading}
                onClick={() => setPage(safePage - 1)}
              >
                Anterior
              </Button>
              <span className="tabular-nums">
                {safePage} / {pageCount}
              </span>
              <Button
                variant="outline"
                size="sm"
                disabled={safePage >= pageCount || listLoading}
                onClick={() => setPage(safePage + 1)}
              >
                Siguiente
              </Button>
            </div>
          </div>
        </>
      )}

      <Dialog
        open={dialogMode !== null}
        onOpenChange={(open) => {
          if (!open) closeDialog()
        }}
      >
        <DialogContent className="flex max-h-[85vh] flex-col gap-0 overflow-hidden border-border/80 bg-card p-0 shadow-2xl sm:max-w-xl">
          <DialogHeader className="shrink-0 border-b border-border/70 px-4 py-4 pr-12">
            <DialogTitle>{dialogMode === "edit" ? "Editar defecto" : "Registrar defecto"}</DialogTitle>
            <DialogDescription>
              {dialogMode === "edit"
                ? "Actualiza el hallazgo y su contexto."
                : "Registra un hallazgo con o sin caso de prueba asociado."}
            </DialogDescription>
          </DialogHeader>
          <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
            <div className="grid gap-3">
              <FormField label="Título">
                <Input value={form.title} onChange={(e) => patchForm({ title: e.target.value })} />
              </FormField>
              <FormField label="Descripción">
                <Textarea
                  value={form.description}
                  onChange={(e) => patchForm({ description: e.target.value })}
                  placeholder="Qué observaste y cómo afecta. Los saltos de línea se conservan."
                />
              </FormField>
              <FormField label="Pasos de reproducción">
                <Textarea
                  value={form.stepsToReproduce}
                  onChange={(e) => patchForm({ stepsToReproduce: e.target.value })}
                  placeholder={"1. …\n2. …"}
                />
              </FormField>
              <div className="grid gap-3 sm:grid-cols-2">
                <FormField label="Resultado actual">
                  <Textarea value={form.actual} onChange={(e) => patchForm({ actual: e.target.value })} />
                </FormField>
                <FormField label="Resultado esperado">
                  <Textarea value={form.expected} onChange={(e) => patchForm({ expected: e.target.value })} />
                </FormField>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <FormField label="Severidad">
                  <EnumSelect
                    ariaLabel="Severidad"
                    value={form.severity}
                    onChange={(severity) => patchForm({ severity })}
                    options={severities.map((item) => ({ value: item, label: severityLabel[item] }))}
                  />
                </FormField>
                <FormField label="Prioridad">
                  <EnumSelect
                    ariaLabel="Prioridad"
                    value={form.priority}
                    onChange={(priority) => patchForm({ priority })}
                    options={priorities.map((item) => ({ value: item, label: priorityLabel[item] }))}
                  />
                </FormField>
                <FormField
                  label="Estatus"
                  hint={
                    statusLocked
                      ? editingResolvedAt
                        ? `Resuelto el ${formatDateTime(editingResolvedAt)}. Usa Reabrir para cambiar el estatus.`
                        : "Resuelto. Usa Reabrir para cambiar el estatus."
                      : undefined
                  }
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="min-w-0 flex-1">
                      <EnumSelect
                        ariaLabel="Estatus"
                        value={form.status}
                        onChange={(next) => patchForm({ status: next })}
                        disabled={statusLocked}
                        options={defectStatuses.map((item) => ({
                          value: item,
                          label: defectStatusLabel[item],
                        }))}
                      />
                    </div>
                    {statusLocked && editingId ? (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          try {
                            applyReopen(editingId)
                          } catch (error) {
                            toast.error(error instanceof Error ? error.message : "No se pudo reabrir")
                          }
                        }}
                      >
                        Reabrir
                      </Button>
                    ) : null}
                  </div>
                </FormField>
                <FormField label="Responsable">
                  <EnumSelect
                    ariaLabel="Responsable"
                    value={form.assigneeId}
                    onChange={(assigneeId) => patchForm({ assigneeId })}
                    options={[
                      { value: "none", label: "Sin responsable" },
                      ...members.map((item) => ({
                        value: item.id,
                        label: item.role ? `${item.name} · ${item.role}` : item.name,
                      })),
                    ]}
                  />
                </FormField>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <FormField label="Entorno">
                  <Input
                    value={form.environment}
                    onChange={(e) => patchForm({ environment: e.target.value })}
                    placeholder="Stage, Producción…"
                  />
                </FormField>
                <FormField label="Build">
                  <Input value={form.build} onChange={(e) => patchForm({ build: e.target.value })} placeholder="1.2.3" />
                </FormField>
              </div>
              <FormField label="Caso relacionado (opcional)">
                <EnumSelect
                  ariaLabel="Caso relacionado"
                  value={form.caseId}
                  onChange={(caseId) => patchForm({ caseId })}
                  options={[
                    { value: "none", label: "Sin caso" },
                    ...data.cases
                      .filter((item) => item.projectId === project.id)
                      .map((item) => ({
                        value: item.id,
                        label: `${caseCode(project.key, item.number, item.idPrefix, item.customId)} · ${item.title}`,
                      })),
                  ]}
                />
              </FormField>
              {dialogMode === "create" ? (
                <FormField label="Origen">
                  <EnumSelect
                    value={form.origin}
                    onChange={(origin) => patchForm({ origin })}
                    options={[
                      { value: "exploratoria", label: "Prueba exploratoria" },
                      { value: "soporte", label: "Soporte" },
                      { value: "produccion", label: "Producción" },
                      { value: "otro", label: "Otro" },
                    ]}
                  />
                </FormField>
              ) : null}
              <FormField
                label="Enlace o ID de Azure (opcional)"
                hint={
                  project.azureBaseUrl
                    ? "URL completa o solo el número del work item; con la URL base de Azure del proyecto el número ya abre el enlace."
                    : "Pega la URL completa, o solo el número si ya configuraste la URL base de Azure en Configuración del proyecto."
                }
              >
                <Input
                  value={form.externalRef}
                  onChange={(e) => patchForm({ externalRef: e.target.value })}
                  placeholder="URL completa o número de work item (ej. 321)"
                />
              </FormField>
            </div>
          </div>
          <DialogFooter className="mx-0 mb-0 shrink-0 rounded-none">
            <Button variant="outline" onClick={closeDialog}>
              Cancelar
            </Button>
            <Button onClick={saveDefect}>
              {dialogMode === "edit" ? "Guardar cambios" : "Guardar defecto"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

function DefectMenu({
  onEdit,
  onReopen,
  onDelete,
}: {
  onEdit: () => void
  onReopen?: () => void
  onDelete: () => void
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon-sm" aria-label="Acciones del defecto">
          <MoreHorizontal />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={onEdit}>Editar</DropdownMenuItem>
        {onReopen ? <DropdownMenuItem onSelect={onReopen}>Reabrir</DropdownMenuItem> : null}
        <DropdownMenuSeparator />
        <DropdownMenuItem variant="destructive" onSelect={onDelete}>
          Eliminar
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

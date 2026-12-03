"use client"

import { useState } from "react"
import { MoreHorizontal } from "lucide-react"
import { toast } from "sonner"
import { EmptyState, FormField, PageHeader, reportError } from "@/components/bits"
import { MissingProject } from "@/components/missing-project"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { useWorkspace } from "@/components/use-workspace"
import { syncAzureRequirements } from "@/lib/azure-sync"
import { isAuthSessionError, isBackendReady } from "@/lib/backend-sync"
import { parseDefectExternalRef, resolveDefectExternalHref } from "@/lib/defects"
import { upsertWorkspaceEntities } from "@/lib/store"
import { formatDateTime } from "@/lib/text"

/** Same Azure/absolute rules as defects: never use a bare id or host-without-scheme as href. */
function resolveRequirementExternalHref(
  externalUrl: string,
  key: string,
  azureBaseUrl?: string,
): string | null {
  const parsed = parseDefectExternalRef(externalUrl)
  const numericKey = /^\d+$/.test(key.trim()) ? key.trim() : ""
  return resolveDefectExternalHref(
    parsed.externalUrl,
    parsed.externalId || numericKey || undefined,
    azureBaseUrl,
  )
}

export function RequirementsPanel() {
  const { store, data, project } = useWorkspace()
  const [key, setKey] = useState("")
  const [title, setTitle] = useState("")
  const [url, setUrl] = useState("")
  const [description, setDescription] = useState("")
  const [syncing, setSyncing] = useState(false)
  if (!data || !project) return <MissingProject />
  const requirements = (data.requirements ?? []).filter((item) => item.projectId === project.id)

  function create() {
    try {
      const external = parseDefectExternalRef(url)
      const externalUrl = external.externalUrl || external.externalId
      const nextKey = key.trim() || external.externalId
      store.createRequirement({
        projectId: project!.id,
        key: nextKey,
        title,
        externalUrl,
        description,
      })
      setKey("")
      setTitle("")
      setUrl("")
      setDescription("")
      toast.success("Requisito agregado")
    } catch (error) {
      reportError(error)
    }
  }

  async function syncFromAzure() {
    if (!isBackendReady()) {
      toast.error("El backend no está listo. Configura PAT y URL base en Configuración del proyecto.")
      return
    }
    setSyncing(true)
    try {
      const result = await syncAzureRequirements(project!.id)
      if (result.items?.length) upsertWorkspaceEntities({ requirements: result.items })
      toast.success(
        `Azure: ${result.imported} nuevos, ${result.updated} actualizados` +
          (result.linkedCases || result.linkedDefects
            ? ` · ${result.linkedCases} casos / ${result.linkedDefects} defectos con mismo ID`
            : ""),
      )
    } catch (error) {
      if (!isAuthSessionError(error)) reportError(error)
    } finally {
      setSyncing(false)
    }
  }

  return (
    <div className="mx-auto grid w-full min-w-0 max-w-screen-2xl gap-5 p-4 md:p-6">
      <PageHeader
        title="Requisitos"
        description="Registra historias y requisitos y relaciónalos con casos. Importa o actualiza desde Azure DevOps con la URL base y el PAT del proyecto."
        actions={
          <Button variant="outline" onClick={() => void syncFromAzure()} disabled={syncing}>
            {syncing ? "Sincronizando…" : "Sincronizar Azure"}
          </Button>
        }
      />
      <section className="grid min-w-0 gap-4 rounded-2xl border border-border/80 bg-card p-4 shadow-lg shadow-slate-900/[0.035] sm:grid-cols-2 sm:p-5 lg:p-6">
        <FormField label="ID externo">
          <Input value={key} onChange={(e) => setKey(e.target.value)} placeholder="US-123 o 5652" />
        </FormField>
        <FormField label="Título">
          <Input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="El cliente puede pagar con tarjeta"
          />
        </FormField>
        <FormField
          label="Enlace o ID de Azure"
          hint={
            project.azureBaseUrl
              ? "URL completa o solo el número del work item; con la URL base de Azure del proyecto el número ya abre el enlace."
              : "Pega la URL completa, o solo el número si ya configuraste la URL base de Azure en Configuración del proyecto."
          }
        >
          <Input
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="URL completa o número de work item (ej. 321)"
          />
        </FormField>
        <FormField label="Descripción">
          <Textarea value={description} onChange={(e) => setDescription(e.target.value)} />
        </FormField>
        <div>
          <Button onClick={create}>Agregar requisito</Button>
        </div>
      </section>

      {requirements.length === 0 ? (
        <EmptyState
          title="Aún no hay requisitos"
          body="Agrega una historia o requisito y después relaciónalo desde el editor de casos."
        />
      ) : (
        <>
          <ul className="w-full min-w-0 divide-y overflow-hidden rounded-xl border bg-card lg:hidden">
            {requirements.map((item) => {
              const count = data.cases.filter((testCase) =>
                (testCase.requirementIds ?? []).includes(item.id),
              ).length
              const externalHref = resolveRequirementExternalHref(
                item.externalUrl,
                item.key,
                project.azureBaseUrl,
              )
              return (
                <li key={item.id} className="flex w-full min-w-0 items-start gap-2 p-3">
                  <div className="min-w-0 flex-1">
                    <p className="font-mono text-[11px] text-muted-foreground">
                      {item.key || item.id}
                    </p>
                    <p className="font-medium break-words">{item.title}</p>
                    <p className="text-xs break-words text-muted-foreground">
                      {count} {count === 1 ? "caso vinculado" : "casos vinculados"}
                      {item.description ? ` · ${item.description}` : ""}
                    </p>
                    {externalHref ? (
                      <a
                        className="mt-1 inline-block text-xs underline-offset-2 hover:underline"
                        href={externalHref}
                        target="_blank"
                        rel="noreferrer"
                      >
                        Enlace externo
                      </a>
                    ) : null}
                  </div>
                  <RequirementMenu
                    onDelete={() => {
                      store.deleteRequirement(item.id)
                      toast.success("Requisito eliminado")
                    }}
                  />
                </li>
              )
            })}
          </ul>

          <div className="hidden min-w-0 overflow-x-auto rounded-xl border bg-card lg:block">
            <table className="w-full min-w-[720px] text-sm">
              <thead className="border-b bg-muted/50 text-left text-xs text-muted-foreground">
                <tr>
                  <th className="px-3 py-2 font-medium">ID</th>
                  <th className="px-3 py-2 font-medium">Título</th>
                  <th className="px-3 py-2 font-medium">Casos</th>
                  <th className="px-3 py-2 font-medium">Enlace</th>
                  <th className="px-3 py-2 font-medium">Creado</th>
                  <th className="px-3 py-2 font-medium">
                    <span className="sr-only">Acciones</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {requirements.map((item) => {
                  const count = data.cases.filter((testCase) =>
                    (testCase.requirementIds ?? []).includes(item.id),
                  ).length
                  const externalHref = resolveRequirementExternalHref(
                    item.externalUrl,
                    item.key,
                    project.azureBaseUrl,
                  )
                  return (
                    <tr key={item.id} className="border-b last:border-0 hover:bg-muted/40">
                      <td className="px-3 py-2 font-mono text-xs whitespace-nowrap align-top">
                        {item.key || "—"}
                      </td>
                      <td className="px-3 py-2 align-top">
                        <p className="font-medium">{item.title}</p>
                        {item.description ? (
                          <p className="mt-0.5 max-w-md truncate text-xs text-muted-foreground">
                            {item.description}
                          </p>
                        ) : null}
                      </td>
                      <td className="px-3 py-2 align-top tabular-nums text-muted-foreground">
                        {count}
                      </td>
                      <td className="px-3 py-2 align-top">
                        {externalHref ? (
                          <a
                            className="text-xs underline-offset-2 hover:underline"
                            href={externalHref}
                            target="_blank"
                            rel="noreferrer"
                          >
                            Enlace externo
                          </a>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </td>
                      <td className="px-3 py-2 align-top whitespace-nowrap text-xs text-muted-foreground">
                        {formatDateTime(item.createdAt)}
                      </td>
                      <td className="px-3 py-2 text-right align-top">
                        <RequirementMenu
                          onDelete={() => {
                            store.deleteRequirement(item.id)
                            toast.success("Requisito eliminado")
                          }}
                        />
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  )
}

function RequirementMenu({ onDelete }: { onDelete: () => void }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon-sm" aria-label="Acciones del requisito">
          <MoreHorizontal />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem variant="destructive" onSelect={onDelete}>
          Eliminar
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

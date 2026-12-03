"use client"

import { useCallback, useEffect, useState } from "react"
import { toast } from "sonner"
import { FormField, PageHeader, reportError } from "@/components/bits"
import { MissingProject } from "@/components/missing-project"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  clearAzureProjectPat,
  fetchAzureProjectStatus,
  saveAzureProjectPat,
  syncAzureRequirements,
  type AzureProjectStatus,
} from "@/lib/azure-sync"
import { isAuthSessionError, isBackendReady } from "@/lib/backend-sync"
import { setModuleEditorDirty } from "@/lib/module-refresh"
import { upsertWorkspaceEntities } from "@/lib/store"
import { formatDateTime } from "@/lib/text"
import { useWorkspace } from "@/components/use-workspace"

export function ProjectSettingsPanel() {
  const { store, project } = useWorkspace()
  const [draft, setDraft] = useState<{
    projectId: string
    urls: { local: string; stage: string; production: string }
    azureBaseUrl: string
  } | null>(null)
  const [patDraft, setPatDraft] = useState("")
  const [azureStatus, setAzureStatus] = useState<AzureProjectStatus | null>(null)
  const [azureBusy, setAzureBusy] = useState(false)
  const [azureLoading, setAzureLoading] = useState(false)

  const currentUrls = project?.environments ?? { local: "", stage: "", production: "" }
  const currentAzure = project?.azureBaseUrl ?? ""
  const urls = project && draft?.projectId === project.id ? draft.urls : currentUrls
  const azureBaseUrl = project && draft?.projectId === project.id ? draft.azureBaseUrl : currentAzure
  const dirty = Boolean(
    project &&
      (JSON.stringify(urls) !== JSON.stringify(currentUrls) ||
        azureBaseUrl.trim().replace(/\/+$/, "") !== currentAzure.trim().replace(/\/+$/, "")),
  )

  const loadAzureStatus = useCallback(async () => {
    if (!project?.id || !isBackendReady()) {
      setAzureStatus(null)
      return
    }
    setAzureLoading(true)
    try {
      setAzureStatus(await fetchAzureProjectStatus(project.id))
    } catch (error) {
      if (isAuthSessionError(error)) return
      setAzureStatus(null)
    } finally {
      setAzureLoading(false)
    }
  }, [project?.id])

  useEffect(() => {
    void loadAzureStatus()
  }, [loadAzureStatus])

  useEffect(() => {
    setModuleEditorDirty("project-settings", dirty)
    return () => setModuleEditorDirty("project-settings", false)
  }, [dirty])

  if (!project) return <MissingProject />

  const activeProject = project

  function updateUrls(patch: Partial<typeof currentUrls>) {
    setDraft({ projectId: activeProject.id, urls: { ...urls, ...patch }, azureBaseUrl })
  }

  function updateAzure(value: string) {
    setDraft({ projectId: activeProject.id, urls, azureBaseUrl: value })
  }

  function save() {
    try {
      store.updateProjectEnvironments(activeProject.id, urls)
      store.updateProjectAzureBaseUrl(activeProject.id, azureBaseUrl)
      toast.success("Configuración actualizada")
      setDraft({ projectId: activeProject.id, urls, azureBaseUrl: azureBaseUrl.trim().replace(/\/+$/, "") })
      void loadAzureStatus()
    } catch (error) {
      reportError(error)
    }
  }

  async function savePat() {
    if (!patDraft.trim()) {
      toast.error("Escribe el PAT de Azure DevOps.")
      return
    }
    setAzureBusy(true)
    try {
      const next = await saveAzureProjectPat(activeProject.id, patDraft)
      setAzureStatus(next)
      setPatDraft("")
      toast.success("PAT guardado de forma segura")
    } catch (error) {
      if (!isAuthSessionError(error)) reportError(error)
    } finally {
      setAzureBusy(false)
    }
  }

  async function clearPat() {
    setAzureBusy(true)
    try {
      const next = await clearAzureProjectPat(activeProject.id)
      setAzureStatus(next)
      setPatDraft("")
      toast.success("PAT eliminado")
    } catch (error) {
      if (!isAuthSessionError(error)) reportError(error)
    } finally {
      setAzureBusy(false)
    }
  }

  async function syncRequirements() {
    setAzureBusy(true)
    try {
      if (dirty) {
        store.updateProjectEnvironments(activeProject.id, urls)
        store.updateProjectAzureBaseUrl(activeProject.id, azureBaseUrl)
        setDraft({
          projectId: activeProject.id,
          urls,
          azureBaseUrl: azureBaseUrl.trim().replace(/\/+$/, ""),
        })
      }
      const result = await syncAzureRequirements(activeProject.id)
      if (result.items?.length) {
        upsertWorkspaceEntities({ requirements: result.items })
      }
      setAzureStatus(await fetchAzureProjectStatus(activeProject.id))
      toast.success(
        `Azure: ${result.imported} nuevos, ${result.updated} actualizados` +
          (result.linkedCases || result.linkedDefects
            ? ` · ${result.linkedCases} casos / ${result.linkedDefects} defectos con mismo ID`
            : ""),
      )
    } catch (error) {
      if (!isAuthSessionError(error)) reportError(error)
    } finally {
      setAzureBusy(false)
    }
  }

  const summary = azureStatus?.lastSyncSummary

  return (
    <div className="mx-auto grid w-full min-w-0 max-w-screen-xl gap-5 p-4 md:p-6">
      <PageHeader
        title="Configuración del proyecto"
        description={`Configura el sitio, Azure DevOps y los ambientes que usarán las corridas y el paquete de Playwright de ${activeProject.name}.`}
        actions={
          <Button onClick={save} disabled={!dirty}>
            Guardar cambios
          </Button>
        }
      />
      <section className="grid gap-4 rounded-xl border bg-card p-4 md:p-6">
        <div>
          <h2 className="text-base font-medium">Sitio y ambientes</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Guarda las URLs de local, Stage y Producción. Se agregan al manifiesto que exportas para el agente de
            Playwright.
          </p>
        </div>
        <div className="grid gap-4 md:grid-cols-2">
          <FormField label="Desarrollo / local" htmlFor="environment-local">
            <Input
              id="environment-local"
              type="url"
              value={urls.local}
              placeholder="http://localhost:3000"
              onChange={(event) => updateUrls({ local: event.target.value })}
            />
          </FormField>
          <FormField label="Stage" htmlFor="environment-stage">
            <Input
              id="environment-stage"
              type="url"
              value={urls.stage}
              placeholder="https://stage.ejemplo.com"
              onChange={(event) => updateUrls({ stage: event.target.value })}
            />
          </FormField>
          <FormField label="Producción" htmlFor="environment-production">
            <Input
              id="environment-production"
              type="url"
              value={urls.production}
              placeholder="https://www.ejemplo.com"
              onChange={(event) => updateUrls({ production: event.target.value })}
            />
          </FormField>
        </div>
        <p className="text-xs text-muted-foreground">
          No agregues usuarios, contraseñas, tokens ni parámetros secretos a estas URLs. El exportador omite
          credenciales, query string y fragmento.
        </p>
      </section>
      <section className="grid gap-4 rounded-xl border bg-card p-4 md:p-6">
        <div>
          <h2 className="text-base font-medium">Azure DevOps</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            URL base del proyecto y PAT cifrado en el servidor. Con la URL, un defecto o requisito con solo el
            número del work item abre el enlace; con el PAT puedes importar/actualizar requisitos desde Azure.
          </p>
        </div>
        <FormField label="URL base del proyecto" htmlFor="azure-base-url">
          <Input
            id="azure-base-url"
            type="url"
            value={azureBaseUrl}
            placeholder="https://dev.azure.com/mi-org/mi-proyecto"
            onChange={(event) => updateAzure(event.target.value)}
          />
        </FormField>
        <p className="text-xs text-muted-foreground">
          Se arma como <span className="font-mono">…/_workitems/edit/&lt;número&gt;</span>. También acepta una
          base que ya termine en <span className="font-mono">/_workitems/edit</span>. Guarda los cambios de URL
          con el botón superior antes de sincronizar si la modificaste.
        </p>
        <FormField
          label="Personal Access Token (PAT)"
          htmlFor="azure-pat"
          hint={
            azureLoading
              ? "Comprobando estado del PAT…"
              : azureStatus?.hasPat
                ? `PAT guardado${azureStatus.patUpdatedAt ? ` · ${formatDateTime(azureStatus.patUpdatedAt)}` : ""}. No se muestra de nuevo; escribe uno nuevo para reemplazarlo.`
                : "El PAT se cifra en el servidor (AES-256-GCM) y nunca vuelve al navegador."
          }
        >
          <Input
            id="azure-pat"
            type="password"
            autoComplete="new-password"
            value={patDraft}
            placeholder={azureStatus?.hasPat ? "••••••••••••••••" : "Pega el PAT aquí"}
            onChange={(event) => setPatDraft(event.target.value)}
          />
        </FormField>
        <div className="rounded-lg border border-border/70 bg-muted/30 p-3 text-xs text-muted-foreground">
          <p className="font-medium text-foreground">Alcances del PAT</p>
          <ul className="mt-2 list-disc space-y-1 pl-4">
            <li>
              <span className="font-mono text-[11px]">Work Items → Read</span> (alcance{" "}
              <span className="font-mono text-[11px]">vso.work</span>): mínimo para importar/actualizar
              requisitos.
            </li>
            <li>Organización o proyecto: el token debe poder leer el proyecto de la URL base.</li>
            <li>No hace falta Code, Build ni Graph para esta sync de requisitos.</li>
          </ul>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="button" onClick={() => void savePat()} disabled={azureBusy || !patDraft.trim()}>
            Guardar PAT
          </Button>
          <Button
            type="button"
            variant="outline"
            onClick={() => void clearPat()}
            disabled={azureBusy || !azureStatus?.hasPat}
          >
            Quitar PAT
          </Button>
          <Button
            type="button"
            variant="secondary"
            onClick={() => void syncRequirements()}
            disabled={azureBusy || azureLoading}
          >
            Importar / actualizar requisitos
          </Button>
        </div>
        {summary ? (
          <p className="text-xs text-muted-foreground">
            Última sync
            {azureStatus?.lastSyncAt ? ` ${formatDateTime(azureStatus.lastSyncAt)}` : ""}:{" "}
            {summary.imported ?? 0} nuevos, {summary.updated ?? 0} actualizados, {summary.fetched ?? 0} leídos
            en Azure
            {summary.linkedCases || summary.linkedDefects
              ? ` · coincidencias naturales: ${summary.linkedCases ?? 0} casos, ${summary.linkedDefects ?? 0} defectos`
              : ""}
            .
          </p>
        ) : null}
      </section>
      <section className="grid gap-2 rounded-xl border bg-card p-4 md:p-6">
        <h2 className="text-base font-medium">Credenciales de prueba</h2>
        <p className="text-sm text-muted-foreground">
          La app no almacena contraseñas ni cookies de prueba. Configura credenciales como variables secretas del
          repositorio o del pipeline de CI; si Playwright necesita una sesión, guarda el storageState en un
          archivo excluido de Git.
        </p>
      </section>
    </div>
  )
}

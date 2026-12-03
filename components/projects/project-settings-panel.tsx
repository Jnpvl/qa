"use client"

import { useEffect, useState } from "react"
import { toast } from "sonner"
import { FormField, PageHeader, reportError } from "@/components/bits"
import { MissingProject } from "@/components/missing-project"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { setModuleEditorDirty } from "@/lib/module-refresh"
import { useWorkspace } from "@/components/use-workspace"

export function ProjectSettingsPanel() {
  const { store, project } = useWorkspace()
  const [draft, setDraft] = useState<{
    projectId: string
    urls: { local: string; stage: string; production: string }
    azureBaseUrl: string
  } | null>(null)

  const currentUrls = project?.environments ?? { local: "", stage: "", production: "" }
  const currentAzure = project?.azureBaseUrl ?? ""
  const urls = project && draft?.projectId === project.id ? draft.urls : currentUrls
  const azureBaseUrl = project && draft?.projectId === project.id ? draft.azureBaseUrl : currentAzure
  const dirty = Boolean(
    project &&
      (JSON.stringify(urls) !== JSON.stringify(currentUrls) ||
        azureBaseUrl.trim().replace(/\/+$/, "") !== currentAzure.trim().replace(/\/+$/, "")),
  )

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
    } catch (error) {
      reportError(error)
    }
  }

  return (
    <div className="mx-auto grid w-full min-w-0 max-w-screen-xl gap-5 p-4 md:p-6">
      <PageHeader
        title="Configuración del proyecto"
        description={`Configura el sitio, Azure DevOps y los ambientes que usarán las corridas y el paquete de Playwright de ${activeProject.name}.`}
        actions={<Button onClick={save} disabled={!dirty}>Guardar cambios</Button>}
      />
      <section className="grid gap-4 rounded-xl border bg-card p-4 md:p-6">
        <div>
          <h2 className="text-base font-medium">Sitio y ambientes</h2>
          <p className="mt-1 text-sm text-muted-foreground">Guarda las URLs de local, Stage y Producción. Se agregan al manifiesto que exportas para el agente de Playwright.</p>
        </div>
        <div className="grid gap-4 md:grid-cols-2">
          <FormField label="Desarrollo / local" htmlFor="environment-local">
            <Input id="environment-local" type="url" value={urls.local} placeholder="http://localhost:3000" onChange={(event) => updateUrls({ local: event.target.value })} />
          </FormField>
          <FormField label="Stage" htmlFor="environment-stage">
            <Input id="environment-stage" type="url" value={urls.stage} placeholder="https://stage.ejemplo.com" onChange={(event) => updateUrls({ stage: event.target.value })} />
          </FormField>
          <FormField label="Producción" htmlFor="environment-production">
            <Input id="environment-production" type="url" value={urls.production} placeholder="https://www.ejemplo.com" onChange={(event) => updateUrls({ production: event.target.value })} />
          </FormField>
        </div>
        <p className="text-xs text-muted-foreground">No agregues usuarios, contraseñas, tokens ni parámetros secretos a estas URLs. El exportador omite credenciales, query string y fragmento.</p>
      </section>
      <section className="grid gap-4 rounded-xl border bg-card p-4 md:p-6">
        <div>
          <h2 className="text-base font-medium">Azure DevOps</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            URL base del proyecto en Azure. Con esto, un defecto o requisito con solo el número del work item (p. ej. 5652) abre el enlace correcto.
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
          Se arma como <span className="font-mono">…/_workitems/edit/&lt;número&gt;</span>. También acepta una base que ya termine en <span className="font-mono">/_workitems/edit</span>.
        </p>
      </section>
      <section className="grid gap-2 rounded-xl border bg-card p-4 md:p-6">
        <h2 className="text-base font-medium">Credenciales de prueba</h2>
        <p className="text-sm text-muted-foreground">La app no almacena contraseñas ni cookies. Configura credenciales como variables secretas del repositorio o del pipeline de CI; si Playwright necesita una sesión, guarda el storageState en un archivo excluido de Git.</p>
      </section>
    </div>
  )
}

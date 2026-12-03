"use client"

import { useCallback, useEffect, useState } from "react"
import { LoaderCircle, Save, Users } from "lucide-react"
import { toast } from "sonner"
import { useAuth } from "@/components/auth/auth-provider"
import { EmptyState, PageHeader } from "@/components/bits"
import { MissingProject } from "@/components/missing-project"
import { Button } from "@/components/ui/button"
import { useWorkspace } from "@/components/use-workspace"
import { authenticatedJson, isAuthSessionError } from "@/lib/backend-sync"
import { useRefetchOnModuleEntry } from "@/lib/module-refresh"
import { replaceWorkspaceMembers } from "@/lib/store"

type ProjectMembers = {
  canManage: boolean
  members: Array<{ id: string; name: string; email?: string; role: string }>
  assignedIds: string[]
}

export function MembersPanel() {
  const auth = useAuth()
  const { data, project } = useWorkspace()
  const [team, setTeam] = useState<ProjectMembers | null>(null)
  const [selected, setSelected] = useState<string[]>([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")
  const canManage = auth.user?.role === "owner"

  const projectId = project?.id
  const load = useCallback(async () => {
    if (!projectId) return
    setLoading(true)
    setError("")
    try {
      const body = await authenticatedJson<ProjectMembers>(`/api/v1/projects/${encodeURIComponent(projectId)}/members`)
      setTeam(body)
      setSelected(body.assignedIds)
    } catch (cause) {
      if (isAuthSessionError(cause)) return
      setError(cause instanceof Error ? cause.message : "No se pudo cargar el equipo del proyecto.")
    } finally {
      setLoading(false)
    }
  }, [projectId])

  useEffect(() => { void load() }, [load])
  useRefetchOnModuleEntry("equipo", load)

  function syncLocalMembers(body: ProjectMembers) {
    if (!project || !data) return
    const others = data.members.filter((item) => item.projectId !== project.id)
    const assigned = new Set(body.assignedIds)
    const next = body.members
      .filter((member) => assigned.has(member.id))
      .map((member) => ({
        id: member.id,
        projectId: project.id,
        name: member.name,
        role: member.role,
      }))
    replaceWorkspaceMembers([...others, ...next])
  }

  async function save() {
    if (!project) return
    setSaving(true)
    try {
      const body = await authenticatedJson<ProjectMembers>(`/api/v1/projects/${encodeURIComponent(project.id)}/members`, {
        method: "PUT",
        body: JSON.stringify({ memberIds: selected }),
      })
      setTeam(body)
      setSelected(body.assignedIds)
      syncLocalMembers(body)
      toast.success("Asignaciones del proyecto guardadas")
    } catch (cause) {
      if (isAuthSessionError(cause)) return
      toast.error(cause instanceof Error ? cause.message : "No se pudieron guardar las asignaciones.")
    } finally {
      setSaving(false)
    }
  }

  if (!project) return <MissingProject />
  if (loading) return <div className="grid min-h-48 place-items-center"><LoaderCircle className="size-6 animate-spin text-muted-foreground" /></div>

  const assignedCount = team ? selected.length : 0
  const orgCount = team?.members.length ?? 0

  return (
    <div className="mx-auto grid w-full min-w-0 max-w-screen-xl gap-5 p-4 md:p-6">
      <PageHeader
        title="Equipo del proyecto"
        description={
          canManage
            ? "Marca quién de la organización trabaja en este proyecto. Ser miembro de la organización no basta: sin casilla marcada no ven este proyecto. Tú, como propietario, sigues viendo todos."
            : "Personas de la organización asignadas a este proyecto. Si no apareces aquí, pide al propietario que te asigne."
        }
        actions={<Users className="size-5 text-muted-foreground" />}
      />
      {error ? <div className="grid gap-3 rounded-xl border p-4"><p role="alert" className="text-sm text-destructive">{error}</p><Button variant="outline" onClick={() => void load()}>Reintentar</Button></div> : null}
      {!error && orgCount === 0 ? (
        <EmptyState
          title="Aún no hay personas en la organización"
          body={canManage ? "Invita gente en Organización. Después vuelve aquí para asignarlas a este proyecto." : "Pide al propietario que invite personas a la organización y te asigne a este proyecto."}
        />
      ) : null}
      {!error && orgCount > 0 ? (
        <section className="grid gap-3 rounded-xl border bg-card p-4">
          <div className="rounded-lg border border-dashed bg-muted/20 px-3 py-2 text-sm text-muted-foreground">
            <p>
              <span className="font-medium text-foreground">Organización</span> = cuenta e invitaciones.{" "}
              <span className="font-medium text-foreground">Este proyecto</span> = solo quienes están marcados abajo ({assignedCount} de {orgCount}).
            </p>
          </div>
          {canManage ? (
            <p className="text-xs text-muted-foreground">Marca las casillas y guarda. Los no marcados siguen en la organización, pero no entran a este proyecto.</p>
          ) : null}
          <div className="grid gap-2">
            {team?.members.map((member) => {
              const assigned = selected.includes(member.id)
              return (
                <label
                  key={member.id}
                  className={`flex cursor-pointer items-center gap-3 rounded-lg border px-3 py-3 ${assigned ? "border-primary/40 bg-primary/5" : ""}`}
                >
                  {canManage ? (
                    <input
                      type="checkbox"
                      checked={assigned}
                      onChange={(event) =>
                        setSelected((current) =>
                          event.target.checked
                            ? [...current, member.id]
                            : current.filter((id) => id !== member.id),
                        )
                      }
                    />
                  ) : null}
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">{member.name}</span>
                    <span className="block text-xs text-muted-foreground">{member.email ?? roleName(member.role)}</span>
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {canManage
                      ? assigned
                        ? "Asignado al proyecto"
                        : "Solo organización"
                      : "Asignado al proyecto"}
                  </span>
                </label>
              )
            })}
          </div>
          {canManage ? (
            <Button
              className="mt-1 w-fit"
              disabled={saving || sameMembers(selected, team?.assignedIds ?? [])}
              onClick={() => void save()}
            >
              {saving ? <LoaderCircle className="animate-spin" /> : <Save />}
              Guardar asignaciones del proyecto
            </Button>
          ) : null}
        </section>
      ) : null}
    </div>
  )
}

function roleName(role: string) {
  if (role === "owner") return "Propietario"
  return "Miembro"
}

function sameMembers(left: string[], right: string[]) {
  return left.length === right.length && left.every((id) => right.includes(id))
}

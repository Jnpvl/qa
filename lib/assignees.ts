import type { Member } from "@/lib/types"

export type AssigneePerson = {
  id: string
  name: string
  role?: string
}

/** Project members plus the signed-in user when they are missing (solo tester / owner). */
export function projectAssigneePeople(
  members: Member[],
  projectId: string,
  self?: AssigneePerson | null,
): AssigneePerson[] {
  const people = members
    .filter((item) => item.projectId === projectId)
    .map((item) => ({ id: item.id, name: item.name, role: item.role }))
  if (self?.id && !people.some((item) => item.id === self.id)) {
    people.unshift({ id: self.id, name: self.name, role: self.role ?? "owner" })
  }
  return people
}

export function assigneeSelectOptions(
  people: AssigneePerson[],
  emptyLabel = "Sin responsable",
  selfId?: string | null,
) {
  return [
    { value: "ninguno", label: emptyLabel },
    ...people.map((item) => {
      const mine = selfId && item.id === selfId
      const base = item.role ? `${item.name} · ${item.role}` : item.name
      return { value: item.id, label: mine ? `Yo · ${item.name}` : base }
    }),
  ]
}

export function assigneeName(
  people: AssigneePerson[],
  assigneeId: string | null | undefined,
  fallback = "Sin responsable",
) {
  if (!assigneeId) return fallback
  return people.find((item) => item.id === assigneeId)?.name ?? fallback
}

export function runListStatus(run: {
  status: string
  closeType?: string | null
  stats?: { pending?: number }
}) {
  if (run.status !== "cerrada") {
    const pending = run.stats?.pending ?? 0
    if (pending > 0) return { key: "en_progreso" as const, label: "En progreso", action: "Continuar" as const }
    return { key: "en_progreso" as const, label: "En progreso", action: "Ejecutar" as const }
  }
  if (run.closeType === "parcial") {
    return { key: "parcial" as const, label: "Parcial", action: "Reanudar" as const }
  }
  return { key: "cerrada" as const, label: "Cerrada", action: "Ver" as const }
}

import type { Metadata } from "next"
import { ProjectList } from "@/components/projects/project-list"

export const metadata: Metadata = {
  title: "Proyectos",
  description: "Organiza casos de prueba, corridas y defectos en un espacio de trabajo para tu equipo de QA.",
}

/** Exact `/proyectos` must not fall through to `[projectId]="proyectos"`. */
export default function ProyectosIndexPage() {
  return <ProjectList />
}

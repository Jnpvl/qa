import type { Metadata } from "next"
import { CasesWorkspace } from "@/components/cases/cases-workspace"

export const metadata: Metadata = { title: "Casos" }

// Client Providers/AppShell gate pages; skip instant-nav validation noise.
export const instant = false

export default function CasesPage() {
  return <CasesWorkspace />
}

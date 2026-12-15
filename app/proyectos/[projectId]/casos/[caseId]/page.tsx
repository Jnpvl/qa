import type { Metadata } from "next"
import { CaseEditor } from "@/components/cases/case-editor"

export const metadata: Metadata = { title: "Caso" }

// Page is only reached through client Providers/AppShell; skip instant-nav validation.
export const instant = false

export default function CasePage() {
  return <CaseEditor />
}

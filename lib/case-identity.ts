import { effectiveSuitePrefix } from "./suites"
import type { Suite } from "./types"

/**
 * Case codes are assigned at creation. Editing a case in the same suite keeps
 * the stored prefix even if the suite tree would compute a different one now.
 * Moving to another suite still takes that suite's current prefix.
 */
export function idPrefixForCaseUpdate(
  existing: { suiteId: string; idPrefix?: string },
  nextSuiteId: string,
  suites: Suite[],
) {
  if (existing.suiteId === nextSuiteId) return existing.idPrefix
  return effectiveSuitePrefix(suites, nextSuiteId)
}

/** Normalize Azure/Jira-style external refs so a bare work-item number is not used as href. */
export function parseDefectExternalRef(raw: string): { externalUrl: string; externalId: string } {
  const value = raw.trim()
  if (!value) return { externalUrl: "", externalId: "" }

  if (/^https?:\/\//i.test(value)) {
    return { externalUrl: value, externalId: extractWorkItemId(value) }
  }

  if (/^\d+$/.test(value)) {
    return { externalUrl: "", externalId: value }
  }

  // Host/path without scheme (e.g. dev.azure.com/org/project/_workitems/edit/321)
  if (/^(?:[\w.-]+\.)+[a-z]{2,}([/:?]|$)/i.test(value) || value.includes("dev.azure.com") || value.includes("visualstudio.com")) {
    const withScheme = `https://${value.replace(/^\/\//, "")}`
    return { externalUrl: withScheme, externalId: extractWorkItemId(withScheme) }
  }

  return { externalUrl: value, externalId: "" }
}

/** Build a work-item href from project Azure base + bare id (e.g. https://dev.azure.com/org/proj + 5652). */
export function azureWorkItemHref(azureBaseUrl: string | undefined, workItemId: string): string | null {
  const base = azureBaseUrl?.trim().replace(/\/+$/, "") ?? ""
  const id = workItemId.trim()
  if (!base || !/^\d+$/.test(id)) return null
  if (!/^https?:\/\//i.test(base)) return null
  if (/\/_workitems\/edit$/i.test(base)) return `${base}/${id}`
  return `${base}/_workitems/edit/${id}`
}

export function resolveDefectExternalHref(
  externalUrl: string,
  externalId?: string,
  azureBaseUrl?: string,
): string | null {
  const url = externalUrl.trim()
  if (/^https?:\/\//i.test(url)) return url
  const id = (externalId?.trim() || (/^\d+$/.test(url) ? url : "")).trim()
  if (id) {
    const fromBase = azureWorkItemHref(azureBaseUrl, id)
    if (fromBase) return fromBase
  }
  return null
}

function extractWorkItemId(url: string) {
  const match =
    /\/_workitems\/edit\/(\d+)/i.exec(url) ||
    /[?&]id=(\d+)/i.exec(url) ||
    /\/edit\/(\d+)(?:[/?#]|$)/i.exec(url)
  return match?.[1] ?? ""
}

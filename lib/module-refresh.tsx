"use client"

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react"
import { usePathname } from "next/navigation"
import { isAuthSessionError, reloadWorkspaceFromBackend } from "@/lib/backend-sync"
import { applyWorkspaceShell } from "@/lib/store"

export const MODULE_REFRESH_EVENT = "qa-module-refresh"

type RefreshReason = "navigate" | "focus" | "visibility"

type RefreshDetail = {
  pathname: string
  reason: RefreshReason
  module: string
}

const ModuleRefreshContext = createContext(0)

const dirtyOwners = new Set<string>()

/** Register a dirty editor so soft workspace reloads do not clobber in-progress drafts. */
export function setModuleEditorDirty(ownerId: string, dirty: boolean) {
  if (dirty) dirtyOwners.add(ownerId)
  else dirtyOwners.delete(ownerId)
}

export function hasDirtyModuleEditors() {
  return dirtyOwners.size > 0
}

/** Stable module id for project subroutes (`casos`, `defectos`, …) and top-level app pages. */
export function moduleKeyFromPath(pathname: string): string | null {
  if (!pathname || pathname === "/" || pathname === "/ingresar" || pathname === "/registro") return null
  const projectModule = pathname.match(/^\/proyectos\/[^/]+\/([^/]+)/)
  if (projectModule) return projectModule[1]
  if (/^\/proyectos\/[^/]+\/?$/.test(pathname)) return "proyecto"
  if (pathname === "/proyectos" || pathname.startsWith("/proyectos/")) return "proyectos"
  const top = pathname.split("/").filter(Boolean)[0]
  return top ?? null
}

async function softReloadWorkspace() {
  if (hasDirtyModuleEditors()) return
  try {
    const remote = await reloadWorkspaceFromBackend()
    if (!remote || hasDirtyModuleEditors()) return
    applyWorkspaceShell(remote)
  } catch (cause) {
    if (isAuthSessionError(cause)) return
    // Soft failure: list panels still invalidate via epoch.
  }
}

/**
 * Pathname-driven refresh for Next Activity / cacheComponents soft navigations.
 * Bumps an epoch (list invalidation) and optionally soft-reloads workspace.
 * Also listens for tab focus / visibilitychange (debounced).
 */
export function ModuleRefreshProvider({ children }: { children: ReactNode }) {
  const pathname = usePathname()
  const [epoch, setEpoch] = useState(0)
  const prevPath = useRef<string | undefined>(undefined)
  const pathnameRef = useRef(pathname)
  const lastWindowRefresh = useRef(0)

  pathnameRef.current = pathname

  const trigger = useCallback((reason: RefreshReason, path = pathnameRef.current) => {
    const module = moduleKeyFromPath(path)
    if (!module) return
    setEpoch((value) => value + 1)
    if (typeof window !== "undefined") {
      window.dispatchEvent(
        new CustomEvent(MODULE_REFRESH_EVENT, {
          detail: { pathname: path, reason, module } satisfies RefreshDetail,
        }),
      )
    }
    void softReloadWorkspace()
  }, [])

  useEffect(() => {
    if (prevPath.current === undefined) {
      prevPath.current = pathname
      return
    }
    if (pathname !== prevPath.current && moduleKeyFromPath(pathname)) {
      trigger("navigate", pathname)
    }
    prevPath.current = pathname
  }, [pathname, trigger])

  useEffect(() => {
    const maybeRefresh = (reason: "focus" | "visibility") => {
      if (!moduleKeyFromPath(pathnameRef.current)) return
      const now = Date.now()
      if (now - lastWindowRefresh.current < 1500) return
      lastWindowRefresh.current = now
      trigger(reason)
    }
    const onVisibility = () => {
      if (document.visibilityState === "visible") maybeRefresh("visibility")
    }
    const onFocus = () => maybeRefresh("focus")
    document.addEventListener("visibilitychange", onVisibility)
    window.addEventListener("focus", onFocus)
    return () => {
      document.removeEventListener("visibilitychange", onVisibility)
      window.removeEventListener("focus", onFocus)
    }
  }, [trigger])

  return <ModuleRefreshContext.Provider value={epoch}>{children}</ModuleRefreshContext.Provider>
}

export function useModuleRefreshEpoch() {
  return useContext(ModuleRefreshContext)
}

/**
 * Re-run `refetch` when the shared module-refresh epoch bumps while this module is active.
 * Skips the provider's initial mount so panels keep their own first-load effect.
 */
export function useRefetchOnModuleEntry(moduleId: string, refetch: () => void) {
  const epoch = useModuleRefreshEpoch()
  const pathname = usePathname()
  const skipFirst = useRef(true)

  useEffect(() => {
    if (skipFirst.current) {
      skipFirst.current = false
      return
    }
    if (moduleKeyFromPath(pathname) !== moduleId) return
    refetch()
  }, [epoch, moduleId, pathname, refetch])
}

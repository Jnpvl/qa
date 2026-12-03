"use client"

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react"
import { apiBase } from "@/lib/api-url"

export type WorkspaceUser = {
  id: string
  name: string
  email: string
  organizationId: string
  organizationName: string
  role: "owner" | "admin" | "member"
}

type SessionResponse = { accessToken: string; user: WorkspaceUser }
type AuthContextValue = {
  ready: boolean
  authenticated: boolean
  user: WorkspaceUser | null
  invitationToken: string | null
  error: string | null
  login: (email: string, password: string) => Promise<void>
  register: (input: { name: string; email: string; password: string; organizationName?: string; invitationToken?: string }) => Promise<void>
  updateOrganizationName: (name: string) => void
  logout: () => void
  getAccessToken: () => Promise<string>
}

const AuthContext = createContext<AuthContextValue | null>(null)
const tokenKey = "qa.auth.token"

/** Read persisted token; migrate sessionStorage → localStorage once so tab close keeps the session. */
function readStoredToken(): string | null {
  const fromLocal = window.localStorage.getItem(tokenKey)
  if (fromLocal) return fromLocal
  const fromSession = window.sessionStorage.getItem(tokenKey)
  if (!fromSession) return null
  window.localStorage.setItem(tokenKey, fromSession)
  window.sessionStorage.removeItem(tokenKey)
  return fromSession
}

function writeStoredToken(value: string) {
  window.localStorage.setItem(tokenKey, value)
  window.sessionStorage.removeItem(tokenKey)
}

function clearStoredToken() {
  window.localStorage.removeItem(tokenKey)
  window.sessionStorage.removeItem(tokenKey)
}

class AuthRequestError extends Error {
  readonly status: number
  constructor(status: number, message: string) {
    super(message)
    this.name = "AuthRequestError"
    this.status = status
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${apiBase}/api/v1/auth${path}`, {
    ...init,
    headers: { "Content-Type": "application/json", ...init?.headers },
    cache: "no-store",
  })
  const body = await response.json().catch(() => ({})) as { message?: string | string[] }
  if (!response.ok) {
    const message = Array.isArray(body.message) ? body.message[0] : body.message || "No fue posible conectar con el servicio de acceso."
    throw new AuthRequestError(response.status, message)
  }
  return body as T
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false)
  const [user, setUser] = useState<WorkspaceUser | null>(null)
  const [token, setToken] = useState<string | null>(null)
  const [invitationToken, setInvitationToken] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    void (async () => {
      const invite = new URLSearchParams(window.location.search).get("invite")
      if (active) setInvitationToken(invite)
      const savedToken = readStoredToken()
      if (savedToken) {
        try {
          const currentUser = await request<WorkspaceUser>("/me", { headers: { Authorization: `Bearer ${savedToken}` } })
          if (active) { setToken(savedToken); setUser(currentUser) }
        } catch (cause) {
          // Expired/invalid tokens must clear silently so WorkspaceGate sends the user to login,
          // not the generic "No se pudo conectar" screen.
          clearStoredToken()
          if (active && cause instanceof AuthRequestError && cause.status !== 401) {
            setError(cause.message)
          }
        }
      }
      if (active) setReady(true)
    })()
    return () => { active = false }
  }, [])

  const acceptSession = useCallback((response: SessionResponse) => {
    writeStoredToken(response.accessToken)
    setToken(response.accessToken)
    setUser(response.user)
    setError(null)
  }, [])

  const login = useCallback(async (email: string, password: string) => {
    acceptSession(await request<SessionResponse>("/login", { method: "POST", body: JSON.stringify({ email, password }) }))
  }, [acceptSession])

  const register = useCallback(async (input: { name: string; email: string; password: string; organizationName?: string; invitationToken?: string }) => {
    acceptSession(await request<SessionResponse>("/register", { method: "POST", body: JSON.stringify(input) }))
    setInvitationToken(null)
    const url = new URL(window.location.href)
    url.searchParams.delete("invite")
    window.history.replaceState({}, "", url.toString())
  }, [acceptSession])

  const logout = useCallback(() => {
    clearStoredToken()
    setToken(null)
    setUser(null)
  }, [])

  const updateOrganizationName = useCallback((name: string) => {
    setUser((current) => current ? { ...current, organizationName: name } : current)
  }, [])

  const getAccessToken = useCallback(async () => {
    if (!token) throw new Error("Inicia sesión para continuar.")
    return token
  }, [token])

  const value = useMemo<AuthContextValue>(() => ({
    ready,
    authenticated: Boolean(user && token),
    user,
    invitationToken,
    error,
    login,
    register,
    updateOrganizationName,
    logout,
    getAccessToken,
  }), [ready, user, token, invitationToken, error, login, register, updateOrganizationName, logout, getAccessToken])

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth() {
  const value = useContext(AuthContext)
  if (!value) throw new Error("useAuth debe usarse dentro de AuthProvider.")
  return value
}

#!/usr/bin/env node
/**
 * One-shot restore of two Matco V2 case prefixes renamed by the save bug.
 *
 * Dry-run (default): login, GET the two cases, write a local backup, print the plan.
 * Apply: APPLY=1 node scripts/restore-renamed-case-codes.mjs
 *
 * Required env:
 *   QA_EMAIL, QA_PASSWORD
 * Optional:
 *   QA_API_BASE  default https://qa-wheat-mu.vercel.app
 *   BACKUP_DIR   default ./backups
 */

import { mkdir, writeFile } from "node:fs/promises"
import path from "node:path"
import {
  PROJECT_ID,
  TARGETS,
  caseCode,
  otherFieldsChanged,
  planRestore,
  snapshotCase,
} from "./restore-renamed-case-codes.lib.mjs"

const apiBase = (process.env.QA_API_BASE ?? "https://qa-wheat-mu.vercel.app").replace(/\/$/, "")
const apply = process.env.APPLY === "1"
const backupDir = process.env.BACKUP_DIR ?? path.join(process.cwd(), "backups")

function fail(message) {
  console.error(message)
  process.exit(1)
}

async function request(pathname, { token, method = "GET", body } = {}) {
  const response = await fetch(`${apiBase}${pathname}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  })
  const payload = await response.json().catch(() => ({}))
  if (!response.ok) {
    const message = Array.isArray(payload.message) ? payload.message[0] : payload.message
    throw new Error(`${method} ${pathname} -> ${response.status} ${message || response.statusText}`)
  }
  return payload
}

async function login() {
  const email = process.env.QA_EMAIL?.trim()
  const password = process.env.QA_PASSWORD ?? ""
  if (!email || !password) fail("Faltan QA_EMAIL y QA_PASSWORD.")
  const session = await request("/api/v1/auth/login", {
    method: "POST",
    body: { email, password },
  })
  if (!session?.accessToken) fail("El login no devolvió accessToken.")
  return session.accessToken
}

async function readCase(token, caseId) {
  const body = await request(`/api/v1/projects/${encodeURIComponent(PROJECT_ID)}/cases/${encodeURIComponent(caseId)}`, {
    token,
  })
  return body.item
}

async function readRevision(token) {
  const body = await request("/api/v1/workspace?mode=shell", { token })
  if (!Number.isInteger(body?.revision)) fail("El workspace no devolvió revision.")
  return body.revision
}

async function assertCodeFree(token, target, currentId) {
  const query = new URLSearchParams({ q: target.toCode, page: "1", pageSize: "50" })
  const body = await request(`/api/v1/projects/${encodeURIComponent(PROJECT_ID)}/cases?${query}`, { token })
  const clash = (body.items ?? []).find((item) => caseCode(item).toUpperCase() === target.toCode && item.id !== currentId)
  if (clash) fail(`Ya existe ${target.toCode} en ${clash.id}. No se aplicó ningún cambio.`)
}

async function main() {
  const token = await login()
  const before = []
  for (const target of TARGETS) {
    before.push({ target, item: await readCase(token, target.id) })
  }

  await mkdir(backupDir, { recursive: true })
  const stamp = new Date().toISOString().replace(/[:.]/g, "-")
  const backupPath = path.join(backupDir, `case-prefix-restore-${stamp}.json`)
  await writeFile(
    backupPath,
    JSON.stringify(
      {
        savedAt: new Date().toISOString(),
        apiBase,
        projectId: PROJECT_ID,
        cases: before.map(({ item }) => snapshotCase(item)),
      },
      null,
      2,
    ),
  )
  console.log(`Respaldo: ${backupPath}`)

  const plans = before.map(({ target, item }) => {
    const plan = planRestore(item, target)
    if (!plan.ok) fail(plan.reason)
    console.log(`${target.id}: ${caseCode(item)} -> ${target.toCode} (${plan.action})`)
    return { target, item, plan }
  })

  for (const { target, item, plan } of plans) {
    if (plan.action === "patch") await assertCodeFree(token, target, item.id)
  }

  if (!apply) {
    console.log("Dry-run: no se escribió nada. Para aplicar: APPLY=1")
    return
  }

  let revision = await readRevision(token)
  for (const { target, plan } of plans) {
    if (plan.action !== "patch") continue
    const result = await request(
      `/api/v1/projects/${encodeURIComponent(PROJECT_ID)}/cases/${encodeURIComponent(target.id)}`,
      {
        token,
        method: "PATCH",
        body: { item: { idPrefix: target.toPrefix }, expectedRevision: revision },
      },
    )
    if (!Number.isInteger(result?.revision)) fail(`PATCH de ${target.id} no devolvió revision.`)
    revision = result.revision
    console.log(`Actualizado ${target.id} a ${target.toPrefix} (revision ${revision})`)
  }

  for (const { target, item } of before) {
    const after = await readCase(token, target.id)
    if (caseCode(after) !== target.toCode) {
      fail(`Verificación falló: ${target.id} quedó en ${caseCode(after)}, se esperaba ${target.toCode}.`)
    }
    if (Number(after.number) !== target.number) {
      fail(`Verificación falló: ${target.id} cambió de número.`)
    }
    if (otherFieldsChanged(item, after)) {
      fail(`Verificación falló: ${target.id} cambió un campo distinto de idPrefix.`)
    }
    console.log(`OK ${target.id}: ${target.toCode}, número ${after.number}, resto igual.`)
  }
}

main().catch((error) => fail(error instanceof Error ? error.message : String(error)))

export const PROJECT_ID = "prj_mwxzupfv2"

export const TARGETS = [
  {
    id: "cse_mwy1k80s1s",
    number: 19,
    fromPrefix: "SITIO",
    toPrefix: "INICIO",
    fromCode: "SITIO-019",
    toCode: "INICIO-019",
  },
  {
    id: "cse_mwy4746i42",
    number: 77,
    fromPrefix: "SITIO",
    toPrefix: "EQUIPO-USADO",
    fromCode: "SITIO-077",
    toCode: "EQUIPO-USADO-077",
  },
]

export function caseCode(item) {
  const customId = typeof item?.customId === "string" ? item.customId.trim() : ""
  if (customId) return customId
  const prefix = typeof item?.idPrefix === "string" ? item.idPrefix.trim() : ""
  const number = Number(item?.number ?? 0)
  return `${prefix || "CASO"}-${String(number).padStart(3, "0")}`
}

export function snapshotCase(item) {
  const copy = { ...item }
  delete copy.lastResult
  return copy
}

export function otherFieldsChanged(before, after) {
  const left = snapshotCase(before)
  const right = snapshotCase(after)
  delete left.idPrefix
  delete right.idPrefix
  return JSON.stringify(left) !== JSON.stringify(right)
}

export function planRestore(item, target) {
  if (!item || String(item.id ?? "") !== target.id) {
    return { ok: false, reason: `No encontramos el caso ${target.id}.` }
  }
  if (String(item.projectId ?? "") !== PROJECT_ID) {
    return { ok: false, reason: `${target.id} no pertenece a ${PROJECT_ID}.` }
  }
  if (Number(item.number) !== target.number) {
    return { ok: false, reason: `${target.id} tiene número ${item.number}, se esperaba ${target.number}.` }
  }
  if (typeof item.customId === "string" && item.customId.trim()) {
    return { ok: false, reason: `${target.id} tiene customId; el código visible no depende del prefijo.` }
  }

  const prefix = typeof item.idPrefix === "string" ? item.idPrefix.trim().toUpperCase() : ""
  const code = caseCode(item)
  if (prefix === target.toPrefix && code === target.toCode) {
    return { ok: true, action: "skip", reason: `${target.id} ya está en ${target.toCode}.` }
  }
  if (prefix !== target.fromPrefix || code !== target.fromCode) {
    return {
      ok: false,
      reason: `${target.id} está en ${code} (prefijo ${prefix || "vacío"}); se esperaba ${target.fromCode} o ${target.toCode}.`,
    }
  }
  return { ok: true, action: "patch", fromCode: code, toCode: target.toCode, toPrefix: target.toPrefix }
}

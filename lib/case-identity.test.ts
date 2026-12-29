import assert from "node:assert/strict"
import { describe, it } from "node:test"
import { idPrefixForCaseUpdate } from "./case-identity"
import { effectiveSuitePrefix } from "./suites"
import { caseCode } from "./text"
import type { Suite } from "./types"

const projectId = "prj_mwxzupfv2"

const suites: Suite[] = [
  { id: "sui_sitio", projectId, parentId: null, name: "Sitio", description: "", order: 0 },
  { id: "sui_inicio", projectId, parentId: "sui_sitio", name: "Inicio", description: "", order: 0 },
  { id: "sui_refacciones", projectId, parentId: "sui_inicio", name: "Refacciones", description: "", order: 0 },
  { id: "sui_equipo", projectId, parentId: "sui_sitio", name: "Equipo usado", description: "", order: 1 },
]

describe("idPrefixForCaseUpdate", () => {
  it("keeps INICIO-019 when editing a nested case without moving it", () => {
    const existing = { suiteId: "sui_refacciones", idPrefix: "INICIO", number: 19 }
    assert.equal(effectiveSuitePrefix(suites, existing.suiteId), "SITIO")

    const nextPrefix = idPrefixForCaseUpdate(existing, existing.suiteId, suites)
    assert.equal(nextPrefix, "INICIO")
    assert.equal(caseCode("QA", existing.number, nextPrefix), "INICIO-019")
  })

  it("keeps EQUIPO-USADO-077 when the nested suite has no prefix of its own", () => {
    const existing = { suiteId: "sui_equipo", idPrefix: "EQUIPO-USADO", number: 77 }
    assert.equal(effectiveSuitePrefix(suites, existing.suiteId), "SITIO")

    const nextPrefix = idPrefixForCaseUpdate(existing, existing.suiteId, suites)
    assert.equal(caseCode("QA", existing.number, nextPrefix), "EQUIPO-USADO-077")
  })

  it("still takes the destination suite prefix when the case is moved", () => {
    const existing = { suiteId: "sui_refacciones", idPrefix: "INICIO" }
    assert.equal(idPrefixForCaseUpdate(existing, "sui_equipo", suites), "SITIO")
  })
})

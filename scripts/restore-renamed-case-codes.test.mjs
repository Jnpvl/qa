import assert from "node:assert/strict"
import { describe, it } from "node:test"
import { otherFieldsChanged, planRestore, TARGETS } from "./restore-renamed-case-codes.lib.mjs"

const inicio = TARGETS[0]
const equipo = TARGETS[1]

describe("planRestore", () => {
  it("plans a prefix-only restore for SITIO-019", () => {
    const plan = planRestore(
      { id: inicio.id, projectId: "prj_mwxzupfv2", number: 19, idPrefix: "SITIO", title: "Inicio" },
      inicio,
    )
    assert.equal(plan.ok, true)
    assert.equal(plan.action, "patch")
    assert.equal(plan.toPrefix, "INICIO")
  })

  it("skips a case that is already restored", () => {
    const plan = planRestore(
      { id: equipo.id, projectId: "prj_mwxzupfv2", number: 77, idPrefix: "EQUIPO-USADO" },
      equipo,
    )
    assert.equal(plan.ok, true)
    assert.equal(plan.action, "skip")
  })

  it("refuses a case whose number or current code does not match", () => {
    assert.equal(
      planRestore({ id: inicio.id, projectId: "prj_mwxzupfv2", number: 20, idPrefix: "SITIO" }, inicio).ok,
      false,
    )
    assert.equal(
      planRestore({ id: inicio.id, projectId: "prj_mwxzupfv2", number: 19, idPrefix: "REFACCIONES" }, inicio).ok,
      false,
    )
  })

  it("detects changes outside idPrefix", () => {
    const before = { id: inicio.id, number: 19, idPrefix: "SITIO", title: "A", suiteId: "sui_1" }
    assert.equal(otherFieldsChanged(before, { ...before, idPrefix: "INICIO" }), false)
    assert.equal(otherFieldsChanged(before, { ...before, idPrefix: "INICIO", title: "B" }), true)
  })
})

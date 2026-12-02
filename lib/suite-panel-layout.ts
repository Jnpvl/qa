/** Suites panel ↔ main app sidebar layout coupling. */

export const SUITE_PANEL_WIDTH_EVENT = "qa-suite-panel-width"

/** Collapse the main nav once Suites exceeds the previous hard max. */
export const SUITE_SIDEBAR_COLLAPSE_AT = 420

/** Restore with hysteresis so drag near the threshold does not flicker. */
export const SUITE_SIDEBAR_EXPAND_BELOW = 400

export type SuitePanelWidthDetail = {
  width: number
}

export function publishSuitePanelWidth(width: number) {
  if (typeof window === "undefined") return
  window.dispatchEvent(
    new CustomEvent<SuitePanelWidthDetail>(SUITE_PANEL_WIDTH_EVENT, {
      detail: { width },
    }),
  )
}

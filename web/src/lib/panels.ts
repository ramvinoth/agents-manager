/**
 * Which panel the dock shows, decided from the user's stored choice and what
 * this deployment can embed.
 *
 * Pure so the default and the fallbacks are unit-tested without a browser; the
 * layout store only reads localStorage and applies the answer.
 *
 * THE DESKTOP OPENS BY DEFAULT. A deployment that embeds a desktop (vcode
 * containers, where the desktop is the browser the agent drives) is used with
 * the desktop and the agent side by side, so a user who has never picked a
 * panel gets that layout rather than an empty dock and a menu to discover.
 *
 * "Never chosen" and "closed" are therefore different states and are stored
 * differently: no key at all is never chosen, PANEL_NONE is an explicit close.
 * Collapsing them — which removing the key on close used to do — would reopen
 * the desktop on every load for a user who keeps closing it.
 */

/** The panels the dock can show. One name for the union so adding a panel is a
 *  single edit rather than a hunt through every place the literals were spelled out. */
export type PanelKind = "terminal" | "browser" | "desktop"

const PANEL_KINDS: readonly PanelKind[] = ["terminal", "browser", "desktop"]

/** Stored when the user closes the dock, so the close is remembered. */
export const PANEL_NONE = "none"

/** localStorage is user-writable and outlives any rename of these values, so a
 *  stored panel is validated rather than cast — an unknown one opens nothing. */
export function parsePanel(stored: string | null): PanelKind | null {
  return PANEL_KINDS.includes(stored as PanelKind) ? (stored as PanelKind) : null
}

/**
 * The panel to show once it is known whether a desktop can be embedded.
 *
 * A stored desktop choice with no desktop available shows nothing but is NOT
 * overwritten: the desktop is per-host, so switching to a host without one and
 * back must restore it rather than leave the user to reopen it.
 */
export function resolvePanel(stored: string | null, desktopAvailable: boolean): PanelKind | null {
  const wanted = stored === null ? (desktopAvailable ? "desktop" : null) : parsePanel(stored)
  return wanted === "desktop" && !desktopAvailable ? null : wanted
}

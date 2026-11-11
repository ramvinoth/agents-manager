import { PANEL_NONE, parsePanel, resolvePanel } from "./panels.ts"

let pass = 0, fail = 0
function eq(label: string, got: unknown, want: unknown) {
  if (JSON.stringify(got) === JSON.stringify(want)) pass++
  else { fail++; console.log(`FAIL ${label}: got ${JSON.stringify(got)} want ${JSON.stringify(want)}`) }
}

// --- parsePanel: localStorage is user-writable, so only known kinds survive ---
eq("parse terminal", parsePanel("terminal"), "terminal")
eq("parse desktop", parsePanel("desktop"), "desktop")
eq("parse absent", parsePanel(null), null)
eq("parse explicit close", parsePanel(PANEL_NONE), null)
eq("parse unknown", parsePanel("canvas"), null)

// --- never chosen: the desktop is the default where one exists ---
eq("never chosen, desktop available → desktop", resolvePanel(null, true), "desktop")
eq("never chosen, no desktop → nothing", resolvePanel(null, false), null)

// --- an explicit close is respected, desktop or not ---
eq("closed, desktop available → nothing", resolvePanel(PANEL_NONE, true), null)
eq("closed, no desktop → nothing", resolvePanel(PANEL_NONE, false), null)

// --- a chosen panel wins over the default ---
eq("terminal chosen, desktop available → terminal", resolvePanel("terminal", true), "terminal")
eq("browser chosen, no desktop → browser", resolvePanel("browser", false), "browser")

// --- a desktop choice needs a desktop, but is kept for a host that has one ---
eq("desktop chosen, available → desktop", resolvePanel("desktop", true), "desktop")
eq("desktop chosen, unavailable → nothing", resolvePanel("desktop", false), null)

// --- garbage in storage is a choice of nothing, not a reason to default ---
eq("unknown stored, desktop available → nothing", resolvePanel("canvas", true), null)

console.log(`panels: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)

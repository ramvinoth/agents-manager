import assert from "node:assert/strict"
import { capabilityContext, createCapabilityRequests, refreshModelsOnOpen, retainModelChoices } from "./modelRefresh.ts"

const calls: boolean[] = []
const load = async (refresh: boolean) => { calls.push(refresh) }
refreshModelsOnOpen(false, "claude", load)
refreshModelsOnOpen(true, "copilot", load)
assert.deepEqual(calls, [])
refreshModelsOnOpen(true, "claude", load)
assert.deepEqual(calls, [true])

const context = { currentSessionPath: "chat", currentHost: "local", currentAgent: "claude" }
const key = capabilityContext(context)
assert.notEqual(key, capabilityContext({ ...context, currentHost: "remote" }))
assert.notEqual(key, capabilityContext({ ...context, currentAgent: "copilot" }))
assert.notEqual(key, capabilityContext({ ...context, currentSessionPath: "other" }))

const request = createCapabilityRequests()
let release!: () => void
let rows = ["old"]
const first = request(key, false, async (current) => {
  await new Promise<void>((resolve) => { release = resolve })
  if (current()) rows = ["stale"]
})
await request(key, true, async (current) => { if (current()) rows = ["claude-new", "gpt-new", "gemini-new"] })
release()
await first
assert.deepEqual(rows, ["claude-new", "gpt-new", "gemini-new"])
const previous = { models: [{ v: "old", label: "Old" }] }
assert.deepEqual(retainModelChoices(previous, { models: [], modelsError: "offline" }).models, previous.models)
assert.deepEqual(retainModelChoices(previous, { models: [], modelsError: "" }).models, [])

let count = 0
const pending = request(key, true, async () => {
  count++
  await new Promise<void>((resolve) => { release = resolve })
})
const duplicate = request(key, true, async () => { count++ })
assert.equal(pending, duplicate)
assert.equal(count, 1)
release()
await pending
await request(key, true, async () => { count++ })
assert.equal(count, 2)
const returnToChat = createCapabilityRequests()
let finishOld!: () => void
const oldVisit = returnToChat("a", true, async (current) => {
  await new Promise<void>((resolve) => { finishOld = resolve })
  assert.equal(current(), false)
})
await returnToChat("b", true, async () => {})
let refreshedReturn = false
await returnToChat("a", true, async (current) => { refreshedReturn = current() })
assert.equal(refreshedReturn, true)
finishOld()
await oldVisit
console.log("modelRefresh: open refresh, context isolation, late responses, retained choices and deduplication pass")

// Refreshes are scoped to a chat/host/harness. A late response must never
// replace another chat's catalogue; repeated opens share an in-flight request.
export function capabilityContext(state: { currentSessionPath: string | null; currentHost: string; currentAgent: string }): string {
  return JSON.stringify([state.currentSessionPath, state.currentHost, state.currentAgent])
}

export function createCapabilityRequests() {
  let latest = 0
  const refreshing = new Map<string, { id: number; request: Promise<void> }>()
  return (key: string, refresh: boolean, run: (isLatest: () => boolean) => Promise<void>): Promise<void> => {
    const pending = refreshing.get(key)
    if (pending?.id === latest) return pending.request
    const id = ++latest
    const request = run(() => id === latest).finally(() => {
      if (refreshing.get(key)?.id === id) refreshing.delete(key)
    })
    if (refresh) refreshing.set(key, { id, request })
    return request
  }
}

export function retainModelChoices<T extends { models?: { v: string; label: string }[]; modelsError?: string }>(previous: T, incoming: T): T {
  return incoming.modelsError && !incoming.models?.length
    ? { ...incoming, models: previous.models }
    : incoming
}

export function refreshModelsOnOpen(open: boolean, agent: string, load: (refresh: boolean) => Promise<void>) {
  if (open && agent === "claude") void load(true)
}

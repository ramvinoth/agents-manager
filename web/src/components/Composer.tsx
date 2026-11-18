import { useEffect, useMemo, useRef, useState } from "react"
import { Send, Square, X, Undo2, CheckCircle2, AlertCircle, Bookmark, Zap, ListPlus, Terminal, File, Folder, Plus, Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Badge } from "@/components/ui/badge"
import { cn } from "@/lib/utils"
import { useStore, useAgentLabel } from "@/store"
import { DEFAULT_PERM_MODE } from "@/store/chat"
import { api } from "@/lib/api"
import { UPLOAD_NAME, UPLOAD_PARENT, UPLOAD_DIR, uniqueName, withAttachments } from "@/lib/attach"
import { applyMention, hashTerm, type HashTerm } from "@/lib/fileMention"
import { userHistory, walksHistory, stepHistory, searchHistory } from "@/lib/composerHistory"
import { refreshModelsOnOpen } from "@/lib/modelRefresh"

// Model + permission options are per-agent. Claude uses --permission-mode +
// its model aliases; Copilot maps to native --mode (interactive/plan/autopilot)
// and its own model ids (the CLI can't enumerate models, so this is curated).
// The first entry of each list is that agent's default.
const PERM_MODES_CLAUDE = [
  { v: DEFAULT_PERM_MODE, label: "Bypass" },
  { v: "acceptEdits", label: "Accept edits" },
  { v: "default", label: "Ask" },
  { v: "plan", label: "Plan" },
]
const PERM_MODES_COPILOT = [
  { v: "autopilot", label: "Autopilot" },
  { v: "plan", label: "Plan" },
]
// Fallback only: what Claude offers when no gateway is configured, so the
// picker still works on a plain Anthropic login. When caps.models is non-empty
// these aliases are DROPPED — a gateway serves full ids like "claude-opus-5.5"
// and does not answer to "opus", so offering them would be offering dead entries.
const MODELS_CLAUDE_FALLBACK = [
  { v: "default", label: "Default model" },
  { v: "opus", label: "Opus" },
  { v: "sonnet", label: "Sonnet" },
  { v: "haiku", label: "Haiku" },
]
const CLAUDE_ALIASES = ["opus", "sonnet", "haiku"]
// Copilot's selectable models are fetched dynamically per-plan from its /models
// API (see caps.models) — a Pro/Pro+ account's Opus/GPT-5 appear automatically,
// a free plan returns none (only Default + Auto apply). "Custom model ID…" is
// the escape hatch for any id not surfaced. "" omits --model (CLI default).
const CUSTOM_MODEL = "__custom__"
const MODELS_COPILOT_BASE = [
  { v: "default", label: "Default model" },
  { v: "auto", label: "Auto (Copilot picks)" },
]

const SELECT_TRIGGER =
  "h-7 w-auto gap-1 rounded-md border-0 bg-transparent px-2 text-xs text-muted-foreground shadow-none transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-0 dark:bg-transparent dark:hover:bg-accent [&_svg]:size-3 [&_svg]:opacity-70"

function StatusLine() {
  const status = useStore((s) => s.chatStatus)
  // The "running" state is shown as a spinner in the transcript, not here.
  if (!status || status.kind === "running") return null
  const Icon = status.kind === "done" ? CheckCircle2 : AlertCircle
  return (
    <div
      className={cn(
        "mb-2 flex items-center gap-2 text-xs",
        status.kind === "error" ? "text-destructive" : "text-muted-foreground"
      )}
    >
      <Icon className="size-3.5" />
      {status.text}
    </div>
  )
}

function QueueRow() {
  const queue = useStore((s) => s.queue)
  const removeQueued = useStore((s) => s.removeQueued)
  if (!queue.length) return null
  return (
    <div className="mb-2 flex flex-wrap gap-1.5">
      {queue.map((q, i) => (
        <Badge key={i} variant="secondary" className="max-w-64 gap-1 font-normal">
          <span className="truncate">{q}</span>
          <button
            onClick={() => removeQueued(i)}
            title="Back to the composer to edit"
            aria-label="Back to the composer to edit"
            className="shrink-0 hover:text-foreground"
          >
            <Undo2 className="size-3" />
          </button>
        </Badge>
      ))}
    </div>
  )
}

function StashButton({
  text,
  onRestore,
  onStashCurrent,
}: {
  text: string
  onRestore: (s: string) => void
  onStashCurrent: () => void
}) {
  const stash = useStore((s) => s.stash)
  const removeStash = useStore((s) => s.removeStash)
  const [open, setOpen] = useState(false)
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className="h-7 gap-1 px-2 text-xs text-muted-foreground hover:text-foreground"
          title="Stash drafts"
        >
          <Bookmark className="size-3.5" />
          {stash.length > 0 && <span className="tabular-nums">{stash.length}</span>}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80 p-1">
        <button
          disabled={!text.trim()}
          onClick={onStashCurrent}
          className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs hover:bg-accent disabled:pointer-events-none disabled:opacity-50"
        >
          <ListPlus className="size-3.5" /> Stash current draft
        </button>
        <div className="my-1 h-px bg-border" />
        {stash.length ? (
          <div className="max-h-64 overflow-y-auto">
            {stash.map((s, i) => (
              <div key={i} className="group flex items-start gap-1 rounded-md px-2 py-1.5 hover:bg-accent">
                <button
                  className="min-w-0 flex-1 truncate text-left text-xs"
                  title={s}
                  data-track="stashed draft"
                  onClick={() => {
                    onRestore(s)
                    setOpen(false)
                  }}
                >
                  {s}
                </button>
                <button
                  onClick={() => removeStash(i)}
                  className="shrink-0 text-muted-foreground opacity-0 transition hover:text-destructive group-hover:opacity-100"
                  aria-label="Remove"
                >
                  <X className="size-3.5" />
                </button>
              </div>
            ))}
          </div>
        ) : (
          <div className="px-2 py-3 text-center text-xs text-muted-foreground">
            No stashed drafts. Park a message to reuse later.
          </div>
        )}
      </PopoverContent>
    </Popover>
  )
}

export function Composer() {
  const [text, setText] = useState("")
  const [sel, setSel] = useState(0)
  const [hash, setHash] = useState<HashTerm | null>(null)
  const [fileHits, setFileHits] = useState<{ path: string; dir: boolean }[]>([])
  const taRef = useRef<HTMLTextAreaElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const [uploading, setUploading] = useState(false)
  const [uploadError, setUploadError] = useState("")
  // Terminal-style history. `recall` is which past message is shown and the draft
  // it replaced; it only counts while the box still holds that message, so any
  // edit (typing, a stash restore, a send) quietly makes the text the new draft.
  const [recall, setRecall] = useState<{ at: number; draft: string } | null>(null)
  const [search, setSearch] = useState<{ query: string; at: number; draft: string } | null>(null)

  // Any file type (video, audio, PDF...). Uploads land in ~/agents-uploads and the
  // composer gets the server path, which the agent reads with its own file tools.
  async function attachFiles(files: File[]) {
    if (!files.length || uploading) return
    setUploading(true)
    setUploadError("")
    try {
      await api.fsMkdir({ path: UPLOAD_PARENT, name: UPLOAD_NAME }).catch(() => undefined)
      const paths: string[] = []
      for (const f of files) {
        const named = new window.File([f], uniqueName(f.name || "pasted"), { type: f.type })
        const res = await api.fsUpload(UPLOAD_DIR, [named])
        const d = await res.json()
        if (!res.ok || d.error || !d.uploaded?.[0]?.path) throw new Error(d.error || "Upload failed")
        paths.push(d.uploaded[0].path)
      }
      setText((t) => withAttachments(t, paths))
      taRef.current?.focus()
    } catch (e) {
      setUploadError(e instanceof Error ? e.message : "Upload failed")
    } finally {
      setUploading(false)
    }
  }
  const turns = useStore((s) => s.turns)
  const history = useMemo(() => userHistory(turns), [turns])
  const recalled = !!recall && text === history[recall.at]
  const currentSessionPath = useStore((s) => s.currentSessionPath)
  const chatRunning = useStore((s) => s.chatRunning)
  const sendChat = useStore((s) => s.sendChat)
  const steerMessage = useStore((s) => s.steerMessage)
  const interruptRun = useStore((s) => s.interruptRun)
  const addStash = useStore((s) => s.addStash)
  const permMode = useStore((s) => s.permMode)
  const setPermMode = useStore((s) => s.setPermMode)
  const model = useStore((s) => s.model)
  const setModel = useStore((s) => s.setModel)
  const slashCommands = useStore((s) => s.slashCommands)
  const currentAgent = useStore((s) => s.currentAgent)
  const currentHost = useStore((s) => s.currentHost)
  const caps = useStore((s) => s.caps)
  const capsLoading = useStore((s) => s.capsLoading)
  const loadCapabilities = useStore((s) => s.loadCapabilities)
  const continueInteractively = useStore((s) => s.continueInteractively)
  const cwd = useStore((s) => s.meta?.cwd)
  const pendingDraft = useStore((s) => s.pendingDraft)
  const clearPendingDraft = useStore((s) => s.clearPendingDraft)
  const agentLabel = useAgentLabel()

  // Claude has full driving (steer/queue). Pi and Codex are driven one-shot
  // (send + stop, no steer/queue). Other agents are view-only.
  const canSteer = currentAgent === "claude"
  const viewOnly = !["claude", "pi", "codex", "copilot"].includes(currentAgent)
  const disabled = !currentSessionPath || viewOnly

  // Per-agent model + permission options. Effective values guard against a
  // leftover value from another agent (e.g. Claude "opus" while on Copilot) —
  // the backend also validates, so a stale value can never break a run.
  const isCopilot = currentAgent === "copilot"
  const permModes = isCopilot ? PERM_MODES_COPILOT : PERM_MODES_CLAUDE
  // Both agents build their list the same way: Default, then whatever the host
  // actually serves (caps.models), then the custom-id escape hatch. New models
  // therefore appear with no code change.
  const capsModels = Array.isArray(caps?.models) ? caps.models : []
  const copilotModels = useMemo(
    () => [...MODELS_COPILOT_BASE, ...capsModels, { v: CUSTOM_MODEL, label: "Custom model ID…" }],
    [capsModels]
  )
  const claudeModels = useMemo(
    () =>
      capsModels.length
        ? [MODELS_CLAUDE_FALLBACK[0], ...capsModels, { v: CUSTOM_MODEL, label: "Custom model ID…" }]
        : [...MODELS_CLAUDE_FALLBACK, { v: CUSTOM_MODEL, label: "Custom model ID…" }],
    [capsModels]
  )
  const models = isCopilot ? copilotModels : claudeModels
  const permVal = permModes.some((m) => m.v === permMode) ? permMode : permModes[0].v
  const modelSel = model || "default"
  const modelVal = models.some((m) => m.v === modelSel) ? modelSel : "default"

  // A typed model id (not in the list) shows as "Custom" — for either agent.
  const [customModel, setCustomModel] = useState(false)
  const curatedModelVals = models.filter((m) => m.v !== CUSTOM_MODEL).map((m) => m.v)
  const showCustomModel = customModel || (!!model && !curatedModelVals.includes(model))

  useEffect(() => {
    // Normalise the stored value to the current agent on switch, without wiping
    // a legitimate custom/gateway model id (so it survives reloads too).
    if (!permModes.some((m) => m.v === permMode)) setPermMode(permModes[0].v)
    if (isCopilot) {
      // Only strip a leftover Claude alias; keep "", "auto", and custom ids.
      if (CLAUDE_ALIASES.includes(model)) setModel("")
    } else if (model === "auto") {
      // Entering Claude: drop Copilot's "auto", which it cannot use. Any other
      // id is left alone — with a gateway, a full model id is valid here and
      // clearing it would silently demote the user's choice to Default.
      setModel("")
    }
    setCustomModel(false)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentAgent])

  // Draft persistence — restore per-session on load, save as you type.
  useEffect(() => {
    setText(currentSessionPath ? localStorage.getItem("draft:" + currentSessionPath) || "" : "")
    setRecall(null)
    setSearch(null)
  }, [currentSessionPath])
  useEffect(() => {
    // A recalled or searched message is not a draft: a reload brings back what was being written.
    if (!currentSessionPath || recalled || search) return
    if (text) localStorage.setItem("draft:" + currentSessionPath, text)
    else localStorage.removeItem("draft:" + currentSessionPath)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text, currentSessionPath])

  // Fork/revert and un-queue hand a message back to the composer to edit & resend.
  // Prepend (not replace) so an in-progress draft is preserved when a queued
  // message is pulled back — mirrors mobile's unqueue.
  useEffect(() => {
    if (pendingDraft != null) {
      setText((cur) => (cur.trim() ? `${pendingDraft}\n\n${cur}` : pendingDraft))
      clearPendingDraft()
      taRef.current?.focus()
    }
  }, [pendingDraft, clearPendingDraft])

  const term = useMemo(() => {
    const m = text.match(/^\/([\w:.-]*)$/)
    return m ? m[1].toLowerCase() : null
  }, [text])

  const slashMatches = useMemo(() => {
    if (term === null) return []
    return slashCommands
      .filter((c) => c.name.toLowerCase().includes(term))
      .sort((a, b) => {
        const as = a.name.toLowerCase().startsWith(term) ? 0 : 1
        const bs = b.name.toLowerCase().startsWith(term) ? 0 : 1
        return as - bs || a.name.localeCompare(b.name)
      })
      .slice(0, 12)
  }, [term, slashCommands])

  const slashOpen = slashMatches.length > 0 && !recalled && !search

  // "#word" at the caret searches the project's files (lib/fileMention.ts).
  // Debounced; a reply for an older query is dropped so results never lag
  // behind what is typed.
  const hashQuery = hash?.query ?? null
  useEffect(() => {
    if (hashQuery === null || !cwd) {
      setFileHits([])
      return
    }
    let live = true
    const t = setTimeout(async () => {
      try {
        const r = await api.fsSearch(cwd, hashQuery)
        if (live) setFileHits(Array.isArray(r?.results) ? r.results : [])
      } catch {
        if (live) setFileHits([])
      }
    }, 120)
    return () => {
      live = false
      clearTimeout(t)
    }
  }, [hashQuery, cwd])

  const fileOpen = !slashOpen && !recalled && !search && hash !== null && fileHits.length > 0
  const pickCount = slashOpen ? slashMatches.length : fileOpen ? fileHits.length : 0

  useEffect(() => {
    setSel(0)
  }, [term, hashQuery])

  function trackCaret(el: HTMLTextAreaElement) {
    setHash(el.selectionStart === el.selectionEnd ? hashTerm(el.value, el.selectionStart) : null)
  }

  function selectSlash(name: string) {
    setText("/" + name + " ")
    taRef.current?.focus()
  }

  function selectFile(path: string) {
    const el = taRef.current
    if (!el || !hash) return
    const r = applyMention(text, hash, el.selectionStart, path)
    setText(r.text)
    setHash(null)
    requestAnimationFrame(() => {
      el.focus()
      el.setSelectionRange(r.caret, r.caret)
    })
  }

  function placeCaret(at: "start" | "end") {
    requestAnimationFrame(() => {
      const el = taRef.current
      if (!el) return
      const n = at === "start" ? 0 : el.value.length
      el.setSelectionRange(n, n)
    })
  }

  // Up in an empty composer walks this chat's messages (walksHistory has the rules);
  // a typed draft keeps its arrow keys for the caret. Up lands the caret at the start
  // so the next Up keeps going even through a long message.
  function historyKey(e: React.KeyboardEvent<HTMLTextAreaElement>): boolean {
    const el = e.currentTarget
    const up = e.key === "ArrowUp"
    if (e.nativeEvent.isComposing || el.selectionStart !== el.selectionEnd) return false
    if (!walksHistory(text, el.selectionStart, recalled, up)) return false
    const at = recalled ? recall!.at : null
    const next = stepHistory(history.length, at, up ? -1 : 1)
    if (up && next === null) return false
    const draft = recalled ? recall!.draft : text
    setRecall(next === null ? null : { at: next, draft })
    setText(next === null ? draft : history[next])
    placeCaret(up ? "start" : "end")
    return true
  }

  // Ctrl+R: reverse-incremental search, as in a shell. Typed keys build the query,
  // Ctrl+R again goes older, Enter/arrows/Tab keep the match (to edit or send),
  // Esc restores the draft.
  function startSearch() {
    const draft = recalled ? recall!.draft : text
    setSearch({ query: "", at: -1, draft })
  }
  function searchKey(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (!search) return
    const { query, at, draft } = search
    const show = (q: string, i: number) => {
      setSearch({ query: q, at: i, draft })
      setText(i >= 0 ? history[i] : draft)
    }
    const ctrl = e.ctrlKey && !e.metaKey && !e.altKey
    if (ctrl && e.key.toLowerCase() === "r") {
      e.preventDefault()
      const older = searchHistory(history, query, at >= 0 ? at : history.length)
      if (older >= 0) show(query, older)
      return
    }
    if (e.key === "Escape" || (ctrl && (e.key === "g" || e.key === "c"))) {
      e.preventDefault()
      setSearch(null)
      setText(draft)
      return
    }
    if (e.key === "Backspace") {
      e.preventDefault()
      const q = query.slice(0, -1)
      show(q, q ? searchHistory(history, q) : -1)
      return
    }
    if (e.key.length === 1 && !e.ctrlKey && !e.metaKey) {
      e.preventDefault()
      const q = query + e.key
      // Keep the current match while it still matches; otherwise look older.
      const i = searchHistory(history, q, (at >= 0 ? at : history.length - 1) + 1)
      show(q, i >= 0 ? i : at)
      return
    }
    if (["Shift", "Control", "Alt", "Meta"].includes(e.key)) return
    // Anything else accepts: the match stays in the box as an editable draft.
    e.preventDefault()
    setSearch(null)
    if (at < 0) setText(draft)
    placeCaret("end")
  }
  const searchMiss = !!search && !!search.query && (search.at < 0 || !history[search.at].toLowerCase().includes(search.query.toLowerCase()))

  function pick(i: number) {
    if (slashOpen) selectSlash(slashMatches[i].name)
    else if (fileOpen) selectFile(fileHits[i].path)
  }

  async function send() {
    const msg = text.trim()
    if (!msg || disabled) return
    setText("")
    const restore = await sendChat(msg)
    if (restore) setText(restore)
  }
  async function steer() {
    const msg = text.trim()
    if (!msg) return
    setText("")
    const restore = await steerMessage(msg)
    if (restore) setText(restore)
  }
  function stashCurrent() {
    if (!text.trim()) return
    addStash(text)
    setText("")
  }
  // Launch this Copilot session in a persistent interactive terminal — the full
  // TUI (all slash commands, ask_user questions, per-tool allow/deny) that the
  // one-shot -p driving can't offer. Survives refresh (reattaches to the PTY).
  // The backend resolves the copilot binary + cwd (its PATH varies per host).
  async function openInteractive() {
    if (!currentSessionPath) return
    const id = currentSessionPath.split("/")[0].replace(/\.jsonl$/, "")
    const key = `copilot:${currentHost}:${id}`
    try {
      const r = await api.copilotInteractive(currentSessionPath)
      continueInteractively(r?.cmd || `copilot --resume=${id}`, key)
    } catch {
      continueInteractively(`copilot --resume=${id}`, key)
    }
  }

  return (
    <div className="border-t border-border bg-background p-3">
      <div className="relative mx-auto max-w-3xl">
        {slashOpen && (
          <div className="absolute bottom-full left-0 z-30 mb-2 max-h-64 w-full overflow-auto rounded-md border border-border bg-popover p-1 shadow-md">
            {slashMatches.map((c, i) => (
              <button
                key={c.name}
                onMouseEnter={() => setSel(i)}
                onClick={() => selectSlash(c.name)}
                className={cn(
                  "flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm",
                  i === sel && "bg-accent"
                )}
              >
                <span className="shrink-0 font-medium">/{c.name}</span>
                <span className="truncate text-xs text-muted-foreground">{c.description}</span>
                <span className="ml-auto shrink-0 text-[10px] text-muted-foreground">
                  {c.source}
                  {c.interactive ? " · terminal only" : ""}
                </span>
              </button>
            ))}
          </div>
        )}
        {fileOpen && (
          <div
            data-testid="file-mention-list"
            className="absolute bottom-full left-0 z-30 mb-2 max-h-64 w-full overflow-auto rounded-md border border-border bg-popover p-1 shadow-md"
          >
            {fileHits.map((f, i) => {
              const cut = f.path.lastIndexOf("/") + 1
              const Icon = f.dir ? Folder : File
              return (
                <button
                  key={f.path}
                  onMouseEnter={() => setSel(i)}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => selectFile(f.path)}
                  className={cn(
                    "flex w-full min-w-0 items-center gap-2 rounded px-2 py-1.5 text-left text-sm",
                    i === sel && "bg-accent"
                  )}
                >
                  <Icon className="size-3.5 shrink-0 text-muted-foreground" />
                  <span className="shrink-0 font-medium">{f.path.slice(cut) + (f.dir ? "/" : "")}</span>
                  <span className="truncate text-xs text-muted-foreground">{f.path.slice(0, cut)}</span>
                </button>
              )
            })}
          </div>
        )}
        <StatusLine />
        <QueueRow />
        {search && (
          <div data-testid="history-search" className="mb-2 flex items-center gap-2 text-xs text-muted-foreground">
            <span className={cn("font-medium", searchMiss ? "text-destructive" : "text-foreground")}>
              {searchMiss ? "No match:" : "Search history:"}
            </span>
            <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-foreground">{search.query || " "}</span>
            <span className="ml-auto">Ctrl+R older · Enter keep · Esc cancel</span>
          </div>
        )}

        {/* Full-width input box */}
        <div
          className="rounded-lg border border-input bg-transparent focus-within:ring-1 focus-within:ring-ring"
          onDragOver={(e) => {
            if (e.dataTransfer.types.includes("Files")) e.preventDefault()
          }}
          onDrop={(e) => {
            if (!e.dataTransfer.files.length) return
            e.preventDefault()
            void attachFiles(Array.from(e.dataTransfer.files))
          }}
        >
          <Textarea
            ref={taRef}
            onPaste={(e) => {
              if (!e.clipboardData.files.length) return
              e.preventDefault()
              void attachFiles(Array.from(e.clipboardData.files))
            }}
            value={text}
            onChange={(e) => {
              setText(e.target.value)
              trackCaret(e.target)
            }}
            onSelect={(e) => trackCaret(e.currentTarget)}
            onBlur={() => {
              setHash(null)
              setSearch(null)
            }}
            onKeyDown={(e) => {
              if (search) {
                searchKey(e)
                return
              }
              if (e.ctrlKey && !e.metaKey && !e.altKey && e.key.toLowerCase() === "r" && history.length) {
                e.preventDefault()
                startSearch()
                return
              }
              if (pickCount > 0) {
                if (e.key === "ArrowDown") {
                  e.preventDefault()
                  setSel((s) => (s + 1) % pickCount)
                  return
                }
                if (e.key === "ArrowUp") {
                  e.preventDefault()
                  setSel((s) => (s - 1 + pickCount) % pickCount)
                  return
                }
                if (e.key === "Enter" || e.key === "Tab") {
                  e.preventDefault()
                  pick(Math.min(sel, pickCount - 1))
                  return
                }
                if (e.key === "Escape" && fileOpen) {
                  e.preventDefault()
                  setHash(null)
                  return
                }
              }
              if ((e.key === "ArrowUp" || e.key === "ArrowDown") && !e.shiftKey && !e.altKey && !e.metaKey && !e.ctrlKey) {
                if (historyKey(e)) e.preventDefault()
                return
              }
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault()
                send()
              }
            }}
            placeholder={
              viewOnly
                ? `Viewing ${agentLabel} — sending is read-only for now`
                : disabled
                ? "Load a session to chat"
                : chatRunning
                ? "Steer the current turn, or queue for the next…"
                : `Message ${agentLabel}…  (/ commands, # files, ↑ history when empty, Enter to send)`
            }
            disabled={disabled}
            className="max-h-52 min-h-14 resize-none border-0 shadow-none focus-visible:ring-0"
          />
        </div>

        {/* Controls below the box */}
        <div className="mt-2 flex items-center justify-between gap-1">
          <div className="flex items-center gap-1">
            <input
              ref={fileRef}
              type="file"
              multiple
              hidden
              data-testid="composer-file-input"
              onChange={(e) => {
                void attachFiles(Array.from(e.target.files ?? []))
                e.target.value = ""
              }}
            />
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="h-7 w-7"
              disabled={uploading}
              title="Attach a photo, video or file (or drop or paste one)"
              aria-label="Attach a file"
              data-testid="composer-attach"
              onClick={() => fileRef.current?.click()}
            >
              {uploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
            </Button>
            {uploadError && (
              <span role="alert" className="text-xs text-destructive">
                {uploadError}
              </span>
            )}
            <StashButton
              text={text}
              onRestore={(s) => {
                setText(s)
                taRef.current?.focus()
              }}
              onStashCurrent={stashCurrent}
            />
            {isCopilot && currentSessionPath && (
              <Button
                variant="ghost"
                size="sm"
                className="h-7 gap-1 px-2 text-xs text-muted-foreground hover:text-foreground"
                onClick={openInteractive}
                title="Open this session in an interactive terminal — full slash commands, questions & tool approvals"
              >
                <Terminal className="size-3.5" /> Interactive
              </Button>
            )}
          </div>

          <div className="flex items-center gap-1">
            {chatRunning ? (
              <>
                {canSteer && (
                  <>
                    <Button
                      size="sm"
                      variant="outline"
                      className="gap-1.5"
                      onClick={steer}
                      disabled={!text.trim()}
                      title={`Inject into the current turn — ${agentLabel} picks it up between tool calls`}
                    >
                      <Zap className="size-3.5" /> Steer
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      className="gap-1.5"
                      onClick={send}
                      disabled={!text.trim()}
                      title="Queue for the next turn (or press Enter)"
                    >
                      <ListPlus className="size-3.5" /> Queue
                    </Button>
                  </>
                )}
                <Button size="sm" variant="destructive" onClick={interruptRun} title="Stop the run">
                  <Square className="size-3.5" />
                </Button>
              </>
            ) : (
              <>
                <Select value={permVal} onValueChange={setPermMode}>
                  <SelectTrigger size="sm" className={SELECT_TRIGGER}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent align="end">
                    {permModes.map((m) => (
                      <SelectItem key={m.v} value={m.v}>
                        {m.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {showCustomModel ? (
                  <div className="flex items-center gap-1">
                    <input
                      autoFocus
                      value={model}
                      onChange={(e) => setModel(e.target.value.trim())}
                      placeholder="model id (e.g. claude-opus-5.5)"
                      title="Model id — passed to --model"
                      className="h-7 w-48 rounded-md border border-input bg-transparent px-2 text-xs text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                    />
                    <button
                      onClick={() => {
                        setCustomModel(false)
                        setModel("")
                      }}
                      className="text-muted-foreground hover:text-foreground"
                      title="Back to model list"
                    >
                      <X className="size-3.5" />
                    </button>
                  </div>
                ) : (
                  <Select
                    onOpenChange={(open) => refreshModelsOnOpen(open, currentAgent, loadCapabilities)}
                    value={modelVal}
                    onValueChange={(v) => {
                      if (v === CUSTOM_MODEL) {
                        setCustomModel(true)
                        setModel("")
                      } else {
                        setCustomModel(false)
                        setModel(v === "default" ? "" : v)
                      }
                    }}
                  >
                    <SelectTrigger size="sm" className={SELECT_TRIGGER}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent align="end">
                      {models.map((m) => (
                        <SelectItem key={m.v} value={m.v}>
                          {m.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
                {currentAgent === "claude" && (
                  <>
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={capsLoading || disabled}
                      onClick={() => void loadCapabilities(true)}
                      title="Refresh models from the configured gateway"
                      aria-label="Refresh models"
                    >
                      {capsLoading ? "Refreshing…" : "Refresh models"}
                    </Button>
                    {caps?.modelsError && <span role="status" className="max-w-56 text-xs text-muted-foreground">{caps.modelsError}</span>}
                  </>
                )}
                <Button
                  size="sm"
                  className="ml-1 gap-1.5"
                  onClick={send}
                  disabled={disabled || !text.trim()}
                >
                  Send <Send className="size-3.5" />
                </Button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}

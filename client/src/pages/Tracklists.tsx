import * as React from "react"
import { AlertCircle, ArrowRight, ListMusic, Plus, RefreshCw, Search } from "lucide-react"
import { toast } from "sonner"

import { getApiErrorMessage } from "@/api/client"
import { useDeleteTracklistMutation, useMyTracklistsQuery, usePublicTracklistsQuery, useUpdateTracklistMutation, type TracklistSummary } from "@/api/tracklists"
import { TracklistCard } from "@/components/tracklists/TracklistCard"
import { TracklistDetailDialog } from "@/components/tracklists/TracklistDetailDialog"
import { TracklistEditorDialog } from "@/components/tracklists/TracklistEditorDialog"
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { SidebarTrigger } from "@/components/ui/sidebar"
import { Skeleton } from "@/components/ui/skeleton"

type Tab = "mine" | "public"

function CardSkeleton() {
  return <div className="overflow-hidden rounded-xl border bg-card"><Skeleton className="aspect-[2.3/1] w-full rounded-none" /><div className="space-y-3 p-4"><Skeleton className="h-5 w-2/3" /><Skeleton className="h-9 w-full" /><Skeleton className="h-4 w-1/2" /></div></div>
}

function ErrorPanel({ message, retry }: { message: string; retry: () => void }) {
  return <div role="alert" className="flex flex-col gap-3 rounded-xl border border-destructive/25 bg-destructive/5 p-5 sm:flex-row sm:items-center sm:justify-between"><div className="flex items-start gap-3"><AlertCircle className="mt-0.5 size-4 shrink-0 text-destructive" /><div><p className="font-medium">Tracklists didn’t load</p><p className="mt-1 text-sm text-muted-foreground">{message}</p></div></div><Button variant="outline" size="sm" onClick={retry}><RefreshCw /> Try again</Button></div>
}

export default function Tracklists() {
  const [tab, setTab] = React.useState<Tab>("mine")
  const [search, setSearch] = React.useState("")
  const [query, setQuery] = React.useState("")
  const [selected, setSelected] = React.useState<TracklistSummary | null>(null)
  const [detailOpen, setDetailOpen] = React.useState(false)
  const [editorOpen, setEditorOpen] = React.useState(false)
  const [editing, setEditing] = React.useState<TracklistSummary | null>(null)
  const [deleting, setDeleting] = React.useState<TracklistSummary | null>(null)
  const [pendingVisibilityIds, setPendingVisibilityIds] = React.useState<Set<string>>(() => new Set())
  const myQuery = useMyTracklistsQuery()
  const publicQuery = usePublicTracklistsQuery({ q: query || undefined }, { enabled: tab === "public" })
  const updateMutation = useUpdateTracklistMutation()
  const deleteMutation = useDeleteTracklistMutation()

  React.useEffect(() => {
    const timeout = window.setTimeout(() => setQuery(search.trim()), 300)
    return () => window.clearTimeout(timeout)
  }, [search])

  function openDetail(item: TracklistSummary) {
    setSelected(item)
    setDetailOpen(true)
  }

  function openCreate() {
    setEditing(null)
    setEditorOpen(true)
  }

  async function changeVisibility(item: TracklistSummary, isPublic: boolean) {
    setPendingVisibilityIds((current) => new Set(current).add(item._id))
    try {
      await updateMutation.mutateAsync({ tracklistId: item._id, visibility: isPublic ? "public" : "private" })
      toast.success(isPublic ? "Tracklist is public" : "Tracklist is private")
    } catch (error) {
      toast.error("Could not change visibility", { description: getApiErrorMessage(error, "Please try again.") })
    } finally {
      setPendingVisibilityIds((current) => {
        const next = new Set(current)
        next.delete(item._id)
        return next
      })
    }
  }

  async function confirmDelete() {
    if (!deleting) return
    try {
      await deleteMutation.mutateAsync(deleting._id)
      toast.success("Tracklist deleted", { description: `${deleting.title} was permanently deleted.` })
      if (selected?._id === deleting._id) {
        setDetailOpen(false)
        setSelected(null)
      }
      if (editing?._id === deleting._id) {
        setEditorOpen(false)
        setEditing(null)
      }
      setDeleting(null)
    } catch (error) {
      toast.error("Could not delete tracklist", { description: getApiErrorMessage(error, "Please try again.") })
    }
  }

  const myItems = myQuery.data?.tracklists ?? []
  const publicItems = publicQuery.data?.tracklists ?? []
  const items = tab === "mine" ? myItems : publicItems
  const activeQuery = tab === "mine" ? myQuery : publicQuery
  const refresh = () => { void (tab === "mine" ? myQuery.refetch() : publicQuery.refetch()) }
  const activeSelected = selected
    ? myItems.find((item) => item._id === selected._id) ?? publicItems.find((item) => item._id === selected._id) ?? selected
    : null

  return (
    <>
      <header className="sticky top-0 z-10 flex h-[60px] shrink-0 items-center justify-between gap-3 border-b border-border/60 bg-card/95 pr-4 backdrop-blur sm:pr-6">
        <div className="flex min-w-0 items-center gap-3 px-4 sm:px-6"><SidebarTrigger className="-ml-2" /><div className="flex items-center gap-2"><ListMusic className="size-4 text-[#4E58AB]" /><span className="text-sm font-semibold">Tracklists</span></div></div>
        <div className="flex shrink-0 items-center gap-2"><Button variant="ghost" size="icon-sm" aria-label="Refresh tracklists" onClick={refresh}><RefreshCw className={activeQuery.isFetching ? "size-4 animate-spin" : "size-4"} /></Button><Button size="sm" onClick={openCreate}><Plus /> <span className="hidden sm:inline">New Tracklist</span><span className="sm:hidden">New</span></Button></div>
      </header>
      <main className="flex-1 overflow-y-auto">
        <section className="mx-auto max-w-7xl px-4 pb-10 pt-6 sm:px-6 lg:px-8">
          <div className="relative overflow-hidden rounded-2xl border bg-gradient-to-br from-violet-500/10 via-background to-amber-400/10 p-5 sm:p-8">
            <div className="pointer-events-none absolute -right-6 -top-16 size-56 rounded-full bg-primary/5 blur-3xl" />
            <div className="relative flex flex-col justify-between gap-5 sm:flex-row sm:items-end">
              <div className="max-w-2xl"><div className="mb-3 inline-flex items-center gap-2 rounded-full border bg-background/70 px-3 py-1 text-xs font-medium text-muted-foreground"><ListMusic className="size-3.5 text-primary" /> Your sets, in order</div><h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">Tracklists for every moment.</h1><p className="mt-2 max-w-xl text-sm leading-relaxed text-muted-foreground">Build a set one track at a time, keep it private while you work, or share it with the Sway community.</p></div>
              <Button onClick={openCreate} className="self-start sm:self-auto"><Plus /> Create a tracklist</Button>
            </div>
          </div>

          <div className="mt-7 flex flex-col gap-4 border-b sm:flex-row sm:items-center sm:justify-between">
            <div role="tablist" aria-label="Tracklist collections" className="flex gap-5">
              {(["mine", "public"] as const).map((value) => (
                <button
                  key={value}
                  id={`tracklists-tab-${value}`}
                  type="button"
                  role="tab"
                  aria-selected={tab === value}
                  aria-controls={`tracklists-panel-${value}`}
                  onClick={() => setTab(value)}
                  className={`border-b-2 px-1 pb-3 text-sm font-medium transition ${tab === value ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground"}`}
                >
                  {value === "mine" ? "My Tracklists" : "Public"}
                </button>
              ))}
            </div>
            {tab === "public" ? <div className="relative mb-2 w-full sm:mb-1 sm:w-64"><Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" /><Input value={search} onChange={(event) => setSearch(event.target.value)} aria-label="Search public tracklists" placeholder="Search tracklists…" className="pl-9" /></div> : null}
          </div>

          <div id={`tracklists-panel-${tab}`} role="tabpanel" aria-labelledby={`tracklists-tab-${tab}`} className="mt-5">
            {activeQuery.isLoading ? <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">{Array.from({ length: 6 }, (_, i) => <CardSkeleton key={i} />)}</div> : activeQuery.isError ? <ErrorPanel message={getApiErrorMessage(activeQuery.error, "Check your connection and try again.")} retry={refresh} /> : items.length === 0 ? (
              tab === "mine" ? <div className="rounded-2xl border border-dashed bg-muted/10 px-6 py-12 text-center"><div className="mx-auto flex size-12 items-center justify-center rounded-xl bg-primary/10 text-primary"><ListMusic className="size-5" /></div><h2 className="mt-4 text-lg font-semibold">Your first tracklist starts here</h2><p className="mx-auto mt-2 max-w-md text-sm text-muted-foreground">Capture the flow of a set, jot down transition notes, and decide when it’s ready to share.</p><Button className="mt-5" onClick={openCreate}><Plus /> Create your first tracklist</Button></div> : <div className="rounded-2xl border border-dashed px-6 py-12 text-center"><Search className="mx-auto size-6 text-muted-foreground" /><h2 className="mt-3 font-semibold">No public tracklists found</h2><p className="mt-1 text-sm text-muted-foreground">{query ? "Try another search or clear the search field." : "Shared tracklists from the community will show up here."}</p>{query ? <Button variant="link" className="mt-2" onClick={() => setSearch("")}>Clear search <ArrowRight /></Button> : null}</div>
            ) : <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">{items.map((item) => <TracklistCard key={item._id} tracklist={item} isMine={tab === "mine"} onOpen={() => openDetail(item)} onEdit={tab === "mine" ? () => { setEditing(item); setEditorOpen(true) } : undefined} onDelete={tab === "mine" ? () => setDeleting(item) : undefined} onVisibilityChange={tab === "mine" ? (value) => void changeVisibility(item, value) : undefined} pending={pendingVisibilityIds.has(item._id)} />)}</div>}
          </div>
        </section>
      </main>
      <TracklistDetailDialog tracklist={activeSelected} open={detailOpen} onOpenChange={setDetailOpen} />
      <TracklistEditorDialog open={editorOpen} onOpenChange={setEditorOpen} tracklist={editing} onSaved={() => { setEditing(null) }} />
      <AlertDialog open={Boolean(deleting)} onOpenChange={(open) => { if (!open && !deleteMutation.isPending) setDeleting(null) }}>
        <AlertDialogContent>
          <AlertDialogHeader><AlertDialogTitle>Delete this tracklist?</AlertDialogTitle><AlertDialogDescription>{deleting ? `“${deleting.title}” and its tracks will be permanently deleted. This can’t be undone.` : "This tracklist and its tracks will be permanently deleted."}</AlertDialogDescription></AlertDialogHeader>
          <AlertDialogFooter><AlertDialogCancel disabled={deleteMutation.isPending}>Cancel</AlertDialogCancel><AlertDialogAction variant="destructive" disabled={deleteMutation.isPending} onClick={(event) => { event.preventDefault(); void confirmDelete() }}>{deleteMutation.isPending ? "Deleting…" : "Delete tracklist"}</AlertDialogAction></AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}

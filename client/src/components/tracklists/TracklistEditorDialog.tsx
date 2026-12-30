import * as React from "react"
import { ArrowDown, ArrowUp, Plus, RefreshCw, Trash2 } from "lucide-react"
import { toast } from "@/lib/toast"

import { getApiErrorMessage } from "@/api/client"
import { useCreateTracklistMutation, useTracklistDetailQuery, useUpdateTracklistMutation, type TracklistSummary } from "@/api/tracklists"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Skeleton } from "@/components/ui/skeleton"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import {
  draftFromTracklist,
  normalizeTracklistDraft,
  TRACKLIST_MAX_TRACKS,
  validateTracklistDraft,
  type TrackDraft,
  type TracklistDraft,
  type TracklistDraftErrors,
} from "@/lib/tracklist-draft"

let nextClientTrackId = 0
const newClientTrackId = () => `draft-track-${++nextClientTrackId}`
const emptyTrack = (): TrackDraft => ({ clientId: newClientTrackId(), title: "", artist: "", bpm: "", key: "", note: "" })
const emptyDraft = (): TracklistDraft => ({ title: "", description: "", visibility: "private", tracks: [] })

type FormProps = {
  initialDraft: TracklistDraft
  pending: boolean
  onSubmit: (draft: TracklistDraft) => Promise<void>
}

function TracklistEditorForm({ initialDraft, pending, onSubmit }: FormProps) {
  const [draft, setDraft] = React.useState<TracklistDraft>(() => initialDraft)
  const [errors, setErrors] = React.useState<TracklistDraftErrors>({ tracks: {} })

  function setField<K extends keyof TracklistDraft>(key: K, value: TracklistDraft[K]) {
    setDraft((current) => ({ ...current, [key]: value }))
    if (key === "title") setErrors((current) => ({ ...current, title: undefined }))
    if (key === "description") setErrors((current) => ({ ...current, description: undefined }))
  }

  function updateTrack(index: number, key: keyof TrackDraft, value: string) {
    setDraft((current) => ({
      ...current,
      tracks: current.tracks.map((track, i) => (i === index ? { ...track, [key]: value } : track)),
    }))
    setErrors((current) => ({
      ...current,
      tracksLimit: undefined,
      tracks: { ...current.tracks, [index]: { ...current.tracks[index], [key]: undefined } },
    }))
  }

  function moveTrack(index: number, direction: -1 | 1) {
    const target = index + direction
    if (target < 0 || target >= draft.tracks.length) return
    setDraft((current) => {
      const tracks = [...current.tracks]
      ;[tracks[index], tracks[target]] = [tracks[target]!, tracks[index]!]
      return { ...current, tracks }
    })
    setErrors((current) => ({ ...current, tracks: {} }))
  }

  function removeTrack(index: number) {
    setDraft((current) => ({ ...current, tracks: current.tracks.filter((_, i) => i !== index) }))
    setErrors((current) => ({ ...current, tracksLimit: undefined, tracks: {} }))
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending) return
    const nextErrors = validateTracklistDraft(draft)
    setErrors(nextErrors)
    if (nextErrors.title || nextErrors.description || nextErrors.tracksLimit || Object.keys(nextErrors.tracks).length) {
      return
    }
    await onSubmit(draft)
  }

  const atTrackLimit = draft.tracks.length >= TRACKLIST_MAX_TRACKS

  return (
    <form id="tracklist-editor" noValidate className="space-y-6" onSubmit={handleSubmit}>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-2 sm:col-span-2">
          <Label htmlFor="tracklist-title">Title <span className="text-destructive">*</span></Label>
          <Input
            id="tracklist-title"
            value={draft.title}
            onChange={(event) => setField("title", event.target.value)}
            aria-invalid={Boolean(errors.title)}
            aria-describedby={errors.title ? "tracklist-title-error" : undefined}
            placeholder="Saturday night at the club"
          />
          {errors.title ? <p id="tracklist-title-error" className="text-xs text-destructive">{errors.title}</p> : null}
        </div>
        <div className="space-y-2 sm:col-span-2">
          <Label htmlFor="tracklist-description">Description</Label>
          <Textarea
            id="tracklist-description"
            rows={2}
            value={draft.description}
            onChange={(event) => setField("description", event.target.value)}
            aria-invalid={Boolean(errors.description)}
            aria-describedby={errors.description ? "tracklist-description-error" : undefined}
            placeholder="Set the scene for this mix…"
          />
          {errors.description ? <p id="tracklist-description-error" className="text-xs text-destructive">{errors.description}</p> : null}
        </div>
        <div className="flex items-center justify-between gap-4 rounded-lg border p-3 sm:col-span-2">
          <div>
            <Label htmlFor="tracklist-visibility">{draft.visibility === "public" ? "Public tracklist" : "Private tracklist"}</Label>
            <p className="mt-1 text-xs text-muted-foreground">
              {draft.visibility === "public"
                ? "Public — visible to other Sway users. Switch off to keep it private."
                : "Private — only you can see this tracklist. Switch on to share with Sway."}
            </p>
          </div>
          <Switch
            id="tracklist-visibility"
            checked={draft.visibility === "public"}
            onCheckedChange={(checked) => setField("visibility", checked ? "public" : "private")}
            aria-label="Make tracklist public"
          />
        </div>
      </div>

      <section aria-labelledby="tracklist-tracks-heading" className="space-y-3">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h3 id="tracklist-tracks-heading" className="text-sm font-semibold">Tracks</h3>
            <p className="text-xs text-muted-foreground">Tracks play in the order shown.</p>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={atTrackLimit}
            onClick={() => setDraft((current) => ({ ...current, tracks: [...current.tracks, emptyTrack()] }))}
          >
            <Plus /> Add track
          </Button>
        </div>
        {errors.tracksLimit ? <p className="text-xs text-destructive" role="alert">{errors.tracksLimit}</p> : null}
        {draft.tracks.length === 0 ? (
          <div className="rounded-lg border border-dashed p-5 text-center text-sm text-muted-foreground">
            Add the first track to start your set.
          </div>
        ) : null}
        <div className="space-y-3">
          {draft.tracks.map((track, index) => {
            const rowErrors = errors.tracks[index]
            const rowKey = track.clientId ?? `track-${index}`
            return (
              <div key={rowKey} className="rounded-xl border bg-muted/20 p-3 sm:p-4">
                <div className="mb-3 flex items-center justify-between">
                  <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Track {index + 1}</div>
                  <div className="flex gap-1">
                    <Button type="button" variant="ghost" size="icon-sm" aria-label={`Move track ${index + 1} up`} disabled={index === 0} onClick={() => moveTrack(index, -1)}><ArrowUp /></Button>
                    <Button type="button" variant="ghost" size="icon-sm" aria-label={`Move track ${index + 1} down`} disabled={index === draft.tracks.length - 1} onClick={() => moveTrack(index, 1)}><ArrowDown /></Button>
                    <Button type="button" variant="ghost" size="icon-sm" aria-label={`Remove track ${index + 1}`} onClick={() => removeTrack(index)}><Trash2 className="text-destructive" /></Button>
                  </div>
                </div>
                <div className="grid gap-3 sm:grid-cols-12">
                  <div className="space-y-1.5 sm:col-span-6">
                    <Label htmlFor={`track-${index}-title`}>Title <span className="text-destructive">*</span></Label>
                    <Input
                      id={`track-${index}-title`}
                      value={track.title}
                      onChange={(e) => updateTrack(index, "title", e.target.value)}
                      placeholder="Track title"
                      aria-invalid={Boolean(rowErrors?.title)}
                      aria-describedby={rowErrors?.title ? `track-${index}-title-error` : undefined}
                    />
                    {rowErrors?.title ? <p id={`track-${index}-title-error`} className="text-xs text-destructive">{rowErrors.title}</p> : null}
                  </div>
                  <div className="space-y-1.5 sm:col-span-6">
                    <Label htmlFor={`track-${index}-artist`}>Artist <span className="text-destructive">*</span></Label>
                    <Input
                      id={`track-${index}-artist`}
                      value={track.artist}
                      onChange={(e) => updateTrack(index, "artist", e.target.value)}
                      placeholder="Artist name"
                      aria-invalid={Boolean(rowErrors?.artist)}
                      aria-describedby={rowErrors?.artist ? `track-${index}-artist-error` : undefined}
                    />
                    {rowErrors?.artist ? <p id={`track-${index}-artist-error`} className="text-xs text-destructive">{rowErrors.artist}</p> : null}
                  </div>
                  <div className="space-y-1.5 sm:col-span-3">
                    <Label htmlFor={`track-${index}-bpm`}>BPM</Label>
                    <Input
                      id={`track-${index}-bpm`}
                      type="number"
                      step="any"
                      min={1}
                      max={400}
                      value={track.bpm}
                      onChange={(e) => updateTrack(index, "bpm", e.target.value)}
                      placeholder="128"
                      aria-invalid={Boolean(rowErrors?.bpm)}
                      aria-describedby={rowErrors?.bpm ? `track-${index}-bpm-error` : undefined}
                    />
                    {rowErrors?.bpm ? <p id={`track-${index}-bpm-error`} className="text-xs text-destructive">{rowErrors.bpm}</p> : null}
                  </div>
                  <div className="space-y-1.5 sm:col-span-3">
                    <Label htmlFor={`track-${index}-key`}>Key</Label>
                    <Input
                      id={`track-${index}-key`}
                      value={track.key}
                      onChange={(e) => updateTrack(index, "key", e.target.value)}
                      placeholder="8A"
                      aria-invalid={Boolean(rowErrors?.key)}
                      aria-describedby={rowErrors?.key ? `track-${index}-key-error` : undefined}
                    />
                    {rowErrors?.key ? <p id={`track-${index}-key-error`} className="text-xs text-destructive">{rowErrors.key}</p> : null}
                  </div>
                  <div className="space-y-1.5 sm:col-span-6">
                    <Label htmlFor={`track-${index}-note`}>Note</Label>
                    <Input
                      id={`track-${index}-note`}
                      value={track.note}
                      onChange={(e) => updateTrack(index, "note", e.target.value)}
                      placeholder="Transition cue, energy note…"
                      aria-invalid={Boolean(rowErrors?.note)}
                      aria-describedby={rowErrors?.note ? `track-${index}-note-error` : undefined}
                    />
                    {rowErrors?.note ? <p id={`track-${index}-note-error`} className="text-xs text-destructive">{rowErrors.note}</p> : null}
                  </div>
                </div>
              </div>
            )
          })}
        </div>
      </section>
    </form>
  )
}

export function TracklistEditorDialog({ open, onOpenChange, tracklist, onSaved }: {
  open: boolean
  onOpenChange: (open: boolean) => void
  tracklist: TracklistSummary | null
  onSaved?: () => void
}) {
  const detailQuery = useTracklistDetailQuery(tracklist?._id ?? "", { enabled: open && Boolean(tracklist) })
  const createMutation = useCreateTracklistMutation()
  const updateMutation = useUpdateTracklistMutation()
  const pending = createMutation.isPending || updateMutation.isPending
  const detail = detailQuery.data?.tracklist
  const isRefreshingStale = Boolean(
    tracklist && detail && detail.updatedAt !== tracklist.updatedAt && detailQuery.isFetching
  )
  const isLoadingEdit = Boolean(tracklist && (detailQuery.isLoading || !detail || isRefreshingStale) && !detailQuery.isError)
  const isErrorEdit = Boolean(tracklist && detailQuery.isError)
  const formReady = open && (!tracklist || (Boolean(detail) && !isRefreshingStale && !isErrorEdit))

  async function submitDraft(draft: TracklistDraft) {
    const input = normalizeTracklistDraft(draft)
    try {
      if (tracklist) {
        await updateMutation.mutateAsync({ tracklistId: tracklist._id, ...input })
        toast.success("Tracklist updated", {
          flaggedTitle: "Tracklist Updated!",
          description: `Changes to "${input.title}" have been saved.`,
          flaggedDescription: `Changes to "${input.title}" have been saved.`,
          flagGatedDescription: true,
        })
      } else {
        await createMutation.mutateAsync(input)
        toast.success("Tracklist created", {
          flaggedTitle: "Tracklist Created!",
          description: `"${input.title}" has been added to your tracklists.`,
          flaggedDescription: `"${input.title}" has been added to your tracklists.`,
          flagGatedDescription: true,
        })
      }
      onOpenChange(false)
      onSaved?.()
    } catch (error) {
      toast.error(tracklist ? "Could not update tracklist" : "Could not create tracklist", {
        flaggedTitle: tracklist ? "Oops. Couldn't update tracklist." : "Oops. Couldn't create tracklist.",
        description: getApiErrorMessage(error, "Please try again."),
        flaggedDescription: getApiErrorMessage(error, "Please try again."),
      })
    }
  }

  return (
    <Dialog open={open} onOpenChange={(value) => { if (!pending) onOpenChange(value) }}>
      <DialogContent className="max-h-[92svh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{tracklist ? "Edit tracklist" : "New tracklist"}</DialogTitle>
          <DialogDescription>Give your set a name, choose who can see it, and arrange the tracks in order.</DialogDescription>
        </DialogHeader>
        {isErrorEdit ? (
          <div className="flex flex-col gap-3 rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-sm sm:flex-row sm:items-center sm:justify-between" role="alert">
            <p className="text-destructive">{getApiErrorMessage(detailQuery.error, "Could not load this tracklist for editing.")}</p>
            <Button type="button" variant="outline" size="sm" onClick={() => void detailQuery.refetch()}><RefreshCw /> Try again</Button>
          </div>
        ) : isLoadingEdit ? (
          <div className="space-y-3"><Skeleton className="h-10 w-full" /><Skeleton className="h-24 w-full" /><Skeleton className="h-20 w-full" /></div>
        ) : formReady ? (
          <TracklistEditorForm
            key={tracklist ? tracklist._id : "new"}
            initialDraft={tracklist && detail ? draftFromTracklist(detail) : emptyDraft()}
            pending={pending}
            onSubmit={submitDraft}
          />
        ) : null}
        <DialogFooter className="border-t pt-4">
          <Button type="button" variant="outline" disabled={pending} onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button type="submit" form="tracklist-editor" disabled={pending || !formReady}>
            {pending ? "Saving…" : tracklist ? "Save changes" : "Create tracklist"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

import { Globe2, LockKeyhole, Music2, RefreshCw } from "lucide-react"

import { getApiErrorMessage } from "@/api/client"
import type { TracklistSummary } from "@/api/tracklists"
import { useTracklistDetailQuery } from "@/api/tracklists"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Skeleton } from "@/components/ui/skeleton"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { isSafeHttpUrl } from "@/lib/tracklist-draft"

export function TracklistDetailDialog({ tracklist, open, onOpenChange }: { tracklist: TracklistSummary | null; open: boolean; onOpenChange: (open: boolean) => void }) {
  const query = useTracklistDetailQuery(tracklist?._id ?? "", { enabled: open && Boolean(tracklist) })
  const detail = query.data?.tracklist
  const current = detail ?? tracklist
  const coverArtUrl = isSafeHttpUrl(current?.coverArtUrl) ? current.coverArtUrl : null

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[88svh] overflow-y-auto p-0 sm:max-w-4xl [&>[data-slot=dialog-close]]:bg-background/80 [&>[data-slot=dialog-close]]:backdrop-blur">
        {current ? (
          <>
            <div className="relative h-36 overflow-hidden bg-gradient-to-br from-violet-500/20 via-indigo-500/10 to-amber-400/15 sm:h-48">
              {coverArtUrl ? <img src={coverArtUrl} alt="" loading="lazy" decoding="async" className="h-full w-full object-cover" /> : <div className="flex h-full items-center justify-center"><Music2 className="size-12 text-primary/50" /></div>}
            </div>
            <div className="px-5 pb-6 sm:px-8">
              <DialogHeader>
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="secondary">
                    {current.visibility === "private" ? <LockKeyhole /> : <Globe2 />}
                    {current.visibility === "private" ? "Private" : "Public"}
                  </Badge>
                  {detail?.owner.username ? <Badge variant="outline">@{detail.owner.username}</Badge> : null}
                </div>
                <DialogTitle className="text-2xl font-semibold tracking-tight">{current.title}</DialogTitle>
                <DialogDescription>{current.description || "No description added."}</DialogDescription>
              </DialogHeader>
              <div className="mt-6">
                {query.isLoading ? <div className="space-y-3">{[1, 2, 3].map((n) => <Skeleton key={n} className="h-12 w-full" />)}</div> : query.isError ? (
                  <div className="flex flex-col gap-3 rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-sm sm:flex-row sm:items-center sm:justify-between" role="alert">
                    <p className="text-destructive">{getApiErrorMessage(query.error, "Could not load this tracklist.")}</p>
                    <Button type="button" variant="outline" size="sm" onClick={() => void query.refetch()}><RefreshCw /> Try again</Button>
                  </div>
                ) : (detail?.tracks.length ?? 0) === 0 ? (
                  <div className="rounded-xl border border-dashed p-8 text-center text-sm text-muted-foreground">No tracks yet.</div>
                ) : (
                  <Table>
                    <TableHeader><TableRow><TableHead className="w-10">#</TableHead><TableHead>Track</TableHead><TableHead>BPM</TableHead><TableHead>Key</TableHead><TableHead>Note</TableHead><TableHead>Listen</TableHead></TableRow></TableHeader>
                    <TableBody>{detail?.tracks.map((track, index) => {
                      const spotifyLink = isSafeHttpUrl(track.spotifyLink) ? track.spotifyLink : null
                      return (
                        <TableRow key={`${track.position}-${track.title}-${index}`}>
                          <TableCell className="text-muted-foreground">{track.position}</TableCell>
                          <TableCell className="min-w-44 whitespace-normal"><div className="font-medium">{track.title}</div><div className="text-xs text-muted-foreground">{track.artist}</div></TableCell>
                          <TableCell>{track.bpm ?? "—"}</TableCell>
                          <TableCell>{track.key ?? "—"}</TableCell>
                          <TableCell className="max-w-64 whitespace-normal text-muted-foreground">{track.note ?? "—"}</TableCell>
                          <TableCell>{spotifyLink ? <a href={spotifyLink} target="_blank" rel="noopener noreferrer" className="font-medium text-primary hover:underline">Spotify</a> : "—"}</TableCell>
                        </TableRow>
                      )
                    })}</TableBody>
                  </Table>
                )}
              </div>
            </div>
          </>
        ) : null}
      </DialogContent>
    </Dialog>
  )
}

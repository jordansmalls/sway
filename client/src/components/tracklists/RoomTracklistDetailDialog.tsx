import { ExternalLink, Layers, Music2, RefreshCw, Vote } from "lucide-react"
import { Link } from "react-router-dom"

import { getApiErrorMessage } from "@/api/client"
import { usePlayedSpotifyRequestsQuery } from "@/api/rooms"
import type { RoomTracklistSummary } from "@/api/tracklists"
import { TracklistExportDropdown } from "@/components/dropdowns/tracklist-export-dropdown"
import { ExplicitBadge } from "@/components/rooms/explicit-badge"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Skeleton } from "@/components/ui/skeleton"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { compareTimestamps, formatTimeOfDay } from "@/lib/format"
import { isSafeHttpUrl } from "@/lib/tracklist-draft"

type Props = {
  roomTracklist: RoomTracklistSummary | null
  open: boolean
  onOpenChange: (open: boolean) => void
}

export function RoomTracklistDetailDialog({ roomTracklist, open, onOpenChange }: Props) {
  const query = usePlayedSpotifyRequestsQuery(roomTracklist?.roomCode ?? "", {
    enabled: open && Boolean(roomTracklist),
  })
  const tracks = [...(query.data?.data ?? [])].sort((a, b) => compareTimestamps(a.playedAt, b.playedAt))
  const fallbackCover = tracks.find((track) => isSafeHttpUrl(track.albumArtUrl))?.albumArtUrl ?? null
  const coverArtUrl = isSafeHttpUrl(roomTracklist?.coverArtUrl)
    ? roomTracklist.coverArtUrl
    : fallbackCover

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[88svh] overflow-y-auto p-0 sm:max-w-4xl [&>[data-slot=dialog-close]]:bg-background/80 [&>[data-slot=dialog-close]]:backdrop-blur">
        {roomTracklist ? (
          <>
            <div className="relative h-36 overflow-hidden bg-gradient-to-br from-indigo-500/20 via-violet-500/10 to-cyan-400/15 sm:h-48">
              {coverArtUrl ? (
                <img src={coverArtUrl} alt="" loading="lazy" decoding="async" className="h-full w-full object-cover" />
              ) : (
                <div className="flex h-full items-center justify-center">
                  <Music2 className="size-12 text-primary/50" />
                </div>
              )}
            </div>
            <div className="px-5 pb-6 sm:px-8">
              <DialogHeader>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant="secondary">
                      <Layers />
                      Past Room
                    </Badge>
                    <Badge variant="outline" className="font-mono">
                      {roomTracklist.roomCode}
                    </Badge>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {tracks.length > 0 ? (
                      <TracklistExportDropdown
                        roomId={roomTracklist.roomId}
                        roomName={roomTracklist.title}
                        variant="outline"
                      />
                    ) : null}
                    <Button asChild variant="outline" size="sm">
                      <Link to={`/${roomTracklist.roomCode}/tracklist`}>
                        <ExternalLink />
                        Open full page
                      </Link>
                    </Button>
                  </div>
                </div>
                <DialogTitle className="text-2xl font-semibold tracking-tight">{roomTracklist.title}</DialogTitle>
                <DialogDescription>
                  {roomTracklist.description || "Played tracks from your Sway room."}
                </DialogDescription>
              </DialogHeader>

              <div className="mt-6">
                {query.isLoading ? (
                  <div className="space-y-3">
                    {[1, 2, 3].map((n) => (
                      <Skeleton key={n} className="h-12 w-full" />
                    ))}
                  </div>
                ) : query.isError ? (
                  <div
                    className="flex flex-col gap-3 rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-sm sm:flex-row sm:items-center sm:justify-between"
                    role="alert"
                  >
                    <p className="text-destructive">
                      {getApiErrorMessage(query.error, "Could not load played tracks for this room.")}
                    </p>
                    <Button type="button" variant="outline" size="sm" onClick={() => void query.refetch()}>
                      <RefreshCw /> Try again
                    </Button>
                  </div>
                ) : tracks.length === 0 ? (
                  <div className="rounded-xl border border-dashed p-8 text-center text-sm text-muted-foreground">
                    No tracks were played in this room.
                  </div>
                ) : (
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead className="w-10">#</TableHead>
                        <TableHead>Track</TableHead>
                        <TableHead>Requested by</TableHead>
                        <TableHead>Votes</TableHead>
                        <TableHead>Played at</TableHead>
                        <TableHead>Listen</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {tracks.map((track, index) => {
                        const spotifyLink = isSafeHttpUrl(track.spotifyLink) ? track.spotifyLink : null
                        const albumArtUrl = isSafeHttpUrl(track.albumArtUrl) ? track.albumArtUrl : null
                        const playedAt = formatTimeOfDay(track.playedAt)
                        return (
                          <TableRow key={track.id}>
                            <TableCell className="tabular-nums text-muted-foreground">{index + 1}</TableCell>
                            <TableCell className="min-w-48 whitespace-normal">
                              <div className="flex items-center gap-3">
                                <div className="size-9 shrink-0 overflow-hidden rounded-md bg-muted">
                                  {albumArtUrl ? (
                                    <img src={albumArtUrl} alt="" loading="lazy" decoding="async" className="size-full object-cover" />
                                  ) : (
                                    <div className="grid size-full place-items-center">
                                      <Music2 className="size-3.5 text-muted-foreground" />
                                    </div>
                                  )}
                                </div>
                                <div className="min-w-0">
                                  <div className="flex min-w-0 items-center gap-1.5">
                                    <div className="truncate font-medium">{track.title}</div>
                                    <ExplicitBadge explicit={track.explicit} />
                                  </div>
                                  <div className="text-xs text-muted-foreground">{track.artist}</div>
                                </div>
                              </div>
                            </TableCell>
                            <TableCell className="text-muted-foreground">{track.requestedBy || "—"}</TableCell>
                            <TableCell>
                              <span className="inline-flex items-center gap-1 tabular-nums text-muted-foreground">
                                <Vote className="size-3.5" />
                                {track.votes ?? 0}
                              </span>
                            </TableCell>
                            <TableCell className="tabular-nums text-muted-foreground">{playedAt || "—"}</TableCell>
                            <TableCell>
                              {spotifyLink ? (
                                <a
                                  href={spotifyLink}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="font-medium text-primary hover:underline"
                                >
                                  Spotify
                                </a>
                              ) : (
                                "—"
                              )}
                            </TableCell>
                          </TableRow>
                        )
                      })}
                    </TableBody>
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

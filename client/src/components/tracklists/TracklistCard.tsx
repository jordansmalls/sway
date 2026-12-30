import { Globe2, LockKeyhole, Music2, MoreHorizontal, Pencil, Trash2 } from "lucide-react"
import { Link } from "react-router-dom"

import type { PublicTracklistSummary, TracklistSummary } from "@/api/tracklists"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Switch } from "@/components/ui/switch"
import { isSafeHttpUrl } from "@/lib/tracklist-draft"

type Props = {
  tracklist: TracklistSummary | PublicTracklistSummary
  isMine?: boolean
  onOpen: () => void
  onEdit?: () => void
  onDelete?: () => void
  onVisibilityChange?: (isPublic: boolean) => void
  pending?: boolean
}

function updatedLabel(date: string) {
  const value = new Date(date)
  return Number.isNaN(value.getTime()) ? "Recently updated" : `Updated ${value.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}`
}

export function TracklistCard({ tracklist, isMine = false, onOpen, onEdit, onDelete, onVisibilityChange, pending }: Props) {
  const owner = "owner" in tracklist ? tracklist.owner : null
  const coverArtUrl = isSafeHttpUrl(tracklist.coverArtUrl) ? tracklist.coverArtUrl : null

  return (
    <Card
      role="button"
      tabIndex={0}
      onClick={onOpen}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget) return
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault()
          onOpen()
        }
      }}
      className="group cursor-pointer gap-0 bg-card py-0 transition hover:-translate-y-0.5 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <div className="relative aspect-[2.3/1] overflow-hidden bg-gradient-to-br from-violet-500/20 via-indigo-500/10 to-amber-400/15">
        {coverArtUrl ? <img src={coverArtUrl} alt="" loading="lazy" decoding="async" className="h-full w-full object-cover transition duration-300 group-hover:scale-[1.03]" /> : (
          <div className="flex h-full items-center justify-center"><Music2 className="size-10 text-primary/50" /></div>
        )}
        <Badge variant="secondary" className="absolute left-3 top-3 bg-background/90 backdrop-blur">
          {tracklist.visibility === "private" ? <LockKeyhole /> : <Globe2 />}
          {tracklist.visibility === "private" ? "Private" : "Public"}
        </Badge>
      </div>
      <CardHeader className="gap-2 px-4 pb-2 pt-4">
        <div className="flex items-start justify-between gap-2">
          <CardTitle className="min-w-0 truncate text-base font-semibold">{tracklist.title}</CardTitle>
          {isMine && onEdit && onDelete ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${tracklist.title}`} onClick={(event) => event.stopPropagation()}><MoreHorizontal /></Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" onClick={(event) => event.stopPropagation()}>
                <DropdownMenuItem onSelect={onEdit}><Pencil /> Edit</DropdownMenuItem>
                <DropdownMenuItem variant="destructive" onSelect={onDelete}><Trash2 /> Delete</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}
        </div>
        <p className="line-clamp-2 min-h-10 text-sm text-muted-foreground">{tracklist.description || "A tracklist ready for the next set."}</p>
      </CardHeader>
      <CardContent className="flex items-center justify-between gap-3 px-4 pb-4 pt-2 text-xs text-muted-foreground">
        <div className="min-w-0">
          <span>{tracklist.trackCount} {tracklist.trackCount === 1 ? "track" : "tracks"}</span>
          {owner ? <span> · by {owner.username ? <Link className="font-medium text-foreground hover:underline" to={`/${owner.username}`} onClick={(event) => event.stopPropagation()}>@{owner.username}</Link> : <span className="font-medium text-foreground">Sway DJ</span>}</span> : null}
          <span className="mt-1 block">{updatedLabel(tracklist.updatedAt)}</span>
        </div>
        {isMine && onVisibilityChange ? (
          <div className="flex shrink-0 items-center gap-2" onClick={(event) => event.stopPropagation()}>
            <span aria-hidden="true" className="text-xs font-medium text-muted-foreground">
              {tracklist.visibility === "public" ? "Public" : "Private"}
            </span>
            <Switch checked={tracklist.visibility === "public"} disabled={pending} aria-label={`Make ${tracklist.title} public`} onCheckedChange={onVisibilityChange} />
          </div>
        ) : null}
      </CardContent>
    </Card>
  )
}

import { Link, useNavigate } from "react-router-dom"
import { Check, ExternalLink, Inbox, Radio, ShieldCheck, Users, X } from "lucide-react"
import { toast } from "@/lib/toast"

import { getApiErrorMessage } from "@/api/client"
import {
  useAcceptModeratorInviteMutation,
  useDeclineModeratorInviteMutation,
  useModeratedRoomsQuery,
  useRemoveModeratorMutation,
} from "@/api/moderators"
import type { ModeratedActiveRoom, ModeratorInvite } from "@/api/types"
import { useCurrentUser } from "@/api/users"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"

function InviteRow({
  invite,
  onAccept,
  onDecline,
  busy,
}: {
  invite: ModeratorInvite
  onAccept: (roomId: string) => void
  onDecline: (roomId: string) => void
  busy: boolean
}) {
  return (
    <div className="flex flex-col gap-3 rounded-lg border bg-card p-4 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0 space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="truncate font-semibold">{invite.roomName}</span>
          <Badge variant="secondary" className="text-[10px]">
            {invite.roomCode}
          </Badge>
          {invite.hostUsername && (
            <span className="text-xs text-muted-foreground">
              Hosted by @{invite.hostUsername}
            </span>
          )}
        </div>
        {invite.roomDescription && (
          <p className="line-clamp-1 text-xs text-muted-foreground">
            {invite.roomDescription}
          </p>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <Button
          size="sm"
          disabled={busy}
          onClick={() => onAccept(invite.roomId)}
          className="h-8"
        >
          <Check className="size-3.5" />
          Accept &amp; Join
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={busy}
          onClick={() => onDecline(invite.roomId)}
          className="h-8"
        >
          <X className="size-3.5" />
          Decline
        </Button>
      </div>
    </div>
  )
}

function ActiveModeratedRoomCard({
  room,
  currentUserId,
}: {
  room: ModeratedActiveRoom
  currentUserId: string
}) {
  const removeMutation = useRemoveModeratorMutation(room._id)

  async function handleLeave() {
    try {
      await removeMutation.mutateAsync(currentUserId)
      toast.success("Left booth", {
        flaggedTitle: "You Left the Booth.",
        description: `You are no longer moderating ${room.roomName}.`,
        flaggedDescription: `You are no longer moderating ${room.roomName}.`,
      })
    } catch (error) {
      toast.error("Couldn't leave room", {
        flaggedTitle: "Oops. Couldn't leave room.",
        description: getApiErrorMessage(error, "Please try again."),
        flaggedDescription: getApiErrorMessage(error, "Please try again."),
      })
    }
  }

  return (
    <div className="flex flex-col gap-3 rounded-lg border bg-card p-4 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0 space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="truncate font-semibold">{room.roomName}</span>
          <Badge variant="secondary" className="text-[10px]">
            {room.roomCode}
          </Badge>
          <span className="flex items-center gap-1 rounded-full border border-emerald-500/20 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-emerald-600 dark:text-emerald-400">
            <span className="size-1.5 animate-pulse rounded-full bg-emerald-500" />
            Live
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
          {room.hostUsername && <span>Host: @{room.hostUsername}</span>}
          <span className="inline-flex items-center gap-1 tabular-nums">
            <Users className="size-3" />
            {room.liveGuests} live
          </span>
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <Button asChild size="sm" className="h-8">
          <Link to={`/room/admin/${room.roomCode}`}>
            Open Booth
            <ExternalLink className="size-3.5" />
          </Link>
        </Button>
        <Button
          size="sm"
          variant="ghost"
          disabled={removeMutation.isPending}
          onClick={handleLeave}
          className="h-8 text-xs text-muted-foreground"
        >
          Leave
        </Button>
      </div>
    </div>
  )
}

/**
 * Simplified MVP dashboard shown to accounts signed up as Moderator.
 */
export function ModeratorDashboard() {
  const user = useCurrentUser()
  const navigate = useNavigate()
  const moderatedQuery = useModeratedRoomsQuery({ enabled: Boolean(user?._id) })
  const acceptMutation = useAcceptModeratorInviteMutation()
  const declineMutation = useDeclineModeratorInviteMutation()

  const invites = moderatedQuery.data?.invites ?? []
  const activeRooms = moderatedQuery.data?.activeRooms ?? []
  const pastRooms = moderatedQuery.data?.pastRooms ?? []
  const busy = acceptMutation.isPending || declineMutation.isPending

  async function handleAccept(roomId: string) {
    try {
      const result = await acceptMutation.mutateAsync(roomId)
      toast.success("Invite accepted", {
        flaggedTitle: "Invite Accepted!",
        description: result.message,
        flaggedDescription: result.message,
      })
      navigate(`/room/admin/${result.roomCode}`)
    } catch (error) {
      toast.error("Couldn't accept invite", {
        flaggedTitle: "Oops. Couldn't accept invite.",
        description: getApiErrorMessage(error, "Please try again."),
        flaggedDescription: getApiErrorMessage(error, "Please try again."),
      })
    }
  }

  async function handleDecline(roomId: string) {
    try {
      const declinedRoomName = invites.find((item) => item.roomId === roomId)?.roomName
      await declineMutation.mutateAsync(roomId)
      toast.info("Invite declined", {
        flaggedTitle: "Invite Declined.",
        description: declinedRoomName
          ? `You declined the moderator invite for ${declinedRoomName}.`
          : "This moderator invite has been removed from your inbox.",
        flaggedDescription: declinedRoomName
          ? `You declined the moderator invite for ${declinedRoomName}.`
          : "This moderator invite has been removed from your inbox.",
        flagGatedDescription: true,
      })
    } catch (error) {
      toast.error("Couldn't decline invite", {
        flaggedTitle: "Oops. Couldn't decline invite.",
        description: getApiErrorMessage(error, "Please try again."),
        flaggedDescription: getApiErrorMessage(error, "Please try again."),
      })
    }
  }

  return (
    <div className="flex-1 space-y-6 overflow-y-auto p-4 sm:p-6">
      <section className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-semibold tracking-tight">
              Welcome, @{user?.username ?? "moderator"}.
            </h1>
            <Badge variant="secondary" className="gap-1">
              <ShieldCheck className="size-3" />
              Moderator
            </Badge>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            Give a DJ your username{" "}
            <span className="font-mono font-medium text-foreground">
              @{user?.username}
            </span>{" "}
            so they can invite you to help run their live request queue.
          </p>
        </div>
        <Button asChild variant="outline" size="sm" className="self-start sm:self-auto">
          <Link to="/settings">Account settings</Link>
        </Button>
      </section>

      {moderatedQuery.isLoading ? (
        <div className="space-y-3">
          <Skeleton className="h-20 w-full rounded-lg" />
          <Skeleton className="h-20 w-full rounded-lg" />
        </div>
      ) : moderatedQuery.isError ? (
        <div className="rounded-lg border bg-card p-6 text-center">
          <p className="text-sm text-muted-foreground">
            Couldn't load your rooms right now.
          </p>
          <Button
            variant="outline"
            size="sm"
            onClick={() => moderatedQuery.refetch()}
            className="mt-3"
          >
            Try again
          </Button>
        </div>
      ) : (
        <>
          <section className="space-y-3">
            <div className="flex items-center gap-2">
              <Inbox className="size-4 text-violet-500" />
              <h2 className="text-sm font-semibold">Pending Invitations</h2>
              {invites.length > 0 && (
                <Badge variant="secondary" className="text-xs">
                  {invites.length}
                </Badge>
              )}
            </div>
            {invites.length > 0 ? (
              <div className="space-y-2">
                {invites.map((invite) => (
                  <InviteRow
                    key={invite._id}
                    invite={invite}
                    onAccept={handleAccept}
                    onDecline={handleDecline}
                    busy={busy}
                  />
                ))}
              </div>
            ) : (
              <div className="rounded-lg border border-dashed bg-muted/20 px-4 py-6 text-center text-xs text-muted-foreground">
                No pending invites right now. When a DJ invites @{user?.username}, it will show up here immediately.
              </div>
            )}
          </section>

          <section className="space-y-3">
            <div className="flex items-center gap-2">
              <Radio className="size-4 text-emerald-500" />
              <h2 className="text-sm font-semibold">Active Rooms You Moderate</h2>
            </div>
            {activeRooms.length > 0 ? (
              <div className="space-y-2">
                {activeRooms.map((room) => (
                  <ActiveModeratedRoomCard
                    key={room._id}
                    room={room}
                    currentUserId={user?._id ?? ""}
                  />
                ))}
              </div>
            ) : (
              <div className="rounded-lg border border-dashed bg-muted/20 px-4 py-6 text-center text-xs text-muted-foreground">
                You aren't moderating any live rooms yet.
              </div>
            )}
          </section>

          {pastRooms.length > 0 && (
            <section className="space-y-3">
              <h2 className="text-sm font-semibold text-muted-foreground">
                Past Moderated Rooms
              </h2>
              <div className="divide-y rounded-lg border bg-card">
                {pastRooms.map((room) => (
                  <div
                    key={room._id}
                    className="flex items-center justify-between gap-3 px-4 py-3 text-sm"
                  >
                    <div className="min-w-0">
                      <div className="truncate font-medium">{room.roomName}</div>
                      <div className="text-xs text-muted-foreground">
                        {room.hostUsername ? `Host: @${room.hostUsername} · ` : ""}
                        {room.roomCode}
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <Button asChild variant="outline" size="sm" className="h-7 text-xs">
                        <Link to={`/${room.roomCode}/tracklist`}>Tracklist</Link>
                      </Button>
                      <Button asChild variant="ghost" size="sm" className="h-7 text-xs">
                        <Link to={`/room/${room.roomCode}/recap`}>Recap</Link>
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}
        </>
      )}
    </div>
  )
}

/**
 * Compact strip shown on a DJ's dashboard whenever they have pending moderator
 * invites or active rooms they're co-moderating for another DJ.
 */
export function ModeratorAccessStrip() {
  const user = useCurrentUser()
  const navigate = useNavigate()
  const moderatedQuery = useModeratedRoomsQuery({ enabled: Boolean(user?._id) })
  const acceptMutation = useAcceptModeratorInviteMutation()
  const declineMutation = useDeclineModeratorInviteMutation()

  const invites = moderatedQuery.data?.invites ?? []
  const activeRooms = moderatedQuery.data?.activeRooms ?? []
  if (invites.length === 0 && activeRooms.length === 0) return null

  const busy = acceptMutation.isPending || declineMutation.isPending

  async function handleAccept(roomId: string) {
    try {
      const result = await acceptMutation.mutateAsync(roomId)
      toast.success("Invite accepted", {
        flaggedTitle: "Invite Accepted!",
        description: result.message,
        flaggedDescription: result.message,
      })
      navigate(`/room/admin/${result.roomCode}`)
    } catch (error) {
      toast.error("Couldn't accept invite", {
        flaggedTitle: "Oops. Couldn't accept invite.",
        description: getApiErrorMessage(error, "Please try again."),
        flaggedDescription: getApiErrorMessage(error, "Please try again."),
      })
    }
  }

  async function handleDecline(roomId: string) {
    try {
      const declinedRoomName = invites.find((item) => item.roomId === roomId)?.roomName
      await declineMutation.mutateAsync(roomId)
      toast.info("Invite declined", {
        flaggedTitle: "Invite Declined.",
        description: declinedRoomName
          ? `You declined the moderator invite for ${declinedRoomName}.`
          : "This moderator invite has been removed from your inbox.",
        flaggedDescription: declinedRoomName
          ? `You declined the moderator invite for ${declinedRoomName}.`
          : "This moderator invite has been removed from your inbox.",
        flagGatedDescription: true,
      })
    } catch (error) {
      toast.error("Couldn't decline invite", {
        flaggedTitle: "Oops. Couldn't decline invite.",
        description: getApiErrorMessage(error, "Please try again."),
        flaggedDescription: getApiErrorMessage(error, "Please try again."),
      })
    }
  }

  return (
    <section className="space-y-2.5 rounded-lg border bg-card p-4">
      <div className="flex items-center gap-2">
        <ShieldCheck className="size-4 text-violet-500" />
        <h2 className="text-sm font-semibold">Co-DJ / Moderator Access</h2>
      </div>
      <div className="space-y-2">
        {invites.map((invite) => (
          <InviteRow
            key={invite._id}
            invite={invite}
            onAccept={handleAccept}
            onDecline={handleDecline}
            busy={busy}
          />
        ))}
        {activeRooms.map((room) => (
          <ActiveModeratedRoomCard
            key={room._id}
            room={room}
            currentUserId={user?._id ?? ""}
          />
        ))}
      </div>
    </section>
  )
}

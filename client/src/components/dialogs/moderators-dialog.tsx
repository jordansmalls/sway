import { useState } from "react"
import { useNavigate } from "react-router-dom"
import { LogOut, ShieldCheck, UserPlus, Users, X } from "lucide-react"
import { toast } from "@/lib/toast"

import { getApiErrorMessage } from "@/api/client"
import {
  useInviteModeratorMutation,
  useRemoveModeratorMutation,
  useRoomModeratorsQuery,
} from "@/api/moderators"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"

type ModeratorsDialogProps = {
  roomId: string
  roomName: string
  roomActive: boolean
  isOwner: boolean
  currentUserId: string
}

export function ModeratorsDialog({
  roomId,
  roomName,
  roomActive,
  isOwner,
  currentUserId,
}: ModeratorsDialogProps) {
  const [open, setOpen] = useState(false)
  const [username, setUsername] = useState("")
  const navigate = useNavigate()

  const moderatorsQuery = useRoomModeratorsQuery(roomId, { enabled: Boolean(roomId) })
  const inviteMutation = useInviteModeratorMutation(roomId)
  const removeMutation = useRemoveModeratorMutation(roomId)

  const host = moderatorsQuery.data?.host
  const moderators = moderatorsQuery.data?.moderators ?? []
  const acceptedCount = moderators.filter((m) => m.status === "accepted").length

  async function handleInvite(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const cleaned = username.trim().replace(/^@+/, "")
    if (!cleaned || inviteMutation.isPending) return

    try {
      const result = await inviteMutation.mutateAsync(cleaned)
      setUsername("")
      toast.success("Invite sent", {
        flaggedTitle: "Invite Sent!",
        description: result.message,
        flaggedDescription: result.message,
      })
    } catch (error) {
      toast.error("Couldn't send invite", {
        flaggedTitle: "Oops. Couldn't send invite.",
        description: getApiErrorMessage(error, "Check the username and try again."),
        flaggedDescription: getApiErrorMessage(error, "Check the username and try again."),
      })
    }
  }

  async function handleRemove(moderatorUserId: string, label: string) {
    try {
      const result = await removeMutation.mutateAsync(moderatorUserId)
      const selfLeaving = moderatorUserId === currentUserId && !isOwner
      toast.success(selfLeaving ? "Left room" : "Access updated", {
        flaggedTitle: selfLeaving ? "You Left the Room." : "Access Updated.",
        description: result.message || `Updated access for @${label}.`,
        flaggedDescription: result.message || `Updated access for @${label}.`,
      })
      if (selfLeaving) {
        setOpen(false)
        navigate("/dashboard", { replace: true })
      }
    } catch (error) {
      toast.error("Couldn't update moderator access", {
        flaggedTitle: "Oops. Couldn't update moderator access.",
        description: getApiErrorMessage(error, "Please try again."),
        flaggedDescription: getApiErrorMessage(error, "Please try again."),
      })
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm" className="shrink-0 text-xs">
          <Users className="size-3.5" />
          <span className="hidden sm:inline">Moderators</span>
          <span className="sr-only sm:hidden">Moderators</span>
          {acceptedCount > 0 && (
            <Badge variant="secondary" className="ml-0.5 h-4 px-1.5 text-[10px]">
              {acceptedCount}
            </Badge>
          )}
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ShieldCheck className="size-4 text-violet-500" />
            Booth Moderators
          </DialogTitle>
          <DialogDescription>
            {isOwner
              ? `Invite co-DJs, MCs, or helpers by username to manage ${roomName}'s queue and join booth chat.`
              : `People currently helping manage ${roomName}.`}
          </DialogDescription>
        </DialogHeader>

        {isOwner && roomActive && (
          <form onSubmit={handleInvite} className="flex gap-2">
            <Input
              value={username}
              onChange={(event) => setUsername(event.target.value)}
              placeholder="Enter username (e.g. dj_helper)"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              disabled={inviteMutation.isPending}
              className="flex-1"
            />
            <Button
              type="submit"
              size="sm"
              disabled={!username.trim() || inviteMutation.isPending}
              className="shrink-0"
            >
              <UserPlus className="size-3.5" />
              {inviteMutation.isPending ? "Inviting..." : "Invite"}
            </Button>
          </form>
        )}

        <div className="space-y-2">
          <div className="text-xs font-medium text-muted-foreground">Booth team</div>
          <div className="divide-y rounded-lg border">
            {host && (
              <div className="flex items-center justify-between gap-2 px-3 py-2.5 text-sm">
                <div className="min-w-0">
                  <span className="font-medium">@{host.username ?? "host"}</span>
                </div>
                <Badge variant="secondary" className="text-[10px]">
                  Host
                </Badge>
              </div>
            )}

            {moderatorsQuery.isLoading ? (
              <div className="px-3 py-4 text-center text-xs text-muted-foreground">
                Loading team...
              </div>
            ) : moderators.length > 0 ? (
              moderators.map((mod) => (
                <div
                  key={mod._id}
                  className="flex items-center justify-between gap-2 px-3 py-2.5 text-sm"
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="truncate font-medium">@{mod.username}</span>
                    <Badge
                      variant={mod.status === "accepted" ? "outline" : "secondary"}
                      className="text-[10px] capitalize"
                    >
                      {mod.status === "accepted" ? "Active" : "Pending"}
                    </Badge>
                  </div>
                  {isOwner ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      disabled={removeMutation.isPending}
                      onClick={() => handleRemove(mod.userId, mod.username)}
                      aria-label={`Remove ${mod.username}`}
                      title={mod.status === "pending" ? "Cancel invite" : "Remove moderator"}
                    >
                      <X className="size-3.5 text-muted-foreground" />
                    </Button>
                  ) : mod.userId === currentUserId ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={removeMutation.isPending}
                      onClick={() => handleRemove(mod.userId, mod.username)}
                      className="h-7 px-2 text-xs text-destructive hover:text-destructive"
                    >
                      <LogOut className="size-3" />
                      Leave
                    </Button>
                  ) : null}
                </div>
              ))
            ) : (
              <div className="px-3 py-4 text-center text-xs text-muted-foreground">
                No moderators invited yet.
              </div>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}

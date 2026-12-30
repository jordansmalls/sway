import { useEffect, useRef, useState } from "react"
import { MessageSquare, Send } from "lucide-react"
import { toast } from "@/lib/toast"

import { getApiErrorMessage } from "@/api/client"
import {
  useModeratorMessagesQuery,
  useSendModeratorMessageMutation,
} from "@/api/moderators"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet"
import { formatTimeOfDay } from "@/lib/format"
import { cn } from "@/lib/utils"

type ModeratorChatProps = {
  roomId: string
  roomName: string
  roomActive: boolean
  currentUserId: string
  open: boolean
  onOpenChange: (open: boolean) => void
  unreadCount: number
}

export function ModeratorChat({
  roomId,
  roomName,
  roomActive,
  currentUserId,
  open,
  onOpenChange,
  unreadCount,
}: ModeratorChatProps) {
  const [draft, setDraft] = useState("")
  const listEndRef = useRef<HTMLDivElement>(null)
  const messagesQuery = useModeratorMessagesQuery(roomId, { enabled: Boolean(roomId) })
  const sendMutation = useSendModeratorMessageMutation(roomId)
  const messages = messagesQuery.data?.messages ?? []

  useEffect(() => {
    if (!open) return
    listEndRef.current?.scrollIntoView({ behavior: "smooth" })
  }, [open, messages.length])

  async function handleSend(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const body = draft.trim()
    if (!body || !roomActive || sendMutation.isPending) return

    try {
      await sendMutation.mutateAsync(body)
      setDraft("")
    } catch (error) {
      toast.error("Couldn't send message", {
        flaggedTitle: "Oops. Couldn't send message.",
        description: getApiErrorMessage(error, "Please try again."),
        flaggedDescription: getApiErrorMessage(error, "Please try again."),
      })
    }
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetTrigger asChild>
        <Button variant="outline" size="sm" className="relative shrink-0 text-xs">
          <MessageSquare className="size-3.5" />
          <span className="hidden sm:inline">Mod Chat</span>
          <span className="sr-only sm:hidden">Moderator Chat</span>
          {unreadCount > 0 && (
            <Badge className="ml-0.5 h-4 min-w-4 px-1 text-[10px]">
              {unreadCount > 99 ? "99+" : unreadCount}
            </Badge>
          )}
        </Button>
      </SheetTrigger>
      <SheetContent side="right" className="flex h-full w-full flex-col gap-0 p-0 sm:max-w-md">
        <SheetHeader className="border-b px-4 py-3.5">
          <SheetTitle className="flex items-center gap-2 text-base">
            <MessageSquare className="size-4 text-violet-500" />
            Moderator Chat
          </SheetTitle>
          <SheetDescription className="text-xs">
            Private booth chat for {roomName}. Only the host and accepted moderators can see this.
          </SheetDescription>
        </SheetHeader>

        <div className="flex-1 space-y-3 overflow-y-auto px-4 py-4">
          {messagesQuery.isLoading ? (
            <div className="py-8 text-center text-xs text-muted-foreground">
              Loading booth chat...
            </div>
          ) : messages.length > 0 ? (
            messages.map((message) => {
              const isMe = message.senderId === currentUserId
              return (
                <div
                  key={message._id}
                  className={cn("flex flex-col gap-1", isMe ? "items-end" : "items-start")}
                >
                  <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                    <span className="font-medium text-foreground/80">
                      @{message.senderUsername}
                    </span>
                    <span className="rounded bg-muted px-1 py-0.25 text-[9px] uppercase tracking-wide">
                      {message.senderRole === "owner" ? "Host" : "Mod"}
                    </span>
                    <span>{formatTimeOfDay(message.createdAt)}</span>
                  </div>
                  <div
                    className={cn(
                      "max-w-[85%] rounded-lg px-3 py-2 text-sm leading-relaxed break-words",
                      isMe
                        ? "bg-primary text-primary-foreground"
                        : "border bg-muted/50 text-foreground"
                    )}
                  >
                    {message.body}
                  </div>
                </div>
              )
            })
          ) : (
            <div className="flex h-full flex-col items-center justify-center py-12 text-center">
              <MessageSquare className="mb-2 size-6 text-muted-foreground/50" />
              <p className="text-sm font-medium">No booth messages yet</p>
              <p className="mt-1 max-w-xs text-xs text-muted-foreground">
                Coordinate breaks, shoutouts, or next tracks with your team here.
              </p>
            </div>
          )}
          <div ref={listEndRef} />
        </div>

        <form onSubmit={handleSend} className="flex items-center gap-2 border-t p-3">
          <Input
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            placeholder={roomActive ? "Message the booth team..." : "Room ended — chat is read-only"}
            maxLength={500}
            disabled={!roomActive || sendMutation.isPending}
            className="flex-1"
          />
          <Button
            type="submit"
            size="icon"
            disabled={!roomActive || !draft.trim() || sendMutation.isPending}
            aria-label="Send message"
          >
            <Send className="size-4" />
          </Button>
        </form>
      </SheetContent>
    </Sheet>
  )
}

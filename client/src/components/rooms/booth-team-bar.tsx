import { Coffee, Disc3, Headphones, Mic2, Radio } from "lucide-react"

import type { BoothMemberPresence, BoothMemberStatus } from "@/api/types"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { cn } from "@/lib/utils"

const STATUS_META: Record<
  BoothMemberStatus,
  { label: string; icon: typeof Disc3; pillClass: string }
> = {
  on_decks: {
    label: "On Decks",
    icon: Disc3,
    pillClass:
      "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  },
  mcing: {
    label: "MC'ing",
    icon: Mic2,
    pillClass:
      "border-violet-500/30 bg-violet-500/10 text-violet-700 dark:text-violet-300",
  },
  assisting: {
    label: "Assisting",
    icon: Headphones,
    pillClass:
      "border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300",
  },
  on_break: {
    label: "On Break",
    icon: Coffee,
    pillClass:
      "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300",
  },
}

const STATUS_OPTIONS: BoothMemberStatus[] = [
  "on_decks",
  "mcing",
  "assisting",
  "on_break",
]

type BoothTeamBarProps = {
  members: BoothMemberPresence[]
  currentUserId: string
  currentRole: "owner" | "moderator"
  onChangeStatus: (status: BoothMemberStatus) => void
}

export function BoothTeamBar({
  members,
  currentUserId,
  currentRole,
  onChangeStatus,
}: BoothTeamBarProps) {
  const me = members.find((member) => member.userId === currentUserId)
  const myStatus: BoothMemberStatus =
    me?.status ?? (currentRole === "owner" ? "on_decks" : "assisting")
  const myMeta = STATUS_META[myStatus]
  const MyIcon = myMeta.icon

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-card px-3 py-2">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
          <Radio className="size-3.5 text-emerald-500" />
          Live in booth
        </span>
        {members.length > 0 ? (
          <div className="flex flex-wrap items-center gap-1.5">
            {members.map((member) => {
              const meta = STATUS_META[member.status] ?? STATUS_META.assisting
              const StatusIcon = meta.icon
              return (
                <span
                  key={member.userId}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-medium",
                    meta.pillClass
                  )}
                >
                  <span className="size-1.5 rounded-full bg-current" />
                  <span>@{member.username}</span>
                  <span className="opacity-60">·</span>
                  <StatusIcon className="size-3" />
                  <span>{meta.label}</span>
                </span>
              )
            })}
          </div>
        ) : (
          <span className="text-xs text-muted-foreground">Connecting...</span>
        )}
      </div>

      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size="sm" className="h-7 shrink-0 gap-1.5 px-2.5 text-xs">
            <MyIcon className="size-3.5" />
            <span>Status: {myMeta.label}</span>
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-44">
          <DropdownMenuRadioGroup
            value={myStatus}
            onValueChange={(value) => onChangeStatus(value as BoothMemberStatus)}
          >
            {STATUS_OPTIONS.map((status) => {
              const meta = STATUS_META[status]
              const Icon = meta.icon
              return (
                <DropdownMenuRadioItem key={status} value={status}>
                  <Icon className="mr-1.5 size-3.5" />
                  {meta.label}
                </DropdownMenuRadioItem>
              )
            })}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}

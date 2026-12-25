import { Users } from "lucide-react"

import { Badge } from "@/components/ui/badge"
import { buildPresenceTooltip } from "@/lib/room-presence"
import { cn } from "@/lib/utils"

interface RoomPresenceBadgeProps {
  active: boolean
  liveGuests?: number
  uniqueGuests?: number
  peakConcurrentGuests?: number
  className?: string
}

export function RoomPresenceBadge({
  active,
  liveGuests = 0,
  uniqueGuests = 0,
  peakConcurrentGuests = 0,
  className,
}: RoomPresenceBadgeProps) {
  const safeLive = active ? Math.max(0, liveGuests) : 0
  const safeUnique = Math.max(uniqueGuests, safeLive)
  const safePeak = Math.max(peakConcurrentGuests, safeLive)
  const tooltip = buildPresenceTooltip({
    active,
    liveGuests: safeLive,
    uniqueGuests: safeUnique,
    peakConcurrentGuests: safePeak,
  })

  return (
    <Badge
      variant="secondary"
      title={tooltip}
      aria-label={tooltip}
      className={cn("gap-1.5 tabular-nums font-medium", className)}
    >
      <Users className="size-3" />
      {active ? (
        <>
          <span>{safeLive.toLocaleString()} live</span>
          {safeUnique > safeLive ? (
            <span className="hidden text-muted-foreground sm:inline">
              · {safeUnique.toLocaleString()} joined
            </span>
          ) : null}
        </>
      ) : (
        <span>
          {safeUnique.toLocaleString()} joined
          {safePeak > 0 ? ` · ${safePeak.toLocaleString()} peak` : ""}
        </span>
      )}
    </Badge>
  )
}

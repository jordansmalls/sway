import * as React from "react"
import { Link, useLocation } from "react-router-dom"
import {
  ChartSpline,
  ChevronRight,
  CircleHelp,
  Disc3,
  FileDown,
  Folder,
  Eye,
  Gauge,
  Layers,
  ListMusic,
  Plus,
  Settings,
  ShieldCheck,
  Trash2,
  User as UserIcon,
} from "lucide-react"

import { getApiErrorMessage } from "@/api/client"
import { useModeratedRoomsQuery } from "@/api/moderators"
import { useDeleteRoomMutation, useLatestRoomsQuery } from "@/api/rooms"
import { useAccountUsageQuery } from "@/api/usage"
import type { User } from "@/api/types"
import { Progress } from "@/components/ui/progress"
import { getQuotaIndicatorClass } from "@/lib/usage-calculator"
import { AnimatedThemeToggler } from "@/registry/magicui/animated-theme-toggler"
import { Button } from "@/components/ui/button"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/components/ui/sidebar"
import { toast } from "@/lib/toast"
import { NavUser } from "./nav-user"
import { SwayLogo } from "@/components/sway-logo"
import { useDemoSession } from "@/components/demo/demo-context"
import { roomExperiencePath } from "@/lib/demo-session"
import { hasModeratorsFeature } from "@/lib/feature-flags"

type AppSidebarProps = React.ComponentProps<typeof Sidebar> & {
  user?: User | null
  showNewRoomAction?: boolean
}

export function AppSidebar({
  user,
  showNewRoomAction = true,
  ...props
}: AppSidebarProps) {
  const demo = useDemoSession()
  const location = useLocation()
  const modsEnabled = !demo && hasModeratorsFeature(user)
  const isModeratorAccount = modsEnabled && user?.accountRole === "moderator"
  const hasActiveRoom = Boolean(user?.hasActiveRoom)
  const latestRoomsQuery = useLatestRoomsQuery({
    enabled: Boolean(user?._id) && !isModeratorAccount,
  })
  const latestRooms = latestRoomsQuery.data?.latestRooms ?? []
  const usageQuery = useAccountUsageQuery("30d", {
    enabled: !demo && Boolean(user?._id) && !isModeratorAccount,
  })
  const accountUsage = usageQuery.data?.usage
  const moderatedRoomsQuery = useModeratedRoomsQuery({
    enabled: Boolean(user?._id) && modsEnabled,
  })
  const moderatedActiveRooms = moderatedRoomsQuery.data?.activeRooms ?? []
  const pendingInviteCount = moderatedRoomsQuery.data?.invites.length ?? 0
  const deleteRoomMutation = useDeleteRoomMutation()
  const [roomToDelete, setRoomToDelete] = React.useState<{
    _id: string
    roomName: string
    roomCode: string
  } | null>(null)
  const profilePath = user?.username ? `/${user.username}` : "/username"
  const navItems = demo ? [
    { label: "DJ room", icon: Folder, iconClassName: "text-violet-500 dark:text-icon-gold", to: `/demo/room/admin/${demo.room.roomCode}`, active: location.pathname.includes("/admin/") },
    { label: "Guest view", icon: Eye, iconClassName: "text-blue-500 dark:text-icon-gray", to: `/demo/room/${demo.room.roomCode}`, active: false },
    { label: "Tracklist", icon: ListMusic, iconClassName: "text-pink-500 dark:text-icon-indigo", to: `/demo/${demo.room.roomCode}/tracklist`, active: false },
  ] : isModeratorAccount ? [
    {
      label: "Dashboard",
      icon: ShieldCheck,
      iconClassName: "text-violet-500 dark:text-icon-gold",
      to: "/dashboard",
      active: location.pathname === "/dashboard",
    },
  ] : [
    {
      label: "Dashboard",
      icon: ChartSpline,
      iconClassName: "text-violet-500 dark:text-icon-gold",
      to: "/dashboard",
      active: location.pathname === "/dashboard",
    },
    {
      label: "Past Rooms",
      icon: Layers,
      iconClassName: "text-[#4E58AB]",
      to: "/past-rooms",
      active: location.pathname === "/past-rooms",
    },
    {
      label: "Tracklists",
      icon: ListMusic,
      iconClassName: "text-pink-500 dark:text-icon-indigo",
      to: "/tracklists",
      active: location.pathname.startsWith("/tracklists"),
    },
    {
      label: "Profile",
      icon: UserIcon,
      iconClassName: "text-[#C39D03]",
      to: profilePath,
      active: location.pathname === profilePath,
    },
    {
      label: "Insights & Exports",
      icon: FileDown,
      iconClassName: "text-pink-500 dark:text-icon-indigo",
      to: "/insights",
      active: location.pathname === "/insights",
    },
    {
      label: "Crates & Library",
      icon: Disc3,
      iconClassName: "text-emerald-500 dark:text-emerald-400",
      to: "/library",
      active: location.pathname === "/library",
    },
    {
      label: "Usage & Limits",
      icon: Gauge,
      iconClassName: "text-amber-500 dark:text-icon-gold",
      to: "/usage",
      active: location.pathname === "/usage",
    },
  ]

  async function handleDeleteRoom(event: React.MouseEvent<HTMLButtonElement>) {
    event.preventDefault()
    if (!roomToDelete || !user?._id) return

    try {
      await deleteRoomMutation.mutateAsync({
        roomId: roomToDelete._id,
      })
      toast.success("Room deleted", {
        flaggedTitle: "Room Deleted.",
        description: `${roomToDelete.roomName} has been permanently deleted.`,
        flaggedDescription: `${roomToDelete.roomName} has been permanently deleted.`,
      })
      setRoomToDelete(null)
    } catch (error) {
      console.error("Error deleting room:", error)
      toast.error("Failed to delete room", {
        flaggedTitle: "Oops. Couldn't delete room.",
        description: getApiErrorMessage(error, "Please try again."),
        flaggedDescription: getApiErrorMessage(error, "Please try again."),
      })
    }
  }

  return (
    <Sidebar collapsible="offcanvas" className="!border-r-0" {...props}>
      <SidebarHeader className="flex flex-row items-center justify-between px-3 py-3">
        <Link to={demo ? "/demo" : "/dashboard"} className="flex h-8 items-center px-1">
          <SwayLogo className="h-6" />
        </Link>
        <AnimatedThemeToggler />
      </SidebarHeader>

      <SidebarContent className="px-2">
        <SidebarGroup className="p-0">
          <SidebarGroupContent>
            <SidebarMenu>
              {navItems.map((item) => (
                <SidebarMenuItem key={item.label}>
                  <SidebarMenuButton asChild isActive={item.active} className="h-9">
                    <Link to={item.to}>
                      <item.icon className={`size-4 shrink-0 ${item.iconClassName}`} />
                      <span>{item.label}</span>
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              ))}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>

        {!isModeratorAccount && (
        <SidebarGroup className="mt-2 p-0">
          <div className="flex items-center justify-between px-2 py-1">
            <SidebarGroupLabel className="h-auto px-0 text-[10px] font-medium uppercase tracking-[0.14em]">
              Rooms
            </SidebarGroupLabel>
            <div className="flex gap-1">
              {!demo && !hasActiveRoom ? (
                <Button variant="ghost" size="icon" className="size-5" asChild>
                  <Link to="/create-room" aria-label="Create room">
                    <Plus className="size-3 text-violet-500 dark:text-icon-gold" />
                  </Link>
                </Button>
              ) : null}
            </div>
          </div>
          <SidebarGroupContent>
            <SidebarMenu>
              {latestRoomsQuery.isLoading ? (
                Array.from({ length: 3 }).map((_, index) => (
                  <SidebarMenuItem key={index}>
                    <div className="mx-2 my-1 h-6 animate-pulse rounded bg-sidebar-accent" />
                  </SidebarMenuItem>
                ))
              ) : latestRooms.length > 0 ? (
                latestRooms.map((room) => {
                  const roomPath = roomExperiencePath(room.active
                    ? `/room/admin/${room.roomCode}`
                    : `/${room.roomCode}/tracklist`)
                  const isInActiveRoom =
                    room.active &&
                    location.pathname.toLowerCase() === roomPath.toLowerCase()

                  return (
                    <React.Fragment key={room._id}>
                      {room.active && !isInActiveRoom ? (
                        <SidebarMenuItem>
                          <SidebarMenuButton
                            asChild
                            className="h-8 bg-emerald-500/10 font-medium text-emerald-700 hover:bg-emerald-500/15 hover:text-emerald-800 dark:text-emerald-400 dark:hover:text-emerald-300"
                          >
                            <Link to={roomExperiencePath(`/room/admin/${room.roomCode}`)}>
                              <span className="min-w-0 flex-1 truncate">Join active room</span>
                              <ChevronRight className="ml-auto size-3.5 shrink-0" />
                            </Link>
                          </SidebarMenuButton>
                        </SidebarMenuItem>
                      ) : null}
                      <SidebarMenuItem>
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <SidebarMenuButton
                              isActive={location.pathname === roomPath}
                              className="h-8"
                            >
                              <Folder className={`size-3.5 shrink-0 text-muted-foreground ${room.active ? "dark:text-icon-gold" : "dark:text-icon-gray"}`} />
                              <span className="min-w-0 flex-1 truncate" title={room.roomName}>{room.roomName}</span>
                              {room.active ? (
                              <span className="ml-auto flex shrink-0 items-center gap-1 text-[9px] font-semibold uppercase tracking-wide text-emerald-600 dark:text-emerald-400">
                                <span className="size-1.5 animate-pulse rounded-full bg-emerald-500" />
                                  Live
                                </span>
                              ) : null}
                            </SidebarMenuButton>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent side="right" align="start" className="w-44">
                            <DropdownMenuItem asChild>
                              <Link to={roomExperiencePath(`/room/admin/${room.roomCode}`)}>
                                <Eye className="size-4 dark:text-icon-gray" />
                                Room view
                              </Link>
                            </DropdownMenuItem>
                            <DropdownMenuItem asChild>
                              <Link to={roomExperiencePath(`/${room.roomCode}/tracklist`)}>
                                <ListMusic className="size-4 dark:text-icon-indigo" />
                                Tracklist
                              </Link>
                            </DropdownMenuItem>
                            <DropdownMenuSeparator />
                            <DropdownMenuItem
                              variant="destructive"
                              disabled={Boolean(demo)}
                              onSelect={() => setRoomToDelete(room)}
                            >
                              <Trash2 className="size-4" />
                              Delete room
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </SidebarMenuItem>
                    </React.Fragment>
                  )
                })
              ) : (
                <SidebarMenuItem>
                  <div className="px-2 py-1.5 text-xs text-muted-foreground">
                    You have no rooms yet.
                  </div>
                </SidebarMenuItem>
              )}

              {!demo && showNewRoomAction && !hasActiveRoom ? (
                <SidebarMenuItem>
                  <SidebarMenuButton asChild className="h-8 text-muted-foreground">
                    <Link to="/create-room">
                      <Plus className="size-3.5 text-violet-500 dark:text-icon-gold" />
                      <span>New room</span>
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              ) : null}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
        )}

        {modsEnabled && (isModeratorAccount || moderatedActiveRooms.length > 0 || pendingInviteCount > 0) && (
          <SidebarGroup className="mt-2 p-0">
            <div className="flex items-center justify-between px-2 py-1">
              <SidebarGroupLabel className="h-auto px-0 text-[10px] font-medium uppercase tracking-[0.14em]">
                Moderating
              </SidebarGroupLabel>
              {pendingInviteCount > 0 && (
                <span className="rounded-full bg-violet-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-violet-600 dark:text-violet-300">
                  {pendingInviteCount} invite{pendingInviteCount === 1 ? "" : "s"}
                </span>
              )}
            </div>
            <SidebarGroupContent>
              <SidebarMenu>
                {moderatedActiveRooms.length > 0 ? (
                  moderatedActiveRooms.map((room) => {
                    const modRoomPath = `/room/admin/${room.roomCode}`
                    return (
                      <SidebarMenuItem key={room._id}>
                        <SidebarMenuButton
                          asChild
                          isActive={location.pathname.toLowerCase() === modRoomPath.toLowerCase()}
                          className="h-8"
                        >
                          <Link to={modRoomPath}>
                            <ShieldCheck className="size-3.5 shrink-0 text-violet-500 dark:text-icon-gold" />
                            <span className="min-w-0 flex-1 truncate" title={room.roomName}>{room.roomName}</span>
                            <span className="ml-auto flex shrink-0 items-center gap-1 text-[9px] font-semibold uppercase tracking-wide text-emerald-600 dark:text-emerald-400">
                              <span className="size-1.5 animate-pulse rounded-full bg-emerald-500" />
                              Live
                            </span>
                          </Link>
                        </SidebarMenuButton>
                      </SidebarMenuItem>
                    )
                  })
                ) : (
                  <SidebarMenuItem>
                    <div className="px-2 py-1.5 text-xs text-muted-foreground">
                      {pendingInviteCount > 0
                        ? "Open Dashboard to accept your invite."
                        : "No active moderated rooms."}
                    </div>
                  </SidebarMenuItem>
                )}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        )}
      </SidebarContent>

      <SidebarFooter className="px-2 pb-3">
        {!demo && accountUsage ? (
          <Link
            to="/usage"
            className="mb-1.5 block rounded-lg border border-sidebar-border bg-sidebar-accent/40 p-2.5 transition-colors hover:bg-sidebar-accent"
          >
            <div className="flex items-center justify-between text-[11px] font-medium">
              <span className="capitalize text-sidebar-foreground">
                {accountUsage.plan.name} plan
              </span>
              <span className="text-muted-foreground tabular-nums">
                {accountUsage.quotas.rooms.unlimited
                  ? `${accountUsage.quotas.rooms.used} rooms`
                  : `${accountUsage.quotas.rooms.used}/${accountUsage.quotas.rooms.limit} rooms`}
              </span>
            </div>
            <Progress
              value={
                accountUsage.quotas.rooms.unlimited
                  ? 15
                  : accountUsage.quotas.rooms.percentUsed
              }
              className="mt-1.5 h-1.5"
              indicatorClassName={getQuotaIndicatorClass(
                accountUsage.quotas.rooms.status
              )}
            />
            <div className="mt-1.5 flex items-center justify-between text-[10px] text-muted-foreground tabular-nums">
              <span>AI credits ({accountUsage.aiWindow.days}d)</span>
              <span>
                {accountUsage.quotas.aiCredits.unlimited
                  ? `${accountUsage.quotas.aiCredits.used} used`
                  : `${accountUsage.quotas.aiCredits.used}/${accountUsage.quotas.aiCredits.limit}`}
              </span>
            </div>
          </Link>
        ) : null}
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton asChild className="h-9">
              <a href="mailto:hi@jsmalls.net?subject=Sway%20-%20I%27m%20having%20an%20issue">
                <CircleHelp className="size-4 text-sky-500 dark:text-icon-gray" />
                <span>Support</span>
              </a>
            </SidebarMenuButton>
          </SidebarMenuItem>
          {!demo && <SidebarMenuItem>
            <SidebarMenuButton asChild isActive={location.pathname === "/settings"} className="h-9">
              <Link to="/settings">
                <Settings className="size-4 text-zinc-400 dark:text-icon-orange" />
                <span>Settings</span>
              </Link>
            </SidebarMenuButton>
          </SidebarMenuItem>}
        </SidebarMenu>
        {demo ? <div className="px-2 py-3 text-xs text-muted-foreground">Demo DJ · Temporary session<br />Account settings are unavailable.</div> : <NavUser
          user={user}
          showEmail={false}
          showInitials={false}
          circularAvatar
        />}
      </SidebarFooter>

      <AlertDialog
        open={roomToDelete !== null}
        onOpenChange={(open) => {
          if (!open && !deleteRoomMutation.isPending) setRoomToDelete(null)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {roomToDelete?.roomName}?</AlertDialogTitle>
            <AlertDialogDescription>
              This permanently deletes the room and all of its requests. This action cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleteRoomMutation.isPending}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleDeleteRoom}
              disabled={deleteRoomMutation.isPending}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {deleteRoomMutation.isPending ? "Deleting…" : "Delete room"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Sidebar>
  )
}

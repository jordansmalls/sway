import { Outlet } from "react-router-dom"

import { AppSidebar } from "@/components/sidebar/app-sidebar"
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar"
import { useCurrentUser } from "@/api/users"
import { useDemoSession } from "@/components/demo/demo-context"
import { useModeratorUserNotifications } from "@/hooks/use-moderator-realtime"
import { hasModeratorsFeature } from "@/lib/feature-flags"

export function AppLayout() {
  const user = useCurrentUser()
  const demo = useDemoSession()

  useModeratorUserNotifications(Boolean(user?._id && !demo && hasModeratorsFeature(user)))

  return (
    <SidebarProvider className={demo ? "relative h-full min-h-0 bg-sidebar" : "bg-sidebar"}>
      <AppSidebar user={demo?.user ?? user} className={demo ? "absolute h-full" : undefined} />
      <SidebarInset
        className={`min-w-0 overflow-hidden ${demo ? "h-full" : "h-svh"}`}
      >
        <Outlet />
      </SidebarInset>
    </SidebarProvider>
  )
}

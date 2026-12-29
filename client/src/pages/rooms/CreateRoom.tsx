import { Link } from "react-router-dom"
import { Plus, ShieldCheck } from "lucide-react"

import { useCurrentUser } from "@/api/users"
import { CreateRoomForm } from '../../components/forms/rooms/create-room-form';
import { Button } from "@/components/ui/button"
import { SidebarTrigger } from "@/components/ui/sidebar"
import { hasModeratorsFeature } from "@/lib/feature-flags"

export default function CreateRoom() {
  const user = useCurrentUser()
  const isModeratorAccount = hasModeratorsFeature(user) && user?.accountRole === "moderator"

  return (
    <>
      <header className="flex h-[61px] shrink-0 items-center gap-3 bg-card px-4 sm:px-6">
        <SidebarTrigger className="-ml-2" />
        <Plus className="size-4 text-violet-500 dark:text-icon-gold" />
        <span className="text-sm font-semibold">New room</span>
      </header>
      <div className="flex flex-1 flex-col items-center justify-center gap-6 overflow-y-auto bg-muted p-6 md:p-10">
        {isModeratorAccount ? (
          <div className="flex w-full max-w-md flex-col items-center gap-3 rounded-xl border bg-card p-6 text-center">
            <ShieldCheck className="size-8 text-violet-500" />
            <h1 className="text-lg font-semibold">Moderator account</h1>
            <p className="text-sm text-muted-foreground">
              Moderator accounts are built for joining a DJ&apos;s room by invite. Switch your account type to DJ / Host in Settings if you want to create your own rooms.
            </p>
            <div className="mt-2 flex gap-2">
              <Button asChild size="sm">
                <Link to="/dashboard">Back to Dashboard</Link>
              </Button>
              <Button asChild variant="outline" size="sm">
                <Link to="/settings">Settings</Link>
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex w-full max-w-sm flex-col gap-6">
            <CreateRoomForm />
          </div>
        )}
      </div>
    </>
  );
}

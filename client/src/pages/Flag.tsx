import { useState } from "react"
import { Link } from "react-router-dom"
import { ArrowLeft, KeyRound, ShieldCheck } from "lucide-react"
import { toast } from "@/lib/toast"

import { getApiErrorMessage } from "@/api/client"
import { useCurrentUser, useToggleFeatureFlagMutation } from "@/api/users"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  hasModeratorsFeature,
  hasRecapShareCardFeature,
  hasToastDescriptionsFeature,
} from "@/lib/feature-flags"

export default function Flag() {
  const user = useCurrentUser()
  const enabled = hasModeratorsFeature(user)
  const toastDescriptionsEnabled = hasToastDescriptionsFeature(user)
  const recapShareCardEnabled = hasRecapShareCardFeature(user)
  const [code, setCode] = useState("")
  const [error, setError] = useState("")
  const toggleMutation = useToggleFeatureFlagMutation()

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!code.trim() || toggleMutation.isPending) return
    setError("")

    try {
      const result = await toggleMutation.mutateAsync(code.trim())
      setCode("")
      toast.success(result.enabled ? "Feature flag enabled" : "Feature flag disabled", {
        flaggedTitle: result.enabled ? "Feature Flag Enabled." : "Feature Flag Disabled.",
        description: result.message,
        flaggedDescription: result.message,
      })
    } catch (err) {
      const message = getApiErrorMessage(err, "Unable to toggle feature flag.")
      setError(message)
      toast.error("Couldn't update flag", {
        flaggedTitle: "Oops. Couldn't update flag.",
        description: message,
        flaggedDescription: message,
      })
    }
  }

  return (
    <main className="flex min-h-svh flex-col items-center justify-center bg-background p-6">
      <div className="w-full max-w-sm space-y-6 rounded-xl border bg-card p-6 shadow-sm">
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-1">
            <h1 className="flex items-center gap-2 text-lg font-semibold tracking-tight">
              <KeyRound className="size-4 text-muted-foreground" />
              Feature Access
            </h1>
            <p className="text-xs text-muted-foreground">
              Enter an access code to toggle early features on{" "}
              <span className="font-medium text-foreground">
                @{user?.username ?? user?.email}
              </span>
              .
            </p>
          </div>
          <Badge variant={enabled ? "default" : "secondary"} className="shrink-0">
            {enabled ? "Mods On" : "Mods Off"}
          </Badge>
        </div>

        <div className="flex flex-wrap gap-1.5">
          <Badge variant={enabled ? "default" : "outline"} className="text-[11px]">
            Moderators: {enabled ? "On" : "Off"}
          </Badge>
          <Badge
            variant={toastDescriptionsEnabled ? "default" : "outline"}
            className="text-[11px]"
          >
            Toast Copy: {toastDescriptionsEnabled ? "On" : "Off"}
          </Badge>
          <Badge
            variant={recapShareCardEnabled ? "default" : "outline"}
            className="text-[11px]"
          >
            Recap Card: {recapShareCardEnabled ? "On" : "Off"}
          </Badge>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="flag-code">Access code</Label>
            <Input
              id="flag-code"
              type="password"
              value={code}
              onChange={(event) => {
                setCode(event.target.value)
                setError("")
              }}
              placeholder="Enter code"
              autoComplete="off"
              autoFocus
              disabled={toggleMutation.isPending}
            />
            {error && <p className="text-xs text-destructive">{error}</p>}
          </div>

          <Button
            type="submit"
            className="w-full"
            disabled={!code.trim() || toggleMutation.isPending}
          >
            <ShieldCheck className="size-4" />
            {toggleMutation.isPending
              ? "Updating..."
              : enabled
                ? "Disable Feature Flag"
                : "Enable Feature Flag"}
          </Button>
        </form>

        <div className="flex items-center justify-between border-t pt-4">
          <Button asChild variant="ghost" size="sm" className="-ml-2 text-xs">
            <Link to="/dashboard">
              <ArrowLeft className="size-3.5" />
              Dashboard
            </Link>
          </Button>
          {enabled && (
            <Button asChild variant="ghost" size="sm" className="-mr-2 text-xs">
              <Link to="/settings">Account Type Settings</Link>
            </Button>
          )}
        </div>
      </div>
    </main>
  )
}

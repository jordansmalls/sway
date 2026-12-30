import { cn } from '@/lib/utils';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible';
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '../../ui/textarea';
import { toast } from '@/lib/toast';
import { useState, type KeyboardEvent } from 'react';
import { useCreateRoomMutation } from '@/api/rooms';
import { useDefaultDoNotPlayQuery } from '@/api/users';
import type { DoNotPlayList } from '@/api/types';
import { useAccountUsageQuery } from '@/api/usage';
import { Link, useNavigate } from 'react-router-dom';
import { getApiErrorMessage } from '@/api/client';
import { Progress } from '@/components/ui/progress';
import { getQuotaIndicatorClass } from '@/lib/usage-calculator';
import {
  addArtistToDoNotPlay,
  addTrackToDoNotPlay,
  countDoNotPlayItems,
  EMPTY_DO_NOT_PLAY,
  fromDatetimeLocalValue,
  parseDoNotPlayTrackInput,
} from '@/lib/room-guardrails';
import { ChevronDown, Plus, X } from 'lucide-react';

export function CreateRoomForm({
  className,
  ...props
}: React.ComponentProps<'div'>) {
  const [roomName, setRoomName] = useState('');
  const [roomDescription, setRoomDescription] = useState('');
  const [allowExplicit, setAllowExplicit] = useState(true);
  const [guardrailsOpen, setGuardrailsOpen] = useState(false);
  const [preEventMode, setPreEventMode] = useState(false);
  const [scheduledAtLocal, setScheduledAtLocal] = useState('');
  const [crateOnlyMode, setCrateOnlyMode] = useState(false);
  const [maxPendingPerGuest, setMaxPendingPerGuest] = useState('5');
  const [doNotPlay, setDoNotPlay] = useState<DoNotPlayList>(EMPTY_DO_NOT_PLAY);
  const [dnpEntryType, setDnpEntryType] = useState<'artist' | 'track'>('artist');
  const [dnpInput, setDnpInput] = useState('');
  const [useDefaultDoNotPlay, setUseDefaultDoNotPlay] = useState(true);

  const createRoom = useCreateRoomMutation();
  const defaultDnpQuery = useDefaultDoNotPlayQuery();
  const savedDefaultsCount = countDoNotPlayItems(defaultDnpQuery.data?.doNotPlay);
  const hasSavedDefaults = savedDefaultsCount > 0;
  const usageQuery = useAccountUsageQuery('30d');
  const roomQuota = usageQuery.data?.usage.quotas.rooms;
  const planName = usageQuery.data?.usage.plan.name ?? 'Free';
  const roomLimitReached = Boolean(roomQuota && !roomQuota.unlimited && roomQuota.status === 'exceeded');
  const navigate = useNavigate();

  const dnpCount = countDoNotPlayItems(doNotPlay);
  const parsedMaxPending = Number.parseInt(maxPendingPerGuest, 10);
  const clampedMaxPending = Number.isFinite(parsedMaxPending)
    ? Math.min(50, Math.max(1, parsedMaxPending))
    : 5;
  const activeGuardrailCount =
    (preEventMode ? 1 : 0) +
    (crateOnlyMode ? 1 : 0) +
    (clampedMaxPending !== 5 ? 1 : 0) +
    (dnpCount > 0 || (hasSavedDefaults && useDefaultDoNotPlay) ? 1 : 0);

  const handleAddDoNotPlay = () => {
    const trimmed = dnpInput.trim();
    if (!trimmed) return;
    if (dnpEntryType === 'artist') {
      setDoNotPlay((prev) => addArtistToDoNotPlay(prev, trimmed));
    } else {
      const parsed = parseDoNotPlayTrackInput(trimmed);
      if (parsed) {
        setDoNotPlay((prev) => addTrackToDoNotPlay(prev, parsed));
      }
    }
    setDnpInput('');
  };

  const handleDnpKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      handleAddDoNotPlay();
    }
  };

  const handleCreateRoom = async (e: React.FormEvent) => {
    e.preventDefault();

    createRoom.mutate(
      {
        roomName,
        roomDescription,
        allowExplicit,
        preEventMode,
        scheduledAt: preEventMode ? fromDatetimeLocalValue(scheduledAtLocal) : null,
        crateOnlyMode,
        maxPendingPerGuest: clampedMaxPending,
        ...(dnpCount > 0 ? { doNotPlay } : {}),
        ...(hasSavedDefaults ? { useDefaultDoNotPlay } : {}),
      },
      {
        onSuccess: (data) => {
          toast.success("Success!", {
            flaggedTitle: "Room Created!",
            description: `The ${data.newRoom.roomName} room has been created and is now active.`,
            flaggedDescription: `The ${data.newRoom.roomName} room has been created and is now active.`,
          })
          navigate(`/room/admin/${data.newRoom.roomCode}`);
        },
        onError: (error) => {
          toast.error("Couldn't create room", {
            flaggedTitle: "Oops. Couldn't create room.",
            description: getApiErrorMessage(error, 'Failed to create room, please try again.'),
            flaggedDescription: getApiErrorMessage(error, 'Please try again.'),
          });
        },
      }
    );
  };

  return (
    <div className={cn('flex flex-col gap-6', className)} {...props}>
      <Card>
        <CardHeader className="text-center">
          <CardTitle className="text-xl">
            Let's Get This Party Started.
          </CardTitle>
          <CardDescription>
            Give your room a name, description, and we'll handle the rest.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleCreateRoom}>
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="roomName">Room Name</FieldLabel>
                <Input
                  id="roomName"
                  type="text"
                  placeholder="John's 30th Birthday!"
                  required
                  value={roomName}
                  onChange={(e) => setRoomName(e.target.value)}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="roomDescription">
                  Room Description
                </FieldLabel>
                <Textarea
                  id="roomDescription"
                  placeholder="Come join us in celebrating John turning big 30!"
                  required
                  aria-required
                  rows={4}
                  value={roomDescription}
                  onChange={(e) => setRoomDescription(e.target.value)}
                />
              </Field>
              <Field orientation="horizontal">
                <FieldContent>
                  <FieldLabel htmlFor="allowExplicit">
                    Allow explicit songs
                  </FieldLabel>
                  <FieldDescription>
                    When off, guests can't request songs Spotify marks
                    explicit. You can change this later.
                  </FieldDescription>
                </FieldContent>
                <Switch
                  id="allowExplicit"
                  checked={allowExplicit}
                  onCheckedChange={setAllowExplicit}
                />
              </Field>

              <Collapsible
                open={guardrailsOpen}
                onOpenChange={setGuardrailsOpen}
                className="rounded-lg border bg-muted/20"
              >
                <CollapsibleTrigger asChild>
                  <button
                    type="button"
                    className="flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left text-sm font-medium transition-colors hover:bg-muted/40"
                  >
                    <span className="flex items-center gap-2">
                      <span>Event &amp; Guardrails</span>
                      {activeGuardrailCount > 0 && (
                        <Badge variant="secondary" className="h-5 px-1.5 text-[11px] font-normal">
                          {activeGuardrailCount} active
                        </Badge>
                      )}
                    </span>
                    <ChevronDown
                      className={cn(
                        'size-4 text-muted-foreground transition-transform duration-150',
                        guardrailsOpen && 'rotate-180'
                      )}
                    />
                  </button>
                </CollapsibleTrigger>
                <CollapsibleContent className="space-y-4 border-t px-3.5 py-3.5">
                  <div className="space-y-3">
                    <div className="flex items-center justify-between gap-4">
                      <div className="space-y-0.5">
                        <Label htmlFor="preEventMode" className="text-sm font-medium">
                          Pre-Event Mode
                        </Label>
                        <p className="text-xs text-muted-foreground">
                          Collect requests before the event starts, then go live from the booth.
                        </p>
                      </div>
                      <Switch
                        id="preEventMode"
                        checked={preEventMode}
                        onCheckedChange={setPreEventMode}
                      />
                    </div>
                    {preEventMode && (
                      <div className="space-y-1.5">
                        <Label htmlFor="scheduledAt" className="text-xs text-muted-foreground">
                          Scheduled start (optional)
                        </Label>
                        <Input
                          id="scheduledAt"
                          type="datetime-local"
                          value={scheduledAtLocal}
                          onChange={(e) => setScheduledAtLocal(e.target.value)}
                          className="h-9 text-sm"
                        />
                      </div>
                    )}
                  </div>

                  <div className="flex items-center justify-between gap-4 border-t pt-3">
                    <div className="space-y-0.5">
                      <Label htmlFor="crateOnlyMode" className="text-sm font-medium">
                        Crate-Only Mode
                      </Label>
                      <p className="text-xs text-muted-foreground">
                        Only allow songs in your imported DJ crates
                      </p>
                    </div>
                    <Switch
                      id="crateOnlyMode"
                      checked={crateOnlyMode}
                      onCheckedChange={setCrateOnlyMode}
                    />
                  </div>

                  <div className="flex items-center justify-between gap-4 border-t pt-3">
                    <div className="space-y-0.5">
                      <Label htmlFor="maxPendingPerGuest" className="text-sm font-medium">
                        Max pending per guest
                      </Label>
                      <p className="text-xs text-muted-foreground">
                        Limit queued requests per guest (1–50).
                      </p>
                    </div>
                    <Input
                      id="maxPendingPerGuest"
                      type="number"
                      min={1}
                      max={50}
                      value={maxPendingPerGuest}
                      onChange={(e) => setMaxPendingPerGuest(e.target.value)}
                      onBlur={() => setMaxPendingPerGuest(String(clampedMaxPending))}
                      className="h-9 w-20 text-center tabular-nums"
                    />
                  </div>

                  <div className="space-y-2.5 border-t pt-3">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <Label className="text-sm font-medium">Do Not Play List</Label>
                        <p className="text-xs text-muted-foreground">
                          Block specific artists or songs (use &ldquo;Song - Artist&rdquo; or title).
                        </p>
                      </div>
                    </div>

                    {hasSavedDefaults && (
                      <div className="flex items-center justify-between gap-3 rounded-md border bg-background/60 px-2.5 py-2">
                        <Label htmlFor="useDefaultDoNotPlay" className="text-xs font-normal text-muted-foreground">
                          Use my saved defaults ({savedDefaultsCount}{' '}
                          {savedDefaultsCount === 1 ? 'item' : 'items'})
                        </Label>
                        <Switch
                          id="useDefaultDoNotPlay"
                          checked={useDefaultDoNotPlay}
                          onCheckedChange={setUseDefaultDoNotPlay}
                        />
                      </div>
                    )}

                    <div className="flex items-center gap-1.5">
                      <div className="inline-flex shrink-0 rounded-md border bg-background p-0.5 text-xs">
                        <button
                          type="button"
                          onClick={() => setDnpEntryType('artist')}
                          className={cn(
                            'rounded px-2 py-1 transition-colors',
                            dnpEntryType === 'artist'
                              ? 'bg-muted font-medium text-foreground'
                              : 'text-muted-foreground hover:text-foreground'
                          )}
                        >
                          Artist
                        </button>
                        <button
                          type="button"
                          onClick={() => setDnpEntryType('track')}
                          className={cn(
                            'rounded px-2 py-1 transition-colors',
                            dnpEntryType === 'track'
                              ? 'bg-muted font-medium text-foreground'
                              : 'text-muted-foreground hover:text-foreground'
                          )}
                        >
                          Song
                        </button>
                      </div>
                      <Input
                        type="text"
                        value={dnpInput}
                        onChange={(e) => setDnpInput(e.target.value)}
                        onKeyDown={handleDnpKeyDown}
                        placeholder={
                          dnpEntryType === 'artist'
                            ? 'Artist name'
                            : 'Song - Artist or title'
                        }
                        aria-label={
                          dnpEntryType === 'artist'
                            ? 'Add artist to Do Not Play list'
                            : 'Add song to Do Not Play list'
                        }
                        className="h-9 flex-1 text-sm"
                      />
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={handleAddDoNotPlay}
                        disabled={!dnpInput.trim()}
                        className="h-9 shrink-0 px-2.5"
                      >
                        <Plus className="size-3.5" />
                        <span className="sr-only sm:not-sr-only">Add</span>
                      </Button>
                    </div>

                    {dnpCount > 0 && (
                      <div className="flex flex-wrap gap-1.5 pt-0.5">
                        {doNotPlay.artists.map((artist) => (
                          <Badge
                            key={`artist-${artist}`}
                            variant="secondary"
                            className="gap-1 pr-1 font-normal"
                          >
                            <span className="text-[10px] uppercase tracking-wide text-muted-foreground">
                              Artist
                            </span>
                            <span>{artist}</span>
                            <button
                              type="button"
                              onClick={() =>
                                setDoNotPlay((prev) => ({
                                  ...prev,
                                  artists: prev.artists.filter((a) => a !== artist),
                                }))
                              }
                              aria-label={`Remove ${artist}`}
                              className="ml-0.5 rounded-full p-0.5 text-muted-foreground hover:bg-muted-foreground/20 hover:text-foreground"
                            >
                              <X className="size-3" />
                            </button>
                          </Badge>
                        ))}
                        {doNotPlay.tracks.map((track, idx) => (
                          <Badge
                            key={`track-${track.spotifyTrackId ?? `${track.title}-${track.artist}-${idx}`}`}
                            variant="secondary"
                            className="gap-1 pr-1 font-normal"
                          >
                            <span>
                              {track.title}
                              {track.artist ? ` · ${track.artist}` : ''}
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                setDoNotPlay((prev) => ({
                                  ...prev,
                                  tracks: prev.tracks.filter((_, i) => i !== idx),
                                }))
                              }
                              aria-label={`Remove ${track.title}`}
                              className="ml-0.5 rounded-full p-0.5 text-muted-foreground hover:bg-muted-foreground/20 hover:text-foreground"
                            >
                              <X className="size-3" />
                            </button>
                          </Badge>
                        ))}
                      </div>
                    )}
                  </div>
                </CollapsibleContent>
              </Collapsible>

              {roomQuota ? (
                <div className="space-y-2 rounded-lg border bg-muted/25 p-3">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium">
                      {planName} plan room allowance
                    </span>
                    <span className="text-muted-foreground tabular-nums">
                      {roomQuota.unlimited
                        ? `${roomQuota.used} created · Unlimited`
                        : `${roomQuota.used} / ${roomQuota.limit} used this cycle`}
                    </span>
                  </div>
                  {!roomQuota.unlimited ? (
                    <Progress
                      value={roomQuota.percentUsed}
                      className="h-1.5"
                      indicatorClassName={getQuotaIndicatorClass(roomQuota.status)}
                    />
                  ) : null}
                  {roomLimitReached ? (
                    <p className="text-xs text-destructive">
                      You&apos;ve reached your {planName} plan room limit for this cycle.{' '}
                      <Link to="/usage" className="underline underline-offset-2">
                        View usage &amp; limits
                      </Link>
                    </p>
                  ) : (
                    <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                      <span>
                        {roomQuota.unlimited
                          ? 'Create as many rooms as you need.'
                          : `${roomQuota.remaining} room${roomQuota.remaining === 1 ? '' : 's'} remaining this cycle`}
                      </span>
                      <Link to="/usage" className="underline underline-offset-2 hover:text-foreground">
                        Usage
                      </Link>
                    </div>
                  )}
                </div>
              ) : null}
              <Field>
                <Button type="submit" disabled={createRoom.isPending || roomLimitReached}>
                  {createRoom.isPending
                    ? 'Creating...'
                    : roomLimitReached
                      ? 'Room limit reached'
                      : 'Create'}
                </Button>
                <FieldDescription className="text-center">
                  The room name and description will be visible to everyone who
                  joins your room.
                </FieldDescription>
              </Field>
            </FieldGroup>
          </form>
        </CardContent>
      </Card>
      <FieldDescription className="px-6 text-center">
        By clicking create, you agree to our{' '}
        <a href="https://www.sway.onl/terms" target="_blank">
          Terms and Conditions
        </a>{' '}
        and{' '}
        <a href="https://www.sway.onl/privacy-policy" target="_blank">
          Privacy Policy
        </a>
        .
      </FieldDescription>
      <FieldDescription className="text-center">
        <Link to="/dashboard">Back to Dashboard</Link>
      </FieldDescription>
    </div>
  );
}
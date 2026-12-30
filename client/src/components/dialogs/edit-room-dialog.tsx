import { cn } from '@/lib/utils';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible';
import { SpinnerButton } from '../buttons/spinner-button';
import { ChevronDown, Plus, SquarePen, X } from 'lucide-react';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { useState, useEffect, type FormEvent, type KeyboardEvent } from 'react';
import { toast } from '@/lib/toast';
import { getApiErrorMessage } from '@/api/client';
import { useUpdateRoomMutation } from '@/api/rooms';
import type { DoNotPlayList, Room } from '@/api/types';
import { useCurrentUser, useDefaultDoNotPlayQuery } from '@/api/users';
import { useDemoSession } from '@/components/demo/demo-context';
import {
  addArtistToDoNotPlay,
  addTrackToDoNotPlay,
  cloneDoNotPlay,
  countDoNotPlayItems,
  fromDatetimeLocalValue,
  mergeDoNotPlayLists,
  parseDoNotPlayTrackInput,
  toDatetimeLocalValue,
} from '@/lib/room-guardrails';

interface EditRoomDialogProps {
  variant?: React.ComponentProps<typeof Button>['variant'];
  roomData: Room;
  triggerClassName?: string;
  trigger?: React.ReactNode;
}

export function EditRoomDialog({
  variant,
  roomData,
  triggerClassName,
  trigger,
}: EditRoomDialogProps) {
  const [open, setOpen] = useState(false);
  const [roomName, setRoomName] = useState(roomData.roomName);
  const [roomDescription, setRoomDescription] = useState(
    roomData.roomDescription
  );
  const [allowExplicit, setAllowExplicit] = useState(
    roomData.allowExplicit ?? true
  );
  const [guardrailsOpen, setGuardrailsOpen] = useState(false);
  const [preEventMode, setPreEventMode] = useState(roomData.preEventMode ?? false);
  const [scheduledAtLocal, setScheduledAtLocal] = useState(
    toDatetimeLocalValue(roomData.scheduledAt)
  );
  const [crateOnlyMode, setCrateOnlyMode] = useState(
    roomData.crateOnlyMode ?? false
  );
  const [acceptingRequests, setAcceptingRequests] = useState(
    roomData.acceptingRequests ?? true
  );
  const [maxPendingPerGuest, setMaxPendingPerGuest] = useState(
    String(roomData.maxPendingPerGuest ?? 5)
  );
  const [doNotPlay, setDoNotPlay] = useState<DoNotPlayList>(() =>
    cloneDoNotPlay(roomData.doNotPlay)
  );
  const [dnpEntryType, setDnpEntryType] = useState<'artist' | 'track'>('artist');
  const [dnpInput, setDnpInput] = useState('');

  const realUser = useCurrentUser();
  const demo = useDemoSession();
  const user = demo?.user ?? realUser;
  const updateRoomMutation = useUpdateRoomMutation();
  const roomCreatorId =
    typeof roomData.roomCreator === 'string'
      ? roomData.roomCreator
      : roomData.roomCreator?._id;
  const isOwner = Boolean(user?._id && roomCreatorId === user._id);

  const defaultDnpQuery = useDefaultDoNotPlayQuery({
    enabled: open && !demo && isOwner,
  });
  const savedDefaults = defaultDnpQuery.data?.doNotPlay;
  const savedDefaultsCount = countDoNotPlayItems(savedDefaults);

  const parsedMaxPending = Number.parseInt(maxPendingPerGuest, 10);
  const clampedMaxPending = Number.isFinite(parsedMaxPending)
    ? Math.min(50, Math.max(1, parsedMaxPending))
    : 5;
  const dnpCount = countDoNotPlayItems(doNotPlay);
  const activeGuardrailCount =
    (!acceptingRequests ? 1 : 0) +
    (preEventMode ? 1 : 0) +
    (crateOnlyMode ? 1 : 0) +
    (clampedMaxPending !== 5 ? 1 : 0) +
    (dnpCount > 0 ? 1 : 0);

  const handleOpenChange = (nextOpen: boolean) => {
    if (nextOpen) {
      const nextPreEvent = roomData.preEventMode ?? false;
      const nextCrateOnly = roomData.crateOnlyMode ?? false;
      const nextAccepting = roomData.acceptingRequests ?? true;
      const nextDnp = cloneDoNotPlay(roomData.doNotPlay);

      setRoomName(roomData.roomName);
      setRoomDescription(roomData.roomDescription);
      setAllowExplicit(roomData.allowExplicit ?? true);
      setPreEventMode(nextPreEvent);
      setScheduledAtLocal(toDatetimeLocalValue(roomData.scheduledAt));
      setCrateOnlyMode(nextCrateOnly);
      setAcceptingRequests(nextAccepting);
      setMaxPendingPerGuest(String(roomData.maxPendingPerGuest ?? 5));
      setDoNotPlay(nextDnp);
      setDnpInput('');
      setGuardrailsOpen(
        nextPreEvent ||
          nextCrateOnly ||
          !nextAccepting ||
          countDoNotPlayItems(nextDnp) > 0 ||
          (roomData.maxPendingPerGuest !== undefined &&
            roomData.maxPendingPerGuest !== 5)
      );
    }

    setOpen(nextOpen);
  };

  // Check auth (ownership)
  useEffect(() => {
    if (open && user && !isOwner) {
      toast.error('Oops! Edit access denied.', {
        flaggedTitle: 'Oops. Edit access denied.',
        description: "You're not authorized to make changes to this room.",
        flaggedDescription: "You're not authorized to make changes to this room.",
      });
    }
  }, [isOwner, open, user]);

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

  const handleLoadDefaults = () => {
    if (!savedDefaults) return;
    setDoNotPlay((prev) => mergeDoNotPlayLists(prev, savedDefaults));
    toast.success('Loaded default Do Not Play list');
  };

  // Update handler
  const updateRoomHandler = async (e: FormEvent) => {
    e.preventDefault();

    if (!isOwner) {
      toast.error('Oops! Edit access denied.', {
        flaggedTitle: 'Oops. Edit access denied.',
        description: "You're not authorized to make changes to this room.",
        flaggedDescription: "You're not authorized to make changes to this room.",
      });
      return;
    }

    try {
      await updateRoomMutation.mutateAsync({
        roomId: roomData._id,
        roomName,
        roomDescription,
        allowExplicit,
        preEventMode,
        scheduledAt: preEventMode ? fromDatetimeLocalValue(scheduledAtLocal) : null,
        crateOnlyMode,
        acceptingRequests,
        maxPendingPerGuest: clampedMaxPending,
        doNotPlay,
      });

      toast.success('Room updated successfully!', {
        flaggedTitle: 'Room Updated!',
        description: 'Your changes have been saved.',
        flaggedDescription: 'Your changes have been saved.',
      });

      // close dialog
      setOpen(false);
    } catch (err) {
      console.error(err);
      toast.error("Oops! Something went wrong.", {
        flaggedTitle: "Oops. Couldn't update room.",
        description: getApiErrorMessage(
          err,
          "We're having trouble updating the room, please try again."
        ),
        flaggedDescription: getApiErrorMessage(
          err,
          "We're having trouble updating the room. Please try again."
        ),
      });
    }
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger asChild>
        {trigger ?? <Button
          variant={variant}
          size="sm"
          className={cn('shrink-0 text-xs transition ease-in', triggerClassName)}
        >
          <SquarePen />
          <span className="hidden sm:inline">Edit Room</span>
          <span className="sr-only sm:hidden">Edit Room</span>
        </Button>}
      </DialogTrigger>

      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-[480px]">
        <form onSubmit={updateRoomHandler}>
          <DialogHeader>
            <DialogTitle>Edit Room</DialogTitle>
            <DialogDescription>
              Update your room&apos;s details, intake settings, and guardrails.
              Click update when you&apos;re done.
            </DialogDescription>
          </DialogHeader>

          <div className="grid gap-4 py-4">
            <div className="grid gap-2">
              <Label htmlFor="roomName">Room Name</Label>
              <Input
                id="roomName"
                value={roomName}
                onChange={(e) => setRoomName(e.target.value)}
                required
              />
            </div>

            <div className="grid gap-2">
              <Label htmlFor="roomDescription">Room Description</Label>
              <Input
                id="roomDescription"
                value={roomDescription}
                onChange={(e) => setRoomDescription(e.target.value)}
              />
            </div>

            <div className="grid gap-2">
              <div className="flex items-center justify-between gap-4">
                <Label htmlFor="allowExplicit">Allow explicit songs</Label>
                <Switch
                  id="allowExplicit"
                  checked={allowExplicit}
                  onCheckedChange={setAllowExplicit}
                />
              </div>
              {!allowExplicit && (roomData.allowExplicit ?? true) && (
                <p className="text-xs text-muted-foreground">
                  Explicit songs already in the queue stay until you remove
                  them.
                </p>
              )}
            </div>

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
                <div className="flex items-center justify-between gap-4">
                  <div className="space-y-0.5">
                    <Label htmlFor="editPauseRequests" className="text-sm font-medium">
                      Pause Requests
                    </Label>
                    <p className="text-xs text-muted-foreground">
                      Temporarily stop new guest requests while keeping voting open.
                    </p>
                  </div>
                  <Switch
                    id="editPauseRequests"
                    checked={!acceptingRequests}
                    onCheckedChange={(paused) => setAcceptingRequests(!paused)}
                  />
                </div>

                <div className="space-y-3 border-t pt-3">
                  <div className="flex items-center justify-between gap-4">
                    <div className="space-y-0.5">
                      <Label htmlFor="editPreEventMode" className="text-sm font-medium">
                        Pre-Event Mode
                      </Label>
                      <p className="text-xs text-muted-foreground">
                        Show the room as accepting advance requests before going live.
                      </p>
                    </div>
                    <Switch
                      id="editPreEventMode"
                      checked={preEventMode}
                      onCheckedChange={setPreEventMode}
                    />
                  </div>
                  {preEventMode && (
                    <div className="space-y-1.5">
                      <Label htmlFor="editScheduledAt" className="text-xs text-muted-foreground">
                        Scheduled start (optional)
                      </Label>
                      <Input
                        id="editScheduledAt"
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
                    <Label htmlFor="editCrateOnlyMode" className="text-sm font-medium">
                      Crate-Only Mode
                    </Label>
                    <p className="text-xs text-muted-foreground">
                      Only allow songs in your imported DJ crates
                    </p>
                  </div>
                  <Switch
                    id="editCrateOnlyMode"
                    checked={crateOnlyMode}
                    onCheckedChange={setCrateOnlyMode}
                  />
                </div>

                <div className="flex items-center justify-between gap-4 border-t pt-3">
                  <div className="space-y-0.5">
                    <Label htmlFor="editMaxPendingPerGuest" className="text-sm font-medium">
                      Max pending per guest
                    </Label>
                    <p className="text-xs text-muted-foreground">
                      Limit queued requests per guest (1–50).
                    </p>
                  </div>
                  <Input
                    id="editMaxPendingPerGuest"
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
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <Label className="text-sm font-medium">Do Not Play List</Label>
                      <p className="text-xs text-muted-foreground">
                        Block artists or &ldquo;Song - Artist&rdquo; / title entries.
                      </p>
                    </div>
                    {savedDefaultsCount > 0 && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={handleLoadDefaults}
                        className="h-7 shrink-0 px-2 text-xs"
                      >
                        Load defaults ({savedDefaultsCount})
                      </Button>
                    )}
                  </div>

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
          </div>

          <DialogFooter>
            <DialogClose asChild>
              <Button variant="outline" type="button">
                Cancel
              </Button>
            </DialogClose>

            <SpinnerButton
              isLoading={updateRoomMutation.isPending}
              loadingText="Updating"
              type="submit"
            >
              Update
            </SpinnerButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

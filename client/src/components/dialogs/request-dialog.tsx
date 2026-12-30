import { useState } from 'react';
import axios from 'axios';
import { useDemoSession } from '@/components/demo/demo-context';
import { Button } from '@/components/ui/button';
import { PulsatingButton } from '@/registry/magicui/pulsating-button';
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
import { cn } from '../../lib/utils';
import { toast } from '@/lib/toast';
import { SpinnerButton } from '../buttons/spinner-button';
import { ExplicitBadge } from '../rooms/explicit-badge';
import SpotifySearch, { type SpotifySearchTrack } from '../rooms/spotify-search';
import { getApiErrorMessage } from '@/api/client';
import type { DoNotPlayList } from '@/api/types';
import { isSpotifyTrackBlockedByDoNotPlay } from '@/lib/room-guardrails';
import {
  createRequestTrackFromSpotifyTrack,
  useCreateRequestMutation,
} from '@/api/requests';

interface RequestDialogProps {
  roomId: string;
  triggerText: string;
  classes: string;
  triggerIcon?: React.ReactNode;
  pulsating?: boolean;
  allowExplicit?: boolean;
  doNotPlay?: DoNotPlayList | null;
  disabled?: boolean;
  crateOnlyMode?: boolean;
}

const GUARDRAIL_ERROR_COPY: Record<string, { title: string; fallback: string }> = {
  TRACK_BLOCKED: {
    title: 'Song not available',
    fallback: 'This song is not available for this event.',
  },
  CRATE_ONLY_BLOCKED: {
    title: 'Not in DJ crate',
    fallback: "This room only accepts songs from the DJ's library.",
  },
  REQUESTS_PAUSED: {
    title: 'Requests are paused',
    fallback: 'Requests are currently paused by the DJ.',
  },
};

const RequestDialog = ({
  roomId,
  triggerText,
  classes,
  triggerIcon,
  pulsating = false,
  allowExplicit = true,
  doNotPlay,
  disabled = false,
  crateOnlyMode = false,
}: RequestDialogProps) => {
  const [selectedTrack, setSelectedTrack] = useState<SpotifySearchTrack | null>(null);
  const demo = useDemoSession();
  const [requestedBy, setRequestedBy] = useState('');
  const [isOpen, setIsOpen] = useState(false);
  const createRequestMutation = useCreateRequestMutation();

  const selectedTrackBlockReason: 'explicit' | 'do_not_play' | null = !selectedTrack
    ? null
    : !allowExplicit && selectedTrack.explicit === true
      ? 'explicit'
      : isSpotifyTrackBlockedByDoNotPlay(
            { id: selectedTrack.id, name: selectedTrack.name, artists: selectedTrack.artist },
            doNotPlay
          )
        ? 'do_not_play'
        : null;
  const selectedTrackBlocked = selectedTrackBlockReason !== null;

  const handleTrackSelect = (track: SpotifySearchTrack) => {
    setSelectedTrack(track);
  };

  const createRequest = async () => {
    if (!selectedTrack) {
      toast.error("Oops! You didn't pick a song.", {
        flaggedTitle: "Forgot to Pick a Song?",
        description: "Please select a song before attempting to send off your request.",
        flaggedDescription: "Please select a song before sending your request.",
      })
      return;
    }
    if (selectedTrackBlocked || disabled) return;

    try {
      const { alreadyQueued } = await createRequestMutation.mutateAsync({
        roomId,
        requestedBy: requestedBy.trim() || undefined,
        track: createRequestTrackFromSpotifyTrack(selectedTrack),
      });

      setIsOpen(false);
      setSelectedTrack(null);
      setRequestedBy('');
      toast.success(alreadyQueued ? 'Vote added' : 'Request sent!', {
        flaggedTitle: alreadyQueued ? 'Vote Added!' : 'Request Sent!',
        description: alreadyQueued
          ? `${selectedTrack.name} is already queued. Your vote has been added.`
          : `${selectedTrack.name} by ${selectedTrack.artist} has been added to the queue.`,
        flaggedDescription: alreadyQueued
          ? `${selectedTrack.name} is already queued. Your vote has been added.`
          : `${selectedTrack.name} by ${selectedTrack.artist} has been added to the queue.`,
      });
    } catch (error) {
      const errorCode = axios.isAxiosError<{ code?: string }>(error)
        ? error.response?.data?.code
        : undefined;
      const guardrailCopy = errorCode ? GUARDRAIL_ERROR_COPY[errorCode] : undefined;
      toast.error(guardrailCopy?.title ?? "Oops! Your request couldn't be processed.", {
        flaggedTitle: guardrailCopy?.title ?? "Oops. Couldn't send request.",
        description: getApiErrorMessage(
          error,
          guardrailCopy?.fallback ?? 'Please try again in a moment.'
        ),
        flaggedDescription: getApiErrorMessage(
          error,
          guardrailCopy?.fallback ?? 'Please try again in a moment.'
        ),
      });
    }
  };

  // Handle form submission
  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    createRequest();
  };

  // Reset state when dialog closes
  const handleOpenChange = (open: boolean) => {
    if (open && disabled) return;
    setIsOpen(open);
    if (!open) {
      setSelectedTrack(null);
      setRequestedBy('');
    }
  };

  return (
    <Dialog open={isOpen} onOpenChange={handleOpenChange}>
      <DialogTrigger asChild>
        {pulsating && !disabled ? (
          <PulsatingButton variant="ripple" distance="10px" className={cn(classes)}>
            {triggerIcon}
            {triggerText}
          </PulsatingButton>
        ) : (
        <Button variant="default" disabled={disabled} className={cn(classes)}>
          {triggerIcon}
          {triggerText}
        </Button>
        )}
      </DialogTrigger>
      <DialogContent className="sm:max-w-[425px]">
        <form onSubmit={handleSubmit}>
          <DialogHeader>
            <DialogTitle>Request a Track</DialogTitle>
            <DialogDescription>
              {demo
                ? "Search Spotify and add a song to your private demo queue. No Spotify login needed."
                : "Search Spotify's catalog and request a song. Add your name if you'd like the DJ to know it's from you."}
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 py-4">
            {crateOnlyMode && (
              <p className="rounded-md border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
                Crate-only mode is on — songs must be in the DJ&apos;s library.
              </p>
            )}
            <div className="grid gap-3">
              <SpotifySearch
                onTrackSelect={handleTrackSelect}
                allowExplicit={allowExplicit}
                doNotPlay={doNotPlay}
                roomId={roomId}
              />
              {selectedTrack && (
                <div className="flex items-center gap-3 rounded-lg bg-muted/50 p-3 ring-1 ring-foreground/10">
                  <img
                    src={selectedTrack.albumImage}
                    alt={`Album art for ${selectedTrack.name}`}
                    className="size-11 shrink-0 rounded-md bg-muted object-cover"
                  />
                  <div className="flex-1 min-w-0">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <div className="font-medium truncate">
                        {selectedTrack.name}
                      </div>
                      <ExplicitBadge explicit={selectedTrack.explicit} />
                    </div>
                    <div className="text-sm text-muted-foreground truncate">
                      {selectedTrack.artist}
                    </div>
                    {selectedTrackBlocked && (
                      <div className="text-xs text-destructive">
                        {selectedTrackBlockReason === 'do_not_play'
                          ? 'Not available for this event'
                          : 'Not allowed in this room'}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>

            <div className="grid gap-3">
              <Label htmlFor="requestedBy">Include Your Name? (Optional)</Label>
              <Input
                id="requestedBy"
                name="requestedBy"
                placeholder="Enter name or nickname"
                value={requestedBy}
                onChange={(e) => setRequestedBy(e.target.value)}
                maxLength={50}
              />
            </div>
          </div>
          <DialogFooter>
            <DialogClose asChild>
              <Button
                type="button"
                variant="outline"
                className="transition ease-in"
              >
                Cancel
              </Button>
            </DialogClose>
            <SpinnerButton
              type="submit"
              isLoading={createRequestMutation.isPending}
              loadingText="Sending..."
              variant="default"
              className="transition ease-in"
              disabled={
                disabled ||
                !selectedTrack ||
                selectedTrackBlocked ||
                createRequestMutation.isPending
              }
            >
              Send Request
            </SpinnerButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};

export default RequestDialog;

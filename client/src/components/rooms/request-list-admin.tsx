import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Play, RotateCcw, Check, Trash2, Music, ThumbsUp, PackageOpen, History, Star, StickyNote } from 'lucide-react';
import { useParams } from 'react-router-dom';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Tooltip, TooltipContent, TooltipTrigger } from '../ui/tooltip';
import { cn } from '@/lib/utils';
import { formatTimeOfDay } from '@/lib/format';
import { AnimatedList } from '@/registry/magicui/animated-list';
import { ExplicitBadge } from './explicit-badge';
import { toast } from '@/lib/toast';
import { getApiErrorMessage } from '@/api/client';
import { useDemoSession } from '@/components/demo/demo-context';
import { useRoomDetailsQuery } from '@/api/rooms';
import { useCurrentUser } from '@/api/users';
import { hasModeratorsFeature } from '@/lib/feature-flags';
import {
  countAdminQueueFilters,
  DEFAULT_ADMIN_QUEUE_FILTERS,
  filterAdminQueueRequests,
  hasActiveAdminQueueFilters,
  useLibraryMatchQuery,
  type AdminQueueFilters,
  type LibraryMatchAnchorTrack,
  type LibraryMatchEntry,
  type LibraryMatchTrackQuery,
} from '@/api/library';
import {
  sortRequestsForQueue,
  useMarkRequestPlayedMutation,
  useMarkRequestPlayingMutation,
  useRemoveRequestMutation,
  useRequestsByRoomQuery,
  useUndoRequestPlayingMutation,
  useUpdateRequestBoothMetaMutation,
} from '@/api/requests';
import type { RequestStatus, SongRequest } from '@/api/types';
import { InCrateBadge, MixFitBadge } from './in-crate-badge';

type AdminRequestTab = 'queue' | 'played';

const statusOrder: Record<RequestStatus, number> = {
  playing: 0,
  pending: 1,
  rejected: 2,
  played: 3,
};

function sortRequestsForAdminDisplay(requests: SongRequest[]) {
  return sortRequestsForQueue(requests).sort((a, b) => statusOrder[a.status] - statusOrder[b.status]);
}

function getPlayedTimestampMs(request: SongRequest): number {
  for (const timestamp of [request.playedAt, request.updatedAt, request.createdAt]) {
    if (!timestamp) continue;
    const parsed = Date.parse(timestamp);
    if (!Number.isNaN(parsed)) return parsed;
  }
  return Number.NEGATIVE_INFINITY;
}

function sortPlayedRequestsForAdminDisplay(requests: SongRequest[]) {
  return [...requests].sort((a, b) => {
    const timeA = getPlayedTimestampMs(a);
    const timeB = getPlayedTimestampMs(b);
    if (timeA !== timeB) return timeB - timeA;
    return a._id.localeCompare(b._id);
  });
}

function getQueueStatusLabel(
  request: SongRequest,
  firstPendingId: string | undefined
): string {
  if (request.status === 'playing') return 'Now Playing';
  if (request.status === 'played') return 'Played';
  if (request.status === 'rejected') return 'Rejected';

  if (request.status === 'pending' && request._id === firstPendingId) {
    return 'Up Next';
  }

  return 'Queued';
}

function getStatusBadgeClassName(label: string) {
  switch (label) {
    case 'Now Playing':
      return 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950 dark:text-amber-300 dark:border-amber-900';
    case 'Up Next':
      return 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950 dark:text-blue-300 dark:border-blue-900';
    case 'Played':
      return 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950 dark:text-emerald-300 dark:border-emerald-900';
    case 'Rejected':
      return 'bg-red-50 text-red-700 border-red-200 dark:bg-red-950 dark:text-red-300 dark:border-red-900';
    default:
      return 'bg-muted text-muted-foreground border-border';
  }
}

interface AdminRequestRowProps {
  request: SongRequest;
  index: number;
  statusLabel: string;
  onMarkAsPlaying: (requestId: string) => void;
  onMarkAsPlayed: (requestId: string) => void;
  onDeleteRequest: (requestId: string) => void;
  onToggleFlag: (request: SongRequest) => void;
  onEditNote: (request: SongRequest) => void;
  showBoothTools: boolean;
  actionPending: boolean;
  crateMatch?: LibraryMatchEntry;
  hasLibrary: boolean;
}

const AdminRequestRow = React.memo(function AdminRequestRow({
  request,
  index,
  statusLabel,
  onMarkAsPlaying,
  onMarkAsPlayed,
  onDeleteRequest,
  onToggleFlag,
  onEditNote,
  showBoothTools,
  actionPending,
  crateMatch,
  hasLibrary,
}: AdminRequestRowProps) {
  const playedTime =
    request.status === 'played'
      ? formatTimeOfDay(request.playedAt) || formatTimeOfDay(request.updatedAt)
      : '';
  const isFlagged = showBoothTools && Boolean(request.boothFlagged);

  return (
    <div
      className={cn(
        'grid grid-cols-[2.75rem_minmax(0,1fr)] items-center gap-x-3 gap-y-3 border-b px-3 py-3 last:border-b-0 sm:flex sm:px-4',
        isFlagged && 'border-l-2 border-l-amber-500 bg-amber-500/[0.05]'
      )}
    >
      <span className="hidden w-4 shrink-0 text-sm text-muted-foreground sm:block">
        {index + 1}
      </span>

      {request.track.albumArtUrl ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <a href={request.track.spotifyLink || undefined} target={request.track.spotifyLink ? "_blank" : undefined} rel="noreferrer" aria-disabled={!request.track.spotifyLink}>
              <img
                src={request.track.albumArtUrl}
                alt={`Album art for ${request.track.title}`}
                loading="lazy"
                decoding="async"
                className="size-11 shrink-0 rounded-md object-cover"
              />
            </a>
          </TooltipTrigger>
          <TooltipContent>
            <p>{request.track.spotifyLink ? 'Open in Spotify' : 'Demo album artwork'}</p>
          </TooltipContent>
        </Tooltip>
      ) : (
        <div className="flex size-11 shrink-0 items-center justify-center rounded-md bg-muted">
          <Music className="size-5 text-muted-foreground" />
        </div>
      )}

      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-center gap-1.5">
          <div className="truncate text-sm font-semibold">
            {request.track.title}
          </div>
          <ExplicitBadge explicit={request.track.explicit} />
        </div>
        <div className="truncate text-sm text-muted-foreground">
          {request.track.artist}
        </div>
        {(request.requestedBy || playedTime) && (
          <div className="truncate text-xs text-muted-foreground/80">
            {request.requestedBy ? `Requested by ${request.requestedBy}` : null}
            {request.requestedBy && playedTime ? ' · ' : null}
            {playedTime ? `Played at ${playedTime}` : null}
          </div>
        )}
        {showBoothTools && request.boothNote && (
          <div className="mt-1 inline-flex max-w-full items-center gap-1.5 rounded-md border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-xs text-amber-800 dark:text-amber-200">
            <StickyNote className="size-3 shrink-0" />
            <span className="truncate">
              {request.boothNoteBy ? `@${request.boothNoteBy}: ` : ''}
              {request.boothNote}
            </span>
          </div>
        )}
      </div>

      <div className="col-span-2 flex min-w-0 flex-wrap items-center gap-2 sm:contents">
        {isFlagged && (
          <Badge
            variant="outline"
            className="shrink-0 gap-1 rounded-full border-amber-400/50 bg-amber-500/10 px-2 py-0.5 text-[11px] font-medium text-amber-700 dark:text-amber-300"
          >
            <Star className="size-3 fill-current" />
            Priority
          </Badge>
        )}
        <Badge
          variant="outline"
          className={cn(
            'shrink-0 rounded-full px-2.5 py-0.5 text-xs font-medium',
            getStatusBadgeClassName(statusLabel)
          )}
        >
          {statusLabel}
        </Badge>

        <InCrateBadge match={crateMatch} hasLibrary={hasLibrary} />

        {request.status === 'pending' && hasLibrary && (
          <MixFitBadge mixFit={crateMatch?.mixFit} />
        )}

        <div className="flex shrink-0 items-center gap-1 rounded-full bg-green-50 px-2.5 py-1 text-sm font-medium text-green-700 dark:bg-green-950 dark:text-green-300">
          <ThumbsUp className="size-4" strokeWidth={2} aria-hidden="true" />
          <span>{request.votes}</span>
        </div>

        <div className="ml-auto flex shrink-0 items-center gap-1 sm:ml-0">
          {showBoothTools && (
            <>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="outline"
                    size="icon-sm"
                    onClick={() => onToggleFlag(request)}
                    disabled={actionPending}
                    aria-label={isFlagged ? 'Remove priority flag' : 'Flag as priority'}
                    className={cn(
                      'rounded-lg',
                      isFlagged
                        ? 'border-amber-400/60 bg-amber-500/10 text-amber-600 hover:bg-amber-500/20 dark:text-amber-300'
                        : 'text-muted-foreground hover:text-amber-600'
                    )}
                  >
                    <Star className={cn('size-4', isFlagged && 'fill-current')} />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>
                  <p>{isFlagged ? 'Remove priority flag' : 'Flag as priority for booth'}</p>
                </TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="outline"
                    size="icon-sm"
                    onClick={() => onEditNote(request)}
                    disabled={actionPending}
                    aria-label={request.boothNote ? 'Edit booth note' : 'Add booth note'}
                    className={cn(
                      'rounded-lg',
                      request.boothNote
                        ? 'border-violet-400/50 bg-violet-500/10 text-violet-600 dark:text-violet-300'
                        : 'text-muted-foreground'
                    )}
                  >
                    <StickyNote className="size-4" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>
                  <p>{request.boothNote ? 'Edit private booth note' : 'Add private booth note'}</p>
                </TooltipContent>
              </Tooltip>
            </>
          )}
          {['pending', 'played'].includes(request.status) && (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="outline"
                  size="icon-sm"
                  onClick={() => onMarkAsPlaying(request._id)}
                  disabled={actionPending}
                  aria-label={request.status === 'played' ? 'Replay' : 'Mark as Playing'}
                  className="rounded-lg text-green-600 hover:bg-green-50 hover:text-green-700"
                >
                  {request.status === 'played' ? (
                    <RotateCcw className="size-4" />
                  ) : (
                    <Play className="size-4" />
                  )}
                </Button>
              </TooltipTrigger>
              <TooltipContent>
                <p>{request.status === 'played' ? 'Replay' : 'Mark as Playing'}</p>
              </TooltipContent>
            </Tooltip>
          )}
          {request.status === 'playing' && (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="outline"
                  size="icon-sm"
                  onClick={() => onMarkAsPlayed(request._id)}
                  disabled={actionPending}
                  aria-label="Mark as Played"
                  className="rounded-lg text-blue-600 hover:bg-blue-50 hover:text-blue-700"
                >
                  <Check className="size-4" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>
                <p>Mark as Played</p>
              </TooltipContent>
            </Tooltip>
          )}
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="outline"
                size="icon-sm"
                onClick={() => onDeleteRequest(request._id)}
                disabled={actionPending}
                aria-label="Remove Request"
                className="rounded-lg text-red-600 hover:bg-red-50 hover:text-red-700"
              >
                <Trash2 className="size-4" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>
              <p>Remove Request</p>
            </TooltipContent>
          </Tooltip>
        </div>
      </div>
    </div>
  );
});

const RequestListAdmin: React.FC = () => {
  const demo = useDemoSession();
  const user = useCurrentUser();
  const modsEnabled = !demo && hasModeratorsFeature(user);
  const { roomCode: rawRoomCode } = useParams<{ roomCode: string }>();
  const roomCode = rawRoomCode?.toUpperCase() || '';

  const roomQuery = useRoomDetailsQuery(roomCode);
  const roomId = roomQuery.data?.roomDetails._id ?? '';
  const requestsQuery = useRequestsByRoomQuery(roomId);
  const markPlayingMutation = useMarkRequestPlayingMutation();
  const markPlayedMutation = useMarkRequestPlayedMutation();
  const removeRequestMutation = useRemoveRequestMutation();
  const undoPlayingMutation = useUndoRequestPlayingMutation();
  const updateBoothMetaMutation = useUpdateRequestBoothMetaMutation();
  const inFlightRef = useRef(new Set<string>());
  const requestsRef = useRef<SongRequest[] | undefined>(undefined);
  useEffect(() => {
    requestsRef.current = requestsQuery.data?.requests;
  }, [requestsQuery.data?.requests]);
  const [pendingIds, setPendingIds] = useState<ReadonlySet<string>>(new Set());
  const [activeTab, setActiveTab] = useState<AdminRequestTab>('queue');
  const [queueFilters, setQueueFilters] = useState<AdminQueueFilters>(DEFAULT_ADMIN_QUEUE_FILTERS);
  const [noteTarget, setNoteTarget] = useState<SongRequest | null>(null);
  const [noteDraft, setNoteDraft] = useState('');
  const queueTabRef = useRef<HTMLButtonElement>(null);
  const playedTabRef = useRef<HTMLButtonElement>(null);
  const { mutateAsync: undoMarkAsPlaying } = undoPlayingMutation;
  const { mutateAsync: markAsPlaying } = markPlayingMutation;
  const { mutateAsync: markAsPlayed } = markPlayedMutation;
  const { mutateAsync: removeRequest } = removeRequestMutation;
  const { mutateAsync: updateBoothMeta } = updateBoothMetaMutation;

  const runRowAction = useCallback(
    async function executeRowAction<T>(requestId: string, action: () => Promise<T>): Promise<T | undefined> {
      if (inFlightRef.current.has(requestId)) return undefined;
      inFlightRef.current.add(requestId);
      setPendingIds(new Set(inFlightRef.current));
      try {
        return await action();
      } finally {
        inFlightRef.current.delete(requestId);
        setPendingIds(new Set(inFlightRef.current));
      }
    },
    []
  );

  const handleUndoMarkAsPlaying = useCallback(
    (requestId: string) =>
      runRowAction(requestId, async () => {
        try {
          await undoMarkAsPlaying({ requestId });
        } catch (error) {
          toast.error("Couldn't undo now playing", {
            flaggedTitle: "Oops. Couldn't undo now playing.",
            description: getApiErrorMessage(error, 'The playback change was not undone. Please try again.'),
            flaggedDescription: getApiErrorMessage(error, 'The playback change was not undone. Please try again.'),
          });
        }
      }),
    [runRowAction, undoMarkAsPlaying]
  );

  const handleMarkAsPlaying = useCallback(
    (requestId: string) => {
      if (inFlightRef.current.has(requestId)) return;
      const target = requestsRef.current?.find((item) => item._id === requestId);
      const isReplay = target?.status === 'played';
      const toastId = !isReplay ? `playing-${requestId}` : undefined;

      const settled = runRowAction(requestId, async () => {
        try {
          const result = await markAsPlaying({ requestId });
          if (result.changed === false && toastId) {
            toast.dismiss(toastId);
          }
          return result;
        } catch (error) {
          toast.error("Couldn't update now playing", {
            ...(toastId ? { id: toastId } : {}),
            flaggedTitle: "Oops. Couldn't update now playing.",
            description: getApiErrorMessage(error, 'The track status was not changed. Please try again.'),
            flaggedDescription: getApiErrorMessage(error, 'The track status was not changed. Please try again.'),
          });
          return undefined;
        }
      });

      const showUndoToast = (title: string, artist: string, id?: string) => {
        let undoTriggered = false;
        const shownId = toast.success(demo ? 'Now playing in your demo' : 'Now playing', {
          ...(id ? { id } : {}),
          flaggedTitle: demo ? 'Now Playing in Your Demo!' : 'Now Playing!',
          description: demo
            ? `${title} by ${artist} is now at the top of the room. No audio is played.`
            : `${title} by ${artist}`,
          flaggedDescription: demo
            ? `${title} by ${artist} is now at the top of the room. No audio is played.`
            : `${title} by ${artist} is up now.`,
          action: {
            label: 'Undo',
            onClick: () => {
              if (undoTriggered) return;
              undoTriggered = true;
              toast.dismiss(shownId);
              void settled.then((result) => {
                if (!result || result.changed === false) return;
                void handleUndoMarkAsPlaying(result.request._id);
              });
            },
          },
        });
      };

      if (!isReplay && target) {
        showUndoToast(target.track.title, target.track.artist, toastId);
        return;
      }

      void settled.then((result) => {
        if (!result || result.changed === false) return;
        showUndoToast(result.request.track.title, result.request.track.artist);
      });
    },
    [demo, handleUndoMarkAsPlaying, markAsPlaying, runRowAction]
  );

  const handleMarkAsPlayed = useCallback(
    (requestId: string) =>
      runRowAction(requestId, async () => {
        const track = requestsRef.current?.find((item) => item._id === requestId)?.track;
        const toastId = `played-${requestId}`;

        try {
          await markAsPlayed({ requestId });
          toast.success('Track marked as played', {
            id: toastId,
            flaggedTitle: 'Track Marked as Played.',
            description: track
              ? `${track.title} by ${track.artist} is now in the room's tracklist.`
              : "The track is now in the room's tracklist.",
            flaggedDescription: track
              ? `${track.title} by ${track.artist} is now in the room's tracklist.`
              : "The track is now in the room's tracklist.",
          });
        } catch (error) {
          toast.error("Couldn't mark the track as played", {
            id: toastId,
            flaggedTitle: "Oops. Couldn't mark the track as played.",
            description: getApiErrorMessage(error, 'The track status was not changed. Please try again.'),
            flaggedDescription: getApiErrorMessage(error, 'The track status was not changed. Please try again.'),
          });
        }
      }),
    [runRowAction, markAsPlayed]
  );

  const handleDeleteRequest = useCallback(
    (requestId: string) =>
      runRowAction(requestId, async () => {
        const request = requestsRef.current?.find((item) => item._id === requestId);
        const wasPlayed = request?.status === 'played';

        try {
          await removeRequest({ requestId });
        } catch (error) {
          toast.error("Couldn't remove the request", {
            id: `deleted-${requestId}`,
            flaggedTitle: "Oops. Couldn't remove the request.",
            description: getApiErrorMessage(
              error,
              wasPlayed
                ? 'The track is still in the played history. Please try again.'
                : 'The request is still in the queue. Please try again.'
            ),
            flaggedDescription: getApiErrorMessage(
              error,
              wasPlayed
                ? 'The track is still in the played history. Please try again.'
                : 'The request is still in the queue. Please try again.'
            ),
          });
        }
      }),
    [runRowAction, removeRequest]
  );

  const handleToggleFlag = useCallback(
    (request: SongRequest) =>
      runRowAction(request._id, async () => {
        try {
          await updateBoothMeta({
            requestId: request._id,
            boothFlagged: !request.boothFlagged,
          });
        } catch (error) {
          toast.error("Couldn't update priority flag", {
            flaggedTitle: "Oops. Couldn't update priority flag.",
            description: getApiErrorMessage(error, 'Please try again.'),
            flaggedDescription: getApiErrorMessage(error, 'Please try again.'),
          });
        }
      }),
    [runRowAction, updateBoothMeta]
  );

  const handleOpenNoteDialog = useCallback((request: SongRequest) => {
    setNoteTarget(request);
    setNoteDraft(request.boothNote ?? '');
  }, []);

  const handleSaveNote = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!noteTarget) return;
    try {
      await updateBoothMetaMutation.mutateAsync({
        requestId: noteTarget._id,
        boothNote: noteDraft.trim() || null,
      });
      const hasNote = Boolean(noteDraft.trim());
      toast.success(hasNote ? 'Booth note saved' : 'Booth note cleared', {
        flaggedTitle: hasNote ? 'Booth Note Saved.' : 'Booth Note Cleared.',
        description: hasNote
          ? `Private note updated for ${noteTarget.track.title}.`
          : `Private note removed from ${noteTarget.track.title}.`,
        flaggedDescription: hasNote
          ? `Private note updated for ${noteTarget.track.title}.`
          : `Private note removed from ${noteTarget.track.title}.`,
        flagGatedDescription: true,
      });
      setNoteTarget(null);
    } catch (error) {
      toast.error("Couldn't save booth note", {
        flaggedTitle: "Oops. Couldn't save booth note.",
        description: getApiErrorMessage(error, 'Please try again.'),
        flaggedDescription: getApiErrorMessage(error, 'Please try again.'),
      });
    }
  };

  const { activeRequests, playedRequests } = useMemo(() => {
    const active: SongRequest[] = [];
    const played: SongRequest[] = [];

    for (const request of requestsQuery.data?.requests ?? []) {
      if (request.status === 'played') {
        played.push(request);
      } else {
        active.push(request);
      }
    }

    return {
      activeRequests: sortRequestsForAdminDisplay(active),
      playedRequests: sortPlayedRequestsForAdminDisplay(played),
    };
  }, [requestsQuery.data?.requests]);

  const nowPlayingRequest = useMemo(
    () => activeRequests.find((item) => item.status === 'playing') ?? null,
    [activeRequests]
  );

  const tabRequests = activeTab === 'queue' ? activeRequests : playedRequests;

  const anchorTrack = useMemo<LibraryMatchAnchorTrack | null>(() => {
    if (activeTab !== 'queue' || !nowPlayingRequest) return null;
    return {
      title: nowPlayingRequest.track.title,
      artist: nowPlayingRequest.track.artist,
    };
  }, [activeTab, nowPlayingRequest]);

  const matchQueries = useMemo<LibraryMatchTrackQuery[]>(
    () =>
      tabRequests.map((req) => ({
        id: req._id,
        title: req.track.title,
        artist: req.track.artist,
      })),
    [tabRequests]
  );

  const libraryMatchQuery = useLibraryMatchQuery(matchQueries, {
    enabled: !demo && tabRequests.length > 0,
    anchorTrack,
  });

  const hasLibrary = Boolean(!demo && libraryMatchQuery.data?.hasLibrary);
  const libraryMatches = libraryMatchQuery.data?.matches;

  const filterCounts = useMemo(
    () => countAdminQueueFilters(activeRequests, libraryMatches),
    [activeRequests, libraryMatches]
  );

  const effectiveQueueFilters = useMemo<AdminQueueFilters>(
    () => ({
      mixableNow: queueFilters.mixableNow && hasLibrary && Boolean(nowPlayingRequest),
      inCrates: queueFilters.inCrates && hasLibrary,
      highVotes: queueFilters.highVotes,
      boothFlagged: queueFilters.boothFlagged && modsEnabled,
    }),
    [queueFilters, hasLibrary, nowPlayingRequest, modsEnabled]
  );

  const hasActiveQueueFilters =
    activeTab === 'queue' && hasActiveAdminQueueFilters(effectiveQueueFilters);

  const visibleRequests = useMemo(
    () =>
      activeTab === 'queue'
        ? filterAdminQueueRequests(activeRequests, effectiveQueueFilters, libraryMatches)
        : playedRequests,
    [activeRequests, activeTab, effectiveQueueFilters, libraryMatches, playedRequests]
  );

  const firstPendingId = useMemo(
    () => activeRequests.find((item) => item.status === 'pending')?._id,
    [activeRequests]
  );

  const toggleQueueFilter = useCallback((key: keyof AdminQueueFilters) => {
    setQueueFilters((prev) => ({ ...prev, [key]: !prev[key] }));
  }, []);

  const resetQueueFilters = useCallback(() => {
    setQueueFilters(DEFAULT_ADMIN_QUEUE_FILTERS);
  }, []);

  const handleTabKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
      event.preventDefault();
      const nextTab: AdminRequestTab = activeTab === 'queue' ? 'played' : 'queue';
      setActiveTab(nextTab);
      (nextTab === 'queue' ? queueTabRef : playedTabRef).current?.focus();
    } else if (event.key === 'Home') {
      event.preventDefault();
      setActiveTab('queue');
      queueTabRef.current?.focus();
    } else if (event.key === 'End') {
      event.preventDefault();
      setActiveTab('played');
      playedTabRef.current?.focus();
    }
  };

  if (roomQuery.isLoading || requestsQuery.isLoading) {
    return <div>Loading requests...</div>;
  }

  if (roomQuery.isError || requestsQuery.isError) {
    return <div className="text-red-500">Failed to load requests.</div>;
  }

  return (
    <div className="mt-2 w-full sm:mt-8">
      <div className="mb-3 flex items-center justify-between gap-2">
        <div
          role="tablist"
          aria-label="Request list views"
          onKeyDown={handleTabKeyDown}
          className="inline-flex rounded-lg border bg-muted/40 p-0.5"
        >
          <button
            ref={queueTabRef}
            id="admin-requests-tab-queue"
            type="button"
            role="tab"
            aria-selected={activeTab === 'queue'}
            aria-controls="admin-requests-panel-queue"
            tabIndex={activeTab === 'queue' ? 0 : -1}
            onClick={() => setActiveTab('queue')}
            className={cn(
              'inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring',
              activeTab === 'queue'
                ? 'bg-background text-foreground shadow-xs'
                : 'text-muted-foreground hover:text-foreground'
            )}
          >
            <span>Queue</span>
            <span className="rounded-full bg-muted px-1.5 py-0.5 text-[11px] leading-none tabular-nums text-muted-foreground">
              {activeRequests.length}
            </span>
          </button>
          <button
            ref={playedTabRef}
            id="admin-requests-tab-played"
            type="button"
            role="tab"
            aria-selected={activeTab === 'played'}
            aria-controls="admin-requests-panel-played"
            tabIndex={activeTab === 'played' ? 0 : -1}
            onClick={() => setActiveTab('played')}
            className={cn(
              'inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring',
              activeTab === 'played'
                ? 'bg-background text-foreground shadow-xs'
                : 'text-muted-foreground hover:text-foreground'
            )}
          >
            <span>Played</span>
            <span className="rounded-full bg-muted px-1.5 py-0.5 text-[11px] leading-none tabular-nums text-muted-foreground">
              {playedRequests.length}
            </span>
          </button>
        </div>
      </div>

      {activeTab === 'queue' && activeRequests.length > 0 && (
        <div
          role="group"
          aria-label="Booth queue filters"
          className="mb-3 flex flex-wrap items-center gap-1.5"
        >
          {hasLibrary &&
            (nowPlayingRequest ? (
              <button
                type="button"
                aria-pressed={effectiveQueueFilters.mixableNow}
                onClick={() => toggleQueueFilter('mixableNow')}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring',
                  effectiveQueueFilters.mixableNow
                    ? 'border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200'
                    : 'border-border bg-background text-muted-foreground hover:border-border/80 hover:text-foreground'
                )}
              >
                <span
                  className="size-1.5 rounded-full bg-emerald-500 dark:bg-emerald-400"
                  aria-hidden="true"
                />
                <span>Mixable Now</span>
                <span className="tabular-nums opacity-75">{filterCounts.mixableNow}</span>
              </button>
            ) : (
              <Tooltip>
                <TooltipTrigger asChild>
                  <span className="inline-flex">
                    <button
                      type="button"
                      disabled
                      className="inline-flex cursor-not-allowed items-center gap-1.5 rounded-full border border-border/60 bg-muted/30 px-2.5 py-1 text-xs font-medium text-muted-foreground/60"
                    >
                      <span>Mixable Now</span>
                    </button>
                  </span>
                </TooltipTrigger>
                <TooltipContent>
                  <p>Mark a track as Now Playing to filter mixable picks</p>
                </TooltipContent>
              </Tooltip>
            ))}

          {hasLibrary && (
            <button
              type="button"
              aria-pressed={effectiveQueueFilters.inCrates}
              onClick={() => toggleQueueFilter('inCrates')}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring',
                effectiveQueueFilters.inCrates
                  ? 'border-foreground/20 bg-secondary text-foreground'
                  : 'border-border bg-background text-muted-foreground hover:border-border/80 hover:text-foreground'
              )}
            >
              <span>In My Crates</span>
              <span className="tabular-nums opacity-75">{filterCounts.inCrates}</span>
            </button>
          )}

          <button
            type="button"
            aria-pressed={effectiveQueueFilters.highVotes}
            onClick={() => toggleQueueFilter('highVotes')}
            className={cn(
              'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring',
              effectiveQueueFilters.highVotes
                ? 'border-foreground/20 bg-secondary text-foreground'
                : 'border-border bg-background text-muted-foreground hover:border-border/80 hover:text-foreground'
            )}
          >
            <span>High Votes</span>
            <span className="tabular-nums opacity-75">{filterCounts.highVotes}</span>
          </button>

          {modsEnabled && (
            <button
              type="button"
              aria-pressed={effectiveQueueFilters.boothFlagged}
              onClick={() => toggleQueueFilter('boothFlagged')}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring',
                effectiveQueueFilters.boothFlagged
                  ? 'border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-200'
                  : 'border-border bg-background text-muted-foreground hover:border-border/80 hover:text-foreground'
              )}
            >
              <Star
                className={cn(
                  'size-3 text-amber-500',
                  effectiveQueueFilters.boothFlagged && 'fill-amber-500'
                )}
                aria-hidden="true"
              />
              <span>Booth Flagged</span>
              <span className="tabular-nums opacity-75">{filterCounts.boothFlagged}</span>
            </button>
          )}

          {hasActiveQueueFilters && (
            <button
              type="button"
              onClick={resetQueueFilters}
              className="inline-flex items-center rounded-full px-2 py-1 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              Clear
            </button>
          )}
        </div>
      )}

      <div
        id={`admin-requests-panel-${activeTab}`}
        role="tabpanel"
        aria-labelledby={`admin-requests-tab-${activeTab}`}
      >
        {visibleRequests.length === 0 ? (
          activeTab === 'queue' ? (
            hasActiveQueueFilters ? (
              <div className="flex h-[240px] flex-col items-center justify-center gap-3 rounded-xl border border-border/50 bg-card px-5 text-center">
                <p className="text-sm text-muted-foreground">
                  No queued tracks match this filter.
                </p>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={resetQueueFilters}
                  className="h-8 text-xs"
                >
                  Reset filters
                </Button>
              </div>
            ) : (
            <div className="flex h-[360px] flex-col items-center justify-center rounded-xl border border-border/50 bg-card px-5 sm:h-[500px]">
              {/* Illustration */}

              <div className="relative mb-8">
                <div className="absolute inset-0 scale-125 rounded-full bg-primary/5 blur-xl" />

                <div className="relative flex size-28 items-center justify-center rounded-full border border-border bg-background">
                  <PackageOpen className="size-12 text-muted-foreground" />
                </div>
              </div>

              {/* Content */}

              <div className="max-w-md text-center">
                <h4 className="mb-2 text-2xl font-semibold tracking-tight sm:text-3xl">
                  The Queue is Empty!
                </h4>

                <p className="mb-8 text-foreground/70 tracking-tight font-normal">
                  When guests add songs to the request list, they'll appear here for
                  you to manage.
                </p>
              </div>
            </div>
            )
          ) : (
            <div className="flex h-[360px] flex-col items-center justify-center rounded-xl border border-border/50 bg-card px-5 sm:h-[500px]">
              <div className="relative mb-8">
                <div className="absolute inset-0 scale-125 rounded-full bg-primary/5 blur-xl" />

                <div className="relative flex size-28 items-center justify-center rounded-full border border-border bg-background">
                  <History className="size-12 text-muted-foreground" />
                </div>
              </div>

              <div className="max-w-md text-center">
                <h4 className="mb-2 text-2xl font-semibold tracking-tight sm:text-3xl">
                  No Played Tracks Yet
                </h4>

                <p className="mb-8 text-foreground/70 tracking-tight font-normal">
                  Tracks you mark as played will appear here so you can review your
                  set or replay them anytime.
                </p>
              </div>
            </div>
          )
        ) : (
          <ScrollArea className="h-[min(700px,calc(100dvh-10rem))] min-h-[420px] w-full rounded-xl border bg-background">
            <AnimatedList key={activeTab} delay={60}>
              {visibleRequests.map((request, index) => {
                const crateMatch = libraryMatchQuery.data?.matches[request._id];
                return (
                  <AdminRequestRow
                    key={request._id}
                    request={request}
                    index={index}
                    statusLabel={getQueueStatusLabel(request, firstPendingId)}
                    crateMatch={crateMatch}
                    hasLibrary={Boolean(
                      !demo &&
                        libraryMatchQuery.data?.hasLibrary &&
                        crateMatch !== undefined
                    )}
                    onMarkAsPlaying={handleMarkAsPlaying}
                    onMarkAsPlayed={handleMarkAsPlayed}
                    onDeleteRequest={handleDeleteRequest}
                    onToggleFlag={handleToggleFlag}
                    onEditNote={handleOpenNoteDialog}
                    showBoothTools={modsEnabled}
                    actionPending={pendingIds.has(request._id)}
                  />
                );
              })}
            </AnimatedList>
          </ScrollArea>
        )}
      </div>

      <Dialog
        open={noteTarget !== null}
        onOpenChange={(open) => {
          if (!open && !updateBoothMetaMutation.isPending) {
            setNoteTarget(null);
          }
        }}
      >
        <DialogContent className="sm:max-w-md">
          <form onSubmit={handleSaveNote}>
            <DialogHeader>
              <DialogTitle>Private Booth Note</DialogTitle>
              <DialogDescription>
                {noteTarget
                  ? `Leave a private cue note for "${noteTarget.track.title}". Only the host and accepted moderators can see this.`
                  : 'Visible only to the host and accepted moderators.'}
              </DialogDescription>
            </DialogHeader>
            <div className="py-4">
              <Input
                value={noteDraft}
                onChange={(event) => setNoteDraft(event.target.value)}
                placeholder="e.g. Birthday table VIP, MC shoutout before drop"
                maxLength={200}
                autoFocus
                disabled={updateBoothMetaMutation.isPending}
              />
            </div>
            <DialogFooter className="gap-2 sm:gap-0">
              {noteTarget?.boothNote && (
                <Button
                  type="button"
                  variant="ghost"
                  disabled={updateBoothMetaMutation.isPending}
                  onClick={() => setNoteDraft('')}
                  className="mr-auto text-xs text-muted-foreground"
                >
                  Clear note
                </Button>
              )}
              <Button
                type="button"
                variant="outline"
                disabled={updateBoothMetaMutation.isPending}
                onClick={() => setNoteTarget(null)}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={updateBoothMetaMutation.isPending}>
                {updateBoothMetaMutation.isPending ? 'Saving...' : 'Save Note'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default RequestListAdmin;

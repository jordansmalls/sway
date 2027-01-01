import { useEffect, useRef, useState, type FocusEvent, type KeyboardEvent, type MouseEvent } from 'react';
import axios from 'axios';
import { ArrowLeft, Search, ShieldCheck, Sparkles } from 'lucide-react';
import { useDebouncedValue } from '../../hooks/use-debounced-value';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Spinner } from '../ui/spinner';
import { useSearchTracksQuery, useVibeSearchMutation } from '@/api/spotify';
import type { DoNotPlayList } from '@/api/types';
import { useDemoSession } from '@/components/demo/demo-context';
import { getApiErrorMessage } from '@/api/client';
import { formatDuration } from '@/lib/format';
import { isSpotifyTrackBlockedByDoNotPlay } from '@/lib/room-guardrails';
import { shouldCloseSearchPopoverOnBlur } from '@/lib/search-popover';
import { cn } from '@/lib/utils';
import {
  shouldSuggestVibeSearch,
  VIBE_SEARCH_MAX_LENGTH,
  VIBE_SEARCH_MIN_LENGTH,
  VIBE_SEARCH_ROOM_CHIPS,
} from '@/lib/vibe-search-helpers';
import { ExplicitBadge } from './explicit-badge';

export interface SpotifySearchTrack {
  id: string;
  name: string;
  artist: string;
  albumImage?: string;
  duration_ms: number;
  uri?: string;
  explicit?: boolean;
}

interface SpotifySearchProps {
  onTrackSelect: (track: SpotifySearchTrack) => void;
  allowExplicit?: boolean;
  doNotPlay?: DoNotPlayList | null;
  roomId?: string;
}

type SearchMode = 'literal' | 'vibe';

const SpotifySearch = ({ onTrackSelect, allowExplicit = true, doNotPlay, roomId }: SpotifySearchProps) => {
  const demo = useDemoSession();
  const [mode, setMode] = useState<SearchMode>('literal');
  const [isPopoverOpen, setIsPopoverOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const literalInputRef = useRef<HTMLInputElement>(null);
  const [search, setSearch] = useState('');
  const [vibePrompt, setVibePrompt] = useState('');
  const [vibeQuota, setVibeQuota] = useState<{ remaining: number; limit: number } | null>(null);

  const debouncedSearchValue = useDebouncedValue(search, demo ? 500 : 300);
  const canLiteralSearch = mode === 'literal' && debouncedSearchValue.trim().length >= 2;
  const searchQuery = useSearchTracksQuery(canLiteralSearch ? debouncedSearchValue : '');
  const literalResults = canLiteralSearch ? (searchQuery.data?.tracks ?? []) : [];

  const vibeMutation = useVibeSearchMutation();
  const vibeData = vibeMutation.data;
  const vibeResults = vibeData?.tracks ?? [];

  // Unknown (undefined) stays selectable; the server makes the final call.
  const getBlockReason = (track: SpotifySearchTrack): 'explicit' | 'do_not_play' | null => {
    if (!allowExplicit && track.explicit === true) return 'explicit';
    if (
      isSpotifyTrackBlockedByDoNotPlay(
        { id: track.id, name: track.name, artists: track.artist },
        doNotPlay
      )
    ) {
      return 'do_not_play';
    }
    return null;
  };

  const dismissMobileKeyboardAfterSelect = () => {
    const input = literalInputRef.current;
    if (!input || document.activeElement !== input) return;
    if (!window.matchMedia?.('(pointer: coarse)').matches) return;
    // Move focus to the enclosing dialog (tabIndex=-1) rather than blurring to <body>
    // so the soft keyboard dismisses without breaking Radix FocusScope / VoiceOver focus.
    const dialog = containerRef.current?.closest<HTMLElement>('[role="dialog"]');
    if (dialog) {
      dialog.focus({ preventScroll: true });
    } else {
      input.blur();
    }
  };

  const handleSelect = (track: SpotifySearchTrack) => {
    if (getBlockReason(track) !== null) return;
    onTrackSelect(track);
    setSearch('');
    setVibePrompt('');
    setIsPopoverOpen(false);
    vibeMutation.reset();
    dismissMobileKeyboardAfterSelect();
  };

  const runVibeSearch = (promptOverride?: string) => {
    const trimmed = (promptOverride ?? vibePrompt).trim();
    if (trimmed.length < VIBE_SEARCH_MIN_LENGTH || vibeMutation.isPending) return;
    if (promptOverride !== undefined) {
      setVibePrompt(promptOverride);
    }

    vibeMutation.mutate(
      {
        prompt: trimmed,
        ...(roomId ? { roomId } : { allowExplicit }),
      },
      {
        onSuccess: (data) => {
          setVibeQuota({ remaining: data.remaining, limit: data.limit });
        },
        onError: (error) => {
          if (axios.isAxiosError(error) && error.response?.status === 429) {
            const payload = error.response.data as { remaining?: unknown; limit?: unknown } | undefined;
            if (typeof payload?.remaining === 'number' && typeof payload?.limit === 'number') {
              setVibeQuota({ remaining: payload.remaining, limit: payload.limit });
            }
          }
        },
      }
    );
  };

  const enterVibeMode = (autoRun = false) => {
    const carried = search.trim();
    setMode('vibe');
    setIsPopoverOpen(false);
    vibeMutation.reset();
    if (carried) {
      setVibePrompt(carried);
      if (autoRun && carried.length >= VIBE_SEARCH_MIN_LENGTH) {
        runVibeSearch(carried);
      }
    }
  };

  const exitVibeMode = () => {
    const carried = vibePrompt.trim();
    setMode('literal');
    vibeMutation.reset();
    if (carried && !search.trim()) {
      setSearch(carried);
    }
  };

  const handleVibeKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      // Prevent submitting the surrounding RequestDialog form while running Vibe Search.
      e.preventDefault();
      e.stopPropagation();
      runVibeSearch();
    }
  };

  const showErrorPopover = canLiteralSearch && searchQuery.isError && !searchQuery.isFetching;
  const showResultsPopover = !showErrorPopover && literalResults.length > 0;
  const showLoadingPopover = canLiteralSearch && !showErrorPopover && !showResultsPopover && searchQuery.isFetching;
  const showEmptyPopover =
    !showErrorPopover &&
    !showResultsPopover &&
    !showLoadingPopover &&
    canLiteralSearch &&
    searchQuery.isSuccess &&
    !searchQuery.isPlaceholderData &&
    literalResults.length === 0;

  const hasLiteralPopover =
    mode === 'literal' &&
    isPopoverOpen &&
    (showErrorPopover || showResultsPopover || showLoadingPopover || showEmptyPopover);

  useEffect(() => {
    if (!hasLiteralPopover) return;
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        setIsPopoverOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown, { capture: true });
    return () => {
      window.removeEventListener('keydown', onKeyDown, { capture: true });
    };
  }, [hasLiteralPopover]);

  useEffect(() => {
    if (!isPopoverOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) {
        setIsPopoverOpen(false);
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
    };
  }, [isPopoverOpen]);

  const handleLiteralBlur = (event: FocusEvent<HTMLDivElement>) => {
    const nextFocused = event.relatedTarget as Node | null;
    if (shouldCloseSearchPopoverOnBlur<Node>(containerRef.current, nextFocused)) {
      setIsPopoverOpen(false);
    }
  };

  const preventPopoverMouseDownBlur = (event: MouseEvent<HTMLDivElement>) => {
    // Prevent blurring the search input before `click` fires without blocking touch scrolling.
    event.preventDefault();
  };

  const showVibeAutoSuggest =
    mode === 'literal' &&
    canLiteralSearch &&
    searchQuery.isSuccess &&
    !searchQuery.isFetching &&
    !searchQuery.isPlaceholderData &&
    shouldSuggestVibeSearch(debouncedSearchValue, literalResults.length);

  const renderTrackRow = (track: SpotifySearchTrack) => {
    const blockReason = getBlockReason(track);
    const blocked = blockReason !== null;
    const blockLabel =
      blockReason === 'do_not_play'
        ? 'Not available for this event'
        : 'Not allowed in this room';
    return (
      <button
        type="button"
        key={track.id}
        onClick={() => handleSelect(track)}
        aria-disabled={blocked || undefined}
        className={cn(
          'flex w-full touch-manipulation items-center gap-3 rounded-md p-2 text-left transition-colors focus-visible:outline-none',
          blocked
            ? 'cursor-not-allowed opacity-50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset'
            : 'hover:bg-muted focus-visible:bg-muted'
        )}
      >
        <img
          src={track.albumImage}
          alt={`Album art for ${track.name}`}
          loading="lazy"
          decoding="async"
          className="size-11 shrink-0 rounded-md bg-muted object-cover"
        />
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-1.5">
            <div className="truncate text-sm font-medium">{track.name}</div>
            <ExplicitBadge explicit={track.explicit} />
          </div>
          <div className="truncate text-xs text-muted-foreground">{track.artist}</div>
          {blocked && (
            <div className="truncate text-xs text-muted-foreground">{blockLabel}</div>
          )}
        </div>
        <div className="shrink-0 text-xs tabular-nums text-muted-foreground">
          {formatDuration(track.duration_ms)}
        </div>
      </button>
    );
  };

  if (mode === 'vibe') {
    const quotaExhausted = vibeQuota !== null && vibeQuota.remaining === 0;
    const canSubmitVibe =
      vibePrompt.trim().length >= VIBE_SEARCH_MIN_LENGTH && !vibeMutation.isPending && !quotaExhausted;

    return (
      <div className="w-full space-y-2.5 tracking-tight">
        <div className="flex items-center justify-between gap-2">
          <div className="inline-flex items-center gap-1.5 text-xs font-medium text-primary">
            <span>Vibe Search</span>
            {vibeQuota && (
              <span className="font-normal text-muted-foreground">
                · {vibeQuota.remaining}/{vibeQuota.limit} left
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={exitVibeMode}
            className="inline-flex items-center gap-1 text-xs text-muted-foreground transition-colors hover:text-foreground"
          >
            <ArrowLeft className="size-3" aria-hidden="true" />
            <span>Search by title</span>
          </button>
        </div>

        <div className="flex items-center gap-2">
          <Input
            ref={literalInputRef}
            type="text"
            value={vibePrompt}
            onChange={(e) => setVibePrompt(e.target.value)}
            onKeyDown={handleVibeKeyDown}
            placeholder="Describe the song, lyrics, or vibe…"
            aria-label="Describe the song, lyrics, or vibe"
            maxLength={VIBE_SEARCH_MAX_LENGTH}
            className="h-10 flex-1 rounded-lg border-primary/35 bg-background shadow-none focus-visible:border-primary"
          />
          <Button
            type="button"
            size="sm"
            onClick={() => runVibeSearch()}
            disabled={!canSubmitVibe}
            className="h-10 shrink-0 px-3.5"
          >
            {vibeMutation.isPending ? <Spinner className="size-4" /> : 'Match'}
          </Button>
        </div>

        {!vibePrompt.trim() && !vibeMutation.isPending && !vibeData && !vibeMutation.isError && (
          <div className="flex flex-col items-start gap-1 pt-0.5">
            {VIBE_SEARCH_ROOM_CHIPS.map((chip) => (
              <button
                key={chip}
                type="button"
                disabled={quotaExhausted}
                onClick={() => runVibeSearch(chip)}
                className="text-left text-xs text-muted-foreground transition-colors hover:text-foreground hover:underline underline-offset-2 disabled:pointer-events-none disabled:opacity-50"
              >
                “{chip}”
              </button>
            ))}
          </div>
        )}

        {vibeMutation.isPending && (
          <div className="rounded-lg border bg-popover p-3 text-popover-foreground shadow-sm">
            <div className="flex items-center gap-3 text-sm text-muted-foreground">
              <Spinner className="size-4" />
              <span>Matching your vibe against Spotify…</span>
            </div>
          </div>
        )}

        {vibeMutation.isError && (
          <div className="space-y-2 rounded-lg border border-destructive/25 bg-destructive/5 p-3 text-xs text-destructive">
            <p>{getApiErrorMessage(vibeMutation.error, 'Could not match that vibe right now. Try searching by title.')}</p>
            <button
              type="button"
              onClick={exitVibeMode}
              className="font-medium underline underline-offset-2"
            >
              Switch back to title search
            </button>
          </div>
        )}

        {vibeData && !vibeMutation.isPending && (
          <div className="rounded-lg border bg-popover text-popover-foreground shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b px-3 py-2 text-[11px] text-muted-foreground">
              <span>Verified Spotify matches</span>
              {!allowExplicit && (
                <span className="inline-flex items-center gap-1 font-medium text-emerald-600 dark:text-emerald-400">
                  <ShieldCheck className="size-3" aria-hidden="true" />
                  Clean Only
                  {vibeData.filteredExplicitCount > 0
                    ? ` · ${vibeData.filteredExplicitCount} explicit hidden`
                    : ''}
                </span>
              )}
            </div>

            {vibeResults.length === 0 ? (
              <div className="p-3 text-sm text-muted-foreground">
                {!allowExplicit && vibeData.filteredExplicitCount > 0
                  ? 'Every match for that description was explicit, and this room is Clean Only. Try describing a cleaner vibe!'
                  : 'No verified Spotify tracks matched that description. Try adding an era, lyric, or artist.'}
              </div>
            ) : (
              <div className="max-h-64 overflow-y-auto p-1">
                {vibeResults.map(renderTrackRow)}
              </div>
            )}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="w-full space-y-2 tracking-tight">
      <div
        ref={containerRef}
        className="relative"
        onBlur={handleLiteralBlur}
      >
        <div className="relative">
          <Input
            ref={literalInputRef}
            type="text"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setIsPopoverOpen(true);
            }}
            onFocus={() => setIsPopoverOpen(true)}
            placeholder="Search by title or artist"
            aria-label="Search by title or artist"
            maxLength={demo ? 100 : undefined}
            className="h-10 w-full rounded-lg bg-background pl-9 pr-9 shadow-none"
          />
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          {showResultsPopover && searchQuery.isFetching && (
            <Spinner
              aria-label="Updating search results"
              className="pointer-events-none absolute right-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
            />
          )}
        </div>

        {hasLiteralPopover && (
          <div
            onMouseDown={preventPopoverMouseDownBlur}
            className="absolute z-50 mt-1 w-full rounded-lg bg-popover text-popover-foreground shadow-md ring-1 ring-foreground/10"
          >
            {showLoadingPopover && (
              <div className="p-3">
                <div className="flex items-center gap-3 text-sm text-muted-foreground">
                  <Spinner className="size-4" />
                  <span>Searching Spotify...</span>
                </div>
              </div>
            )}

            {showErrorPopover && (
              <div className="p-3 text-sm text-destructive">
                {getApiErrorMessage(searchQuery.error, 'Failed to fetch tracks. Please try again.')}
              </div>
            )}

            {showEmptyPopover && (
              <div className="space-y-2.5 p-3 text-sm text-muted-foreground">
                <p>No exact title or artist matches found.</p>
                {showVibeAutoSuggest && (
                  <button
                    type="button"
                    onClick={() => enterVibeMode(true)}
                    className="flex w-full touch-manipulation items-center justify-between gap-2 rounded-md border border-primary/25 bg-primary/10 px-3 py-2 text-left text-xs font-medium text-primary transition-colors hover:bg-primary/15"
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <Sparkles className="size-3.5 shrink-0" aria-hidden="true" />
                      <span className="truncate">
                        Try Vibe Search for “{debouncedSearchValue.trim()}”
                      </span>
                    </span>
                    <span className="shrink-0 font-semibold">Go →</span>
                  </button>
                )}
              </div>
            )}

            {showResultsPopover && (
              <div className="max-h-[min(15rem,40dvh)] overflow-y-auto overscroll-contain p-1 sm:max-h-80">
                {literalResults.map(renderTrackRow)}
                {showVibeAutoSuggest && (
                  <div className="mt-1 border-t p-1.5">
                    <button
                      type="button"
                      onClick={() => enterVibeMode(true)}
                      className="flex w-full touch-manipulation items-center justify-between gap-2 rounded-md bg-primary/10 px-2.5 py-2 text-left text-xs font-medium text-primary transition-colors hover:bg-primary/15"
                    >
                      <span className="flex items-center gap-1.5 min-w-0">
                        <Sparkles className="size-3.5 shrink-0" aria-hidden="true" />
                        <span className="truncate">
                          Not the song? Describe it with Vibe Search
                        </span>
                      </span>
                      <span className="shrink-0 font-semibold">Try →</span>
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      <div className="flex items-center justify-between">
        <button
          type="button"
          onClick={() => enterVibeMode(false)}
          className="text-xs text-muted-foreground transition-colors hover:text-primary"
        >
          Can&apos;t remember the title? Describe it.
        </button>
      </div>
    </div>
  );
};

export default SpotifySearch;

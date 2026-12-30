import { useState, type FormEvent } from 'react';
import axios from 'axios';
import { ExternalLink, ShieldCheck, Sparkles } from 'lucide-react';
import { useVibeSearchMutation } from '@/api/spotify';
import { getApiErrorMessage } from '@/api/client';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Spinner } from '@/components/ui/spinner';
import { Switch } from '@/components/ui/switch';
import { ExplicitBadge } from '@/components/rooms/explicit-badge';
import { formatDuration } from '@/lib/format';
import { cn } from '@/lib/utils';
import {
  VIBE_SEARCH_LANDING_CHIPS,
  VIBE_SEARCH_MAX_LENGTH,
  VIBE_SEARCH_MIN_LENGTH,
} from '@/lib/vibe-search-helpers';

interface VibeSearchWidgetProps {
  className?: string;
}

export function VibeSearchWidget({ className }: VibeSearchWidgetProps) {
  const [prompt, setPrompt] = useState('');
  const [activePrompt, setActivePrompt] = useState('');
  const [cleanOnly, setCleanOnly] = useState(false);
  const [quota, setQuota] = useState<{ remaining: number; limit: number } | null>(null);

  const vibeMutation = useVibeSearchMutation();
  const data = vibeMutation.data;
  const tracks = data?.tracks ?? [];
  const quotaExhausted = quota !== null && quota.remaining === 0;

  const executeSearch = (nextPrompt: string, nextCleanOnly: boolean) => {
    const trimmed = nextPrompt.trim();
    if (trimmed.length < VIBE_SEARCH_MIN_LENGTH || vibeMutation.isPending) return;
    setActivePrompt(trimmed);

    vibeMutation.mutate(
      {
        prompt: trimmed,
        allowExplicit: !nextCleanOnly,
      },
      {
        onSuccess: (response) => {
          setQuota({ remaining: response.remaining, limit: response.limit });
        },
        onError: (error) => {
          if (axios.isAxiosError(error) && error.response?.status === 429) {
            const payload = error.response.data as { remaining?: unknown; limit?: unknown } | undefined;
            if (typeof payload?.remaining === 'number' && typeof payload?.limit === 'number') {
              setQuota({ remaining: payload.remaining, limit: payload.limit });
            }
          }
        },
      }
    );
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (quotaExhausted) return;
    executeSearch(prompt, cleanOnly);
  };

  const handleChipClick = (chip: string) => {
    setPrompt(chip);
    if (quotaExhausted) return;
    executeSearch(chip, cleanOnly);
  };

  const handleCleanOnlyToggle = (checked: boolean) => {
    setCleanOnly(checked);
    const current = (prompt.trim() || activePrompt).trim();
    if (current.length >= VIBE_SEARCH_MIN_LENGTH && !quotaExhausted && (data || activePrompt)) {
      executeSearch(current, checked);
    }
  };

  return (
    <section
      aria-labelledby="vibe-search-heading"
      className={cn(
        'w-full rounded-2xl border border-white/10 bg-white/[0.04] p-5 text-left text-white shadow-2xl backdrop-blur-md sm:p-6',
        className
      )}
    >
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1.5">
            <Badge
              variant="secondary"
              className="border border-[#1e90ff]/30 bg-[#1e90ff]/15 text-[#7cc0ff]"
            >
              <Sparkles className="size-3" aria-hidden="true" />
              Vibe Search
            </Badge>
            <h2
              id="vibe-search-heading"
              className="text-balance text-2xl font-bold tracking-tight text-white sm:text-3xl"
            >
              Guests Don&apos;t Need to Know the Song Title.
            </h2>
            <p className="max-w-xl text-pretty text-xs leading-5 text-white/60 sm:text-sm">
              Type a messy party request. Sway translates it into exact Spotify tracks—never hallucinated, and always filtered by your room rules.
            </p>
          </div>

          <label
            htmlFor="landing-clean-only"
            className={cn(
              'flex shrink-0 cursor-pointer items-center gap-2.5 rounded-full border px-3 py-1.5 text-xs transition-colors',
              cleanOnly
                ? 'border-emerald-400/40 bg-emerald-500/15 text-emerald-200'
                : 'border-white/10 bg-white/[0.04] text-white/75 hover:border-white/20'
            )}
          >
            <ShieldCheck
              className={cn('size-3.5', cleanOnly ? 'text-emerald-400' : 'text-white/45')}
              aria-hidden="true"
            />
            <span className="font-medium">Clean Only</span>
            <Switch
              id="landing-clean-only"
              checked={cleanOnly}
              onCheckedChange={handleCleanOnlyToggle}
              aria-label="Toggle Clean Only mode"
            />
          </label>
        </div>

        <form onSubmit={handleSubmit} className="flex flex-col gap-2 sm:flex-row">
          <div className="relative flex-1">
            <Input
              type="text"
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder='Try "that 2000s club song with the whistle"'
              aria-label="Describe a song to test Vibe Search"
              maxLength={VIBE_SEARCH_MAX_LENGTH}
              className="h-11 w-full rounded-xl border-white/15 bg-black/40 pl-10 text-sm text-white placeholder:text-white/40 focus-visible:border-[#1e90ff]"
            />
            <Sparkles
              className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-[#64b5ff]"
              aria-hidden="true"
            />
          </div>
          <Button
            type="submit"
            disabled={
              prompt.trim().length < VIBE_SEARCH_MIN_LENGTH ||
              vibeMutation.isPending ||
              quotaExhausted
            }
            className="h-11 shrink-0 rounded-xl bg-[#1e90ff] px-5 text-sm font-semibold text-white hover:bg-[#1e90ff]/90"
          >
            {vibeMutation.isPending ? (
              <span className="inline-flex items-center gap-2">
                <Spinner className="size-4" />
                Matching…
              </span>
            ) : (
              'Find songs'
            )}
          </Button>
        </form>

        <div className="flex flex-wrap gap-1.5">
          {VIBE_SEARCH_LANDING_CHIPS.map((chip) => {
            const isSelected = activePrompt.toLowerCase() === chip.toLowerCase();
            return (
              <button
                key={chip}
                type="button"
                disabled={vibeMutation.isPending || quotaExhausted}
                onClick={() => handleChipClick(chip)}
                className={cn(
                  'rounded-full border px-3 py-1 text-left text-xs transition-all disabled:pointer-events-none disabled:opacity-50',
                  isSelected
                    ? 'border-[#1e90ff]/60 bg-[#1e90ff]/20 text-white'
                    : 'border-white/10 bg-white/[0.03] text-white/70 hover:border-white/25 hover:bg-white/[0.08] hover:text-white'
                )}
              >
                {chip}
              </button>
            );
          })}
        </div>

        {vibeMutation.isError && (
          <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-200">
            {getApiErrorMessage(
              vibeMutation.error,
              'Vibe Search is temporarily unavailable. Try again in a moment.'
            )}
          </div>
        )}

        {vibeMutation.isPending && (
          <div className="flex items-center gap-3 rounded-xl border border-white/10 bg-black/30 p-4 text-sm text-white/70">
            <Spinner className="size-4 text-[#64b5ff]" />
            <span>
              Translating your vibe and verifying real Spotify tracks
              {cleanOnly ? ' (Clean Only)' : ''}…
            </span>
          </div>
        )}

        {data && !vibeMutation.isPending && (
          <div className="space-y-3 rounded-xl border border-white/10 bg-black/35 p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-white/55">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium text-white/80">
                  {tracks.length} verified Spotify {tracks.length === 1 ? 'track' : 'tracks'}
                </span>
                {cleanOnly && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 font-medium text-emerald-300">
                    <ShieldCheck className="size-3" aria-hidden="true" />
                    Clean Only active
                    {data.filteredExplicitCount > 0
                      ? ` · ${data.filteredExplicitCount} explicit filtered`
                      : ''}
                  </span>
                )}
              </div>
              {quota && (
                <span className="tabular-nums">
                  {quota.remaining}/{quota.limit} preview searches left
                </span>
              )}
            </div>

            {data.queries.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-white/45">
                <span>Looked up:</span>
                {data.queries.map((q) => (
                  <span
                    key={q}
                    className="rounded-md border border-white/10 bg-white/[0.04] px-1.5 py-0.5 text-white/65"
                  >
                    {q}
                  </span>
                ))}
              </div>
            )}

            {tracks.length === 0 ? (
              <p className="py-2 text-xs text-white/60">
                {cleanOnly && data.filteredExplicitCount > 0
                  ? 'All top matches were marked explicit on Spotify, so Clean Only filtered them out. Toggle Clean Only off or try a different vibe.'
                  : 'No verified Spotify tracks came back for that prompt. Try adding an era, lyric, or artist.'}
              </p>
            ) : (
              <div className="divide-y divide-white/[0.07]">
                {tracks.map((track) => (
                  <div
                    key={track.id}
                    className="flex items-center gap-3 py-2.5 first:pt-1 last:pb-1"
                  >
                    {track.albumImage ? (
                      <img
                        src={track.albumImage}
                        alt={`Album art for ${track.name}`}
                        loading="lazy"
                        decoding="async"
                        className="size-11 shrink-0 rounded-md bg-white/10 object-cover"
                      />
                    ) : (
                      <div className="size-11 shrink-0 rounded-md bg-white/10" />
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="flex min-w-0 items-center gap-1.5">
                        <span className="truncate text-sm font-medium text-white">
                          {track.name}
                        </span>
                        <ExplicitBadge explicit={track.explicit} />
                      </div>
                      <div className="truncate text-xs text-white/55">{track.artist}</div>
                    </div>
                    <div className="flex shrink-0 items-center gap-2.5">
                      <span className="text-xs tabular-nums text-white/45">
                        {formatDuration(track.duration_ms)}
                      </span>
                      <a
                        href={`https://open.spotify.com/track/${encodeURIComponent(track.id)}`}
                        target="_blank"
                        rel="noreferrer"
                        aria-label={`Open ${track.name} on Spotify`}
                        className="inline-flex size-8 items-center justify-center rounded-lg border border-white/10 bg-white/[0.04] text-white/65 transition-colors hover:border-white/25 hover:text-white"
                      >
                        <ExternalLink className="size-3.5" aria-hidden="true" />
                      </a>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
}

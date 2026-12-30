import { ArrowRightLeft, CheckCircle2 } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import type { LibraryMatchEntry, LibraryMixFit } from '@/api/library';

interface InCrateBadgeProps {
  match?: LibraryMatchEntry;
  hasLibrary: boolean;
}

export function InCrateBadge({ match, hasLibrary }: InCrateBadgeProps) {
  if (!hasLibrary) return null;

  if (!match?.inCrate) {
    return (
      <Badge
        variant="outline"
        className="shrink-0 rounded-full border-border/70 bg-muted/50 px-2.5 py-0.5 text-xs font-medium text-muted-foreground"
      >
        Not in Crate
      </Badge>
    );
  }

  const key = match.camelotKey || match.musicalKey;
  const detail = [
    match.bpm ? `${Math.round(match.bpm)} BPM` : null,
    key,
  ]
    .filter(Boolean)
    .join(' · ');

  const crateList = match.crateNames.slice(0, 4).join(', ');
  const extraCrates =
    match.crateNames.length > 4 ? ` +${match.crateNames.length - 4} more` : '';

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Badge
          variant="outline"
          className={cn(
            'shrink-0 cursor-default rounded-full px-2.5 py-0.5 text-xs font-medium',
            'bg-emerald-50 text-emerald-700 border-emerald-200',
            'dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800'
          )}
        >
          <CheckCircle2 className="size-3" aria-hidden="true" />
          <span>In Crate{detail ? ` · ${detail}` : ''}</span>
        </Badge>
      </TooltipTrigger>
      <TooltipContent>
        <div className="space-y-1">
          <p>
            Found in: {crateList}
            {extraCrates}
          </p>
          {match.genre && <p className="text-muted-foreground">{match.genre}</p>}
        </div>
      </TooltipContent>
    </Tooltip>
  );
}

const CAMELOT_COMPAT_LABELS: Record<
  Exclude<LibraryMixFit['camelotCompatibility'], 'unknown'>,
  string
> = {
  exact: 'Exact Camelot key',
  adjacent: 'Adjacent Camelot key',
  relative: 'Relative Camelot key',
  energy_boost: 'Energy-boost key',
  clash: 'Key clash',
};

function formatMixBpmLine(mixFit: LibraryMixFit): string | null {
  const effectiveDelta = mixFit.effectiveBpmDelta ?? mixFit.bpmDelta;
  if (effectiveDelta == null) return null;

  const roundedDelta = Number(effectiveDelta.toFixed(1));
  const deltaText =
    roundedDelta === 0
      ? 'Exact BPM'
      : `${roundedDelta > 0 ? '+' : ''}${roundedDelta} BPM${
          mixFit.bpmPercentDelta != null ? ` (${mixFit.bpmPercentDelta}%)` : ''
        }`;

  if (mixFit.bpmRelation === 'half_time') {
    return `${deltaText} · half-time`;
  }
  if (mixFit.bpmRelation === 'double_time') {
    return `${deltaText} · double-time`;
  }
  return deltaText;
}

interface MixFitBadgeProps {
  mixFit?: LibraryMixFit;
}

export function MixFitBadge({ mixFit }: MixFitBadgeProps) {
  if (!mixFit) return null;

  if (mixFit.isMixableNow) {
    const bpmLine = formatMixBpmLine(mixFit);
    const keyLine =
      mixFit.camelotCompatibility !== 'unknown'
        ? CAMELOT_COMPAT_LABELS[mixFit.camelotCompatibility]
        : null;

    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <Badge
            tabIndex={0}
            variant="outline"
            className={cn(
              'shrink-0 cursor-default gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring',
              'border-emerald-200/80 bg-emerald-50/70 text-emerald-700',
              'dark:border-emerald-800/80 dark:bg-emerald-950/50 dark:text-emerald-300'
            )}
          >
            <span
              className="size-1.5 rounded-full bg-emerald-500 dark:bg-emerald-400"
              aria-hidden="true"
            />
            <span>Mixable</span>
          </Badge>
        </TooltipTrigger>
        <TooltipContent>
          <div className="space-y-0.5 text-xs">
            <p className="font-medium">Mixable with Now Playing</p>
            {bpmLine && <p className="opacity-90">{bpmLine}</p>}
            {keyLine && <p className="opacity-90">{keyLine}</p>}
            {mixFit.sharedCrateCount > 0 && (
              <p className="opacity-75">
                Shared in {mixFit.sharedCrateCount}{' '}
                {mixFit.sharedCrateCount === 1 ? 'crate' : 'crates'}
              </p>
            )}
          </div>
        </TooltipContent>
      </Tooltip>
    );
  }

  const bridgeSuggestions = mixFit.bridgeSuggestions ?? [];
  if (bridgeSuggestions.length === 0) return null;

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Badge
          tabIndex={0}
          variant="outline"
          className={cn(
            'shrink-0 cursor-default gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring',
            'border-amber-300/70 bg-amber-50/70 text-amber-800',
            'dark:border-amber-800/70 dark:bg-amber-950/40 dark:text-amber-300'
          )}
        >
          <ArrowRightLeft className="size-2.5" aria-hidden="true" />
          <span>Bridge</span>
        </Badge>
      </TooltipTrigger>
      <TooltipContent className="max-w-xs">
        <div className="space-y-1.5 text-xs">
          <p className="font-medium">
            Suggested bridge {bridgeSuggestions.length === 1 ? 'track' : 'tracks'}
          </p>
          {bridgeSuggestions.slice(0, 2).map((suggestion) => {
            const meta = [
              suggestion.bpm ? `${Math.round(suggestion.bpm)} BPM` : null,
              suggestion.camelotKey,
            ]
              .filter(Boolean)
              .join(' · ');
            return (
              <div key={`${suggestion.title}::${suggestion.artist}`} className="space-y-0.5">
                <p className="font-medium leading-snug">
                  {suggestion.title} — {suggestion.artist}
                </p>
                <p className="opacity-80 leading-snug">
                  {meta ? `${meta} · ` : ''}
                  {suggestion.reason}
                </p>
              </div>
            );
          })}
        </div>
      </TooltipContent>
    </Tooltip>
  );
}

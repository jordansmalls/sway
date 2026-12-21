import { CheckCircle2 } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import type { LibraryMatchEntry } from '@/api/library';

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

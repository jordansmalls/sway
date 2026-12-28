export const VIBE_SEARCH_MIN_LENGTH = 3;
export const VIBE_SEARCH_MAX_LENGTH = 240;

export const VIBE_SEARCH_LANDING_CHIPS = [
  'that 2000s club song with the whistle',
  'clean wedding banger everyone screams',
  'that 2000s song where they spell out G-L-A-M-O-R-O-U-S',
  'that viral house remix of Fleetwood Mac',
  'something hype like Pitbull, clean for grandma',
] as const;

export const VIBE_SEARCH_ROOM_CHIPS = [
  'that 2000s song where they spell out G-L-A-M-O-R-O-U-S',
  'that viral house remix of Fleetwood Mac',
  'clean wedding banger everyone screams',
] as const;

const VIBE_CUE_PATTERN =
  /\b(that\s+(?:song|track|club|2000s|90s|80s|viral|one)|where\s+they|song\s+(?:about|with|where)|sounds?\s+like|something\s+(?:like|hype|chill|upbeat|clean|fun)|remix\s+of|vibe|banger|throwback|wedding|grandma|whistle|spell|tiktok|viral|clean\s+for)\b/i;

/**
 * Returns true when a guest's search input reads like a natural-language
 * description rather than a literal song title or artist name.
 */
export function looksLikeVibeDescription(query: string): boolean {
  const trimmed = query.trim();
  if (trimmed.length < VIBE_SEARCH_MIN_LENGTH) return false;
  const words = trimmed.split(/\s+/).filter(Boolean);
  if (VIBE_CUE_PATTERN.test(trimmed)) return true;
  if (words.length >= 5) return true;
  if (words.length >= 4 && trimmed.length >= 22) return true;
  return false;
}

/**
 * Auto-suggest Vibe Search only when literal Spotify search returns zero
 * results, or weak results (<= 2) for a query that looks like a description.
 */
export function shouldSuggestVibeSearch(query: string, resultsCount: number): boolean {
  const trimmed = query.trim();
  if (trimmed.length < VIBE_SEARCH_MIN_LENGTH) return false;
  if (resultsCount === 0) return true;
  if (resultsCount <= 2 && looksLikeVibeDescription(trimmed)) return true;
  return false;
}

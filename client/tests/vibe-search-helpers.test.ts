import { describe, expect, test } from "bun:test";
import {
  looksLikeVibeDescription,
  shouldSuggestVibeSearch,
  VIBE_SEARCH_LANDING_CHIPS,
} from "../src/lib/vibe-search-helpers";

describe("vibe search helpers", () => {
  test("detects descriptive natural-language song queries", () => {
    for (const chip of VIBE_SEARCH_LANDING_CHIPS) {
      expect(looksLikeVibeDescription(chip)).toBe(true);
    }
    expect(looksLikeVibeDescription("something chill for cocktail hour")).toBe(true);
    expect(looksLikeVibeDescription("Dua Lipa")).toBe(false);
    expect(looksLikeVibeDescription("Levitating")).toBe(false);
    expect(looksLikeVibeDescription("Daft Punk")).toBe(false);
  });

  test("only auto-suggests Vibe Search on zero results or weak descriptive matches", () => {
    // Zero results -> suggest for queries >= 3 chars
    expect(shouldSuggestVibeSearch("glamorous spelling song", 0)).toBe(true);
    expect(shouldSuggestVibeSearch("xyz", 0)).toBe(true);
    expect(shouldSuggestVibeSearch("ab", 0)).toBe(false);

    // Weak matches (<= 2) on descriptive queries -> suggest
    expect(shouldSuggestVibeSearch("that viral house remix of Fleetwood Mac", 1)).toBe(true);
    expect(shouldSuggestVibeSearch("clean wedding banger everyone screams", 2)).toBe(true);

    // Normal title/artist searches with results -> do NOT suggest
    expect(shouldSuggestVibeSearch("Levitating", 2)).toBe(false);
    expect(shouldSuggestVibeSearch("Dua Lipa", 8)).toBe(false);
    expect(shouldSuggestVibeSearch("that 2000s club song with the whistle", 6)).toBe(false);
  });
});

import type { Types } from "mongoose";
import CrateTrack from "../models/crate-track.model";
import { buildTrackFingerprint } from "../utils/serato-parser";

export type DoNotPlayTrack = {
    spotifyTrackId?: string | null;
    title: string;
    artist: string;
};

export type SerializedDoNotPlayTrack = {
    spotifyTrackId: string | null;
    title: string;
    artist: string;
};

export type DoNotPlayList = {
    tracks: DoNotPlayTrack[];
    artists: string[];
};

export type SerializedDoNotPlayList = {
    tracks: SerializedDoNotPlayTrack[];
    artists: string[];
};

export const MAX_DO_NOT_PLAY_TRACKS = 100;
export const MAX_DO_NOT_PLAY_ARTISTS = 100;

const MAX_TRACK_TITLE_LENGTH = 200;
const MAX_TRACK_ARTIST_LENGTH = 200;
const MAX_TRACK_SPOTIFY_ID_LENGTH = 128;
const MAX_ARTIST_LENGTH = 120;

const COMBINING_MARKS = /[\u0300-\u036f]/g;
const APOSTROPHES = /['’`\u2018\u2019]/g;
const NON_ALNUM = /[^\p{L}\p{N}]+/gu;

const PRIMARY_CREDIT_SPLIT =
    /(?:\s*[,;]\s*|\s+(?:feat\.?|ft\.?|featuring)\s+|[\(\[]\s*(?:feat\.?|ft\.?|featuring)\s+)/i;
const SECONDARY_CREDIT_SPLIT = /(?:\s*&\s*|\s+x\s+|\s+with\s+|\s+vs\.?\s+|\s+and\s+|\s*\/\s*)/i;

const DECORATION_PAREN_PATTERN =
    /\s*[\(\[][^\)\]]*\b(?:feat\.?|ft\.?|featuring|remaster(?:ed)?|radio\s+edit|single\s+version|album\s+version|original\s+mix|extended\s+mix|club\s+mix|clean|explicit|deluxe|bonus\s+track|mono|stereo|anniversary|version|edit)\b[^\)\]]*[\)\]]/gi;
const DECORATION_DASH_PATTERN =
    /\s+-\s+(?:(?:\d{4}\s+)?remaster(?:ed)?(?:\s+\d{4})?|radio\s+edit|single\s+version|album\s+version|original\s+mix|extended\s+mix|club\s+mix|clean(?:\s+version)?|explicit(?:\s+version)?|mono|stereo|bonus\s+track).*$/i;
const TRAILING_FEAT_PATTERN = /\s+(?:feat\.?|ft\.?|featuring)\s+.+$/i;

function isPlainRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Lowercase, strip diacritics, collapse apostrophes, and strip punctuation/extra whitespace
 * for tolerant Do Not Play matching.
 */
export function normalizeGuardrailText(value: string): string {
    if (typeof value !== "string") return "";
    return value
        .normalize("NFKD")
        .replace(COMBINING_MARKS, "")
        .toLowerCase()
        .replace(APOSTROPHES, "")
        .replace(NON_ALNUM, " ")
        .replace(/\s+/g, " ")
        .trim();
}

/**
 * Strip outer brackets/parentheses left behind after splitting "(feat. Artist)".
 */
function stripWrappingDelimiters(value: string): string {
    return value.replace(/^[\s\(\)\[\]]+/, "").replace(/[\s\(\)\[\]]+$/, "").trim();
}

/**
 * Extract normalized artist credit candidates from a track artist string.
 * Keeps the full artist string (so bands like "Simon & Garfunkel" match verbatim)
 * as well as primary credits (comma/semicolon/feat./ft.) and atomic credits (&/x/with/and/).
 */
export function extractNormalizedArtistCredits(rawArtist: string): Set<string> {
    const credits = new Set<string>();
    if (typeof rawArtist !== "string") return credits;
    const trimmed = rawArtist.trim();
    if (!trimmed) return credits;

    const fullNormalized = normalizeGuardrailText(trimmed);
    if (fullNormalized) {
        credits.add(fullNormalized);
    }

    const primaryParts = trimmed
        .split(PRIMARY_CREDIT_SPLIT)
        .map(stripWrappingDelimiters)
        .filter((part) => part.length > 0);

    for (const part of primaryParts) {
        const normalizedPrimary = normalizeGuardrailText(part);
        if (normalizedPrimary) {
            credits.add(normalizedPrimary);
        }

        const secondaryParts = part
            .split(SECONDARY_CREDIT_SPLIT)
            .map(stripWrappingDelimiters)
            .filter((sub) => sub.length > 0);

        for (const sub of secondaryParts) {
            const normalizedSub = normalizeGuardrailText(sub);
            if (normalizedSub) {
                credits.add(normalizedSub);
            }
        }
    }

    return credits;
}

/**
 * Extract featured artist credits embedded in a track title, e.g. "Song (feat. Drake)".
 */
function extractTitleFeaturedCredits(rawTitle: string): Set<string> {
    const credits = new Set<string>();
    if (typeof rawTitle !== "string" || !rawTitle) return credits;

    const match = rawTitle.match(/(?:[\(\[]|\s)(?:feat\.?|ft\.?|featuring)\s+([^)\]]+)/i);
    if (!match?.[1]) return credits;

    for (const credit of extractNormalizedArtistCredits(match[1])) {
        credits.add(credit);
    }
    return credits;
}

/**
 * Validate and normalize user-supplied `{ tracks, artists }` input for Do Not Play lists.
 * Trims strings, deduplicates case-insensitively, and caps at 100 tracks and 100 artists.
 */
export function sanitizeDoNotPlayInput(
    raw: unknown,
): { value: SerializedDoNotPlayList } | { error: string } {
    if (!isPlainRecord(raw)) {
        return { error: "Do Not Play list must be an object with tracks and artists." };
    }

    const rawTracks = raw.tracks;
    const rawArtists = raw.artists;

    if (rawTracks !== undefined && !Array.isArray(rawTracks)) {
        return { error: "Do Not Play tracks must be an array." };
    }
    if (rawArtists !== undefined && !Array.isArray(rawArtists)) {
        return { error: "Do Not Play artists must be an array." };
    }

    const tracks: SerializedDoNotPlayTrack[] = [];
    const seenTrackIds = new Set<string>();
    const seenTrackTitleArtists = new Set<string>();

    if (Array.isArray(rawTracks)) {
        for (const entry of rawTracks) {
            if (!isPlainRecord(entry)) {
                return { error: "Each Do Not Play track must be an object with a title." };
            }

            if (typeof entry.title !== "string") {
                return { error: "Each Do Not Play track must have a string title." };
            }
            const title = entry.title.trim().slice(0, MAX_TRACK_TITLE_LENGTH);
            if (!title) {
                return { error: "Each Do Not Play track must have a non-empty title." };
            }

            if (entry.artist !== undefined && entry.artist !== null && typeof entry.artist !== "string") {
                return { error: "Do Not Play track artist must be a string." };
            }
            const artist = typeof entry.artist === "string"
                ? entry.artist.trim().slice(0, MAX_TRACK_ARTIST_LENGTH)
                : "";

            if (
                entry.spotifyTrackId !== undefined &&
                entry.spotifyTrackId !== null &&
                typeof entry.spotifyTrackId !== "string"
            ) {
                return { error: "Do Not Play track spotifyTrackId must be a string or null." };
            }
            const trimmedSpotifyId = typeof entry.spotifyTrackId === "string"
                ? entry.spotifyTrackId.trim().slice(0, MAX_TRACK_SPOTIFY_ID_LENGTH)
                : "";
            const spotifyTrackId = trimmedSpotifyId.length > 0 ? trimmedSpotifyId : null;

            const idKey = spotifyTrackId ? spotifyTrackId.toLowerCase() : null;
            const titleArtistKey = `${normalizeGuardrailText(title)}::${normalizeGuardrailText(artist)}`;

            if (
                (idKey && seenTrackIds.has(idKey)) ||
                seenTrackTitleArtists.has(titleArtistKey)
            ) {
                continue;
            }

            if (tracks.length < MAX_DO_NOT_PLAY_TRACKS) {
                if (idKey) seenTrackIds.add(idKey);
                seenTrackTitleArtists.add(titleArtistKey);
                tracks.push({ spotifyTrackId, title, artist });
            }
        }
    }

    const artists: string[] = [];
    const seenArtists = new Set<string>();

    if (Array.isArray(rawArtists)) {
        for (const entry of rawArtists) {
            if (typeof entry !== "string") {
                return { error: "Each Do Not Play artist must be a string." };
            }
            const trimmed = entry.trim().slice(0, MAX_ARTIST_LENGTH);
            if (!trimmed) continue;

            const key = normalizeGuardrailText(trimmed) || trimmed.toLowerCase();
            if (seenArtists.has(key)) continue;

            if (artists.length < MAX_DO_NOT_PLAY_ARTISTS) {
                seenArtists.add(key);
                artists.push(trimmed);
            }
        }
    }

    return { value: { tracks, artists } };
}

/**
 * Always returns a clean `{ tracks, artists }` payload with Mongoose `_id` stripped from subdocs.
 */
export function serializeDoNotPlay(raw: unknown): SerializedDoNotPlayList {
    if (!raw || typeof raw !== "object") {
        return { tracks: [], artists: [] };
    }

    const candidate = raw as { tracks?: unknown; artists?: unknown };
    const tracks: SerializedDoNotPlayTrack[] = [];
    const artists: string[] = [];

    if (Array.isArray(candidate.tracks)) {
        for (const item of candidate.tracks) {
            if (!item || typeof item !== "object") continue;
            const entry = item as { spotifyTrackId?: unknown; title?: unknown; artist?: unknown };
            const title = typeof entry.title === "string" ? entry.title.trim() : "";
            if (!title) continue;
            const artist = typeof entry.artist === "string" ? entry.artist.trim() : "";
            const spotifyTrackId =
                typeof entry.spotifyTrackId === "string" && entry.spotifyTrackId.trim().length > 0
                    ? entry.spotifyTrackId.trim()
                    : null;
            tracks.push({ spotifyTrackId, title, artist });
        }
    }

    if (Array.isArray(candidate.artists)) {
        for (const item of candidate.artists) {
            if (typeof item !== "string") continue;
            const trimmed = item.trim();
            if (trimmed) artists.push(trimmed);
        }
    }

    return { tracks, artists };
}

/**
 * Merge two Do Not Play lists cleanly, deduplicating case-insensitively and respecting caps.
 */
export function mergeDoNotPlayLists(
    base?: DoNotPlayList | null,
    extra?: DoNotPlayList | null,
): SerializedDoNotPlayList {
    const serializedBase = serializeDoNotPlay(base);
    const serializedExtra = serializeDoNotPlay(extra);
    const merged = sanitizeDoNotPlayInput({
        tracks: [...serializedBase.tracks, ...serializedExtra.tracks],
        artists: [...serializedBase.artists, ...serializedExtra.artists],
    });
    if ("error" in merged) {
        return serializedBase;
    }
    return merged.value;
}

/**
 * Check whether a resolved track is blocked by a room's Do Not Play list.
 */
export function isTrackBlockedByDoNotPlay(
    track: { spotifyTrackId?: string | null; title: string; artist: string },
    doNotPlay?: DoNotPlayList | null,
): { blocked: boolean; reason?: "track" | "artist"; matchedValue?: string } {
    if (!doNotPlay) return { blocked: false };

    const tracks = Array.isArray(doNotPlay.tracks) ? doNotPlay.tracks : [];
    const artists = Array.isArray(doNotPlay.artists) ? doNotPlay.artists : [];
    if (tracks.length === 0 && artists.length === 0) {
        return { blocked: false };
    }

    const trackSpotifyId =
        typeof track.spotifyTrackId === "string" ? track.spotifyTrackId.trim() : "";
    const normalizedTrackTitle = normalizeGuardrailText(track.title);
    const normalizedTrackArtist = normalizeGuardrailText(track.artist);
    const trackArtistCredits = extractNormalizedArtistCredits(track.artist);
    for (const featured of extractTitleFeaturedCredits(track.title)) {
        trackArtistCredits.add(featured);
    }

    for (const entry of tracks) {
        if (!entry || typeof entry !== "object") continue;

        const entrySpotifyId =
            typeof entry.spotifyTrackId === "string" ? entry.spotifyTrackId.trim() : "";
        if (entrySpotifyId && trackSpotifyId && entrySpotifyId === trackSpotifyId) {
            return {
                blocked: true,
                reason: "track",
                matchedValue: entry.title || entrySpotifyId,
            };
        }

        const normalizedEntryTitle = normalizeGuardrailText(entry.title);
        if (!normalizedEntryTitle || normalizedEntryTitle !== normalizedTrackTitle) {
            continue;
        }

        const normalizedEntryArtist = normalizeGuardrailText(entry.artist ?? "");
        if (!normalizedEntryArtist) {
            return {
                blocked: true,
                reason: "track",
                matchedValue: entry.title,
            };
        }

        if (
            normalizedEntryArtist === normalizedTrackArtist ||
            trackArtistCredits.has(normalizedEntryArtist)
        ) {
            return {
                blocked: true,
                reason: "track",
                matchedValue: entry.title,
            };
        }
    }

    for (const bannedArtist of artists) {
        if (typeof bannedArtist !== "string") continue;
        const normalizedBanned = normalizeGuardrailText(bannedArtist);
        if (!normalizedBanned) continue;

        if (
            normalizedBanned === normalizedTrackArtist ||
            trackArtistCredits.has(normalizedBanned)
        ) {
            return {
                blocked: true,
                reason: "artist",
                matchedValue: bannedArtist.trim(),
            };
        }
    }

    return { blocked: false };
}

/**
 * Strip remaster / radio edit / feat. decorations from a track title for fuzzy crate matching.
 */
export function stripTrackTitleDecorations(title: string): string {
    if (typeof title !== "string") return "";
    let cleaned = title.trim();
    cleaned = cleaned.replace(DECORATION_PAREN_PATTERN, "");
    cleaned = cleaned.replace(DECORATION_DASH_PATTERN, "");
    cleaned = cleaned.replace(TRAILING_FEAT_PATTERN, "");
    return cleaned.replace(/\s+/g, " ").trim();
}

/**
 * Build exact + cleaned-title/primary-artist candidate fingerprints for indexed CrateTrack lookup.
 */
export function buildCandidateLibraryFingerprints(artist: string, title: string): string[] {
    const fingerprints = new Set<string>();
    const rawArtist = typeof artist === "string" ? artist.trim() : "";
    const rawTitle = typeof title === "string" ? title.trim() : "";

    const candidateArtists = new Set<string>();
    if (rawArtist) {
        candidateArtists.add(rawArtist);
        const primaryParts = rawArtist
            .split(PRIMARY_CREDIT_SPLIT)
            .map(stripWrappingDelimiters)
            .filter((part) => part.length > 0);
        if (primaryParts[0]) {
            candidateArtists.add(primaryParts[0]);
            const secondaryParts = primaryParts[0]
                .split(SECONDARY_CREDIT_SPLIT)
                .map(stripWrappingDelimiters)
                .filter((part) => part.length > 0);
            if (secondaryParts[0]) {
                candidateArtists.add(secondaryParts[0]);
            }
        }
    } else {
        candidateArtists.add("Unknown Artist");
    }

    const candidateTitles = new Set<string>();
    if (rawTitle) {
        candidateTitles.add(rawTitle);
        const stripped = stripTrackTitleDecorations(rawTitle);
        if (stripped) {
            candidateTitles.add(stripped);
        }
    } else {
        candidateTitles.add("Untitled");
    }

    for (const candidateArtist of candidateArtists) {
        for (const candidateTitle of candidateTitles) {
            fingerprints.add(buildTrackFingerprint(candidateArtist, candidateTitle));
        }
    }

    return [...fingerprints];
}

/**
 * Check whether a track exists in the DJ's imported CrateTrack library using the indexed
 * `{ userId, fingerprint }` lookup.
 */
export async function isTrackInDjLibrary(
    userId: Types.ObjectId | string,
    track: { title: string; artist: string },
): Promise<{ hasLibrary: boolean; inLibrary: boolean }> {
    const hasLibraryDoc = await CrateTrack.exists({ userId });
    if (!hasLibraryDoc) {
        return { hasLibrary: false, inLibrary: false };
    }

    const candidateFingerprints = buildCandidateLibraryFingerprints(track.artist, track.title);
    if (candidateFingerprints.length === 0) {
        return { hasLibrary: true, inLibrary: false };
    }

    const match = await CrateTrack.exists({
        userId,
        fingerprint: { $in: candidateFingerprints },
    });

    return {
        hasLibrary: true,
        inLibrary: Boolean(match),
    };
}

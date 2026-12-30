import { Types } from "mongoose";
import LibraryImport from "../models/library-import.model";
import type { LibraryImportSource, LibraryImportStatus } from "../models/library-import.model";
import Crate from "../models/crate.model";
import type { CrateSource } from "../models/crate.model";
import CrateTrack from "../models/crate-track.model";
import TrackConnection from "../models/track-connection.model";
import type { ConnectionSourceType } from "../models/track-connection.model";
import { TtlCache } from "../utils/ttl-cache";
import {
    buildTrackFingerprint,
    normalizeMusicalKeyToCamelot,
    normalizeTrackText,
    parseBpm,
    parseDurationSeconds,
    parseYear,
} from "../utils/serato-parser";

const MAX_CRATES_PER_IMPORT = 200;
const MAX_TRACKS_PER_IMPORT = 25_000;
const MAX_CRATE_NAME_LENGTH = 200;
const MAX_CRATE_SLUG_LENGTH = 400;
const MAX_TRACK_TITLE_LENGTH = 300;
const MAX_TRACK_ARTIST_LENGTH = 300;
const MAX_MATCH_TRACKS = 100;
const MAX_CO_CRATE_TRACKS = 40;
const MAX_CO_CRATE_PAIRS_PER_CRATE = 350;
const TRACK_INSERT_BATCH_SIZE = 1000;
const PAIR_KEY_UPDATE_BATCH_SIZE = 500;
const DELETE_ID_BATCH_SIZE = 1000;
const FINGERPRINT_QUERY_BATCH_SIZE = 1000;
const WRITE_BATCH_CONCURRENCY = 4;
const LIBRARY_TRENDS_CACHE_TTL_MS = 5 * 60_000;
const LIBRARY_TRENDS_CACHE_MAX_ENTRIES = 500;

const libraryTrendsCache = new TtlCache<string, LibraryTrendsDTO>({
    maxEntries: LIBRARY_TRENDS_CACHE_MAX_ENTRIES,
    ttlMs: LIBRARY_TRENDS_CACHE_TTL_MS,
    bypassInTest: true,
});

export function invalidateLibraryTrendsCache(userId: string | Types.ObjectId): void {
    libraryTrendsCache.delete(typeof userId === "string" ? userId : userId.toString());
}

export function clearLibraryTrendsCache(): void {
    libraryTrendsCache.clear();
}

function chunkArray<T>(items: T[], chunkSize: number): T[][] {
    if (items.length === 0) return [];
    const chunks: T[][] = [];
    for (let start = 0; start < items.length; start += chunkSize) {
        chunks.push(items.slice(start, start + chunkSize));
    }
    return chunks;
}

async function runBatchesWithConcurrency<T>(
    batches: T[],
    concurrency: number,
    worker: (batch: T) => Promise<void>,
): Promise<void> {
    if (batches.length === 0) return;
    let nextIndex = 0;
    let firstError: unknown = null;

    const runWorker = async () => {
        while (firstError === null) {
            const index = nextIndex++;
            if (index >= batches.length) return;
            try {
                await worker(batches[index]!);
            } catch (err) {
                if (firstError === null) firstError = err;
                return;
            }
        }
    };

    const workerCount = Math.min(concurrency, batches.length);
    await Promise.all(Array.from({ length: workerCount }, () => runWorker()));

    if (firstError !== null) {
        throw firstError;
    }
}

const VALID_IMPORT_SOURCES = new Set<LibraryImportSource>([
    "serato",
    "rekordbox",
    "virtualdj",
    "csv",
    "m3u",
    "mixed",
    "tracklist",
]);

const VALID_CRATE_SOURCES = new Set<CrateSource>([
    "serato_crate",
    "serato_library",
    "rekordbox_playlist",
    "rekordbox_library",
    "rekordbox_xml",
    "virtualdj_crate",
    "virtualdj_library",
    "csv",
    "m3u",
    "tracklist",
]);

const FULL_LIBRARY_CRATE_SOURCES = new Set<CrateSource>([
    "serato_library",
    "rekordbox_library",
    "virtualdj_library",
]);

function isFullLibraryCrateSource(source: CrateSource): boolean {
    return FULL_LIBRARY_CRATE_SOURCES.has(source);
}

function resolveConnectionSourceType(source: CrateSource): ConnectionSourceType {
    if (source === "tracklist") return "tracklist";
    if (source === "rekordbox_playlist" || source === "rekordbox_xml") {
        return "rekordbox_playlist";
    }
    if (source === "virtualdj_crate") return "virtualdj_crate";
    return "serato_crate";
}

export class LibraryValidationError extends Error {
    public readonly statusCode = 400;

    constructor(message: string) {
        super(message);
        this.name = "LibraryValidationError";
    }
}

export interface ImportedTrackInput {
    title: string;
    artist?: string;
    album?: string | null;
    genre?: string | null;
    bpm?: number | string | null;
    musicalKey?: string | null;
    camelotKey?: string | null;
    year?: number | string | null;
    durationSeconds?: number | string | null;
    label?: string | null;
    remixer?: string | null;
    comment?: string | null;
    grouping?: string | null;
    fileExtension?: string | null;
    sourcePathHash?: string | null;
    addedAt?: string | Date | null;
}

export interface ImportedCrateInput {
    name: string;
    parentPath?: string[];
    source?: CrateSource;
    sourceFileName?: string | null;
    tracks: ImportedTrackInput[];
}

export interface LibraryImportPayload {
    source?: LibraryImportSource;
    replaceExisting?: boolean;
    skippedAudioFiles?: number;
    fileNames?: string[];
    crates: ImportedCrateInput[];
}

export interface BpmRange {
    min: number;
    max: number;
}

export interface LibraryImportRecordDTO {
    _id: string;
    source: LibraryImportSource;
    status: LibraryImportStatus;
    replaceExisting: boolean;
    fileNames: string[];
    crateCount: number;
    trackCount: number;
    uniqueTrackCount: number;
    connectionCount: number;
    skippedAudioFiles: number;
    importedAt: string;
    summary: {
        topGenres: Array<{ genre: string; count: number }>;
        topArtists: Array<{ artist: string; count: number }>;
        avgBpm: number | null;
        bpmRange: BpmRange | null;
    };
}

export interface LibraryCrateSummaryDTO {
    _id: string;
    name: string;
    slug: string;
    parentPath: string[];
    source: CrateSource;
    sourceFileName: string | null;
    trackCount: number;
    uniqueTrackCount: number;
    avgBpm: number | null;
    bpmRange: BpmRange | null;
    topGenres: Array<{ genre: string; count: number }>;
    topKeys: Array<{ key: string; count: number }>;
    topArtists: Array<{ artist: string; count: number }>;
    importedAt: string;
}

export interface CrateTrackItemDTO {
    _id: string;
    position: number;
    fingerprint: string;
    title: string;
    artist: string;
    album: string | null;
    genre: string | null;
    bpm: number | null;
    musicalKey: string | null;
    camelotKey: string | null;
    year: number | null;
    durationSeconds: number | null;
    label: string | null;
    remixer: string | null;
    fileExtension: string | null;
}

export interface BridgeTrackDTO {
    fingerprint: string;
    title: string;
    artist: string;
    genre: string | null;
    bpm: number | null;
    camelotKey: string | null;
    crateCount: number;
    crateNames: string[];
}

export interface ConnectionTrackRefDTO {
    fingerprint: string;
    title: string;
    artist: string;
    genre: string | null;
    bpm: number | null;
    camelotKey: string | null;
}

export interface TrackConnectionDTO {
    pairKey: string;
    trackA: ConnectionTrackRefDTO;
    trackB: ConnectionTrackRefDTO;
    sharedCrateCount: number;
    weight: number;
}

export interface BpmBucketDTO {
    bucket: string;
    min: number;
    max: number | null;
    count: number;
}

export interface DecadeBucketDTO {
    decade: string;
    count: number;
}

export interface LibraryTrendsDTO {
    overview: {
        totalCrates: number;
        totalTracks: number;
        uniqueTracks: number;
        totalConnections: number;
        avgBpm: number | null;
        bpmRange: BpmRange | null;
        lastImportedAt: string | null;
        importCount: number;
    };
    topGenres: Array<{ genre: string; count: number; percentage: number }>;
    topArtists: Array<{ artist: string; trackCount: number; crateCount: number }>;
    bpmDistribution: BpmBucketDTO[];
    keyDistribution: Array<{ camelotKey: string; count: number }>;
    decadeDistribution: DecadeBucketDTO[];
    bridgeTracks: BridgeTrackDTO[];
    topConnections: TrackConnectionDTO[];
    recentImports: LibraryImportRecordDTO[];
}

export type CamelotCompatibility =
    | "exact"
    | "adjacent"
    | "relative"
    | "energy_boost"
    | "clash"
    | "unknown";

export type BpmRelation = "direct" | "half_time" | "double_time";

export interface EffectiveBpmMatch {
    bpmRelation: BpmRelation | null;
    effectiveBpmDelta: number | null;
    bpmPercentDelta: number | null;
    isBpmCompatible: boolean;
}

export interface MixBridgeSuggestionDTO {
    title: string;
    artist: string;
    bpm: number | null;
    camelotKey: string | null;
    sharedCrateCount: number;
    reason: string;
}

export interface MixFitDTO {
    bpmDelta: number | null;
    effectiveBpmDelta?: number | null;
    bpmPercentDelta?: number | null;
    bpmRelation?: BpmRelation | null;
    camelotCompatibility: CamelotCompatibility;
    sharedCrateCount: number;
    score: number | null;
    isMixableNow?: boolean;
    bridgeSuggestions?: MixBridgeSuggestionDTO[];
}

export interface AnchorTrackInput {
    title?: string;
    artist?: string;
    bpm?: number | string | null;
    key?: string | null;
    camelotKey?: string | null;
    includeMixRadar?: boolean;
}

export interface LibraryMatchTrackQuery {
    id: string;
    title: string;
    artist: string;
}

export interface LibraryMatchEntryDTO {
    inCrate: boolean;
    bpm: number | null;
    camelotKey: string | null;
    musicalKey: string | null;
    genre: string | null;
    crateNames: string[];
    mixFit?: MixFitDTO;
}

export interface LibraryMatchResultDTO {
    hasLibrary: boolean;
    matches: Record<string, LibraryMatchEntryDTO>;
}

export interface LibraryTrackSearchOptions {
    q?: string;
    bpmMin?: number;
    bpmMax?: number;
    key?: string;
    genre?: string;
    cursor?: string;
    limit?: number;
}

export interface LibraryTrackSearchItemDTO extends CrateTrackItemDTO {
    crateId: string;
    crateName: string | null;
    crateSource: CrateSource | null;
}

export interface LibraryTrackSearchResultDTO {
    tracks: LibraryTrackSearchItemDTO[];
    pagination: {
        limit: number;
        hasMore: boolean;
        nextCursor: string | null;
    };
}

interface NormalizedTrack {
    position: number;
    fingerprint: string;
    title: string;
    artist: string;
    normalizedArtist: string;
    album: string | null;
    genre: string | null;
    normalizedGenre: string | null;
    bpm: number | null;
    musicalKey: string | null;
    camelotKey: string | null;
    year: number | null;
    durationSeconds: number | null;
    label: string | null;
    remixer: string | null;
    comment: string | null;
    grouping: string | null;
    fileExtension: string | null;
    sourcePathHash: string | null;
    addedAt: Date | null;
}

interface NormalizedCrate {
    name: string;
    slug: string;
    parentPath: string[];
    source: CrateSource;
    sourceFileName: string | null;
    tracks: NormalizedTrack[];
}

interface ConnectionAccumulator {
    pairKey: string;
    sourceType: ConnectionSourceType;
    trackA: ConnectionTrackRefDTO;
    trackB: ConnectionTrackRefDTO;
    crateIds: Set<string>;
    crateObjectIds: Types.ObjectId[];
    weight: number;
}

function toObjectId(id: string | Types.ObjectId, label = "ID"): Types.ObjectId {
    if (id instanceof Types.ObjectId) return id;
    if (typeof id !== "string" || !Types.ObjectId.isValid(id)) {
        throw new LibraryValidationError(`Invalid ${label}.`);
    }
    return new Types.ObjectId(id);
}

function cleanOptionalString(value: unknown, maxLength = 500): string | null {
    if (typeof value !== "string") return null;
    const trimmed = value.trim();
    if (!trimmed) return null;
    return trimmed.length > maxLength ? trimmed.slice(0, maxLength) : trimmed;
}

function parseOptionalDate(value: unknown): Date | null {
    if (value == null) return null;
    if (value instanceof Date) {
        return Number.isNaN(value.getTime()) ? null : value;
    }
    if (typeof value === "string" || typeof value === "number") {
        const parsed = new Date(value);
        return Number.isNaN(parsed.getTime()) ? null : parsed;
    }
    return null;
}

function escapeRegExp(value: string): string {
    return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function roundOneDecimal(value: number): number {
    return Math.round(value * 10) / 10;
}

function roundTwoDecimals(value: number): number {
    return Math.round(value * 100) / 100;
}

function buildCrateSlug(parentPath: string[], name: string): string {
    const rawSlug = [...parentPath, name]
        .map((segment) => normalizeTrackText(segment))
        .filter((segment) => segment.length > 0)
        .join("/");
    const fallback = rawSlug || "crate";
    return fallback.length > MAX_CRATE_SLUG_LENGTH
        ? fallback.slice(0, MAX_CRATE_SLUG_LENGTH)
        : fallback;
}

function pickMostFrequentLabel(counts: Map<string, number>, fallback: string): string {
    let bestLabel = fallback;
    let bestCount = -1;
    for (const [label, count] of counts) {
        if (count > bestCount || (count === bestCount && label < bestLabel)) {
            bestLabel = label;
            bestCount = count;
        }
    }
    return bestLabel;
}

function computeTrackGroupStats(tracks: NormalizedTrack[]): {
    uniqueTrackCount: number;
    avgBpm: number | null;
    bpmRange: BpmRange | null;
    topGenres: Array<{ genre: string; count: number }>;
    topKeys: Array<{ key: string; count: number }>;
    topArtists: Array<{ artist: string; count: number }>;
} {
    const uniqueByFingerprint = new Map<string, NormalizedTrack>();
    for (const track of tracks) {
        const existing = uniqueByFingerprint.get(track.fingerprint);
        if (!existing) {
            uniqueByFingerprint.set(track.fingerprint, { ...track });
        } else {
            if (existing.genre == null && track.genre != null) {
                existing.genre = track.genre;
                existing.normalizedGenre = track.normalizedGenre;
            }
            if (existing.bpm == null && track.bpm != null) existing.bpm = track.bpm;
            if (existing.camelotKey == null && track.camelotKey != null) {
                existing.camelotKey = track.camelotKey;
            }
        }
    }

    let bpmSum = 0;
    let bpmCount = 0;
    let minBpm = Number.POSITIVE_INFINITY;
    let maxBpm = Number.NEGATIVE_INFINITY;

    const genreCounts = new Map<string, { count: number; labels: Map<string, number> }>();
    const keyCounts = new Map<string, number>();
    const artistCounts = new Map<string, { count: number; labels: Map<string, number> }>();

    for (const track of uniqueByFingerprint.values()) {
        if (track.bpm != null) {
            bpmSum += track.bpm;
            bpmCount += 1;
            if (track.bpm < minBpm) minBpm = track.bpm;
            if (track.bpm > maxBpm) maxBpm = track.bpm;
        }

        if (track.normalizedGenre && track.genre) {
            const entry = genreCounts.get(track.normalizedGenre) ?? {
                count: 0,
                labels: new Map<string, number>(),
            };
            entry.count += 1;
            entry.labels.set(track.genre, (entry.labels.get(track.genre) ?? 0) + 1);
            genreCounts.set(track.normalizedGenre, entry);
        }

        if (track.camelotKey) {
            keyCounts.set(track.camelotKey, (keyCounts.get(track.camelotKey) ?? 0) + 1);
        }

        const artistEntry = artistCounts.get(track.normalizedArtist) ?? {
            count: 0,
            labels: new Map<string, number>(),
        };
        artistEntry.count += 1;
        artistEntry.labels.set(track.artist, (artistEntry.labels.get(track.artist) ?? 0) + 1);
        artistCounts.set(track.normalizedArtist, artistEntry);
    }

    const avgBpm = bpmCount > 0 ? roundOneDecimal(bpmSum / bpmCount) : null;
    const bpmRange = bpmCount > 0 ? { min: minBpm, max: maxBpm } : null;

    const topGenres = Array.from(genreCounts.entries())
        .map(([key, entry]) => ({
            genre: pickMostFrequentLabel(entry.labels, key),
            count: entry.count,
        }))
        .sort((a, b) => b.count - a.count || a.genre.localeCompare(b.genre))
        .slice(0, 5);

    const topKeys = Array.from(keyCounts.entries())
        .map(([key, count]) => ({ key, count }))
        .sort((a, b) => b.count - a.count || a.key.localeCompare(b.key))
        .slice(0, 5);

    const topArtists = Array.from(artistCounts.entries())
        .map(([key, entry]) => ({
            artist: pickMostFrequentLabel(entry.labels, key),
            count: entry.count,
        }))
        .sort((a, b) => b.count - a.count || a.artist.localeCompare(b.artist))
        .slice(0, 5);

    return {
        uniqueTrackCount: uniqueByFingerprint.size,
        avgBpm,
        bpmRange,
        topGenres,
        topKeys,
        topArtists,
    };
}

function validateAndNormalizePayload(rawPayload: unknown): {
    source: LibraryImportSource;
    replaceExisting: boolean;
    skippedAudioFiles: number;
    fileNames: string[];
    crates: NormalizedCrate[];
} {
    if (!rawPayload || typeof rawPayload !== "object") {
        throw new LibraryValidationError("Import payload must be a JSON object.");
    }

    const payload = rawPayload as Record<string, unknown>;

    let source: LibraryImportSource = "serato";
    if (payload.source !== undefined) {
        if (typeof payload.source !== "string" || !VALID_IMPORT_SOURCES.has(payload.source as LibraryImportSource)) {
            throw new LibraryValidationError("Invalid library import source.");
        }
        source = payload.source as LibraryImportSource;
    }

    const replaceExisting = Boolean(payload.replaceExisting);
    const rawSkipped = Number(payload.skippedAudioFiles ?? 0);
    const skippedAudioFiles = Number.isFinite(rawSkipped) && rawSkipped > 0 ? Math.floor(rawSkipped) : 0;

    const fileNames: string[] = Array.isArray(payload.fileNames)
        ? payload.fileNames
              .filter((item): item is string => typeof item === "string")
              .map((item) => item.trim())
              .filter((item) => item.length > 0)
              .slice(0, 500)
        : [];

    if (!Array.isArray(payload.crates) || payload.crates.length === 0) {
        throw new LibraryValidationError("At least one crate is required for import.");
    }

    if (payload.crates.length > MAX_CRATES_PER_IMPORT) {
        throw new LibraryValidationError(
            `A single import can include at most ${MAX_CRATES_PER_IMPORT} crates.`,
        );
    }

    let totalTracks = 0;
    const dedupedBySlug = new Map<string, NormalizedCrate>();

    for (let crateIndex = 0; crateIndex < payload.crates.length; crateIndex++) {
        const rawCrate = payload.crates[crateIndex];
        if (!rawCrate || typeof rawCrate !== "object") {
            throw new LibraryValidationError(`Crate at index ${crateIndex} must be an object.`);
        }
        const crateObj = rawCrate as Record<string, unknown>;

        if (typeof crateObj.name !== "string") {
            throw new LibraryValidationError(`Crate at index ${crateIndex} is missing a valid name.`);
        }
        const name = crateObj.name.trim();
        if (!name) {
            throw new LibraryValidationError(`Crate at index ${crateIndex} must have a non-empty name.`);
        }
        if (name.length > MAX_CRATE_NAME_LENGTH) {
            throw new LibraryValidationError(
                `Crate "${name.slice(0, 40)}..." exceeds the ${MAX_CRATE_NAME_LENGTH}-character limit.`,
            );
        }

        if (!Array.isArray(crateObj.tracks)) {
            throw new LibraryValidationError(`Crate "${name}" must provide a tracks array.`);
        }

        totalTracks += crateObj.tracks.length;
        if (totalTracks > MAX_TRACKS_PER_IMPORT) {
            throw new LibraryValidationError(
                `Import exceeds the maximum of ${MAX_TRACKS_PER_IMPORT.toLocaleString()} tracks per request.`,
            );
        }

        let crateSource: CrateSource = "serato_crate";
        if (crateObj.source !== undefined) {
            if (typeof crateObj.source !== "string" || !VALID_CRATE_SOURCES.has(crateObj.source as CrateSource)) {
                throw new LibraryValidationError(`Crate "${name}" has an invalid source.`);
            }
            crateSource = crateObj.source as CrateSource;
        }

        const parentPath: string[] = Array.isArray(crateObj.parentPath)
            ? crateObj.parentPath
                  .filter((segment): segment is string => typeof segment === "string")
                  .map((segment) => segment.trim())
                  .filter((segment) => segment.length > 0)
                  .slice(0, 20)
            : [];

        const sourceFileName = cleanOptionalString(crateObj.sourceFileName, 300);
        const slug = buildCrateSlug(parentPath, name);

        const normalizedTracks: NormalizedTrack[] = [];
        for (let trackIndex = 0; trackIndex < crateObj.tracks.length; trackIndex++) {
            const rawTrack = crateObj.tracks[trackIndex];
            if (!rawTrack || typeof rawTrack !== "object") {
                throw new LibraryValidationError(
                    `Track at index ${trackIndex} in crate "${name}" must be an object.`,
                );
            }
            const trackObj = rawTrack as Record<string, unknown>;

            if (typeof trackObj.title !== "string") {
                throw new LibraryValidationError(
                    `Track at index ${trackIndex} in crate "${name}" is missing a valid title.`,
                );
            }
            const title = trackObj.title.trim();
            if (!title) {
                throw new LibraryValidationError(
                    `Track at index ${trackIndex} in crate "${name}" must have a non-empty title.`,
                );
            }
            if (title.length > MAX_TRACK_TITLE_LENGTH) {
                throw new LibraryValidationError(
                    `Track "${title.slice(0, 40)}..." in crate "${name}" exceeds the ${MAX_TRACK_TITLE_LENGTH}-character title limit.`,
                );
            }

            const rawArtist = typeof trackObj.artist === "string" ? trackObj.artist.trim() : "";
            const artist = (rawArtist || "Unknown Artist").slice(0, MAX_TRACK_ARTIST_LENGTH);
            const normalizedArtist = (normalizeTrackText(artist) || "unknown artist").slice(
                0,
                MAX_TRACK_ARTIST_LENGTH,
            );
            const fingerprint = buildTrackFingerprint(artist, title);

            const genre = cleanOptionalString(trackObj.genre, 120);
            const normalizedGenre = genre ? normalizeTrackText(genre) || null : null;
            const bpm = parseBpm(trackObj.bpm as string | number | null | undefined);
            const musicalKey = cleanOptionalString(trackObj.musicalKey, 40);
            const rawCamelotInput =
                cleanOptionalString(trackObj.camelotKey, 40) ?? musicalKey;
            const camelotKey = normalizeMusicalKeyToCamelot(rawCamelotInput);
            const year = parseYear(trackObj.year as string | number | null | undefined);
            const durationSeconds = parseDurationSeconds(
                trackObj.durationSeconds as string | number | null | undefined,
            );

            normalizedTracks.push({
                position: trackIndex,
                fingerprint,
                title,
                artist,
                normalizedArtist,
                album: cleanOptionalString(trackObj.album, 300),
                genre,
                normalizedGenre,
                bpm,
                musicalKey,
                camelotKey,
                year,
                durationSeconds,
                label: cleanOptionalString(trackObj.label, 200),
                remixer: cleanOptionalString(trackObj.remixer, 200),
                comment: cleanOptionalString(trackObj.comment, 500),
                grouping: cleanOptionalString(trackObj.grouping, 200),
                fileExtension: cleanOptionalString(trackObj.fileExtension, 20)?.toLowerCase() ?? null,
                sourcePathHash: cleanOptionalString(trackObj.sourcePathHash, 128),
                addedAt: parseOptionalDate(trackObj.addedAt),
            });
        }

        // Deduplicate duplicate slugs within the same payload cleanly (last entry wins).
        dedupedBySlug.set(slug, {
            name,
            slug,
            parentPath,
            source: crateSource,
            sourceFileName,
            tracks: normalizedTracks,
        });
    }

    return {
        source,
        replaceExisting,
        skippedAudioFiles,
        fileNames,
        crates: Array.from(dedupedBySlug.values()),
    };
}

function toConnectionTrackRef(track: NormalizedTrack): ConnectionTrackRefDTO {
    return {
        fingerprint: track.fingerprint,
        title: track.title,
        artist: track.artist,
        genre: track.genre,
        bpm: track.bpm,
        camelotKey: track.camelotKey,
    };
}

function mergeConnectionTrackRef(
    existing: ConnectionTrackRefDTO,
    incoming: ConnectionTrackRefDTO,
): ConnectionTrackRefDTO {
    return {
        fingerprint: existing.fingerprint,
        title: existing.title || incoming.title,
        artist: existing.artist || incoming.artist,
        genre: existing.genre ?? incoming.genre,
        bpm: existing.bpm ?? incoming.bpm,
        camelotKey: existing.camelotKey ?? incoming.camelotKey,
    };
}

function generateCrateConnectionPairs(
    crate: NormalizedCrate,
    crateObjectId: Types.ObjectId,
    accumulator: Map<string, ConnectionAccumulator>,
): void {
    if (isFullLibraryCrateSource(crate.source)) return;

    // Deduplicate tracks by fingerprint preserving first appearance order.
    const uniqueTracks: NormalizedTrack[] = [];
    const seen = new Set<string>();
    for (const track of crate.tracks) {
        if (seen.has(track.fingerprint)) continue;
        seen.add(track.fingerprint);
        uniqueTracks.push(track);
    }

    if (uniqueTracks.length < 2) return;

    const cratePairs = new Map<
        string,
        { trackA: ConnectionTrackRefDTO; trackB: ConnectionTrackRefDTO; weight: number }
    >();

    const recordPair = (left: NormalizedTrack, right: NormalizedTrack, weight: number): void => {
        const [first, second] =
            left.fingerprint <= right.fingerprint ? [left, right] : [right, left];
        const pairKey = `${first.fingerprint}||${second.fingerprint}`;
        const existing = cratePairs.get(pairKey);
        if (!existing || weight > existing.weight) {
            cratePairs.set(pairKey, {
                trackA: toConnectionTrackRef(first),
                trackB: toConnectionTrackRef(second),
                weight,
            });
        }
    };

    // Always generate adjacent pairs within window distance 1..3.
    for (let i = 0; i < uniqueTracks.length; i++) {
        const left = uniqueTracks[i];
        if (!left) continue;
        for (let distance = 1; distance <= 3; distance++) {
            const right = uniqueTracks[i + distance];
            if (!right) break;
            const weight = distance === 1 ? 1.5 : distance === 2 ? 1.2 : 1.0;
            recordPair(left, right, weight);
        }
    }

    // For compact curated crates (<= 40 unique tracks), also generate co-crate pairs capped at 350 total pairs.
    if (uniqueTracks.length <= MAX_CO_CRATE_TRACKS && cratePairs.size < MAX_CO_CRATE_PAIRS_PER_CRATE) {
        outer: for (let i = 0; i < uniqueTracks.length; i++) {
            const left = uniqueTracks[i];
            if (!left) continue;
            for (let j = i + 4; j < uniqueTracks.length; j++) {
                if (cratePairs.size >= MAX_CO_CRATE_PAIRS_PER_CRATE) break outer;
                const right = uniqueTracks[j];
                if (!right) continue;
                recordPair(left, right, 1.0);
            }
        }
    }

    const sourceType: ConnectionSourceType = resolveConnectionSourceType(crate.source);
    const crateIdStr = crateObjectId.toString();

    for (const [pairKey, pair] of cratePairs) {
        const existing = accumulator.get(pairKey);
        if (!existing) {
            accumulator.set(pairKey, {
                pairKey,
                sourceType,
                trackA: pair.trackA,
                trackB: pair.trackB,
                crateIds: new Set([crateIdStr]),
                crateObjectIds: [crateObjectId],
                weight: pair.weight,
            });
        } else {
            if (!existing.crateIds.has(crateIdStr)) {
                existing.crateIds.add(crateIdStr);
                existing.crateObjectIds.push(crateObjectId);
            }
            existing.weight = roundTwoDecimals(existing.weight + pair.weight);
            existing.trackA = mergeConnectionTrackRef(existing.trackA, pair.trackA);
            existing.trackB = mergeConnectionTrackRef(existing.trackB, pair.trackB);
        }
    }
}

async function detachCratesFromConnections(
    userObjectId: Types.ObjectId,
    crateIds: Types.ObjectId[],
): Promise<void> {
    if (crateIds.length === 0) return;

    await TrackConnection.updateMany(
        { userId: userObjectId, sharedCrateIds: { $in: crateIds } },
        { $pull: { sharedCrateIds: { $in: crateIds } } },
    );

    await TrackConnection.deleteMany({
        userId: userObjectId,
        sharedCrateIds: { $size: 0 },
    });

    await TrackConnection.updateMany(
        {
            userId: userObjectId,
            $expr: { $ne: ["$sharedCrateCount", { $size: "$sharedCrateIds" }] },
        },
        [
            {
                $set: {
                    weight: {
                        $round: [
                            {
                                $max: [
                                    { $size: "$sharedCrateIds" },
                                    {
                                        $multiply: [
                                            "$weight",
                                            {
                                                $divide: [
                                                    { $size: "$sharedCrateIds" },
                                                    { $max: ["$sharedCrateCount", 1] },
                                                ],
                                            },
                                        ],
                                    },
                                ],
                            },
                            2,
                        ],
                    },
                    sharedCrateCount: { $size: "$sharedCrateIds" },
                },
            },
        ],
        { updatePipeline: true },
    );
}

function serializeImportRecord(doc: {
    _id: Types.ObjectId | string;
    source?: string | null;
    status?: string | null;
    replaceExisting?: boolean | null;
    fileNames?: string[] | null;
    crateCount?: number | null;
    trackCount?: number | null;
    uniqueTrackCount?: number | null;
    connectionCount?: number | null;
    skippedAudioFiles?: number | null;
    importedAt?: Date | string | null;
    summary?: {
        topGenres?: Array<{ genre: string; count: number }> | null;
        topArtists?: Array<{ artist: string; count: number }> | null;
        avgBpm?: number | null;
        bpmRange?: { min: number; max: number } | null;
    } | null;
}): LibraryImportRecordDTO {
    const importedAtDate = doc.importedAt instanceof Date
        ? doc.importedAt
        : new Date(doc.importedAt ?? Date.now());
    return {
        _id: doc._id.toString(),
        source: (doc.source as LibraryImportSource) ?? "serato",
        status: (doc.status as LibraryImportStatus) ?? "completed",
        replaceExisting: Boolean(doc.replaceExisting),
        fileNames: Array.isArray(doc.fileNames) ? doc.fileNames : [],
        crateCount: doc.crateCount ?? 0,
        trackCount: doc.trackCount ?? 0,
        uniqueTrackCount: doc.uniqueTrackCount ?? 0,
        connectionCount: doc.connectionCount ?? 0,
        skippedAudioFiles: doc.skippedAudioFiles ?? 0,
        importedAt: importedAtDate.toISOString(),
        summary: {
            topGenres: (doc.summary?.topGenres ?? []).map((item) => ({
                genre: item.genre,
                count: item.count,
            })),
            topArtists: (doc.summary?.topArtists ?? []).map((item) => ({
                artist: item.artist,
                count: item.count,
            })),
            avgBpm: doc.summary?.avgBpm ?? null,
            bpmRange: doc.summary?.bpmRange
                ? { min: doc.summary.bpmRange.min, max: doc.summary.bpmRange.max }
                : null,
        },
    };
}

function serializeCrateSummary(doc: {
    _id: Types.ObjectId | string;
    name: string;
    slug: string;
    parentPath?: string[] | null;
    source?: string | null;
    sourceFileName?: string | null;
    trackCount?: number | null;
    uniqueTrackCount?: number | null;
    avgBpm?: number | null;
    bpmRange?: { min: number; max: number } | null;
    topGenres?: Array<{ genre: string; count: number }> | null;
    topKeys?: Array<{ key: string; count: number }> | null;
    topArtists?: Array<{ artist: string; count: number }> | null;
    importedAt?: Date | string | null;
}): LibraryCrateSummaryDTO {
    const importedAtDate = doc.importedAt instanceof Date
        ? doc.importedAt
        : new Date(doc.importedAt ?? Date.now());
    return {
        _id: doc._id.toString(),
        name: doc.name,
        slug: doc.slug,
        parentPath: Array.isArray(doc.parentPath) ? doc.parentPath : [],
        source: (doc.source as CrateSource) ?? "serato_crate",
        sourceFileName: doc.sourceFileName ?? null,
        trackCount: doc.trackCount ?? 0,
        uniqueTrackCount: doc.uniqueTrackCount ?? 0,
        avgBpm: doc.avgBpm ?? null,
        bpmRange: doc.bpmRange ? { min: doc.bpmRange.min, max: doc.bpmRange.max } : null,
        topGenres: (doc.topGenres ?? []).map((item) => ({ genre: item.genre, count: item.count })),
        topKeys: (doc.topKeys ?? []).map((item) => ({ key: item.key, count: item.count })),
        topArtists: (doc.topArtists ?? []).map((item) => ({
            artist: item.artist,
            count: item.count,
        })),
        importedAt: importedAtDate.toISOString(),
    };
}

function serializeCrateTrack(doc: {
    _id: Types.ObjectId | string;
    position: number;
    fingerprint: string;
    title: string;
    artist: string;
    album?: string | null;
    genre?: string | null;
    bpm?: number | null;
    musicalKey?: string | null;
    camelotKey?: string | null;
    year?: number | null;
    durationSeconds?: number | null;
    label?: string | null;
    remixer?: string | null;
    fileExtension?: string | null;
}): CrateTrackItemDTO {
    return {
        _id: doc._id.toString(),
        position: doc.position,
        fingerprint: doc.fingerprint,
        title: doc.title,
        artist: doc.artist,
        album: doc.album ?? null,
        genre: doc.genre ?? null,
        bpm: doc.bpm ?? null,
        musicalKey: doc.musicalKey ?? null,
        camelotKey: doc.camelotKey ?? null,
        year: doc.year ?? null,
        durationSeconds: doc.durationSeconds ?? null,
        label: doc.label ?? null,
        remixer: doc.remixer ?? null,
        fileExtension: doc.fileExtension ?? null,
    };
}

export async function ingestLibraryMetadata(
    userId: string | Types.ObjectId,
    rawPayload: unknown,
): Promise<{
    import: LibraryImportRecordDTO;
    crates: LibraryCrateSummaryDTO[];
    trends: LibraryTrendsDTO;
}> {
    const userObjectId = toObjectId(userId, "user ID");
    const validated = validateAndNormalizePayload(rawPayload);
    const importedAt = new Date();

    const importDoc = await LibraryImport.create({
        userId: userObjectId,
        source: validated.source,
        status: "scanning",
        replaceExisting: validated.replaceExisting,
        fileNames: validated.fileNames,
        skippedAudioFiles: validated.skippedAudioFiles,
        importedAt,
    });

    const incomingSlugs = validated.crates.map((crate) => crate.slug);
    const previousOverlappingCrates = await Crate.find({
        userId: userObjectId,
        slug: { $in: incomingSlugs },
    }).lean();
    const previousCratesBySlug = new Map(
        previousOverlappingCrates.map((crate) => [crate.slug, crate]),
    );
    const newlyCreatedSlugs = incomingSlugs.filter((slug) => !previousCratesBySlug.has(slug));
    const replacedCrateIds = previousOverlappingCrates.map((crate) => crate._id);

    let cratesWritten = false;
    let tracksWritten = false;
    let connectionsWritten = false;
    let swapped = false;
    let overwrittenConnections: Array<{
        _id: Types.ObjectId;
        sourceType: ConnectionSourceType;
        trackA: ConnectionTrackRefDTO;
        trackB: ConnectionTrackRefDTO;
        sharedCrateIds: Types.ObjectId[];
        sharedCrateCount: number;
        weight: number;
    }> = [];
    let newlyInsertedPairKeys: string[] = [];

    try {
        // Stage 1: Batch-upsert incoming crates in one bulkWrite, tagging importId = importDoc._id.
        const crateBulkOps = validated.crates.map((crate) => {
            const crateStats = computeTrackGroupStats(crate.tracks);
            return {
                updateOne: {
                    filter: { userId: userObjectId, slug: crate.slug },
                    update: {
                        $set: {
                            importId: importDoc._id,
                            source: crate.source,
                            name: crate.name,
                            slug: crate.slug,
                            parentPath: crate.parentPath,
                            sourceFileName: crate.sourceFileName,
                            trackCount: crate.tracks.length,
                            uniqueTrackCount: crateStats.uniqueTrackCount,
                            avgBpm: crateStats.avgBpm,
                            bpmRange: crateStats.bpmRange,
                            topGenres: crateStats.topGenres,
                            topKeys: crateStats.topKeys,
                            topArtists: crateStats.topArtists,
                            importedAt,
                        },
                        $setOnInsert: {
                            userId: userObjectId,
                        },
                    },
                    upsert: true,
                },
            };
        });

        cratesWritten = true;
        if (crateBulkOps.length > 0) {
            await Crate.bulkWrite(crateBulkOps as Parameters<typeof Crate.bulkWrite>[0], {
                ordered: false,
            });
        }

        const upsertedCrates = await Crate.find({
            userId: userObjectId,
            slug: { $in: incomingSlugs },
        })
            .select("_id slug")
            .lean();

        const crateIdBySlug = new Map(upsertedCrates.map((crate) => [crate.slug, crate._id]));

        // Stage 2: Build all track docs & connection pairs, then batch-insert CrateTracks in 1,000-doc chunks.
        const allImportedTracks: NormalizedTrack[] = [];
        const allTrackDocs: Array<Record<string, unknown>> = [];
        const connectionAccumulator = new Map<string, ConnectionAccumulator>();

        for (const crate of validated.crates) {
            const crateObjectId = crateIdBySlug.get(crate.slug);
            if (!crateObjectId) {
                throw new Error(`Failed to resolve upserted crate "${crate.name}".`);
            }

            for (const track of crate.tracks) {
                allImportedTracks.push(track);
                allTrackDocs.push({
                    userId: userObjectId,
                    crateId: crateObjectId,
                    importId: importDoc._id,
                    position: track.position,
                    fingerprint: track.fingerprint,
                    title: track.title,
                    artist: track.artist,
                    normalizedArtist: track.normalizedArtist,
                    album: track.album,
                    genre: track.genre,
                    normalizedGenre: track.normalizedGenre,
                    bpm: track.bpm,
                    musicalKey: track.musicalKey,
                    camelotKey: track.camelotKey,
                    year: track.year,
                    durationSeconds: track.durationSeconds,
                    label: track.label,
                    remixer: track.remixer,
                    comment: track.comment,
                    grouping: track.grouping,
                    fileExtension: track.fileExtension,
                    sourcePathHash: track.sourcePathHash,
                    addedAt: track.addedAt,
                });
            }

            generateCrateConnectionPairs(crate, crateObjectId, connectionAccumulator);
        }

        const trackBatches = chunkArray(allTrackDocs, TRACK_INSERT_BATCH_SIZE);
        tracksWritten = true;
        await runBatchesWithConcurrency(trackBatches, WRITE_BATCH_CONCURRENCY, async (batch) => {
            await CrateTrack.insertMany(batch, { ordered: false });
        });

        // Stage 3 & 4: Stage connections, then swap/prune obsolete docs ONLY after all writes succeed.
        if (validated.replaceExisting) {
            const existingConnections = await TrackConnection.find({ userId: userObjectId }).lean();
            const existingByPairKey = new Map(
                existingConnections.map((conn) => [conn.pairKey, conn]),
            );
            const obsoleteConnectionIds = existingConnections
                .filter((conn) => !connectionAccumulator.has(conn.pairKey))
                .map((conn) => conn._id);

            overwrittenConnections = existingConnections
                .filter((conn) => connectionAccumulator.has(conn.pairKey))
                .map((conn) => ({
                    _id: conn._id,
                    sourceType: (conn.sourceType as ConnectionSourceType) ?? "serato_crate",
                    trackA: {
                        fingerprint: conn.trackA.fingerprint,
                        title: conn.trackA.title,
                        artist: conn.trackA.artist,
                        genre: conn.trackA.genre ?? null,
                        bpm: conn.trackA.bpm ?? null,
                        camelotKey: conn.trackA.camelotKey ?? null,
                    },
                    trackB: {
                        fingerprint: conn.trackB.fingerprint,
                        title: conn.trackB.title,
                        artist: conn.trackB.artist,
                        genre: conn.trackB.genre ?? null,
                        bpm: conn.trackB.bpm ?? null,
                        camelotKey: conn.trackB.camelotKey ?? null,
                    },
                    sharedCrateIds: conn.sharedCrateIds,
                    sharedCrateCount: conn.sharedCrateCount,
                    weight: conn.weight,
                }));

            newlyInsertedPairKeys = Array.from(connectionAccumulator.keys()).filter(
                (pairKey) => !existingByPairKey.has(pairKey),
            );

            if (connectionAccumulator.size > 0) {
                const connectionEntries = Array.from(connectionAccumulator.values());
                const replaceOps = connectionEntries.map((entry) => ({
                    updateOne: {
                        filter: { userId: userObjectId, pairKey: entry.pairKey },
                        update: {
                            $set: {
                                sourceType: entry.sourceType,
                                trackA: entry.trackA,
                                trackB: entry.trackB,
                                sharedCrateIds: entry.crateObjectIds,
                                sharedCrateCount: entry.crateObjectIds.length,
                                weight: roundTwoDecimals(entry.weight),
                            },
                            $setOnInsert: {
                                userId: userObjectId,
                                pairKey: entry.pairKey,
                            },
                        },
                        upsert: true,
                    },
                }));

                connectionsWritten = true;
                await runBatchesWithConcurrency(
                    chunkArray(replaceOps, PAIR_KEY_UPDATE_BATCH_SIZE),
                    WRITE_BATCH_CONCURRENCY,
                    async (batch) => {
                        await TrackConnection.bulkWrite(batch, { ordered: false });
                    },
                );
            }

            // Finalize swap: remove obsolete crates, tracks, and connections from earlier imports.
            await Promise.all([
                CrateTrack.deleteMany({ userId: userObjectId, importId: { $ne: importDoc._id } }),
                Crate.deleteMany({ userId: userObjectId, importId: { $ne: importDoc._id } }),
                runBatchesWithConcurrency(
                    chunkArray(obsoleteConnectionIds, DELETE_ID_BATCH_SIZE),
                    WRITE_BATCH_CONCURRENCY,
                    async (idBatch) => {
                        await TrackConnection.deleteMany({
                            userId: userObjectId,
                            _id: { $in: idBatch },
                        });
                    },
                ),
            ]);
            swapped = true;
        } else {
            if (replacedCrateIds.length > 0) {
                await Promise.all([
                    CrateTrack.deleteMany({
                        userId: userObjectId,
                        crateId: { $in: replacedCrateIds },
                        importId: { $ne: importDoc._id },
                    }),
                    detachCratesFromConnections(userObjectId, replacedCrateIds),
                ]);
            }

            if (connectionAccumulator.size > 0) {
                const connectionEntries = Array.from(connectionAccumulator.values());

                const bulkOps = connectionEntries.map((entry) => ({
                    updateOne: {
                        filter: { userId: userObjectId, pairKey: entry.pairKey },
                        update: {
                            $set: {
                                sourceType: entry.sourceType,
                                trackA: entry.trackA,
                                trackB: entry.trackB,
                            },
                            $setOnInsert: {
                                userId: userObjectId,
                                pairKey: entry.pairKey,
                                sharedCrateCount: entry.crateObjectIds.length,
                            },
                            $addToSet: {
                                sharedCrateIds: { $each: entry.crateObjectIds },
                            },
                            $inc: {
                                weight: roundTwoDecimals(entry.weight),
                            },
                        },
                        upsert: true,
                    },
                }));

                await runBatchesWithConcurrency(
                    chunkArray(bulkOps, PAIR_KEY_UPDATE_BATCH_SIZE),
                    WRITE_BATCH_CONCURRENCY,
                    async (batch) => {
                        await TrackConnection.bulkWrite(batch, { ordered: false });
                    },
                );

                const affectedPairKeys = connectionEntries.map((entry) => entry.pairKey);
                await runBatchesWithConcurrency(
                    chunkArray(affectedPairKeys, PAIR_KEY_UPDATE_BATCH_SIZE),
                    WRITE_BATCH_CONCURRENCY,
                    async (batchKeys) => {
                        await TrackConnection.updateMany(
                            { userId: userObjectId, pairKey: { $in: batchKeys } },
                            [
                                {
                                    $set: {
                                        sharedCrateCount: { $size: "$sharedCrateIds" },
                                        weight: { $round: ["$weight", 2] },
                                    },
                                },
                            ],
                            { updatePipeline: true },
                        );
                    },
                );
            }
            swapped = true;
        }

        const batchStats = computeTrackGroupStats(allImportedTracks);

        importDoc.status = "completed";
        importDoc.crateCount = validated.crates.length;
        importDoc.trackCount = allImportedTracks.length;
        importDoc.uniqueTrackCount = batchStats.uniqueTrackCount;
        importDoc.connectionCount = connectionAccumulator.size;
        importDoc.summary = {
            topGenres: batchStats.topGenres,
            topArtists: batchStats.topArtists,
            avgBpm: batchStats.avgBpm,
            bpmRange: batchStats.bpmRange,
        } as typeof importDoc.summary;
        await importDoc.save();

        invalidateLibraryTrendsCache(userObjectId);

        const [trends, crates] = await Promise.all([
            computePersonalLibraryTrends(userObjectId),
            listUserCrates(userObjectId),
        ]);

        return {
            import: serializeImportRecord(importDoc.toObject()),
            crates,
            trends,
        };
    } catch (err) {
        if (!swapped) {
            const rollbackTasks: Promise<unknown>[] = [];

            if (tracksWritten) {
                rollbackTasks.push(
                    CrateTrack.deleteMany({
                        userId: userObjectId,
                        importId: importDoc._id,
                    }).catch(() => {}),
                );
            }

            if (cratesWritten) {
                if (newlyCreatedSlugs.length > 0) {
                    rollbackTasks.push(
                        Crate.deleteMany({
                            userId: userObjectId,
                            importId: importDoc._id,
                            slug: { $in: newlyCreatedSlugs },
                        }).catch(() => {}),
                    );
                }

                if (previousOverlappingCrates.length > 0) {
                    const restoreCrateOps = previousOverlappingCrates.map((crate) => ({
                        updateOne: {
                            filter: { _id: crate._id, userId: userObjectId },
                            update: {
                                $set: {
                                    importId: crate.importId,
                                    source: crate.source,
                                    name: crate.name,
                                    slug: crate.slug,
                                    parentPath: crate.parentPath,
                                    sourceFileName: crate.sourceFileName,
                                    trackCount: crate.trackCount,
                                    uniqueTrackCount: crate.uniqueTrackCount,
                                    avgBpm: crate.avgBpm,
                                    bpmRange: crate.bpmRange,
                                    topGenres: crate.topGenres,
                                    topKeys: crate.topKeys,
                                    topArtists: crate.topArtists,
                                    importedAt: crate.importedAt,
                                },
                            },
                        },
                    }));
                    rollbackTasks.push(
                        Crate.bulkWrite(restoreCrateOps, { ordered: false }).catch(() => {}),
                    );
                }
            }

            if (validated.replaceExisting && connectionsWritten) {
                if (newlyInsertedPairKeys.length > 0) {
                    rollbackTasks.push(
                        runBatchesWithConcurrency(
                            chunkArray(newlyInsertedPairKeys, DELETE_ID_BATCH_SIZE),
                            WRITE_BATCH_CONCURRENCY,
                            async (keyBatch) => {
                                await TrackConnection.deleteMany({
                                    userId: userObjectId,
                                    pairKey: { $in: keyBatch },
                                });
                            },
                        ).catch(() => {}),
                    );
                }

                if (overwrittenConnections.length > 0) {
                    const restoreConnOps = overwrittenConnections.map((conn) => ({
                        updateOne: {
                            filter: { _id: conn._id, userId: userObjectId },
                            update: {
                                $set: {
                                    sourceType: conn.sourceType,
                                    trackA: conn.trackA,
                                    trackB: conn.trackB,
                                    sharedCrateIds: conn.sharedCrateIds,
                                    sharedCrateCount: conn.sharedCrateCount,
                                    weight: conn.weight,
                                },
                            },
                        },
                    }));
                    rollbackTasks.push(
                        runBatchesWithConcurrency(
                            chunkArray(restoreConnOps, PAIR_KEY_UPDATE_BATCH_SIZE),
                            WRITE_BATCH_CONCURRENCY,
                            async (batch) => {
                                await TrackConnection.bulkWrite(batch, { ordered: false });
                            },
                        ).catch(() => {}),
                    );
                }
            }

            await Promise.all(rollbackTasks);
        }

        invalidateLibraryTrendsCache(userObjectId);
        importDoc.status = "failed";
        await importDoc.save().catch(() => {});
        throw err;
    }
}

interface AggregatedUniqueTrack {
    _id: string;
    title: string;
    artist: string;
    normalizedArtist: string;
    genres: Array<string | null>;
    normalizedGenres: Array<string | null>;
    bpms: Array<number | null>;
    camelotKeys: Array<string | null>;
    years: Array<number | null>;
    crateIds: Types.ObjectId[];
    occurrences: number;
}

function createEmptyBpmBuckets(): BpmBucketDTO[] {
    return [
        { bucket: "<90", min: 0, max: 89, count: 0 },
        { bucket: "90–104", min: 90, max: 104, count: 0 },
        { bucket: "105–114", min: 105, max: 114, count: 0 },
        { bucket: "115–124", min: 115, max: 124, count: 0 },
        { bucket: "125–134", min: 125, max: 134, count: 0 },
        { bucket: "135–149", min: 135, max: 149, count: 0 },
        { bucket: "150+", min: 150, max: null, count: 0 },
    ];
}

function getBpmBucketIndex(bpm: number): number {
    if (bpm < 90) return 0;
    if (bpm < 105) return 1;
    if (bpm < 115) return 2;
    if (bpm < 125) return 3;
    if (bpm < 135) return 4;
    if (bpm < 150) return 5;
    return 6;
}

export async function computePersonalLibraryTrends(
    userId: string | Types.ObjectId,
): Promise<LibraryTrendsDTO> {
    const userObjectId = toObjectId(userId, "user ID");
    const cacheKey = userObjectId.toString();

    return libraryTrendsCache.getOrLoad(cacheKey, () =>
        computePersonalLibraryTrendsUncached(userObjectId),
    );
}

async function computePersonalLibraryTrendsUncached(
    userObjectId: Types.ObjectId,
): Promise<LibraryTrendsDTO> {

    const [
        userCrates,
        uniqueTrackDocs,
        totalConnections,
        topConnectionDocs,
        recentImportDocs,
        importCount,
    ] = await Promise.all([
        Crate.find({ userId: userObjectId }).select("_id name source").lean(),
        CrateTrack.aggregate<AggregatedUniqueTrack>([
            { $match: { userId: userObjectId } },
            {
                $group: {
                    _id: "$fingerprint",
                    title: { $first: "$title" },
                    artist: { $first: "$artist" },
                    normalizedArtist: { $first: "$normalizedArtist" },
                    genres: { $addToSet: "$genre" },
                    normalizedGenres: { $addToSet: "$normalizedGenre" },
                    bpms: { $push: "$bpm" },
                    camelotKeys: { $addToSet: "$camelotKey" },
                    years: { $addToSet: "$year" },
                    crateIds: { $addToSet: "$crateId" },
                    occurrences: { $sum: 1 },
                },
            },
        ]),
        TrackConnection.countDocuments({ userId: userObjectId }),
        TrackConnection.find({ userId: userObjectId })
            .sort({ sharedCrateCount: -1, weight: -1 })
            .limit(12)
            .lean(),
        LibraryImport.find({ userId: userObjectId })
            .sort({ importedAt: -1 })
            .limit(5)
            .lean(),
        LibraryImport.countDocuments({ userId: userObjectId }),
    ]);

    const crateLookup = new Map<string, { name: string; source: CrateSource }>();
    for (const crate of userCrates) {
        crateLookup.set(crate._id.toString(), {
            name: crate.name,
            source: (crate.source as CrateSource) ?? "serato_crate",
        });
    }

    let totalTracks = 0;
    let bpmSum = 0;
    let bpmCount = 0;
    let minBpm = Number.POSITIVE_INFINITY;
    let maxBpm = Number.NEGATIVE_INFINITY;

    const bpmDistribution = createEmptyBpmBuckets();
    const genreMap = new Map<string, { count: number; labels: Map<string, number> }>();
    const artistMap = new Map<
        string,
        { trackCount: number; crateIds: Set<string>; labels: Map<string, number> }
    >();
    const keyMap = new Map<string, number>();
    const decadeMap = new Map<number, number>();

    const curatedBridgeCandidates: BridgeTrackDTO[] = [];
    const allBridgeCandidates: BridgeTrackDTO[] = [];

    for (const doc of uniqueTrackDocs) {
        totalTracks += doc.occurrences;

        const genre = doc.genres.find((value): value is string => Boolean(value)) ?? null;
        const normalizedGenre =
            doc.normalizedGenres.find((value): value is string => Boolean(value)) ??
            (genre ? normalizeTrackText(genre) || null : null);
        const bpm = doc.bpms.find((value): value is number => typeof value === "number") ?? null;
        const camelotKey =
            doc.camelotKeys.find((value): value is string => Boolean(value)) ?? null;
        const year = doc.years.find((value): value is number => typeof value === "number") ?? null;

        if (bpm != null) {
            bpmSum += bpm;
            bpmCount += 1;
            if (bpm < minBpm) minBpm = bpm;
            if (bpm > maxBpm) maxBpm = bpm;
            const bucket = bpmDistribution[getBpmBucketIndex(bpm)];
            if (bucket) bucket.count += 1;
        }

        if (normalizedGenre && genre) {
            const entry = genreMap.get(normalizedGenre) ?? {
                count: 0,
                labels: new Map<string, number>(),
            };
            entry.count += 1;
            entry.labels.set(genre, (entry.labels.get(genre) ?? 0) + 1);
            genreMap.set(normalizedGenre, entry);
        }

        const artistEntry = artistMap.get(doc.normalizedArtist) ?? {
            trackCount: 0,
            crateIds: new Set<string>(),
            labels: new Map<string, number>(),
        };
        artistEntry.trackCount += 1;
        artistEntry.labels.set(doc.artist, (artistEntry.labels.get(doc.artist) ?? 0) + 1);
        for (const crateId of doc.crateIds) {
            artistEntry.crateIds.add(crateId.toString());
        }
        artistMap.set(doc.normalizedArtist, artistEntry);

        if (camelotKey) {
            keyMap.set(camelotKey, (keyMap.get(camelotKey) ?? 0) + 1);
        }

        if (year != null) {
            const decadeStart = Math.floor(year / 10) * 10;
            decadeMap.set(decadeStart, (decadeMap.get(decadeStart) ?? 0) + 1);
        }

        if (doc.crateIds.length >= 2) {
            const curatedNames: string[] = [];
            const libraryNames: string[] = [];
            for (const crateId of doc.crateIds) {
                const info = crateLookup.get(crateId.toString());
                if (!info) continue;
                if (isFullLibraryCrateSource(info.source)) {
                    libraryNames.push(info.name);
                } else {
                    curatedNames.push(info.name);
                }
            }

            if (curatedNames.length >= 2) {
                curatedNames.sort((a, b) => a.localeCompare(b));
                curatedBridgeCandidates.push({
                    fingerprint: doc._id,
                    title: doc.title,
                    artist: doc.artist,
                    genre,
                    bpm,
                    camelotKey,
                    crateCount: curatedNames.length,
                    crateNames: curatedNames,
                });
            }

            const combinedNames = [
                ...curatedNames.sort((a, b) => a.localeCompare(b)),
                ...libraryNames.sort((a, b) => a.localeCompare(b)),
            ];
            if (combinedNames.length >= 2) {
                allBridgeCandidates.push({
                    fingerprint: doc._id,
                    title: doc.title,
                    artist: doc.artist,
                    genre,
                    bpm,
                    camelotKey,
                    crateCount: combinedNames.length,
                    crateNames: combinedNames,
                });
            }
        }
    }

    let totalTracksWithGenre = 0;
    for (const entry of genreMap.values()) {
        totalTracksWithGenre += entry.count;
    }

    const topGenres = Array.from(genreMap.entries())
        .map(([key, entry]) => ({
            genre: pickMostFrequentLabel(entry.labels, key),
            count: entry.count,
            percentage:
                totalTracksWithGenre > 0
                    ? roundOneDecimal((entry.count / totalTracksWithGenre) * 100)
                    : 0,
        }))
        .sort((a, b) => b.count - a.count || a.genre.localeCompare(b.genre))
        .slice(0, 10);

    const topArtists = Array.from(artistMap.entries())
        .map(([key, entry]) => ({
            artist: pickMostFrequentLabel(entry.labels, key),
            trackCount: entry.trackCount,
            crateCount: entry.crateIds.size,
        }))
        .sort(
            (a, b) =>
                b.trackCount - a.trackCount ||
                b.crateCount - a.crateCount ||
                a.artist.localeCompare(b.artist),
        )
        .slice(0, 12);

    const keyDistribution = Array.from(keyMap.entries())
        .map(([camelotKey, count]) => ({ camelotKey, count }))
        .sort((a, b) => b.count - a.count || a.camelotKey.localeCompare(b.camelotKey))
        .slice(0, 12);

    const decadeDistribution: DecadeBucketDTO[] = Array.from(decadeMap.entries())
        .sort((a, b) => a[0] - b[0])
        .map(([decadeStart, count]) => ({
            decade: `${decadeStart}s`,
            count,
        }));

    const bridgeSource =
        curatedBridgeCandidates.length > 0 ? curatedBridgeCandidates : allBridgeCandidates;
    const bridgeTracks = bridgeSource
        .sort((a, b) => b.crateCount - a.crateCount || a.title.localeCompare(b.title))
        .slice(0, 10);

    const topConnections: TrackConnectionDTO[] = topConnectionDocs.map((doc) => ({
        pairKey: doc.pairKey,
        trackA: {
            fingerprint: doc.trackA.fingerprint,
            title: doc.trackA.title,
            artist: doc.trackA.artist,
            genre: doc.trackA.genre ?? null,
            bpm: doc.trackA.bpm ?? null,
            camelotKey: doc.trackA.camelotKey ?? null,
        },
        trackB: {
            fingerprint: doc.trackB.fingerprint,
            title: doc.trackB.title,
            artist: doc.trackB.artist,
            genre: doc.trackB.genre ?? null,
            bpm: doc.trackB.bpm ?? null,
            camelotKey: doc.trackB.camelotKey ?? null,
        },
        sharedCrateCount: doc.sharedCrateCount,
        weight: doc.weight,
    }));

    const recentImports = recentImportDocs.map((doc) => serializeImportRecord(doc));
    const latestImport = recentImports[0];

    return {
        overview: {
            totalCrates: userCrates.length,
            totalTracks,
            uniqueTracks: uniqueTrackDocs.length,
            totalConnections,
            avgBpm: bpmCount > 0 ? roundOneDecimal(bpmSum / bpmCount) : null,
            bpmRange: bpmCount > 0 ? { min: minBpm, max: maxBpm } : null,
            lastImportedAt: latestImport ? latestImport.importedAt : null,
            importCount,
        },
        topGenres,
        topArtists,
        bpmDistribution,
        keyDistribution,
        decadeDistribution,
        bridgeTracks,
        topConnections,
        recentImports,
    };
}

const INLINE_FEAT_PATTERN = /\s*[\(\[]\s*(?:feat\.?|ft\.?|featuring)\s+[^\)\]]+[\)\]]/gi;
const TRAILING_TAG_PATTERN =
    /\s*[\(\[]\s*(?:feat\.?|ft\.?|featuring|with\s+[^\)\]]+|radio\s+edit|original\s+mix|extended\s+(?:mix|version)|club\s+(?:mix|edit)|clean(?:\s+edit)?|dirty(?:\s+edit)?|explicit|intro(?:\s+edit)?|outro(?:\s+edit)?|remaster(?:ed)?(?:\s+\d{4})?|\d{4}\s+remaster(?:ed)?|single\s+version|album\s+version|bonus\s+track|live(?:\s+[^\)\]]*)?|from\s+[^\)\]]+)\s*[\)\]]\s*$/i;
const TRAILING_DASH_SUFFIX_PATTERN =
    /\s+-\s+(?:remaster(?:ed)?(?:\s+\d{4})?|\d{4}\s+remaster(?:ed)?|radio\s+edit|original\s+mix|extended\s+(?:mix|version)|single\s+version|album\s+version|clean|dirty|explicit|live(?:\s+.*)?|feat\.?\s+.*|ft\.?\s+.*)$/i;

function stripBaseTrackTitle(title: string): string {
    let cleaned = title.replace(INLINE_FEAT_PATTERN, " ").trim();
    let previous = "";
    while (cleaned !== previous) {
        previous = cleaned;
        cleaned = cleaned.replace(TRAILING_TAG_PATTERN, "").trim();
        cleaned = cleaned.replace(TRAILING_DASH_SUFFIX_PATTERN, "").trim();
    }
    return cleaned.replace(/\s+/g, " ").trim() || title.trim();
}

function extractPrimaryArtist(artist: string): string {
    const trimmed = artist.trim();
    if (!trimmed) return "Unknown Artist";
    const strippedFeat = trimmed.replace(/\s+(?:feat\.?|ft\.?|featuring)\s+.+$/i, "").trim();
    const primary = strippedFeat.split(/\s*(?:,|&| x | and )\s*/i)[0]?.trim();
    return primary || strippedFeat || trimmed;
}

function buildQueryCandidateFingerprints(artist: string, title: string): {
    exact: string;
    candidates: string[];
    normalizedArtists: string[];
    baseTitleNormalized: string;
} {
    const exact = buildTrackFingerprint(artist, title);
    const baseTitle = stripBaseTrackTitle(title);
    const primaryArtist = extractPrimaryArtist(artist);

    const candidateSet = new Set<string>([
        exact,
        buildTrackFingerprint(artist, baseTitle),
        buildTrackFingerprint(primaryArtist, title),
        buildTrackFingerprint(primaryArtist, baseTitle),
    ]);

    const normalizedArtistSet = new Set<string>();
    const fullNormArtist = normalizeTrackText(artist);
    const primaryNormArtist = normalizeTrackText(primaryArtist);
    if (fullNormArtist) normalizedArtistSet.add(fullNormArtist);
    if (primaryNormArtist) normalizedArtistSet.add(primaryNormArtist);

    return {
        exact,
        candidates: Array.from(candidateSet),
        normalizedArtists: Array.from(normalizedArtistSet),
        baseTitleNormalized: normalizeTrackText(baseTitle),
    };
}

interface MatchedTrackRow {
    crateId: Types.ObjectId;
    fingerprint: string;
    title: string;
    artist: string;
    normalizedArtist: string;
    genre?: string | null;
    bpm?: number | null;
    musicalKey?: string | null;
    camelotKey?: string | null;
}

const CAMELOT_KEY_PATTERN = /^(\d{1,2})([AB])$/;

function parseCamelotParts(rawKey?: string | null): { number: number; letter: "A" | "B" } | null {
    const normalized = normalizeMusicalKeyToCamelot(rawKey);
    if (!normalized) return null;
    const match = normalized.match(CAMELOT_KEY_PATTERN);
    if (!match) return null;
    const number = Number(match[1]);
    const letter = match[2] as "A" | "B";
    if (!Number.isInteger(number) || number < 1 || number > 12) return null;
    return { number, letter };
}

export function evaluateCamelotCompatibility(
    anchorKey?: string | null,
    candidateKey?: string | null,
): CamelotCompatibility {
    const anchor = parseCamelotParts(anchorKey);
    const candidate = parseCamelotParts(candidateKey);
    if (!anchor || !candidate) return "unknown";

    if (anchor.number === candidate.number) {
        return anchor.letter === candidate.letter ? "exact" : "relative";
    }

    if (anchor.letter === candidate.letter) {
        const clockwiseDiff = (candidate.number - anchor.number + 12) % 12;
        if (clockwiseDiff === 1 || clockwiseDiff === 11) {
            return "adjacent";
        }
        if (clockwiseDiff === 2) {
            return "energy_boost";
        }
    }

    return "clash";
}

const CAMELOT_COMPATIBILITY_SCORES: Record<Exclude<CamelotCompatibility, "unknown">, number> = {
    exact: 100,
    adjacent: 90,
    relative: 85,
    energy_boost: 75,
    clash: 20,
};

const BPM_COMPATIBLE_MAX_PERCENT_DELTA = 6;
const MAX_BRIDGE_SUGGESTIONS = 2;
const BRIDGE_CONNECTION_QUERY_LIMIT = 120;

export function isCamelotMixable(compatibility: CamelotCompatibility): boolean {
    return (
        compatibility === "exact" ||
        compatibility === "adjacent" ||
        compatibility === "relative"
    );
}

export function computeEffectiveBpmMatch(
    anchorBpm: number | null | undefined,
    candidateBpm: number | null | undefined,
): EffectiveBpmMatch {
    if (
        anchorBpm == null ||
        candidateBpm == null ||
        !Number.isFinite(anchorBpm) ||
        !Number.isFinite(candidateBpm) ||
        anchorBpm <= 0 ||
        candidateBpm <= 0
    ) {
        return {
            bpmRelation: null,
            effectiveBpmDelta: null,
            bpmPercentDelta: null,
            isBpmCompatible: false,
        };
    }

    const alignments: Array<{ relation: BpmRelation; delta: number }> = [
        { relation: "direct", delta: candidateBpm - anchorBpm },
        { relation: "half_time", delta: candidateBpm * 2 - anchorBpm },
        { relation: "double_time", delta: candidateBpm / 2 - anchorBpm },
    ];

    let best = alignments[0]!;
    for (let i = 1; i < alignments.length; i++) {
        const option = alignments[i]!;
        if (Math.abs(option.delta) < Math.abs(best.delta)) {
            best = option;
        }
    }

    const effectiveBpmDelta = roundTwoDecimals(best.delta);
    const bpmPercentDelta = roundOneDecimal((Math.abs(effectiveBpmDelta) / anchorBpm) * 100);
    const isBpmCompatible = bpmPercentDelta <= BPM_COMPATIBLE_MAX_PERCENT_DELTA;

    return {
        bpmRelation: best.relation,
        effectiveBpmDelta,
        bpmPercentDelta,
        isBpmCompatible,
    };
}

export function computeMixFit(params: {
    anchorBpm: number | null;
    anchorCamelotKey: string | null;
    candidateBpm: number | null;
    candidateCamelotKey: string | null;
    sharedCrateCount: number;
    includeMixRadar?: boolean;
}): MixFitDTO {
    const bpmDelta =
        params.anchorBpm != null && params.candidateBpm != null
            ? roundTwoDecimals(params.candidateBpm - params.anchorBpm)
            : null;
    const bpmMatch = computeEffectiveBpmMatch(params.anchorBpm, params.candidateBpm);
    const camelotCompatibility = evaluateCamelotCompatibility(
        params.anchorCamelotKey,
        params.candidateCamelotKey,
    );
    const sharedCrateCount = Math.max(0, Math.floor(params.sharedCrateCount));

    const hasHarmonic = camelotCompatibility !== "unknown";
    const hasTempo = bpmDelta !== null && bpmMatch.effectiveBpmDelta !== null;
    const hasCrate = sharedCrateCount > 0;

    if (!hasHarmonic && !hasTempo && !hasCrate) {
        if (params.includeMixRadar) {
            return {
                bpmDelta: null,
                effectiveBpmDelta: null,
                bpmPercentDelta: null,
                bpmRelation: null,
                camelotCompatibility: "unknown",
                sharedCrateCount: 0,
                score: null,
                isMixableNow: false,
            };
        }
        return {
            bpmDelta: null,
            camelotCompatibility: "unknown",
            sharedCrateCount: 0,
            score: null,
        };
    }

    const harmonicCompatible = isCamelotMixable(camelotCompatibility);
    let isMixableNow = false;
    if (hasTempo && hasHarmonic) {
        isMixableNow = bpmMatch.isBpmCompatible && harmonicCompatible;
    } else if (hasTempo) {
        isMixableNow = bpmMatch.isBpmCompatible;
    } else if (hasHarmonic) {
        isMixableNow = harmonicCompatible;
    }

    const harmonicScore = hasHarmonic ? CAMELOT_COMPATIBILITY_SCORES[camelotCompatibility] : 0;
    const tempoScore = hasTempo
        ? Math.max(0, Math.min(100, 100 - Math.abs(bpmMatch.effectiveBpmDelta!) * 4))
        : 0;
    const crateScore = hasCrate ? Math.min(100, 60 + sharedCrateCount * 20) : 0;

    let weightedSum = 0;
    let totalWeight = 0;

    if (hasHarmonic) {
        weightedSum += harmonicScore * 45;
        totalWeight += 45;
    }
    if (hasTempo) {
        weightedSum += tempoScore * 40;
        totalWeight += 40;
    }
    if (hasHarmonic || hasTempo) {
        // Crate affinity always participates in the composite when musical metadata exists,
        // rewarding co-crated tracks without collapsing scores when crates aren't shared.
        weightedSum += crateScore * 15;
        totalWeight += 15;
    } else {
        weightedSum = crateScore;
        totalWeight = 1;
    }

    const score = Math.max(0, Math.min(100, Math.round(weightedSum / totalWeight)));

    return {
        bpmDelta,
        effectiveBpmDelta: bpmMatch.effectiveBpmDelta,
        bpmPercentDelta: bpmMatch.bpmPercentDelta,
        bpmRelation: bpmMatch.bpmRelation,
        camelotCompatibility,
        sharedCrateCount,
        score,
        isMixableNow,
    };
}

interface TrackConnectionBridgeRow {
    trackA: ConnectionTrackRefDTO;
    trackB: ConnectionTrackRefDTO;
    sharedCrateCount: number;
    weight: number;
}

interface BridgeNeighborEdge {
    track: ConnectionTrackRefDTO;
    sharedCrateCount: number;
    weight: number;
}

function formatTrackSpec(bpm: number | null | undefined, camelotKey: string | null | undefined): string {
    const parts: string[] = [];
    if (typeof bpm === "number" && Number.isFinite(bpm)) {
        parts.push(`${Math.round(bpm)} BPM`);
    }
    if (camelotKey) {
        parts.push(camelotKey);
    }
    return parts.join(" · ");
}

function upsertNeighborEdge(
    map: Map<string, BridgeNeighborEdge>,
    track: ConnectionTrackRefDTO,
    sharedCrateCount: number,
    weight: number,
): void {
    const existing = map.get(track.fingerprint);
    if (
        !existing ||
        sharedCrateCount > existing.sharedCrateCount ||
        (sharedCrateCount === existing.sharedCrateCount && weight > existing.weight)
    ) {
        map.set(track.fingerprint, { track, sharedCrateCount, weight });
    }
}

function selectBridgeSuggestionsForCandidate(params: {
    anchorFingerprints: Set<string>;
    candidateFingerprints: Set<string>;
    anchorBpm: number | null;
    anchorCamelotKey: string | null;
    candidateBpm: number | null;
    candidateCamelotKey: string | null;
    neighborsByFp: Map<string, Map<string, BridgeNeighborEdge>>;
}): MixBridgeSuggestionDTO[] {
    const excluded = new Set<string>([...params.anchorFingerprints, ...params.candidateFingerprints]);

    const anchorNeighbors = new Map<string, BridgeNeighborEdge>();
    for (const anchorFp of params.anchorFingerprints) {
        const edges = params.neighborsByFp.get(anchorFp);
        if (!edges) continue;
        for (const edge of edges.values()) {
            if (excluded.has(edge.track.fingerprint)) continue;
            upsertNeighborEdge(anchorNeighbors, edge.track, edge.sharedCrateCount, edge.weight);
        }
    }

    const candidateNeighbors = new Map<string, BridgeNeighborEdge>();
    for (const candFp of params.candidateFingerprints) {
        const edges = params.neighborsByFp.get(candFp);
        if (!edges) continue;
        for (const edge of edges.values()) {
            if (excluded.has(edge.track.fingerprint)) continue;
            upsertNeighborEdge(candidateNeighbors, edge.track, edge.sharedCrateCount, edge.weight);
        }
    }

    // Priority 1: Direct 2-hop graph bridges connected to BOTH anchor and candidate.
    const twoHopRanked: Array<{
        fingerprint: string;
        rankScore: number;
        sharedCrateCount: number;
        weight: number;
        suggestion: MixBridgeSuggestionDTO;
    }> = [];

    for (const [fp, fromAnchor] of anchorNeighbors.entries()) {
        const fromCandidate = candidateNeighbors.get(fp);
        if (!fromCandidate) continue;
        const track = fromAnchor.track;
        const bpm = typeof track.bpm === "number" ? track.bpm : null;
        const camelotKey = track.camelotKey ?? null;
        const spec = formatTrackSpec(bpm, camelotKey);
        const sharedCrateCount = Math.max(
            fromAnchor.sharedCrateCount,
            fromCandidate.sharedCrateCount,
        );
        const combinedCrates = fromAnchor.sharedCrateCount + fromCandidate.sharedCrateCount;
        const combinedWeight = fromAnchor.weight + fromCandidate.weight;

        let rankScore = combinedCrates * 20 + combinedWeight;
        if (
            params.anchorBpm != null &&
            params.candidateBpm != null &&
            bpm != null &&
            bpm > Math.min(params.anchorBpm, params.candidateBpm) &&
            bpm < Math.max(params.anchorBpm, params.candidateBpm)
        ) {
            rankScore += 15;
        }
        if (
            isCamelotMixable(evaluateCamelotCompatibility(params.anchorCamelotKey, camelotKey)) ||
            isCamelotMixable(evaluateCamelotCompatibility(params.candidateCamelotKey, camelotKey))
        ) {
            rankScore += 10;
        }

        twoHopRanked.push({
            fingerprint: fp,
            rankScore,
            sharedCrateCount,
            weight: combinedWeight,
            suggestion: {
                title: track.title,
                artist: track.artist,
                bpm,
                camelotKey,
                sharedCrateCount,
                reason: spec ? `Links both crates • ${spec}` : "Links both crates",
            },
        });
    }

    twoHopRanked.sort(
        (a, b) =>
            b.rankScore - a.rankScore ||
            b.sharedCrateCount - a.sharedCrateCount ||
            b.weight - a.weight ||
            a.suggestion.title.localeCompare(b.suggestion.title),
    );

    const picked: MixBridgeSuggestionDTO[] = [];
    const pickedFingerprints = new Set<string>();
    for (const item of twoHopRanked) {
        if (picked.length >= MAX_BRIDGE_SUGGESTIONS) break;
        picked.push(item.suggestion);
        pickedFingerprints.add(item.fingerprint);
    }

    if (picked.length >= MAX_BRIDGE_SUGGESTIONS) {
        return picked;
    }

    // Priority 2: Tempo / harmonic midpoint bridges connected to anchor OR candidate.
    const oneHopPool = new Map<string, BridgeNeighborEdge>();
    for (const [fp, edge] of anchorNeighbors.entries()) {
        if (!pickedFingerprints.has(fp)) {
            upsertNeighborEdge(oneHopPool, edge.track, edge.sharedCrateCount, edge.weight);
        }
    }
    for (const [fp, edge] of candidateNeighbors.entries()) {
        if (!pickedFingerprints.has(fp)) {
            upsertNeighborEdge(oneHopPool, edge.track, edge.sharedCrateCount, edge.weight);
        }
    }

    const midpointRanked: Array<{
        fingerprint: string;
        rankScore: number;
        sharedCrateCount: number;
        weight: number;
        suggestion: MixBridgeSuggestionDTO;
    }> = [];

    for (const [fp, edge] of oneHopPool.entries()) {
        const track = edge.track;
        const bpm = typeof track.bpm === "number" ? track.bpm : null;
        const camelotKey = track.camelotKey ?? null;

        const hasBothBpms = params.anchorBpm != null && params.candidateBpm != null;
        const loBpm = hasBothBpms ? Math.min(params.anchorBpm!, params.candidateBpm!) : null;
        const hiBpm = hasBothBpms ? Math.max(params.anchorBpm!, params.candidateBpm!) : null;

        const isTempoBetween =
            bpm != null && loBpm != null && hiBpm != null && bpm > loBpm && bpm < hiBpm;
        const bpmMatchAnchor = computeEffectiveBpmMatch(params.anchorBpm, bpm).isBpmCompatible;
        const bpmMatchCandidate = computeEffectiveBpmMatch(
            params.candidateBpm,
            bpm,
        ).isBpmCompatible;
        const harmonicAnchor = isCamelotMixable(
            evaluateCamelotCompatibility(params.anchorCamelotKey, camelotKey),
        );
        const harmonicCandidate = isCamelotMixable(
            evaluateCamelotCompatibility(params.candidateCamelotKey, camelotKey),
        );

        if (
            !isTempoBetween &&
            !bpmMatchAnchor &&
            !bpmMatchCandidate &&
            !harmonicAnchor &&
            !harmonicCandidate
        ) {
            continue;
        }

        let rankScore = edge.sharedCrateCount * 5 + Math.min(10, edge.weight);
        if (isTempoBetween && loBpm != null && hiBpm != null && bpm != null) {
            const midpoint = (loBpm + hiBpm) / 2;
            const span = Math.max(1, (hiBpm - loBpm) / 2);
            const closeness = Math.max(0, 1 - Math.abs(bpm - midpoint) / span);
            rankScore += 40 + closeness * 15;
        }
        if (bpmMatchAnchor && bpmMatchCandidate) rankScore += 45;
        else if (bpmMatchAnchor || bpmMatchCandidate) rankScore += 15;

        if (harmonicAnchor && harmonicCandidate) rankScore += 45;
        else if (harmonicAnchor || harmonicCandidate) rankScore += 20;

        if ((bpmMatchAnchor && harmonicCandidate) || (bpmMatchCandidate && harmonicAnchor)) {
            rankScore += 25;
        }

        const spec = formatTrackSpec(bpm, camelotKey);
        let reason: string;
        if (isTempoBetween && params.anchorBpm != null && params.candidateBpm != null) {
            reason = `Steps tempo from ${Math.round(params.anchorBpm)} → ${Math.round(params.candidateBpm)} BPM`;
        } else if (harmonicAnchor && harmonicCandidate && camelotKey) {
            reason = `Harmonic bridge (${camelotKey})`;
        } else if ((harmonicAnchor || harmonicCandidate) && (bpmMatchAnchor || bpmMatchCandidate)) {
            reason = spec ? `Matches tempo & key · ${spec}` : "Matches tempo & key";
        } else if (harmonicAnchor || harmonicCandidate) {
            reason = camelotKey ? `Harmonic link (${camelotKey})` : "Harmonic crate bridge";
        } else {
            reason = spec ? `Tempo bridge · ${spec}` : "Tempo crate bridge";
        }

        midpointRanked.push({
            fingerprint: fp,
            rankScore,
            sharedCrateCount: edge.sharedCrateCount,
            weight: edge.weight,
            suggestion: {
                title: track.title,
                artist: track.artist,
                bpm,
                camelotKey,
                sharedCrateCount: edge.sharedCrateCount,
                reason,
            },
        });
    }

    midpointRanked.sort(
        (a, b) =>
            b.rankScore - a.rankScore ||
            b.sharedCrateCount - a.sharedCrateCount ||
            b.weight - a.weight ||
            a.suggestion.title.localeCompare(b.suggestion.title),
    );

    for (const item of midpointRanked) {
        if (picked.length >= MAX_BRIDGE_SUGGESTIONS) break;
        picked.push(item.suggestion);
    }

    return picked;
}

interface ParsedAnchorTrack {
    title: string | null;
    artist: string;
    suppliedBpm: number | null;
    suppliedCamelotKey: string | null;
    fingerprints: ReturnType<typeof buildQueryCandidateFingerprints> | null;
    includeMixRadar: boolean;
}

function parseAnchorTrackInput(rawAnchorTrack: unknown): ParsedAnchorTrack | null {
    if (rawAnchorTrack === undefined || rawAnchorTrack === null) {
        return null;
    }
    if (typeof rawAnchorTrack !== "object" || Array.isArray(rawAnchorTrack)) {
        throw new LibraryValidationError("anchorTrack must be an object.");
    }

    const obj = rawAnchorTrack as Record<string, unknown>;
    const title = typeof obj.title === "string" ? obj.title.trim() || null : null;
    const artist =
        typeof obj.artist === "string" && obj.artist.trim() ? obj.artist.trim() : "Unknown Artist";
    const suppliedBpm = parseBpm(obj.bpm as string | number | null | undefined);
    const suppliedCamelotKey =
        normalizeMusicalKeyToCamelot(
            typeof obj.camelotKey === "string" ? obj.camelotKey : null,
        ) ??
        normalizeMusicalKeyToCamelot(typeof obj.key === "string" ? obj.key : null);
    const includeMixRadar = obj.includeMixRadar === true;

    return {
        title,
        artist,
        suppliedBpm,
        suppliedCamelotKey,
        fingerprints: title ? buildQueryCandidateFingerprints(artist, title) : null,
        includeMixRadar,
    };
}

export async function matchTracksAgainstLibrary(
    userId: string | Types.ObjectId,
    rawTracks: unknown,
    rawAnchorTrack?: unknown,
): Promise<LibraryMatchResultDTO> {
    const userObjectId = toObjectId(userId, "user ID");

    if (!Array.isArray(rawTracks)) {
        throw new LibraryValidationError("tracks must be an array.");
    }

    if (rawTracks.length > MAX_MATCH_TRACKS) {
        throw new LibraryValidationError(
            `At most ${MAX_MATCH_TRACKS} tracks can be matched per request.`,
        );
    }

    const parsedAnchor = parseAnchorTrackInput(rawAnchorTrack);

    const queries: LibraryMatchTrackQuery[] = [];
    for (let index = 0; index < rawTracks.length; index++) {
        const item = rawTracks[index];
        if (!item || typeof item !== "object") {
            throw new LibraryValidationError(`Track query at index ${index} must be an object.`);
        }
        const obj = item as Record<string, unknown>;
        const id = typeof obj.id === "string" ? obj.id.trim() : "";
        const title = typeof obj.title === "string" ? obj.title.trim() : "";
        const artist = typeof obj.artist === "string" ? obj.artist.trim() : "";
        if (!id || !title) {
            throw new LibraryValidationError(
                `Track query at index ${index} must include non-empty id and title.`,
            );
        }
        queries.push({ id, title, artist: artist || "Unknown Artist" });
    }

    const hasAnyTrack = await CrateTrack.exists({ userId: userObjectId });
    if (!hasAnyTrack) {
        return { hasLibrary: false, matches: {} };
    }

    if (queries.length === 0) {
        return { hasLibrary: true, matches: {} };
    }

    const parsedQueries = queries.map((query) => ({
        query,
        ...buildQueryCandidateFingerprints(query.artist, query.title),
    }));

    const allCandidateFingerprints = new Set<string>();
    for (const item of parsedQueries) {
        for (const fp of item.candidates) {
            allCandidateFingerprints.add(fp);
        }
    }
    if (parsedAnchor?.fingerprints) {
        for (const fp of parsedAnchor.fingerprints.candidates) {
            allCandidateFingerprints.add(fp);
        }
    }

    const matchedByFingerprintDocs = await CrateTrack.find({
        userId: userObjectId,
        fingerprint: { $in: Array.from(allCandidateFingerprints) },
    })
        .select("crateId fingerprint title artist normalizedArtist genre bpm musicalKey camelotKey")
        .lean<MatchedTrackRow[]>();

    const docsByFingerprint = new Map<string, MatchedTrackRow[]>();
    for (const doc of matchedByFingerprintDocs) {
        const list = docsByFingerprint.get(doc.fingerprint) ?? [];
        list.push(doc);
        docsByFingerprint.set(doc.fingerprint, list);
    }

    // Check which queries still have no match; run a targeted artist fallback so Serato tracks
    // with edit suffixes like "(Clean)" or "(Extended Mix)" still match clean Spotify titles.
    const unmatchedArtistSet = new Set<string>();
    const queryMatches = new Map<string, MatchedTrackRow[]>();

    for (const item of parsedQueries) {
        const found: MatchedTrackRow[] = [];
        for (const candidate of item.candidates) {
            const rows = docsByFingerprint.get(candidate);
            if (rows) found.push(...rows);
        }
        if (found.length > 0) {
            queryMatches.set(item.query.id, found);
        } else {
            for (const normArtist of item.normalizedArtists) {
                unmatchedArtistSet.add(normArtist);
            }
        }
    }

    let anchorMatchedRows: MatchedTrackRow[] = [];
    if (parsedAnchor?.fingerprints) {
        for (const candidate of parsedAnchor.fingerprints.candidates) {
            const rows = docsByFingerprint.get(candidate);
            if (rows) anchorMatchedRows.push(...rows);
        }
        if (anchorMatchedRows.length === 0) {
            for (const normArtist of parsedAnchor.fingerprints.normalizedArtists) {
                unmatchedArtistSet.add(normArtist);
            }
        }
    }

    if (unmatchedArtistSet.size > 0) {
        const artistDocs = await CrateTrack.find({
            userId: userObjectId,
            normalizedArtist: { $in: Array.from(unmatchedArtistSet) },
        })
            .select("crateId fingerprint title artist normalizedArtist genre bpm musicalKey camelotKey")
            .lean<MatchedTrackRow[]>();

        const docsByArtistAndBaseTitle = new Map<string, MatchedTrackRow[]>();
        for (const doc of artistDocs) {
            const baseTitleNorm = normalizeTrackText(stripBaseTrackTitle(doc.title));
            const key = `${doc.normalizedArtist}::${baseTitleNorm}`;
            const list = docsByArtistAndBaseTitle.get(key) ?? [];
            list.push(doc);
            docsByArtistAndBaseTitle.set(key, list);
        }

        for (const item of parsedQueries) {
            if (queryMatches.has(item.query.id)) continue;
            const found: MatchedTrackRow[] = [];
            for (const normArtist of item.normalizedArtists) {
                const key = `${normArtist}::${item.baseTitleNormalized}`;
                const rows = docsByArtistAndBaseTitle.get(key);
                if (rows) found.push(...rows);
            }
            if (found.length > 0) {
                queryMatches.set(item.query.id, found);
            }
        }

        if (parsedAnchor?.fingerprints && anchorMatchedRows.length === 0) {
            const found: MatchedTrackRow[] = [];
            for (const normArtist of parsedAnchor.fingerprints.normalizedArtists) {
                const key = `${normArtist}::${parsedAnchor.fingerprints.baseTitleNormalized}`;
                const rows = docsByArtistAndBaseTitle.get(key);
                if (rows) found.push(...rows);
            }
            if (found.length > 0) {
                anchorMatchedRows = found;
            }
        }
    }

    // Resolve crate names (preferring curated crates first).
    const matchedCrateIdSet = new Set<string>();
    for (const rows of queryMatches.values()) {
        for (const row of rows) {
            matchedCrateIdSet.add(row.crateId.toString());
        }
    }
    for (const row of anchorMatchedRows) {
        matchedCrateIdSet.add(row.crateId.toString());
    }

    const crateLookup = new Map<string, { name: string; source: CrateSource }>();
    if (matchedCrateIdSet.size > 0) {
        const crateDocs = await Crate.find({
            userId: userObjectId,
            _id: { $in: Array.from(matchedCrateIdSet).map((id) => new Types.ObjectId(id)) },
        })
            .select("_id name source")
            .lean();
        for (const crate of crateDocs) {
            crateLookup.set(crate._id.toString(), {
                name: crate.name,
                source: (crate.source as CrateSource) ?? "serato_crate",
            });
        }
    }

    let resolvedAnchorBpm: number | null = null;
    let resolvedAnchorCamelotKey: string | null = null;
    const anchorCuratedCrateIds = new Set<string>();
    const anchorFingerprints = new Set<string>();

    if (parsedAnchor) {
        let libraryAnchorBpm: number | null = null;
        let libraryAnchorCamelotKey: string | null = null;
        for (const row of anchorMatchedRows) {
            anchorFingerprints.add(row.fingerprint);
            if (libraryAnchorBpm == null && typeof row.bpm === "number") {
                libraryAnchorBpm = row.bpm;
            }
            if (libraryAnchorCamelotKey == null && row.camelotKey) {
                libraryAnchorCamelotKey = row.camelotKey;
            }
            const crateIdStr = row.crateId.toString();
            const crateInfo = crateLookup.get(crateIdStr);
            if (crateInfo && !isFullLibraryCrateSource(crateInfo.source)) {
                anchorCuratedCrateIds.add(crateIdStr);
            }
        }
        resolvedAnchorBpm = libraryAnchorBpm ?? parsedAnchor.suppliedBpm;
        resolvedAnchorCamelotKey = libraryAnchorCamelotKey ?? parsedAnchor.suppliedCamelotKey;
    }

    const includeMixRadar = parsedAnchor?.includeMixRadar === true;
    const matches: Record<string, LibraryMatchEntryDTO> = {};
    const farCandidatesForBridges: Array<{
        queryId: string;
        candidateFingerprints: Set<string>;
        candidateBpm: number | null;
        candidateCamelotKey: string | null;
    }> = [];

    for (const query of queries) {
        const rows = queryMatches.get(query.id);
        if (!rows || rows.length === 0) {
            matches[query.id] = {
                inCrate: false,
                bpm: null,
                camelotKey: null,
                musicalKey: null,
                genre: null,
                crateNames: [],
                ...(parsedAnchor
                    ? {
                          mixFit: includeMixRadar
                              ? {
                                    bpmDelta: null,
                                    effectiveBpmDelta: null,
                                    bpmPercentDelta: null,
                                    bpmRelation: null,
                                    camelotCompatibility: "unknown" as const,
                                    sharedCrateCount: 0,
                                    score: null,
                                    isMixableNow: false,
                                }
                              : {
                                    bpmDelta: null,
                                    camelotCompatibility: "unknown" as const,
                                    sharedCrateCount: 0,
                                    score: null,
                                },
                      }
                    : {}),
            };
            continue;
        }

        let bpm: number | null = null;
        let camelotKey: string | null = null;
        let musicalKey: string | null = null;
        let genre: string | null = null;
        const curatedCrateNames = new Set<string>();
        const libraryCrateNames = new Set<string>();
        const candidateCuratedCrateIds = new Set<string>();
        const candidateFingerprints = new Set<string>();

        for (const row of rows) {
            candidateFingerprints.add(row.fingerprint);
            if (bpm == null && typeof row.bpm === "number") bpm = row.bpm;
            if (camelotKey == null && row.camelotKey) camelotKey = row.camelotKey;
            if (musicalKey == null && row.musicalKey) musicalKey = row.musicalKey;
            if (genre == null && row.genre) genre = row.genre;

            const crateIdStr = row.crateId.toString();
            const crateInfo = crateLookup.get(crateIdStr);
            if (crateInfo) {
                if (isFullLibraryCrateSource(crateInfo.source)) {
                    libraryCrateNames.add(crateInfo.name);
                } else {
                    curatedCrateNames.add(crateInfo.name);
                    candidateCuratedCrateIds.add(crateIdStr);
                }
            }
        }

        const crateNames = [
            ...Array.from(curatedCrateNames).sort((a, b) => a.localeCompare(b)),
            ...Array.from(libraryCrateNames).sort((a, b) => a.localeCompare(b)),
        ];

        const resolvedCandidateCamelotKey = camelotKey ?? normalizeMusicalKeyToCamelot(musicalKey);

        let mixFit: MixFitDTO | undefined;
        if (parsedAnchor) {
            let sharedCrateCount = 0;
            for (const crateIdStr of candidateCuratedCrateIds) {
                if (anchorCuratedCrateIds.has(crateIdStr)) {
                    sharedCrateCount += 1;
                }
            }
            const computedFit = computeMixFit({
                anchorBpm: resolvedAnchorBpm,
                anchorCamelotKey: resolvedAnchorCamelotKey,
                candidateBpm: bpm,
                candidateCamelotKey: resolvedCandidateCamelotKey,
                sharedCrateCount,
                includeMixRadar,
            });
            if (includeMixRadar) {
                mixFit = computedFit;
                if (!computedFit.isMixableNow) {
                    farCandidatesForBridges.push({
                        queryId: query.id,
                        candidateFingerprints,
                        candidateBpm: bpm,
                        candidateCamelotKey: resolvedCandidateCamelotKey,
                    });
                }
            } else {
                mixFit = {
                    bpmDelta: computedFit.bpmDelta,
                    camelotCompatibility: computedFit.camelotCompatibility,
                    sharedCrateCount: computedFit.sharedCrateCount,
                    score: computedFit.score,
                };
            }
        }

        matches[query.id] = {
            inCrate: true,
            bpm,
            camelotKey,
            musicalKey,
            genre,
            crateNames,
            ...(mixFit ? { mixFit } : {}),
        };
    }

    const anchorResolved =
        parsedAnchor != null &&
        (anchorFingerprints.size > 0 ||
            resolvedAnchorBpm != null ||
            resolvedAnchorCamelotKey != null);

    if (includeMixRadar && anchorResolved && farCandidatesForBridges.length > 0) {
        const relevantFingerprints = new Set<string>(anchorFingerprints);
        for (const item of farCandidatesForBridges) {
            for (const fp of item.candidateFingerprints) {
                relevantFingerprints.add(fp);
            }
        }

        if (relevantFingerprints.size > 0) {
            const fpList = Array.from(relevantFingerprints);
            const connectionRows = await TrackConnection.find({
                userId: userObjectId,
                $or: [
                    { "trackA.fingerprint": { $in: fpList } },
                    { "trackB.fingerprint": { $in: fpList } },
                ],
            })
                .select("trackA trackB sharedCrateCount weight")
                .sort({ sharedCrateCount: -1, weight: -1 })
                .limit(BRIDGE_CONNECTION_QUERY_LIMIT)
                .lean<TrackConnectionBridgeRow[]>();

            if (connectionRows.length > 0) {
                const neighborsByFp = new Map<string, Map<string, BridgeNeighborEdge>>();
                for (const conn of connectionRows) {
                    const fpA = conn.trackA.fingerprint;
                    const fpB = conn.trackB.fingerprint;
                    let edgesA = neighborsByFp.get(fpA);
                    if (!edgesA) {
                        edgesA = new Map();
                        neighborsByFp.set(fpA, edgesA);
                    }
                    upsertNeighborEdge(edgesA, conn.trackB, conn.sharedCrateCount, conn.weight);

                    let edgesB = neighborsByFp.get(fpB);
                    if (!edgesB) {
                        edgesB = new Map();
                        neighborsByFp.set(fpB, edgesB);
                    }
                    upsertNeighborEdge(edgesB, conn.trackA, conn.sharedCrateCount, conn.weight);
                }

                for (const farCandidate of farCandidatesForBridges) {
                    const suggestions = selectBridgeSuggestionsForCandidate({
                        anchorFingerprints,
                        candidateFingerprints: farCandidate.candidateFingerprints,
                        anchorBpm: resolvedAnchorBpm,
                        anchorCamelotKey: resolvedAnchorCamelotKey,
                        candidateBpm: farCandidate.candidateBpm,
                        candidateCamelotKey: farCandidate.candidateCamelotKey,
                        neighborsByFp,
                    });
                    if (suggestions.length > 0) {
                        const matchEntry = matches[farCandidate.queryId];
                        if (matchEntry?.mixFit) {
                            matchEntry.mixFit.bridgeSuggestions = suggestions;
                        }
                    }
                }
            }
        }
    }

    return { hasLibrary: true, matches };
}

export async function searchUserLibraryTracks(
    userId: string | Types.ObjectId,
    options: LibraryTrackSearchOptions = {},
): Promise<LibraryTrackSearchResultDTO> {
    const userObjectId = toObjectId(userId, "user ID");

    const rawLimit = options.limit ?? 50;
    const limit =
        Number.isFinite(rawLimit) && rawLimit >= 1 ? Math.min(100, Math.floor(rawLimit)) : 50;

    const filter: Record<string, unknown> = { userId: userObjectId };
    const andClauses: Array<Record<string, unknown>> = [];

    const trimmedQuery = typeof options.q === "string" ? options.q.trim() : "";
    if (trimmedQuery) {
        const regex = new RegExp(escapeRegExp(trimmedQuery), "i");
        andClauses.push({
            $or: [{ title: regex }, { artist: regex }, { album: regex }, { genre: regex }],
        });
    }

    const hasBpmMin = options.bpmMin !== undefined;
    const hasBpmMax = options.bpmMax !== undefined;
    if (hasBpmMin && !Number.isFinite(options.bpmMin)) {
        throw new LibraryValidationError("bpmMin must be a finite number.");
    }
    if (hasBpmMax && !Number.isFinite(options.bpmMax)) {
        throw new LibraryValidationError("bpmMax must be a finite number.");
    }
    if (hasBpmMin && hasBpmMax && options.bpmMin! > options.bpmMax!) {
        throw new LibraryValidationError("bpmMin cannot be greater than bpmMax.");
    }
    if (hasBpmMin || hasBpmMax) {
        const bpmFilter: Record<string, number> = {};
        if (hasBpmMin) bpmFilter.$gte = options.bpmMin!;
        if (hasBpmMax) bpmFilter.$lte = options.bpmMax!;
        filter.bpm = bpmFilter;
    }

    const trimmedKey = typeof options.key === "string" ? options.key.trim() : "";
    if (trimmedKey) {
        const normalizedCamelot = normalizeMusicalKeyToCamelot(trimmedKey);
        const exactKeyRegex = new RegExp(`^${escapeRegExp(trimmedKey)}$`, "i");
        if (normalizedCamelot) {
            andClauses.push({
                $or: [{ camelotKey: normalizedCamelot }, { musicalKey: exactKeyRegex }],
            });
        } else {
            andClauses.push({
                $or: [{ camelotKey: exactKeyRegex }, { musicalKey: exactKeyRegex }],
            });
        }
    }

    const trimmedGenre = typeof options.genre === "string" ? options.genre.trim() : "";
    if (trimmedGenre) {
        filter.genre = new RegExp(escapeRegExp(trimmedGenre), "i");
    }

    const trimmedCursor = typeof options.cursor === "string" ? options.cursor.trim() : "";
    if (trimmedCursor) {
        if (!Types.ObjectId.isValid(trimmedCursor)) {
            throw new LibraryValidationError("Invalid cursor.");
        }
        filter._id = { $gt: new Types.ObjectId(trimmedCursor) };
    }

    if (andClauses.length > 0) {
        filter.$and = andClauses;
    }

    const rows = await CrateTrack.find(filter)
        .sort({ _id: 1 })
        .limit(limit + 1)
        .lean();

    const hasMore = rows.length > limit;
    const pageRows = hasMore ? rows.slice(0, limit) : rows;
    const lastRow = pageRows[pageRows.length - 1];
    const nextCursor = hasMore && lastRow ? lastRow._id.toString() : null;

    const crateIdSet = new Set<string>();
    for (const row of pageRows) {
        crateIdSet.add(row.crateId.toString());
    }

    const crateLookup = new Map<string, { name: string; source: CrateSource }>();
    if (crateIdSet.size > 0) {
        const crates = await Crate.find({
            userId: userObjectId,
            _id: { $in: Array.from(crateIdSet).map((id) => new Types.ObjectId(id)) },
        })
            .select("_id name source")
            .lean();
        for (const crate of crates) {
            crateLookup.set(crate._id.toString(), {
                name: crate.name,
                source: (crate.source as CrateSource) ?? "serato_crate",
            });
        }
    }

    const tracks: LibraryTrackSearchItemDTO[] = pageRows.map((row) => {
        const crateIdStr = row.crateId.toString();
        const crateInfo = crateLookup.get(crateIdStr);
        return {
            ...serializeCrateTrack(row),
            crateId: crateIdStr,
            crateName: crateInfo?.name ?? null,
            crateSource: crateInfo?.source ?? null,
        };
    });

    return {
        tracks,
        pagination: {
            limit,
            hasMore,
            nextCursor,
        },
    };
}

export async function listUserCrates(
    userId: string | Types.ObjectId,
    q?: string,
): Promise<LibraryCrateSummaryDTO[]> {
    const userObjectId = toObjectId(userId, "user ID");
    const filter: Record<string, unknown> = { userId: userObjectId };

    const trimmedQuery = typeof q === "string" ? q.trim() : "";
    if (trimmedQuery) {
        const regex = new RegExp(escapeRegExp(trimmedQuery), "i");
        filter.$or = [{ name: regex }, { parentPath: regex }];
    }

    const crates = await Crate.find(filter).sort({ importedAt: -1, createdAt: -1 }).lean();
    return crates.map((crate) => serializeCrateSummary(crate));
}

export async function getUserCrateDetail(
    userId: string | Types.ObjectId,
    crateId: string,
    options?: { page?: number; limit?: number; q?: string },
): Promise<{
    crate: LibraryCrateSummaryDTO;
    tracks: CrateTrackItemDTO[];
    pagination: {
        page: number;
        limit: number;
        total: number;
        totalPages: number;
    };
} | null> {
    const userObjectId = toObjectId(userId, "user ID");
    const crateObjectId = toObjectId(crateId, "crate ID");

    const crate = await Crate.findOne({ _id: crateObjectId, userId: userObjectId }).lean();
    if (!crate) return null;

    const rawPage = options?.page ?? 1;
    const rawLimit = options?.limit ?? 50;
    const page = Number.isFinite(rawPage) && rawPage >= 1 ? Math.floor(rawPage) : 1;
    const limit = Number.isFinite(rawLimit) && rawLimit >= 1 ? Math.min(200, Math.floor(rawLimit)) : 50;

    const trackFilter: Record<string, unknown> = {
        userId: userObjectId,
        crateId: crate._id,
    };

    const trimmedQuery = typeof options?.q === "string" ? options.q.trim() : "";
    if (trimmedQuery) {
        const regex = new RegExp(escapeRegExp(trimmedQuery), "i");
        trackFilter.$or = [
            { title: regex },
            { artist: regex },
            { genre: regex },
            { album: regex },
            { camelotKey: regex },
        ];
    }

    const [total, tracks] = await Promise.all([
        CrateTrack.countDocuments(trackFilter),
        CrateTrack.find(trackFilter)
            .sort({ position: 1 })
            .skip((page - 1) * limit)
            .limit(limit)
            .lean(),
    ]);

    return {
        crate: serializeCrateSummary(crate),
        tracks: tracks.map((track) => serializeCrateTrack(track)),
        pagination: {
            page,
            limit,
            total,
            totalPages: Math.ceil(total / limit),
        },
    };
}

export async function deleteUserCrate(
    userId: string | Types.ObjectId,
    crateId: string,
): Promise<{ deletedCrateId: string } | null> {
    const userObjectId = toObjectId(userId, "user ID");
    const crateObjectId = toObjectId(crateId, "crate ID");

    const deletedCrate = await Crate.findOneAndDelete({
        _id: crateObjectId,
        userId: userObjectId,
    }).lean();

    if (!deletedCrate) return null;

    await Promise.all([
        CrateTrack.deleteMany({ userId: userObjectId, crateId: deletedCrate._id }),
        detachCratesFromConnections(userObjectId, [deletedCrate._id]),
    ]);

    invalidateLibraryTrendsCache(userObjectId);

    return { deletedCrateId: deletedCrate._id.toString() };
}

export async function clearUserLibrary(userId: string | Types.ObjectId): Promise<{
    deletedCrates: number;
    deletedTracks: number;
    deletedConnections: number;
}> {
    const userObjectId = toObjectId(userId, "user ID");

    const [cratesResult, tracksResult, connectionsResult] = await Promise.all([
        Crate.deleteMany({ userId: userObjectId }),
        CrateTrack.deleteMany({ userId: userObjectId }),
        TrackConnection.deleteMany({ userId: userObjectId }),
        LibraryImport.deleteMany({ userId: userObjectId }),
    ]);

    invalidateLibraryTrendsCache(userObjectId);

    return {
        deletedCrates: cratesResult.deletedCount ?? 0,
        deletedTracks: tracksResult.deletedCount ?? 0,
        deletedConnections: connectionsResult.deletedCount ?? 0,
    };
}

export interface CrateOverlapSummary {
    hasLibrary: boolean;
    matchedPlayedCount: number;
    totalPlayedCount: number;
    percentage: number | null;
}

export async function computeCrateOverlapForPlayedTracks(
    userId: string | Types.ObjectId,
    playedTracks: Array<{ title: string; artist: string; playCount: number }>,
    options: { precheckedHasLibrary?: boolean } = {},
): Promise<CrateOverlapSummary> {
    const userObjectId = toObjectId(userId, "user ID");
    const totalPlayedCount = playedTracks.reduce((sum, item) => sum + item.playCount, 0);

    const hasLibrary =
        options.precheckedHasLibrary !== undefined
            ? options.precheckedHasLibrary
            : Boolean(await CrateTrack.exists({ userId: userObjectId }));

    if (!hasLibrary || totalPlayedCount === 0) {
        return {
            hasLibrary,
            matchedPlayedCount: 0,
            totalPlayedCount,
            percentage: null,
        };
    }

    const parsedTracks = playedTracks.map((item) => ({
        playCount: item.playCount,
        ...buildQueryCandidateFingerprints(item.artist || "Unknown Artist", item.title || ""),
    }));

    const allCandidateFingerprints = new Set<string>();
    for (const item of parsedTracks) {
        for (const fp of item.candidates) {
            allCandidateFingerprints.add(fp);
        }
    }

    const matchedFingerprints = new Set<string>();
    const candidateChunks = chunkArray(
        Array.from(allCandidateFingerprints),
        FINGERPRINT_QUERY_BATCH_SIZE,
    );
    await runBatchesWithConcurrency(candidateChunks, WRITE_BATCH_CONCURRENCY, async (chunk) => {
        const rows = await CrateTrack.find({
            userId: userObjectId,
            fingerprint: { $in: chunk },
        })
            .select("fingerprint")
            .lean<Array<{ fingerprint: string }>>();
        for (const row of rows) {
            matchedFingerprints.add(row.fingerprint);
        }
    });

    let matchedPlayedCount = 0;
    const unmatchedItems: typeof parsedTracks = [];
    const unmatchedArtists = new Set<string>();

    for (const item of parsedTracks) {
        if (item.candidates.some((fp) => matchedFingerprints.has(fp))) {
            matchedPlayedCount += item.playCount;
        } else {
            unmatchedItems.push(item);
            for (const normArtist of item.normalizedArtists) {
                unmatchedArtists.add(normArtist);
            }
        }
    }

    if (unmatchedItems.length > 0 && unmatchedArtists.size > 0) {
        const matchedArtistBaseTitleKeys = new Set<string>();
        const artistChunks = chunkArray(Array.from(unmatchedArtists), FINGERPRINT_QUERY_BATCH_SIZE);
        await runBatchesWithConcurrency(artistChunks, WRITE_BATCH_CONCURRENCY, async (chunk) => {
            const artistRows = await CrateTrack.find({
                userId: userObjectId,
                normalizedArtist: { $in: chunk },
            })
                .select("normalizedArtist title")
                .lean<Array<{ normalizedArtist: string; title: string }>>();
            for (const row of artistRows) {
                const baseTitleNorm = normalizeTrackText(stripBaseTrackTitle(row.title));
                matchedArtistBaseTitleKeys.add(`${row.normalizedArtist}::${baseTitleNorm}`);
            }
        });

        for (const item of unmatchedItems) {
            const matched = item.normalizedArtists.some((normArtist) =>
                matchedArtistBaseTitleKeys.has(`${normArtist}::${item.baseTitleNormalized}`),
            );
            if (matched) {
                matchedPlayedCount += item.playCount;
            }
        }
    }

    const percentage = Math.round((matchedPlayedCount / totalPlayedCount) * 1000) / 10;

    return {
        hasLibrary: true,
        matchedPlayedCount,
        totalPlayedCount,
        percentage,
    };
}

export async function filterTracksMissingFromLibrary<
    T extends { title: string; artist: string },
>(
    userId: string | Types.ObjectId,
    tracks: T[],
    options: { precheckedHasLibrary?: boolean } = {},
): Promise<{ hasLibrary: boolean; missing: T[] }> {
    const userObjectId = toObjectId(userId, "user ID");
    const hasLibrary =
        options.precheckedHasLibrary !== undefined
            ? options.precheckedHasLibrary
            : Boolean(await CrateTrack.exists({ userId: userObjectId }));

    if (!hasLibrary || tracks.length === 0) {
        return { hasLibrary, missing: [] };
    }

    const parsedTracks = tracks.map((track, index) => ({
        index,
        track,
        ...buildQueryCandidateFingerprints(track.artist || "Unknown Artist", track.title || ""),
    }));

    const allCandidateFingerprints = new Set<string>();
    for (const item of parsedTracks) {
        for (const fp of item.candidates) {
            allCandidateFingerprints.add(fp);
        }
    }

    const matchedFingerprints = new Set<string>();
    const candidateChunks = chunkArray(
        Array.from(allCandidateFingerprints),
        FINGERPRINT_QUERY_BATCH_SIZE,
    );
    await runBatchesWithConcurrency(candidateChunks, WRITE_BATCH_CONCURRENCY, async (chunk) => {
        const rows = await CrateTrack.find({
            userId: userObjectId,
            fingerprint: { $in: chunk },
        })
            .select("fingerprint")
            .lean<Array<{ fingerprint: string }>>();
        for (const row of rows) {
            matchedFingerprints.add(row.fingerprint);
        }
    });

    const unmatchedItems: typeof parsedTracks = [];
    const unmatchedArtists = new Set<string>();

    for (const item of parsedTracks) {
        if (!item.candidates.some((fp) => matchedFingerprints.has(fp))) {
            unmatchedItems.push(item);
            for (const normArtist of item.normalizedArtists) {
                unmatchedArtists.add(normArtist);
            }
        }
    }

    if (unmatchedItems.length === 0) {
        return { hasLibrary: true, missing: [] };
    }

    const matchedArtistBaseTitleKeys = new Set<string>();
    if (unmatchedArtists.size > 0) {
        const artistChunks = chunkArray(Array.from(unmatchedArtists), FINGERPRINT_QUERY_BATCH_SIZE);
        await runBatchesWithConcurrency(artistChunks, WRITE_BATCH_CONCURRENCY, async (chunk) => {
            const artistRows = await CrateTrack.find({
                userId: userObjectId,
                normalizedArtist: { $in: chunk },
            })
                .select("normalizedArtist title")
                .lean<Array<{ normalizedArtist: string; title: string }>>();
            for (const row of artistRows) {
                const baseTitleNorm = normalizeTrackText(stripBaseTrackTitle(row.title));
                matchedArtistBaseTitleKeys.add(`${row.normalizedArtist}::${baseTitleNorm}`);
            }
        });
    }

    const missing: T[] = [];
    for (const item of unmatchedItems) {
        const matched = item.normalizedArtists.some((normArtist) =>
            matchedArtistBaseTitleKeys.has(`${normArtist}::${item.baseTitleNormalized}`),
        );
        if (!matched) {
            missing.push(item.track);
        }
    }

    return { hasLibrary: true, missing };
}

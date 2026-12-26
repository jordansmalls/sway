import { Types } from "mongoose";
import LibraryImport from "../models/library-import.model";
import type { LibraryImportSource, LibraryImportStatus } from "../models/library-import.model";
import Crate from "../models/crate.model";
import type { CrateSource } from "../models/crate.model";
import CrateTrack from "../models/crate-track.model";
import TrackConnection from "../models/track-connection.model";
import type { ConnectionSourceType } from "../models/track-connection.model";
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
}

export interface LibraryMatchResultDTO {
    hasLibrary: boolean;
    matches: Record<string, LibraryMatchEntryDTO>;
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

    try {
        if (validated.replaceExisting) {
            await Promise.all([
                Crate.deleteMany({ userId: userObjectId }),
                CrateTrack.deleteMany({ userId: userObjectId }),
                TrackConnection.deleteMany({ userId: userObjectId }),
            ]);
        }

        const existingCrates = validated.replaceExisting
            ? []
            : await Crate.find({
                  userId: userObjectId,
                  slug: { $in: validated.crates.map((crate) => crate.slug) },
              })
                  .select("_id slug")
                  .lean();

        const replacedCrateIds = existingCrates.map((crate) => crate._id);
        if (replacedCrateIds.length > 0) {
            await Promise.all([
                CrateTrack.deleteMany({
                    userId: userObjectId,
                    crateId: { $in: replacedCrateIds },
                }),
                detachCratesFromConnections(userObjectId, replacedCrateIds),
            ]);
        }

        const allImportedTracks: NormalizedTrack[] = [];
        const connectionAccumulator = new Map<string, ConnectionAccumulator>();

        for (const crate of validated.crates) {
            const crateStats = computeTrackGroupStats(crate.tracks);

            const crateDoc = await Crate.findOneAndUpdate(
                { userId: userObjectId, slug: crate.slug },
                {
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
                { upsert: true, returnDocument: "after", setDefaultsOnInsert: true },
            );

            if (!crateDoc) {
                throw new Error(`Failed to upsert crate "${crate.name}".`);
            }

            const trackDocs = crate.tracks.map((track) => ({
                userId: userObjectId,
                crateId: crateDoc._id,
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
            }));

            for (let start = 0; start < trackDocs.length; start += TRACK_INSERT_BATCH_SIZE) {
                const batch = trackDocs.slice(start, start + TRACK_INSERT_BATCH_SIZE);
                if (batch.length > 0) {
                    await CrateTrack.insertMany(batch, { ordered: false });
                }
            }

            for (const track of crate.tracks) {
                allImportedTracks.push(track);
            }

            generateCrateConnectionPairs(crate, crateDoc._id, connectionAccumulator);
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

            for (let start = 0; start < bulkOps.length; start += PAIR_KEY_UPDATE_BATCH_SIZE) {
                const batch = bulkOps.slice(start, start + PAIR_KEY_UPDATE_BATCH_SIZE);
                await TrackConnection.bulkWrite(batch, { ordered: false });
            }

            const affectedPairKeys = connectionEntries.map((entry) => entry.pairKey);
            for (let start = 0; start < affectedPairKeys.length; start += PAIR_KEY_UPDATE_BATCH_SIZE) {
                const batchKeys = affectedPairKeys.slice(start, start + PAIR_KEY_UPDATE_BATCH_SIZE);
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
            }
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

export async function matchTracksAgainstLibrary(
    userId: string | Types.ObjectId,
    rawTracks: unknown,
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
    }

    // Resolve crate names (preferring curated crates first).
    const matchedCrateIdSet = new Set<string>();
    for (const rows of queryMatches.values()) {
        for (const row of rows) {
            matchedCrateIdSet.add(row.crateId.toString());
        }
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

    const matches: Record<string, LibraryMatchEntryDTO> = {};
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
            };
            continue;
        }

        let bpm: number | null = null;
        let camelotKey: string | null = null;
        let musicalKey: string | null = null;
        let genre: string | null = null;
        const curatedCrateNames = new Set<string>();
        const libraryCrateNames = new Set<string>();

        for (const row of rows) {
            if (bpm == null && typeof row.bpm === "number") bpm = row.bpm;
            if (camelotKey == null && row.camelotKey) camelotKey = row.camelotKey;
            if (musicalKey == null && row.musicalKey) musicalKey = row.musicalKey;
            if (genre == null && row.genre) genre = row.genre;

            const crateInfo = crateLookup.get(row.crateId.toString());
            if (crateInfo) {
                if (isFullLibraryCrateSource(crateInfo.source)) {
                    libraryCrateNames.add(crateInfo.name);
                } else {
                    curatedCrateNames.add(crateInfo.name);
                }
            }
        }

        const crateNames = [
            ...Array.from(curatedCrateNames).sort((a, b) => a.localeCompare(b)),
            ...Array.from(libraryCrateNames).sort((a, b) => a.localeCompare(b)),
        ];

        matches[query.id] = {
            inCrate: true,
            bpm,
            camelotKey,
            musicalKey,
            genre,
            crateNames,
        };
    }

    return { hasLibrary: true, matches };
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

    return {
        deletedCrates: cratesResult.deletedCount ?? 0,
        deletedTracks: tracksResult.deletedCount ?? 0,
        deletedConnections: connectionsResult.deletedCount ?? 0,
    };
}

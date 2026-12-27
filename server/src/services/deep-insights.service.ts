import mongoose, { type Types } from "mongoose";
import config from "../config/config";
import { logger } from "../config/logger";
import Crate from "../models/crate.model";
import CrateTrack from "../models/crate-track.model";
import DeepInsightsReport, {
    type ChronoProfile,
    type ConsensusBiasLabel,
    type DeepInsightsAiStatus,
    type DeepInsightsAiSynthesis,
    type DeepInsightsArchetype,
    type DeepInsightsArtistEfficiency,
    type DeepInsightsCooldownState,
    type DeepInsightsCrateGapItem,
    type DeepInsightsDayBucket,
    type DeepInsightsDecadeBucket,
    type DeepInsightsHourBucket,
    type DeepInsightsMetrics,
    type DeepInsightsMomentum,
    type DeepInsightsReportRecord,
    type DeepInsightsRoomHighlight,
    type DeepInsightsRoomPerformance,
    type DeepInsightsScorecard,
    type DeepInsightsSetPhase,
    type DeepInsightsTrackItem,
    type MomentumLabel,
    type ResponseStyle,
} from "../models/deep-insights-report.model";
import Request from "../models/request.model";
import Room from "../models/room.model";
import RoomVisit from "../models/room-visit.model";
import Tracklist from "../models/tracklist.model";
import User from "../models/user.model";
import Vote from "../models/vote.model";
import { getLiveGuestCount } from "./room-presence";
import { buildTrackFingerprint } from "../utils/serato-parser";
import {
    buildFallbackSynthesis,
    generateDeepInsightsAiSynthesis,
    isDeepInsightsAiConfigured,
    type DeepInsightsAiTokenUsage,
    type GenerateDeepInsightsAiOptions,
} from "./deep-insights-ai.service";
import {
    checkAiFeatureAllowance,
    recordUsageEvent,
    type AiAllowanceCheck,
} from "./usage.service";
import type { PlanId } from "../config/plans";

export const WEEKLY_INSIGHTS_COOLDOWN_DAYS = 7;
export const WEEKLY_INSIGHTS_COOLDOWN_MS = WEEKLY_INSIGHTS_COOLDOWN_DAYS * 24 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const RECENT_WINDOW_DAYS = 30;
const HISTORY_LIMIT = 16;

const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
const FULL_DAY_NAMES = [
    "Sunday",
    "Monday",
    "Tuesday",
    "Wednesday",
    "Thursday",
    "Friday",
    "Saturday",
] as const;

const inFlightUsers = new Set<string>();

export class DeepInsightsCooldownError extends Error {
    public readonly statusCode = 429;
    public readonly code = "WEEKLY_INSIGHTS_COOLDOWN";
    public readonly cooldown: DeepInsightsCooldownState;
    public readonly latestReportId: string | null;

    constructor(cooldown: DeepInsightsCooldownState, latestReportId: string | null) {
        super(
            `You can generate a new Deep Insights report once every ${WEEKLY_INSIGHTS_COOLDOWN_DAYS} days in production.`,
        );
        this.name = "DeepInsightsCooldownError";
        this.cooldown = cooldown;
        this.latestReportId = latestReportId;
    }
}

export class DeepInsightsInFlightError extends Error {
    public readonly statusCode = 409;
    public readonly code = "DEEP_INSIGHTS_IN_PROGRESS";

    constructor() {
        super("A Deep Insights report is already being generated for this account.");
        this.name = "DeepInsightsInFlightError";
    }
}

export interface DeepInsightsReportDTO {
    _id: string;
    userId: string;
    version: number;
    generatedAt: string;
    window: {
        periodStart: string | null;
        periodEnd: string;
        recentDays: number;
        totalRoomsAnalyzed: number;
        totalRequestsAnalyzed: number;
        totalVotesAnalyzed: number;
    };
    metrics: DeepInsightsMetrics;
    aiStatus: DeepInsightsAiStatus;
    aiInsight: DeepInsightsAiSynthesis | null;
    synthesis: DeepInsightsAiSynthesis;
    aiModel: string | null;
    aiError: string | null;
}

export interface DeepInsightsHistoryItem {
    _id: string;
    generatedAt: string;
    headline: string;
    archetypeTitle: string;
    overallScore: number;
    roomsAnalyzed: number;
    requestsAnalyzed: number;
    aiStatus: DeepInsightsAiStatus;
}

export interface DeepInsightsSourceRoom {
    _id: Types.ObjectId | string;
    roomName: string;
    roomCode: string;
    active: boolean;
    allowExplicit?: boolean;
    uniqueGuests?: number;
    peakConcurrentGuests?: number;
    createdAt?: Date | string | null;
    endedAt?: Date | string | null;
    updatedAt?: Date | string | null;
}

export interface DeepInsightsSourceRequest {
    _id?: Types.ObjectId | string;
    roomId: Types.ObjectId | string;
    status: string;
    votes?: number;
    guestId?: string | null;
    replayOf?: Types.ObjectId | string | null;
    playedAt?: Date | string | null;
    completedAt?: Date | string | null;
    createdAt?: Date | string | null;
    track: {
        spotifyTrackId: string;
        title: string;
        artist: string;
        albumArtUrl?: string | null;
        spotifyLink?: string | null;
        explicit?: boolean;
        durationMs?: number | null;
        releaseYear?: number | null;
    };
}

export interface DeepInsightsSourceVote {
    roomId: Types.ObjectId | string;
    requestId?: Types.ObjectId | string;
    guestId: string;
    createdAt?: Date | string | null;
}

export interface DeepInsightsSourceVisit {
    roomId: Types.ObjectId | string;
    guestId: string;
    firstJoinedAt?: Date | string | null;
    lastSeenAt?: Date | string | null;
}

export interface DeepInsightsSourceCrate {
    _id: Types.ObjectId | string;
    name: string;
}

export interface DeepInsightsSourceCrateTrack {
    fingerprint: string;
    spotifyTrackId?: string | null;
    bpm?: number | null;
    camelotKey?: string | null;
    genre?: string | null;
}

export interface GenerateDeepInsightsOptions {
    now?: Date;
    enforceWeeklyLimit?: boolean;
    aiOptions?: GenerateDeepInsightsAiOptions;
}

export function isWeeklyInsightsLimitEnforced(override?: boolean): boolean {
    if (typeof override === "boolean") return override;
    return config.node_env === "production" || process.env.NODE_ENV === "production";
}

export function computeCooldownState(
    lastGeneratedAt: Date | string | null | undefined,
    now: Date = new Date(),
    enforced: boolean = isWeeklyInsightsLimitEnforced(),
): DeepInsightsCooldownState {
    if (!lastGeneratedAt) {
        return {
            enforced,
            cooldownDays: WEEKLY_INSIGHTS_COOLDOWN_DAYS,
            canGenerate: true,
            lastGeneratedAt: null,
            nextAvailableAt: null,
            remainingMs: 0,
        };
    }

    const lastDate = lastGeneratedAt instanceof Date ? lastGeneratedAt : new Date(lastGeneratedAt);
    const lastMs = lastDate.getTime();
    if (!Number.isFinite(lastMs)) {
        return {
            enforced,
            cooldownDays: WEEKLY_INSIGHTS_COOLDOWN_DAYS,
            canGenerate: true,
            lastGeneratedAt: null,
            nextAvailableAt: null,
            remainingMs: 0,
        };
    }

    const nextMs = lastMs + WEEKLY_INSIGHTS_COOLDOWN_MS;
    const rawRemaining = Math.max(0, nextMs - now.getTime());
    const canGenerate = !enforced || rawRemaining === 0;

    return {
        enforced,
        cooldownDays: WEEKLY_INSIGHTS_COOLDOWN_DAYS,
        canGenerate,
        lastGeneratedAt: lastDate.toISOString(),
        nextAvailableAt: rawRemaining > 0 ? new Date(nextMs).toISOString() : null,
        remainingMs: enforced ? rawRemaining : 0,
    };
}

function toMs(value?: Date | string | null): number | null {
    if (value instanceof Date) {
        const ms = value.getTime();
        return Number.isFinite(ms) ? ms : null;
    }
    if (typeof value === "string" && value.trim()) {
        const ms = Date.parse(value);
        return Number.isFinite(ms) ? ms : null;
    }
    return null;
}

function clamp(value: number, min: number, max: number): number {
    return Math.max(min, Math.min(max, value));
}

function round1(value: number): number {
    return Number.isFinite(value) ? Number(value.toFixed(1)) : 0;
}

function round2(value: number): number {
    return Number.isFinite(value) ? Number(value.toFixed(2)) : 0;
}

function pct(numerator: number, denominator: number): number {
    if (denominator <= 0) return 0;
    return Math.round((numerator / denominator) * 100);
}

function formatHourUtc(hour: number): string {
    const normalized = ((hour % 24) + 24) % 24;
    const suffix = normalized >= 12 ? "PM" : "AM";
    const h12 = normalized % 12 === 0 ? 12 : normalized % 12;
    return `${h12} ${suffix}`;
}

function computePercentile(sortedValues: number[], percentile: number): number | null {
    if (sortedValues.length === 0) return null;
    const index = Math.min(
        sortedValues.length - 1,
        Math.max(0, Math.floor((sortedValues.length - 1) * percentile)),
    );
    return sortedValues[index] ?? null;
}

function getIsoWeekKey(date: Date): number {
    const utc = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
    const dayNum = utc.getUTCDay() || 7;
    utc.setUTCDate(utc.getUTCDate() + 4 - dayNum);
    const yearStart = new Date(Date.UTC(utc.getUTCFullYear(), 0, 1));
    const weekNo = Math.ceil(((utc.getTime() - yearStart.getTime()) / DAY_MS + 1) / 7);
    // Return a monotonic integer week index (weeks since epoch) so cross-year streaks work cleanly.
    const thursdayMs = utc.getTime();
    return Math.floor(thursdayMs / (7 * DAY_MS)) + (weekNo > 0 ? 0 : 0);
}

function getListeningAgeComment(age: number): string {
    if (age <= 23) return "Fresh off the algorithm — your floor lives on brand-new drops.";
    if (age <= 30) return "Locked into the modern sweet spot — current hits with sharp nostalgia hooks.";
    if (age <= 39) return "Prime throwback alchemy — your crowds sing every chorus word-for-word.";
    if (age <= 49) return "Certified golden-era taste — classics that age like vinyl in your crates.";
    return "Timeless crate-digger energy — deep catalog gems across multiple generations.";
}

function classifyArchetype(params: {
    roomsHosted: number;
    requestsReceived: number;
    playRate: number;
    highVotePlayRate: number;
    artistConcentrationTop5: number;
    uniqueArtists: number;
    medianMinutesToPlay: number | null;
    libraryOverlapRate: number;
    hasLibrary: boolean;
    returnRate: number;
}): DeepInsightsArchetype {
    if (params.roomsHosted === 0 || params.requestsReceived === 0) {
        return {
            id: "rising-selector",
            title: "The Rising Selector",
            tagline: "Your booth signature is warming up.",
            reason: "Host your first active rooms and log requests so Sway can fingerprint your exact DJ archetype.",
        };
    }

    if (params.highVotePlayRate >= 72 && params.playRate >= 58) {
        return {
            id: "crowd-whisperer",
            title: "The Crowd Whisperer",
            tagline: "You turn room consensus into instant dancefloor momentum.",
            reason: `You convert ${params.highVotePlayRate}% of high-vote crowd picks and ${params.playRate}% of total requests into live plays.`,
        };
    }

    if (params.medianMinutesToPlay !== null && params.medianMinutesToPlay <= 10 && params.playRate >= 45) {
        return {
            id: "high-velocity-selector",
            title: "The High-Velocity Selector",
            tagline: "Fast instincts, zero dead air, responsive to the room in real time.",
            reason: `With a ${params.medianMinutesToPlay}-minute median response from request to speakers, guests feel heard almost immediately.`,
        };
    }

    if (params.hasLibrary && params.libraryOverlapRate >= 55) {
        return {
            id: "crate-alchemist",
            title: "The Crate Alchemist",
            tagline: "Preparation meets improvisation — your crates predict the floor.",
            reason: `${params.libraryOverlapRate}% of live crowd requests already live inside your imported Serato crates.`,
        };
    }

    if (params.uniqueArtists >= 12 && params.artistConcentrationTop5 <= 35) {
        return {
            id: "sonic-explorer",
            title: "The Sonic Explorer",
            tagline: "Wide-ranging sets that keep every room unpredictable and fresh.",
            reason: `Across ${params.uniqueArtists} distinct artists, your top 5 account for only ${params.artistConcentrationTop5}% of plays.`,
        };
    }

    if (params.playRate <= 42 && params.requestsReceived >= 10) {
        return {
            id: "taste-architect",
            title: "The Taste Architect",
            tagline: "High standards behind the decks — you protect the vibe first.",
            reason: `You selectively filter the queue (${params.playRate}% play conversion), letting only set-aligned tracks break through.`,
        };
    }

    if (params.returnRate >= 18) {
        return {
            id: "community-resident",
            title: "The Community Resident",
            tagline: "People do not just attend one set — they follow your rooms.",
            reason: `${params.returnRate}% of your tracked room visitors have come back across multiple events.`,
        };
    }

    return {
        id: "peak-hour-conductor",
        title: "The Peak-Hour Conductor",
        tagline: "Balanced instinct, steady conversion, and dependable dancefloor control.",
        reason: `Across ${params.roomsHosted} room${params.roomsHosted === 1 ? "" : "s"}, you maintain a ${params.playRate}% play rate across ${params.uniqueArtists} artists.`,
    };
}

export function computeDeepInsightsMetrics(input: {
    rooms: DeepInsightsSourceRoom[];
    requests: DeepInsightsSourceRequest[];
    votes: DeepInsightsSourceVote[];
    visits: DeepInsightsSourceVisit[];
    crates: DeepInsightsSourceCrate[];
    crateTracks: DeepInsightsSourceCrateTrack[];
    tracklistCount: number;
    now?: Date;
    liveGuestCountByRoom?: Map<string, number>;
}): DeepInsightsMetrics {
    const now = input.now ?? new Date();
    const nowMs = now.getTime();
    const recentCutoffMs = nowMs - RECENT_WINDOW_DAYS * DAY_MS;
    const priorCutoffMs = nowMs - 2 * RECENT_WINDOW_DAYS * DAY_MS;

    const rooms = [...input.rooms].sort((a, b) => (toMs(a.createdAt) ?? 0) - (toMs(b.createdAt) ?? 0));
    const roomById = new Map<string, DeepInsightsSourceRoom>();
    for (const room of rooms) {
        roomById.set(String(room._id), room);
    }

    const requestsByRoom = new Map<string, DeepInsightsSourceRequest[]>();
    const votesByRoom = new Map<string, DeepInsightsSourceVote[]>();

    for (const req of input.requests) {
        const rid = String(req.roomId);
        const list = requestsByRoom.get(rid);
        if (list) list.push(req);
        else requestsByRoom.set(rid, [req]);
    }
    for (const vote of input.votes) {
        const rid = String(vote.roomId);
        const list = votesByRoom.get(rid);
        if (list) list.push(vote);
        else votesByRoom.set(rid, [vote]);
    }

    // --- Track, artist, timing, era, explicit, phase accumulators ---
    interface TrackAcc {
        spotifyTrackId: string;
        title: string;
        artist: string;
        albumArtUrl?: string;
        spotifyLink?: string;
        requestCount: number;
        playCount: number;
        totalVotes: number;
        rooms: Set<string>;
        releaseYear: number | null;
        recentRequests: number;
        recentVotes: number;
    }

    interface ArtistAcc {
        artist: string;
        requestCount: number;
        playCount: number;
        totalVotes: number;
    }

    const trackMap = new Map<string, TrackAcc>();
    const artistMap = new Map<string, ArtistAcc>();
    const openerCounts = new Map<string, { track: DeepInsightsTrackItem; count: number }>();
    const closerCounts = new Map<string, { track: DeepInsightsTrackItem; count: number }>();

    const dayBuckets: DeepInsightsDayBucket[] = DAY_NAMES.map((day, dayIndex) => ({
        dayIndex,
        day,
        roomsHosted: 0,
        requestsReceived: 0,
        requestsPlayed: 0,
        playRate: 0,
    }));

    const hourBuckets: DeepInsightsHourBucket[] = Array.from({ length: 24 }, (_, hour) => ({
        hour,
        label: formatHourUtc(hour),
        requestsReceived: 0,
        requestsPlayed: 0,
    }));

    const phaseMeta: Array<{
        phase: DeepInsightsSetPhase["phase"];
        label: string;
        windowLabel: string;
        received: number;
        played: number;
        votesSum: number;
        yearSum: number;
        yearCount: number;
    }> = [
        { phase: "warmup", label: "Warm-Up", windowLabel: "0–25% of set", received: 0, played: 0, votesSum: 0, yearSum: 0, yearCount: 0 },
        { phase: "rising", label: "Rising Build", windowLabel: "25–50% of set", received: 0, played: 0, votesSum: 0, yearSum: 0, yearCount: 0 },
        { phase: "peak", label: "Peak Floor", windowLabel: "50–75% of set", received: 0, played: 0, votesSum: 0, yearSum: 0, yearCount: 0 },
        { phase: "closing", label: "Closing Stretch", windowLabel: "75–100% of set", received: 0, played: 0, votesSum: 0, yearSum: 0, yearCount: 0 },
    ];

    const decadeCounts = new Map<string, { requestCount: number; playCount: number }>();
    const responseMinutes: number[] = [];

    let requestsPlayed = 0;
    let requestsRejected = 0;
    let totalVotes = 0;
    let totalPlayedDurationMs = 0;
    let explicitRequests = 0;
    let explicitPlayed = 0;
    let cleanRequests = 0;
    let cleanPlayed = 0;
    let replayRequestsCount = 0;

    let highVoteRequestsCount = 0;
    let highVotePlayedCount = 0;
    let singleVoteRequestsCount = 0;
    let singleVotePlayedCount = 0;

    let recentRequests = 0;
    let priorRequests = 0;
    let recentPlayed = 0;
    let priorPlayed = 0;

    let releaseYearWeightedSum = 0;
    let releaseYearWeightTotal = 0;
    const currentYear = now.getUTCFullYear();

    // Build Crate matching indices
    const crateFingerprints = new Set<string>();
    const crateSpotifyIds = new Set<string>();
    const bpmValues: number[] = [];
    const camelotCounts = new Map<string, number>();
    const genreCounts = new Map<string, number>();
    const uniqueCrateFingerprints = new Set<string>();

    for (const ct of input.crateTracks) {
        if (ct.fingerprint) {
            const fp = ct.fingerprint.trim().toLowerCase();
            if (fp) {
                crateFingerprints.add(fp);
                uniqueCrateFingerprints.add(fp);
            }
        }
        if (ct.spotifyTrackId) {
            crateSpotifyIds.add(ct.spotifyTrackId.trim());
        }
        if (typeof ct.bpm === "number" && Number.isFinite(ct.bpm) && ct.bpm >= 40 && ct.bpm <= 220) {
            bpmValues.push(ct.bpm);
        }
        if (typeof ct.camelotKey === "string" && ct.camelotKey.trim()) {
            const k = ct.camelotKey.trim().toUpperCase();
            camelotCounts.set(k, (camelotCounts.get(k) ?? 0) + 1);
        }
        if (typeof ct.genre === "string" && ct.genre.trim()) {
            const g = ct.genre.trim();
            genreCounts.set(g, (genreCounts.get(g) ?? 0) + 1);
        }
    }

    const hasLibrary = input.crates.length > 0 || input.crateTracks.length > 0;
    let matchedRequestCount = 0;
    let playedInCrateCount = 0;
    const crateGapMap = new Map<string, DeepInsightsCrateGapItem>();

    // Process requests
    for (const req of input.requests) {
        const rid = String(req.roomId);
        const isPlayed = req.status === "played" || req.status === "playing";
        const isRejected = req.status === "rejected";
        const votesCount =
            typeof req.votes === "number" && Number.isFinite(req.votes) && req.votes > 0
                ? Math.round(req.votes)
                : 0;

        totalVotes += votesCount;
        if (isPlayed) requestsPlayed += 1;
        if (isRejected) requestsRejected += 1;
        if (req.replayOf) replayRequestsCount += 1;

        if (isPlayed) {
            const dur = req.track.durationMs;
            if (typeof dur === "number" && Number.isFinite(dur) && dur > 0) {
                totalPlayedDurationMs += dur;
            } else {
                // Fallback average DJ track length (3.5 min) only if durationMs is missing on legacy rows
                totalPlayedDurationMs += 210_000;
            }
        }

        if (req.track.explicit === true) {
            explicitRequests += 1;
            if (isPlayed) explicitPlayed += 1;
        } else if (req.track.explicit === false) {
            cleanRequests += 1;
            if (isPlayed) cleanPlayed += 1;
        }

        if (votesCount >= 3) {
            highVoteRequestsCount += 1;
            if (isPlayed) highVotePlayedCount += 1;
        } else if (votesCount <= 1) {
            singleVoteRequestsCount += 1;
            if (isPlayed) singleVotePlayedCount += 1;
        }

        const createdMs = toMs(req.createdAt);
        const playedMs = toMs(req.playedAt);

        if (createdMs !== null) {
            const d = new Date(createdMs);
            const dayBucket = dayBuckets[d.getUTCDay()];
            if (dayBucket) {
                dayBucket.requestsReceived += 1;
                if (isPlayed) dayBucket.requestsPlayed += 1;
            }
            const hourBucket = hourBuckets[d.getUTCHours()];
            if (hourBucket) {
                hourBucket.requestsReceived += 1;
                if (isPlayed) hourBucket.requestsPlayed += 1;
            }

            if (createdMs >= recentCutoffMs) {
                recentRequests += 1;
                if (isPlayed) recentPlayed += 1;
            } else if (createdMs >= priorCutoffMs) {
                priorRequests += 1;
                if (isPlayed) priorPlayed += 1;
            }
        }

        if (isPlayed && createdMs !== null && playedMs !== null && playedMs >= createdMs) {
            const diffMin = (playedMs - createdMs) / 60_000;
            if (diffMin <= 360) {
                responseMinutes.push(diffMin);
            }
        }

        // Release year & decades
        const year = req.track.releaseYear;
        if (typeof year === "number" && Number.isInteger(year) && year >= 1950 && year <= currentYear) {
            const weight = Math.max(1, votesCount);
            releaseYearWeightedSum += year * weight;
            releaseYearWeightTotal += weight;
            const decadeStart = Math.floor(year / 10) * 10;
            const decadeLabel = `${decadeStart}s`;
            const existingDecade = decadeCounts.get(decadeLabel) ?? { requestCount: 0, playCount: 0 };
            existingDecade.requestCount += 1;
            if (isPlayed) existingDecade.playCount += 1;
            decadeCounts.set(decadeLabel, existingDecade);
        }

        // Track aggregation
        const trackId = req.track.spotifyTrackId;
        const existingTrack = trackMap.get(trackId);
        const isRecent = createdMs !== null && createdMs >= recentCutoffMs;
        if (existingTrack) {
            existingTrack.requestCount += 1;
            if (isPlayed) existingTrack.playCount += 1;
            existingTrack.totalVotes += votesCount;
            existingTrack.rooms.add(rid);
            if (!existingTrack.albumArtUrl && req.track.albumArtUrl) {
                existingTrack.albumArtUrl = req.track.albumArtUrl;
            }
            if (!existingTrack.releaseYear && typeof year === "number") {
                existingTrack.releaseYear = year;
            }
            if (isRecent) {
                existingTrack.recentRequests += 1;
                existingTrack.recentVotes += votesCount;
            }
        } else {
            trackMap.set(trackId, {
                spotifyTrackId: trackId,
                title: req.track.title,
                artist: req.track.artist,
                albumArtUrl: req.track.albumArtUrl ?? undefined,
                spotifyLink: req.track.spotifyLink ?? undefined,
                requestCount: 1,
                playCount: isPlayed ? 1 : 0,
                totalVotes: votesCount,
                rooms: new Set([rid]),
                releaseYear: typeof year === "number" ? year : null,
                recentRequests: isRecent ? 1 : 0,
                recentVotes: isRecent ? votesCount : 0,
            });
        }

        // Artist aggregation
        const artistName = req.track.artist?.trim() || "Unknown Artist";
        const existingArtist = artistMap.get(artistName);
        if (existingArtist) {
            existingArtist.requestCount += 1;
            if (isPlayed) existingArtist.playCount += 1;
            existingArtist.totalVotes += votesCount;
        } else {
            artistMap.set(artistName, {
                artist: artistName,
                requestCount: 1,
                playCount: isPlayed ? 1 : 0,
                totalVotes: votesCount,
            });
        }

        // Crate matching
        if (hasLibrary) {
            const fp = buildTrackFingerprint(req.track.artist, req.track.title);
            const inCrate = crateSpotifyIds.has(trackId) || crateFingerprints.has(fp);
            if (inCrate) {
                matchedRequestCount += 1;
                if (isPlayed) playedInCrateCount += 1;
            } else {
                const gap = crateGapMap.get(trackId);
                if (gap) {
                    gap.requestCount += 1;
                    gap.totalVotes += votesCount;
                } else {
                    crateGapMap.set(trackId, {
                        title: req.track.title,
                        artist: req.track.artist,
                        spotifyTrackId: trackId,
                        spotifyLink: req.track.spotifyLink ?? undefined,
                        albumArtUrl: req.track.albumArtUrl ?? undefined,
                        requestCount: 1,
                        totalVotes: votesCount,
                    });
                }
            }
        }
    }

    // --- Room-level analytics: duration, phases, streaks, highlights, performance matrix ---
    let completedRooms = 0;
    let totalUniqueGuestsSum = 0;
    let cleanRoomsCount = 0;
    let explicitAllowedRoomsCount = 0;
    let recentRooms = 0;
    let priorRooms = 0;
    let recentGuests = 0;
    let priorGuests = 0;

    const roomDurations: number[] = [];
    const roomStartTimestamps: number[] = [];
    const activeWeekKeys = new Set<number>();
    const roomPerformances: DeepInsightsRoomPerformance[] = [];

    for (const room of rooms) {
        const rid = String(room._id);
        const roomReqs = requestsByRoom.get(rid) ?? [];
        const createdMs = toMs(room.createdAt);
        const endedMs = toMs(room.endedAt);

        if (!room.active) completedRooms += 1;
        if (room.allowExplicit === false) cleanRoomsCount += 1;
        else explicitAllowedRoomsCount += 1;

        const liveGuests = room.active ? (input.liveGuestCountByRoom?.get(rid) ?? 0) : 0;
        const uniqueGuests = Math.max(room.uniqueGuests ?? 0, liveGuests);
        const peakConcurrentGuests = Math.max(room.peakConcurrentGuests ?? 0, liveGuests);
        totalUniqueGuestsSum += uniqueGuests;

        if (createdMs !== null) {
            const d = new Date(createdMs);
            const dayBucket = dayBuckets[d.getUTCDay()];
            if (dayBucket) dayBucket.roomsHosted += 1;
            roomStartTimestamps.push(createdMs);
            activeWeekKeys.add(getIsoWeekKey(d));

            if (createdMs >= recentCutoffMs) {
                recentRooms += 1;
                recentGuests += uniqueGuests;
            } else if (createdMs >= priorCutoffMs) {
                priorRooms += 1;
                priorGuests += uniqueGuests;
            }
        }

        // Determine room time bounds for duration and 4-phase set arc
        const reqTimestamps = roomReqs
            .map((r) => toMs(r.createdAt))
            .filter((ms): ms is number => ms !== null);
        const playedTimestamps = roomReqs
            .map((r) => toMs(r.playedAt))
            .filter((ms): ms is number => ms !== null);

        const inferredStart = createdMs ?? (reqTimestamps.length ? Math.min(...reqTimestamps) : null);
        const latestActivity =
            [...reqTimestamps, ...playedTimestamps].length > 0
                ? Math.max(...reqTimestamps, ...playedTimestamps)
                : null;
        const inferredEnd =
            endedMs ??
            (!room.active ? (toMs(room.updatedAt) ?? latestActivity) : latestActivity ?? nowMs);

        let durationMinutes: number | null = null;
        if (inferredStart !== null && inferredEnd !== null && inferredEnd > inferredStart) {
            const mins = Math.round((inferredEnd - inferredStart) / 60_000);
            if (mins >= 5 && mins <= 1_440) {
                durationMinutes = mins;
                roomDurations.push(mins);
            }
        }

        // Set phase bucketing for rooms with a real span (>= 10 min) and >= 2 requests
        if (
            inferredStart !== null &&
            inferredEnd !== null &&
            inferredEnd - inferredStart >= 10 * 60_000 &&
            roomReqs.length >= 1
        ) {
            const span = inferredEnd - inferredStart;
            for (const req of roomReqs) {
                const reqMs = toMs(req.createdAt);
                if (reqMs === null) continue;
                const ratio = clamp((reqMs - inferredStart) / span, 0, 0.9999);
                const phaseIdx = Math.min(3, Math.floor(ratio * 4));
                const bucket = phaseMeta[phaseIdx]!;
                bucket.received += 1;
                if (req.status === "played" || req.status === "playing") {
                    bucket.played += 1;
                }
                bucket.votesSum += typeof req.votes === "number" && req.votes > 0 ? req.votes : 0;
                if (
                    typeof req.track.releaseYear === "number" &&
                    req.track.releaseYear >= 1950 &&
                    req.track.releaseYear <= currentYear
                ) {
                    bucket.yearSum += req.track.releaseYear;
                    bucket.yearCount += 1;
                }
            }
        }

        // Openers & Closers per room
        const playedInRoom = roomReqs
            .filter((r) => r.status === "played" || r.status === "playing")
            .sort((a, b) => (toMs(a.playedAt) ?? toMs(a.createdAt) ?? 0) - (toMs(b.playedAt) ?? toMs(b.createdAt) ?? 0));

        if (playedInRoom.length > 0) {
            const first = playedInRoom[0]!;
            const firstKey = first.track.spotifyTrackId;
            const firstAcc = trackMap.get(firstKey);
            if (firstAcc) {
                const prev = openerCounts.get(firstKey);
                openerCounts.set(firstKey, {
                    track: toTrackItem(firstAcc),
                    count: (prev?.count ?? 0) + 1,
                });
            }
            if (playedInRoom.length >= 2) {
                const last = playedInRoom[playedInRoom.length - 1]!;
                const lastKey = last.track.spotifyTrackId;
                const lastAcc = trackMap.get(lastKey);
                if (lastAcc) {
                    const prev = closerCounts.get(lastKey);
                    closerCounts.set(lastKey, {
                        track: toTrackItem(lastAcc),
                        count: (prev?.count ?? 0) + 1,
                    });
                }
            }
        }

        // Per-room performance metrics
        const roomReqCount = roomReqs.length;
        const roomPlayedCount = playedInRoom.length;
        const roomVotesSum = roomReqs.reduce(
            (sum, r) => sum + (typeof r.votes === "number" && r.votes > 0 ? r.votes : 0),
            0,
        );
        const roomPlayRate = pct(roomPlayedCount, roomReqCount);
        const votesPerRequest = roomReqCount > 0 ? round2(roomVotesSum / roomReqCount) : 0;
        const requestsPerHour =
            durationMinutes !== null && durationMinutes >= 15
                ? round1(roomReqCount / (durationMinutes / 60))
                : null;

        // Energy Score (0-100): combines request volume, vote intensity, turnout, and conversion
        const energyRaw =
            Math.min(35, roomReqCount * 1.4) +
            Math.min(25, votesPerRequest * 8) +
            Math.min(20, uniqueGuests * 0.6) +
            Math.min(20, roomPlayRate * 0.2);

        roomPerformances.push({
            roomId: rid,
            roomName: room.roomName,
            roomCode: room.roomCode,
            date: createdMs !== null ? new Date(createdMs).toISOString() : now.toISOString(),
            active: room.active,
            durationMinutes,
            uniqueGuests,
            peakConcurrentGuests,
            requestsReceived: roomReqCount,
            requestsPlayed: roomPlayedCount,
            playRate: roomPlayRate,
            totalVotes: roomVotesSum,
            votesPerRequest,
            requestsPerHour,
            energyScore: Math.round(clamp(energyRaw, 0, 100)),
        });
    }

    // Finalize day-of-week play rates & signature day
    for (const day of dayBuckets) {
        day.playRate = pct(day.requestsPlayed, day.requestsReceived);
    }
    const busiestDay = [...dayBuckets].sort(
        (a, b) =>
            b.requestsReceived - a.requestsReceived ||
            b.roomsHosted - a.roomsHosted ||
            a.dayIndex - b.dayIndex,
    )[0];
    const signatureDay =
        busiestDay && (busiestDay.requestsReceived > 0 || busiestDay.roomsHosted > 0)
            ? FULL_DAY_NAMES[busiestDay.dayIndex] ?? null
            : null;

    // Peak hour & chrono profile
    const busiestHour = [...hourBuckets].sort(
        (a, b) => b.requestsReceived - a.requestsReceived || a.hour - b.hour,
    )[0];
    const peakHourUtc =
        busiestHour && busiestHour.requestsReceived > 0 ? busiestHour.hour : null;
    const peakHourLabel = peakHourUtc !== null ? formatHourUtc(peakHourUtc) : null;

    let chronoProfile: ChronoProfile = "Emerging Schedule";
    if (peakHourUtc !== null) {
        if (peakHourUtc >= 0 && peakHourUtc <= 5) chronoProfile = "Late-Night Headliner";
        else if (peakHourUtc >= 20 && peakHourUtc <= 23) chronoProfile = "Prime-Time Driver";
        else if (peakHourUtc >= 16 && peakHourUtc <= 19) chronoProfile = "Sunset Selector";
        else chronoProfile = "Daytime Groover";
    }

    // Decision timing
    responseMinutes.sort((a, b) => a - b);
    const medianMinutesToPlay =
        responseMinutes.length > 0 ? round1(computePercentile(responseMinutes, 0.5)!) : null;
    const p75MinutesToPlay =
        responseMinutes.length > 0 ? round1(computePercentile(responseMinutes, 0.75)!) : null;
    const fastestDropMinutes =
        responseMinutes.length > 0 ? round1(responseMinutes[0]!) : null;
    const slowestDropMinutes =
        responseMinutes.length > 0 ? round1(responseMinutes[responseMinutes.length - 1]!) : null;

    let responseStyle: ResponseStyle = "Not Enough Data";
    if (medianMinutesToPlay !== null) {
        if (medianMinutesToPlay <= 10) responseStyle = "Instant Responder";
        else if (medianMinutesToPlay <= 24) responseStyle = "Strategic Weaver";
        else responseStyle = "Slow Burn Builder";
    }

    // Hosting cadence & weekly streaks
    roomStartTimestamps.sort((a, b) => a - b);
    let avgDaysBetweenRooms: number | null = null;
    if (roomStartTimestamps.length >= 2) {
        let gapSum = 0;
        for (let i = 1; i < roomStartTimestamps.length; i++) {
            gapSum += (roomStartTimestamps[i]! - roomStartTimestamps[i - 1]!) / DAY_MS;
        }
        avgDaysBetweenRooms = round1(gapSum / (roomStartTimestamps.length - 1));
    }

    const sortedWeeks = [...activeWeekKeys].sort((a, b) => a - b);
    let longestStreakWeeks = 0;
    let run = 0;
    for (let i = 0; i < sortedWeeks.length; i++) {
        if (i === 0 || sortedWeeks[i]! === sortedWeeks[i - 1]! + 1) {
            run += 1;
        } else {
            run = 1;
        }
        if (run > longestStreakWeeks) longestStreakWeeks = run;
    }

    const currentWeekKey = getIsoWeekKey(now);
    let currentStreakWeeks = 0;
    let probeWeek = activeWeekKeys.has(currentWeekKey) ? currentWeekKey : currentWeekKey - 1;
    while (activeWeekKeys.has(probeWeek)) {
        currentStreakWeeks += 1;
        probeWeek -= 1;
    }

    const avgRoomDurationMinutes =
        roomDurations.length > 0
            ? Math.round(roomDurations.reduce((s, v) => s + v, 0) / roomDurations.length)
            : null;
    const longestRoomMinutes = roomDurations.length > 0 ? Math.max(...roomDurations) : null;
    const shortestRoomMinutes = roomDurations.length > 0 ? Math.min(...roomDurations) : null;

    // Set phases finalization
    const totalPhaseRequests = phaseMeta.reduce((sum, p) => sum + p.received, 0);
    const setPhases: DeepInsightsSetPhase[] = phaseMeta.map((p) => ({
        phase: p.phase,
        label: p.label,
        windowLabel: p.windowLabel,
        requestsReceived: p.received,
        requestsPlayed: p.played,
        requestShare: pct(p.received, totalPhaseRequests),
        playRate: pct(p.played, p.received),
        avgVotes: p.received > 0 ? round2(p.votesSum / p.received) : 0,
        averageReleaseYear: p.yearCount > 0 ? Math.round(p.yearSum / p.yearCount) : null,
    }));

    // Room Highlights
    const toHighlight = (
        room: DeepInsightsRoomPerformance | undefined,
        metricValue: number,
        metricLabel: string,
    ): DeepInsightsRoomHighlight | null =>
        room && metricValue > 0
            ? {
                  roomId: room.roomId,
                  roomName: room.roomName,
                  roomCode: room.roomCode,
                  date: room.date,
                  metricValue,
                  metricLabel,
              }
            : null;

    const biggestCrowd = [...roomPerformances].sort((a, b) => b.uniqueGuests - a.uniqueGuests)[0];
    const highestEnergy = [...roomPerformances].sort((a, b) => b.energyScore - a.energyScore)[0];
    const mostInSyncCandidate = [...roomPerformances]
        .filter((r) => r.requestsReceived >= 3)
        .sort((a, b) => b.playRate - a.playRate || b.requestsReceived - a.requestsReceived)[0];
    const longestSet = [...roomPerformances]
        .filter((r) => r.durationMinutes !== null)
        .sort((a, b) => (b.durationMinutes ?? 0) - (a.durationMinutes ?? 0))[0];

    // Guest retention & voting behavior
    const visitorRooms = new Map<string, Set<string>>();
    const dwellDurations: number[] = [];

    for (const visit of input.visits) {
        const gid = visit.guestId?.trim();
        if (!gid) continue;
        const set = visitorRooms.get(gid) ?? new Set<string>();
        set.add(String(visit.roomId));
        visitorRooms.set(gid, set);

        const firstMs = toMs(visit.firstJoinedAt);
        const lastMs = toMs(visit.lastSeenAt);
        if (firstMs !== null && lastMs !== null && lastMs > firstMs) {
            const mins = (lastMs - firstMs) / 60_000;
            if (mins >= 1 && mins <= 720) {
                dwellDurations.push(mins);
            }
        }
    }

    const voterCounts = new Map<string, number>();
    for (const vote of input.votes) {
        const gid = vote.guestId?.trim();
        if (!gid) continue;
        voterCounts.set(gid, (voterCounts.get(gid) ?? 0) + 1);
        // Also merge voter room participation if RoomVisit wasn't captured for older rooms
        const set = visitorRooms.get(gid) ?? new Set<string>();
        set.add(String(vote.roomId));
        visitorRooms.set(gid, set);
    }

    const totalUniqueVisitors = visitorRooms.size;
    let returningVisitors = 0;
    let maxRoomsByOneGuest = 0;
    for (const roomSet of visitorRooms.values()) {
        if (roomSet.size >= 2) returningVisitors += 1;
        if (roomSet.size > maxRoomsByOneGuest) maxRoomsByOneGuest = roomSet.size;
    }

    const returnRate = pct(returningVisitors, totalUniqueVisitors);
    const avgDwellMinutes =
        dwellDurations.length > 0
            ? round1(dwellDurations.reduce((s, v) => s + v, 0) / dwellDurations.length)
            : null;

    const activeVotersCount = voterCounts.size;
    const totalVoteDocs = input.votes.length;
    const avgVotesPerActiveGuest =
        activeVotersCount > 0 ? round2(totalVoteDocs / activeVotersCount) : 0;
    let powerVotersCount = 0;
    for (const count of voterCounts.values()) {
        if (count >= 5) powerVotersCount += 1;
    }

    // Tracklists & Track derived collections
    const allTracks = [...trackMap.values()];
    const multiRoomTracksCount = allTracks.filter((t) => t.rooms.size >= 2).length;

    const missedAnthems = allTracks
        .filter((t) => t.playCount === 0 && t.totalVotes >= 2)
        .sort((a, b) => b.totalVotes - a.totalVotes || b.requestCount - a.requestCount)
        .slice(0, 8)
        .map(toTrackItem);

    const hiddenGemsChampioned = allTracks
        .filter((t) => t.playCount >= 1 && t.totalVotes <= 2)
        .sort((a, b) => b.playCount - a.playCount || b.rooms.size - a.rooms.size)
        .slice(0, 6)
        .map(toTrackItem);

    const topReplayedTracks = allTracks
        .filter((t) => t.rooms.size >= 2 || t.requestCount >= 2)
        .sort((a, b) => b.rooms.size - a.rooms.size || b.requestCount - a.requestCount)
        .slice(0, 6)
        .map(toTrackItem);

    const provenAnthems = allTracks
        .filter((t) => t.playCount >= 2 || (t.rooms.size >= 2 && t.playCount >= 1))
        .sort((a, b) => b.rooms.size - a.rooms.size || b.playCount - a.playCount || b.totalVotes - a.totalVotes)
        .slice(0, 8)
        .map(toTrackItem);

    const risingDemand = allTracks
        .filter((t) => t.recentRequests >= 1)
        .sort((a, b) => b.recentVotes - a.recentVotes || b.recentRequests - a.recentRequests)
        .slice(0, 6)
        .map(toTrackItem);

    const signatureOpeners = [...openerCounts.values()]
        .sort((a, b) => b.count - a.count || b.track.totalVotes - a.track.totalVotes)
        .slice(0, 5)
        .map((item) => item.track);

    const signatureClosers = [...closerCounts.values()]
        .sort((a, b) => b.count - a.count || b.track.totalVotes - a.track.totalVotes)
        .slice(0, 5)
        .map((item) => item.track);

    // Consensus bias
    const highVotePlayRate = pct(highVotePlayedCount, highVoteRequestsCount);
    const singleVotePlayRate = pct(singleVotePlayedCount, singleVoteRequestsCount);
    let consensusBiasLabel: ConsensusBiasLabel = "Emerging Style";
    if (highVoteRequestsCount >= 2 || singleVoteRequestsCount >= 3) {
        const diff = highVotePlayRate - singleVotePlayRate;
        if (diff >= 18) consensusBiasLabel = "Crowd-First Selector";
        else if (diff <= -12) consensusBiasLabel = "Instinct-Led Curator";
        else consensusBiasLabel = "Balanced Tastemaker";
    }

    // Era & Listening age
    const averageReleaseYear =
        releaseYearWeightTotal > 0 ? Math.round(releaseYearWeightedSum / releaseYearWeightTotal) : null;
    const listeningAge =
        averageReleaseYear !== null
            ? Math.round(clamp(20 + Math.max(0, currentYear - averageReleaseYear) * 1.15, 18, 72))
            : null;
    const totalDecadeReqs = [...decadeCounts.values()].reduce((sum, d) => sum + d.requestCount, 0);
    const decades: DeepInsightsDecadeBucket[] = [...decadeCounts.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([decade, stats]) => ({
            decade,
            requestCount: stats.requestCount,
            playCount: stats.playCount,
            playRate: pct(stats.playCount, stats.requestCount),
            share: pct(stats.requestCount, totalDecadeReqs),
        }));
    const sweetSpotDecade =
        [...decades].sort((a, b) => b.requestCount - a.requestCount)[0]?.decade ?? null;

    // Artist concentration & efficiency
    const allArtists = [...artistMap.values()];
    const top5Plays = [...allArtists]
        .sort((a, b) => b.playCount - a.playCount)
        .slice(0, 5)
        .reduce((sum, a) => sum + a.playCount, 0);
    const artistConcentrationTop5 = pct(top5Plays, requestsPlayed);
    const oneHitArtistsCount = allArtists.filter((a) => a.requestCount === 1).length;
    const oneHitArtistsShare = pct(oneHitArtistsCount, allArtists.length);

    const eligibleArtists: DeepInsightsArtistEfficiency[] = allArtists
        .filter((a) => a.requestCount >= 2)
        .map((a) => ({
            artist: a.artist,
            requestCount: a.requestCount,
            playCount: a.playCount,
            totalVotes: a.totalVotes,
            playRate: pct(a.playCount, a.requestCount),
        }));

    const mostReliableArtists = [...eligibleArtists]
        .filter((a) => a.playCount >= 1)
        .sort((a, b) => b.playRate - a.playRate || b.playCount - a.playCount)
        .slice(0, 6);

    const mostSkippedArtists = [...eligibleArtists]
        .filter((a) => a.playRate < 60)
        .sort(
            (a, b) =>
                a.playRate - b.playRate ||
                b.requestCount - a.requestCount ||
                b.totalVotes - a.totalVotes,
        )
        .slice(0, 6);

    // Crate bridge summary
    const libraryOverlapRate = hasLibrary ? pct(matchedRequestCount, input.requests.length) : 0;
    const playedInCrateRate = hasLibrary ? pct(playedInCrateCount, requestsPlayed) : 0;
    const avgCrateBpm =
        bpmValues.length > 0
            ? round1(bpmValues.reduce((sum, v) => sum + v, 0) / bpmValues.length)
            : null;
    const dominantCamelotKey =
        [...camelotCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
    const topCrateGenres = [...genreCounts.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 6)
        .map(([genre, count]) => ({ genre, count }));
    const crateGaps = [...crateGapMap.values()]
        .sort((a, b) => b.totalVotes - a.totalVotes || b.requestCount - a.requestCount)
        .slice(0, 8);

    // Overview ratios & Momentum
    const roomsHosted = rooms.length;
    const requestsReceived = input.requests.length;
    const playRate = pct(requestsPlayed, requestsReceived);
    const rejectionRate = pct(requestsRejected, requestsReceived);
    const avgRequestsPerRoom = roomsHosted > 0 ? round1(requestsReceived / roomsHosted) : 0;
    const avgVotesPerRequest = requestsReceived > 0 ? round2(totalVotes / requestsReceived) : 0;
    const avgGuestsPerRoom = roomsHosted > 0 ? round1(totalUniqueGuestsSum / roomsHosted) : 0;
    const effectiveUniqueGuests = Math.max(totalUniqueGuestsSum, totalUniqueVisitors);
    const crowdParticipationRate =
        effectiveUniqueGuests > 0
            ? Math.min(100, pct(activeVotersCount || Math.min(requestsReceived, effectiveUniqueGuests), effectiveUniqueGuests))
            : 0;

    const recentPlayRate = pct(recentPlayed, recentRequests);
    const priorPlayRate = pct(priorPlayed, priorRequests);
    const roomsDelta = recentRooms - priorRooms;
    const requestsDelta = recentRequests - priorRequests;
    const guestsDelta = recentGuests - priorGuests;
    const playRateDelta = recentPlayRate - priorPlayRate;

    let momentumLabel: MomentumLabel = "Steady";
    if (roomsHosted === 0 || (recentRequests === 0 && priorRequests === 0)) {
        momentumLabel = "Just Getting Started";
    } else if (priorRequests === 0 && recentRequests > 0) {
        momentumLabel = "Surging";
    } else if (requestsDelta > Math.max(5, priorRequests * 0.25)) {
        momentumLabel = "Surging";
    } else if (requestsDelta > 0 || roomsDelta > 0) {
        momentumLabel = "Growing";
    } else if (requestsDelta < -Math.max(5, priorRequests * 0.25)) {
        momentumLabel = "Cooling";
    }

    const momentum: DeepInsightsMomentum = {
        recentRooms,
        priorRooms,
        roomsDelta,
        recentRequests,
        priorRequests,
        requestsDelta,
        recentGuests,
        priorGuests,
        guestsDelta,
        recentPlayRate,
        priorPlayRate,
        playRateDelta,
        label: momentumLabel,
    };

    // 5-Axis Scorecard (0-100)
    const crowdSync =
        requestsReceived === 0
            ? 0
            : Math.round(
                  clamp(
                      playRate * 0.55 +
                          (highVoteRequestsCount > 0 ? highVotePlayRate : playRate) * 0.45,
                      0,
                      100,
                  ),
              );
    const exploration =
        requestsReceived === 0
            ? 0
            : Math.round(
                  clamp(
                      (100 - artistConcentrationTop5) * 0.6 +
                          Math.min(100, (allArtists.length / Math.max(1, requestsReceived)) * 140) * 0.4,
                      0,
                      100,
                  ),
              );
    const engagement =
        roomsHosted === 0
            ? 0
            : Math.round(
                  clamp(
                      Math.min(40, avgRequestsPerRoom * 2.2) +
                          Math.min(30, avgVotesPerRequest * 10) +
                          Math.min(30, crowdParticipationRate * 0.35 + returnRate * 0.4),
                      0,
                      100,
                  ),
              );
    const consistency =
        roomsHosted === 0
            ? 0
            : Math.round(
                  clamp(
                      Math.min(45, roomsHosted * 8) +
                          Math.min(35, longestStreakWeeks * 12) +
                          (avgDaysBetweenRooms !== null ? Math.max(0, 20 - avgDaysBetweenRooms * 0.8) : 10),
                      0,
                      100,
                  ),
              );
    const curation =
        requestsReceived === 0 && !hasLibrary
            ? 0
            : Math.round(
                  clamp(
                      hasLibrary
                          ? libraryOverlapRate * 0.5 +
                            Math.min(30, input.crates.length * 4) +
                            Math.min(20, input.tracklistCount * 5)
                          : Math.min(50, multiRoomTracksCount * 8) +
                            Math.min(30, input.tracklistCount * 8) +
                            Math.min(20, (100 - rejectionRate) * 0.2),
                      0,
                      100,
                  ),
              );

    const scorecard: DeepInsightsScorecard = {
        crowdSync,
        exploration,
        engagement,
        consistency,
        curation,
        overall: Math.round((crowdSync + exploration + engagement + consistency + curation) / 5),
    };

    const archetype = classifyArchetype({
        roomsHosted,
        requestsReceived,
        playRate,
        highVotePlayRate,
        artistConcentrationTop5,
        uniqueArtists: allArtists.length,
        medianMinutesToPlay,
        libraryOverlapRate,
        hasLibrary,
        returnRate,
    });

    const explicitTrackedTotal = explicitRequests + cleanRequests;

    return {
        overview: {
            roomsHosted,
            completedRooms,
            requestsReceived,
            requestsPlayed,
            requestsRejected,
            totalVotes,
            uniqueGuests: effectiveUniqueGuests,
            uniqueTracks: allTracks.length,
            uniqueArtists: allArtists.length,
            hoursOfMusicPlayed: round1(totalPlayedDurationMs / 3_600_000),
            playRate,
            rejectionRate,
            avgRequestsPerRoom,
            avgVotesPerRequest,
            avgGuestsPerRoom,
            crowdParticipationRate,
            momentum,
            archetype,
            scorecard,
        },
        habits: {
            signatureDay,
            dayOfWeek: dayBuckets,
            peakHourUtc,
            peakHourLabel,
            chronoProfile,
            hourlyCurve: hourBuckets,
            decisionTiming: {
                sampleSize: responseMinutes.length,
                medianMinutesToPlay,
                p75MinutesToPlay,
                fastestDropMinutes,
                slowestDropMinutes,
                responseStyle,
            },
            cadence: {
                avgDaysBetweenRooms,
                currentStreakWeeks,
                longestStreakWeeks,
                avgRoomDurationMinutes,
                longestRoomMinutes,
                shortestRoomMinutes,
            },
            explicitPolicy: {
                cleanRoomsCount,
                explicitAllowedRoomsCount,
                explicitTrackShare: pct(explicitRequests, explicitTrackedTotal),
                explicitPlayRate: pct(explicitPlayed, explicitRequests),
                cleanPlayRate: pct(cleanPlayed, cleanRequests),
            },
            replays: {
                replayRequestsCount,
                multiRoomTracksCount,
                topReplayedTracks,
            },
        },
        events: {
            setPhases,
            highlights: {
                biggestCrowdRoom: toHighlight(
                    biggestCrowd,
                    biggestCrowd?.uniqueGuests ?? 0,
                    "unique guests",
                ),
                highestEnergyRoom: toHighlight(
                    highestEnergy,
                    highestEnergy?.energyScore ?? 0,
                    "energy score",
                ),
                mostInSyncRoom: toHighlight(
                    mostInSyncCandidate,
                    mostInSyncCandidate?.playRate ?? 0,
                    "% play rate",
                ),
                longestSetRoom: toHighlight(
                    longestSet,
                    longestSet?.durationMinutes ?? 0,
                    "minutes live",
                ),
            },
            roomPerformance: [...roomPerformances].reverse().slice(0, 12),
        },
        experiences: {
            consensus: {
                highVoteRequestsCount,
                highVotePlayRate,
                singleVoteRequestsCount,
                singleVotePlayRate,
                biasLabel: consensusBiasLabel,
                missedAnthems,
                hiddenGemsChampioned,
            },
            guestRetention: {
                totalUniqueVisitors,
                returningVisitors,
                returnRate,
                maxRoomsByOneGuest,
                avgDwellMinutes,
                activeVotersCount,
                avgVotesPerActiveGuest,
                powerVotersCount,
            },
            eraProfile: {
                listeningAge,
                averageReleaseYear,
                sweetSpotDecade,
                comment: listeningAge !== null ? getListeningAgeComment(listeningAge) : null,
                decades,
            },
            signatureOpeners,
            signatureClosers,
        },
        musicDna: {
            artistConcentrationTop5,
            oneHitArtistsShare,
            mostReliableArtists,
            mostSkippedArtists,
            provenAnthems,
            risingDemand,
            crateBridge: {
                hasLibrary,
                totalCrates: input.crates.length,
                uniqueLibraryTracks: uniqueCrateFingerprints.size,
                matchedRequestCount,
                libraryOverlapRate,
                playedInCrateRate,
                avgCrateBpm,
                dominantCamelotKey,
                topCrateGenres,
                crateGaps,
                tracklistCount: input.tracklistCount,
            },
        },
    };
}

function toTrackItem(acc: {
    spotifyTrackId: string;
    title: string;
    artist: string;
    albumArtUrl?: string;
    spotifyLink?: string;
    requestCount: number;
    playCount: number;
    totalVotes: number;
    rooms: Set<string>;
    releaseYear: number | null;
}): DeepInsightsTrackItem {
    return {
        spotifyTrackId: acc.spotifyTrackId,
        title: acc.title,
        artist: acc.artist,
        albumArtUrl: acc.albumArtUrl,
        spotifyLink: acc.spotifyLink,
        requestCount: acc.requestCount,
        playCount: acc.playCount,
        totalVotes: acc.totalVotes,
        roomCount: acc.rooms.size,
        releaseYear: acc.releaseYear,
    };
}

function serializeReport(
    doc: DeepInsightsReportRecord & { _id: Types.ObjectId | string },
): DeepInsightsReportDTO {
    return {
        _id: String(doc._id),
        userId: String(doc.userId),
        version: doc.version ?? 1,
        generatedAt: new Date(doc.generatedAt).toISOString(),
        window: {
            periodStart: doc.window?.periodStart
                ? new Date(doc.window.periodStart).toISOString()
                : null,
            periodEnd: new Date(doc.window?.periodEnd ?? doc.generatedAt).toISOString(),
            recentDays: doc.window?.recentDays ?? RECENT_WINDOW_DAYS,
            totalRoomsAnalyzed: doc.window?.totalRoomsAnalyzed ?? 0,
            totalRequestsAnalyzed: doc.window?.totalRequestsAnalyzed ?? 0,
            totalVotesAnalyzed: doc.window?.totalVotesAnalyzed ?? 0,
        },
        metrics: doc.metrics,
        aiStatus: doc.aiStatus,
        aiInsight: doc.aiInsight ?? null,
        synthesis: doc.aiInsight ?? doc.fallbackNarrative,
        aiModel: doc.aiModel ?? null,
        aiError: doc.aiError ?? null,
    };
}

function toHistoryItem(
    doc: DeepInsightsReportRecord & { _id: Types.ObjectId | string },
): DeepInsightsHistoryItem {
    const synthesis = doc.aiInsight ?? doc.fallbackNarrative;
    return {
        _id: String(doc._id),
        generatedAt: new Date(doc.generatedAt).toISOString(),
        headline: synthesis?.headline ?? "Weekly Deep Insights Snapshot",
        archetypeTitle: doc.metrics?.overview?.archetype?.title ?? "DJ Intelligence",
        overallScore: doc.metrics?.overview?.scorecard?.overall ?? 0,
        roomsAnalyzed: doc.window?.totalRoomsAnalyzed ?? 0,
        requestsAnalyzed: doc.window?.totalRequestsAnalyzed ?? 0,
        aiStatus: doc.aiStatus,
    };
}

export async function getLatestDeepInsightsForUser(
    userId: Types.ObjectId | string,
    options: { now?: Date; enforceWeeklyLimit?: boolean } = {},
): Promise<{
    latestReport: DeepInsightsReportDTO | null;
    history: DeepInsightsHistoryItem[];
    cooldown: DeepInsightsCooldownState;
    aiConfigured: boolean;
    aiAllowance: AiAllowanceCheck;
}> {
    const now = options.now ?? new Date();
    const enforced = isWeeklyInsightsLimitEnforced(options.enforceWeeklyLimit);

    const [reports, aiAllowance] = await Promise.all([
        DeepInsightsReport.find({ userId })
            .sort({ generatedAt: -1 })
            .limit(HISTORY_LIMIT)
            .lean(),
        checkAiFeatureAllowance(userId, "deep_weekly_insight", now),
    ]);

    const latest = reports[0] ?? null;
    const cooldown = computeCooldownState(latest?.generatedAt ?? null, now, enforced);

    return {
        latestReport: latest ? serializeReport(latest as any) : null,
        history: reports.map((doc) => toHistoryItem(doc as any)),
        cooldown,
        aiConfigured: isDeepInsightsAiConfigured(),
        aiAllowance,
    };
}

export async function getDeepInsightsReportById(
    userId: Types.ObjectId | string,
    reportId: string,
): Promise<DeepInsightsReportDTO | null> {
    if (!mongoose.Types.ObjectId.isValid(reportId)) {
        return null;
    }

    const doc = await DeepInsightsReport.findOne({ _id: reportId, userId }).lean();
    if (!doc) return null;
    return serializeReport(doc as any);
}

export async function generateDeepInsightsForUser(
    userId: Types.ObjectId | string,
    options: GenerateDeepInsightsOptions = {},
): Promise<{
    report: DeepInsightsReportDTO;
    cooldown: DeepInsightsCooldownState;
    aiConfigured: boolean;
    aiAllowance: AiAllowanceCheck;
}> {
    const userKey = String(userId);
    if (inFlightUsers.has(userKey)) {
        throw new DeepInsightsInFlightError();
    }

    inFlightUsers.add(userKey);
    try {
        const now = options.now ?? new Date();
        const enforced = isWeeklyInsightsLimitEnforced(options.enforceWeeklyLimit);

        const latestExisting = await DeepInsightsReport.findOne({ userId })
            .select("_id generatedAt")
            .sort({ generatedAt: -1 })
            .lean();

        const preCheckCooldown = computeCooldownState(
            latestExisting?.generatedAt ?? null,
            now,
            enforced,
        );

        if (!preCheckCooldown.canGenerate) {
            throw new DeepInsightsCooldownError(
                preCheckCooldown,
                latestExisting?._id ? String(latestExisting._id) : null,
            );
        }

        const [userDoc, rooms, crates, crateTracks, tracklistCount] = await Promise.all([
            User.findById(userId).select("username").lean(),
            Room.find({ roomCreator: userId })
                .select(
                    "roomName roomCode active allowExplicit uniqueGuests peakConcurrentGuests createdAt endedAt updatedAt",
                )
                .sort({ createdAt: 1 })
                .lean(),
            Crate.find({ userId }).select("_id name").lean(),
            CrateTrack.find({ userId })
                .select("fingerprint spotifyTrackId bpm camelotKey genre")
                .lean(),
            Tracklist.countDocuments({ userId }),
        ]);

        const roomIds = rooms.map((r) => r._id);
        const [requests, votes, visits] = roomIds.length
            ? await Promise.all([
                  Request.find({ roomId: { $in: roomIds } })
                      .select(
                          "roomId status votes guestId replayOf playedAt completedAt createdAt track",
                      )
                      .lean(),
                  Vote.find({ roomId: { $in: roomIds } })
                      .select("roomId requestId guestId createdAt")
                      .lean(),
                  RoomVisit.find({ roomId: { $in: roomIds } })
                      .select("roomId guestId firstJoinedAt lastSeenAt")
                      .lean(),
              ])
            : [[], [], []];

        const liveGuestCountByRoom = new Map<string, number>();
        for (const room of rooms) {
            if (room.active) {
                const rid = String(room._id);
                liveGuestCountByRoom.set(rid, getLiveGuestCount(rid));
            }
        }

        const metrics = computeDeepInsightsMetrics({
            rooms: rooms as any,
            requests: requests as any,
            votes: votes as any,
            visits: visits as any,
            crates: crates as any,
            crateTracks: crateTracks as any,
            tracklistCount,
            now,
            liveGuestCountByRoom,
        });

        const username = userDoc?.username ?? null;
        const fallbackNarrative = buildFallbackSynthesis(username, metrics);

        let aiStatus: DeepInsightsAiStatus = "disabled";
        let aiInsight: DeepInsightsAiSynthesis | null = null;
        let aiModel: string | null = null;
        let aiError: string | null = null;
        let aiTokenUsage: DeepInsightsAiTokenUsage | null = null;
        let aiCreditsToCharge = 0;
        let planAtEvent: PlanId = "free";
        let usageEventStatus: "completed" | "blocked" | "failed" | null = null;
        let usageEventMetadata: Record<string, unknown> | null = null;

        const hasAiKey = Boolean(options.aiOptions?.apiKey || isDeepInsightsAiConfigured());
        if (hasAiKey && metrics.overview.requestsReceived > 0) {
            const allowance = await checkAiFeatureAllowance(userId, "deep_weekly_insight", now);
            planAtEvent = allowance.plan;

            if (!allowance.allowed) {
                aiStatus = "limit_reached";
                aiError = allowance.reason ?? "AI usage limit reached for your plan.";
                usageEventStatus = "blocked";
                usageEventMetadata = { reason: aiError };
            } else {
                try {
                    const aiResult = await generateDeepInsightsAiSynthesis(
                        username,
                        metrics,
                        options.aiOptions,
                    );
                    aiInsight = aiResult.synthesis;
                    aiModel = aiResult.model;
                    aiTokenUsage = aiResult.usage;
                    aiCreditsToCharge = allowance.creditsRequired;
                    aiStatus = "ready";
                    usageEventStatus = "completed";
                } catch (err) {
                    aiStatus = "failed";
                    aiError = err instanceof Error ? err.message.slice(0, 300) : "AI synthesis failed";
                    usageEventStatus = "failed";
                    usageEventMetadata = { error: aiError };
                    logger.warn(
                        { err, userId: userKey },
                        "Deep insights AI synthesis failed; falling back to deterministic synthesis",
                    );
                }
            }
        }

        const earliestRoomCreatedAt =
            rooms.length > 0 && rooms[0]?.createdAt ? new Date(rooms[0].createdAt) : null;

        const created = await DeepInsightsReport.create({
            userId,
            version: 1,
            generatedAt: now,
            window: {
                periodStart: earliestRoomCreatedAt,
                periodEnd: now,
                recentDays: RECENT_WINDOW_DAYS,
                totalRoomsAnalyzed: rooms.length,
                totalRequestsAnalyzed: requests.length,
                totalVotesAnalyzed: votes.length,
            },
            metrics,
            aiStatus,
            aiInsight,
            fallbackNarrative,
            aiModel,
            aiError,
        });

        if (usageEventStatus) {
            await recordUsageEvent({
                userId,
                type: "ai_deep_weekly_insight",
                category: "ai",
                credits: usageEventStatus === "completed" ? aiCreditsToCharge : 0,
                tokens: aiTokenUsage
                    ? {
                          input: aiTokenUsage.inputTokens,
                          output: aiTokenUsage.outputTokens,
                          total: aiTokenUsage.totalTokens,
                      }
                    : undefined,
                model: aiModel,
                resourceId: String(created._id),
                resourceLabel: "Weekly Deep Insights",
                status: usageEventStatus,
                planAtEvent,
                metadata: usageEventMetadata,
            }).catch((usageErr) => {
                logger.warn(
                    { err: usageErr, userId: userKey, reportId: String(created._id) },
                    "Failed to record weekly deep insights AI usage event",
                );
            });
        }

        const postCheckNow = new Date(Math.max(now.getTime(), Date.now()) + 1);
        const [postCooldown, postAiAllowance] = [
            computeCooldownState(created.generatedAt, now, enforced),
            await checkAiFeatureAllowance(userId, "deep_weekly_insight", postCheckNow),
        ];

        return {
            report: serializeReport(created.toObject() as any),
            cooldown: postCooldown,
            aiConfigured: hasAiKey,
            aiAllowance: postAiAllowance,
        };
    } finally {
        inFlightUsers.delete(userKey);
    }
}

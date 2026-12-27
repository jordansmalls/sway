import type { Types } from "mongoose";
import { logger } from "../config/logger";
import Request from "../models/request.model";
import Room from "../models/room.model";
import RoomRecap, {
    RECAP_THEME_VARIANTS,
    type RecapAiStatus,
    type RecapArtistSummary,
    type RecapGroupSoundStatus,
    type RecapListeningAge,
    type RecapPeakMoment,
    type RecapThemeVariant,
    type RecapTrackSummary,
    type RoomRecapAiInsight,
    type RoomRecapRecord,
    type RoomRecapStats,
} from "../models/room-recap.model";
import Vote from "../models/vote.model";
import { generateRecapAiInsight, isRecapAiConfigured } from "./recap-ai.service";
import { checkAiFeatureAllowance, recordUsageEvent } from "./usage.service";

const PEAK_WINDOW_MS = 10 * 60_000;
const MIN_PEAK_ACTIVITY = 3;

export interface RecapSourceRoom {
    createdAt?: Date | string | null;
    endedAt?: Date | string | null;
    updatedAt?: Date | string | null;
}

export interface RecapSourceRequest {
    _id?: Types.ObjectId | string;
    status: string;
    votes?: number;
    guestId?: string | null;
    playedAt?: Date | string | null;
    createdAt?: Date | string | null;
    track: {
        spotifyTrackId: string;
        title: string;
        artist: string;
        albumArtUrl?: string | null;
        spotifyLink: string;
        durationMs?: number | null;
        releaseYear?: number | null;
    };
}

export interface RecapSourceVote {
    guestId?: string | null;
    requestId?: Types.ObjectId | string | null;
    createdAt?: Date | string | null;
}

export interface RoomRecapResponse {
    roomId: string;
    roomCode: string;
    roomName: string;
    roomDescription: string;
    djUsername: string | null;
    roomCreatorId: string;
    startedAt: string | null;
    endedAt: string | null;
    themeVariant: RecapThemeVariant;
    stats: RoomRecapStats;
    aiStatus: RecapAiStatus;
    aiInsight: RoomRecapAiInsight | null;
    generatedAt: string;
}

const inFlightAiRooms = new Set<string>();

function toTimestampMs(value?: Date | string | null): number | null {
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

function isPlayedStatus(status: string): boolean {
    return status === "played" || status === "playing";
}

function safeVotes(votes?: number): number {
    return typeof votes === "number" && Number.isFinite(votes) && votes > 0 ? votes : 0;
}

function clampListeningAge(age: number): number {
    return Math.max(18, Math.min(72, Math.round(age)));
}

function getListeningAgeComment(age: number): string {
    if (age <= 22) return "Fresh off the algorithm. Nobody in this room remembers burning a CD.";
    if (age <= 29) return "Right on the pulse. Aux privileges officially earned for the whole room.";
    if (age <= 39) return "Prime nostalgia territory. Everyone in here definitely sang every chorus.";
    if (age <= 49) return "Certified throwback energy. This crowd peaked with an iPod Classic in their pocket.";
    if (age <= 59) return "Old souls on the dancefloor — timeless taste and zero skips.";
    return "Vinyl-shelf legends. This room's music taste predates Wi-Fi.";
}

function computeListeningAge(requests: RecapSourceRequest[]): RecapListeningAge | null {
    const currentYear = new Date().getFullYear();
    let weightedSum = 0;
    let totalWeight = 0;

    for (const req of requests) {
        const year = req.track.releaseYear;
        if (typeof year !== "number" || !Number.isInteger(year) || year < 1900 || year > currentYear) {
            continue;
        }
        const weight = Math.max(1, safeVotes(req.votes));
        weightedSum += year * weight;
        totalWeight += weight;
    }

    if (totalWeight === 0) return null;

    const averageReleaseYear = Math.round(weightedSum / totalWeight);
    const age = clampListeningAge(20 + Math.max(0, currentYear - averageReleaseYear) * 1.15);
    return {
        age,
        averageReleaseYear,
        comment: getListeningAgeComment(age),
    };
}

function computeSoundStatus(
    requestCount: number,
    totalPlayed: number,
    totalVotes: number,
    uniqueArtists: number,
    mostWantedTrack: RecapTrackSummary | null,
    topArtists: RecapArtistSummary[],
): RecapGroupSoundStatus | null {
    if (requestCount < 2) return null;

    const artistDiversity = uniqueArtists / Math.max(1, requestCount);
    const playRate = totalPlayed / Math.max(1, requestCount);
    const topTrackShare = mostWantedTrack && totalVotes > 0 ? mostWantedTrack.votes / totalVotes : 0;
    const topArtist = topArtists[0];
    const topArtistShare = topArtist && totalVotes > 0 ? topArtist.totalVotes / totalVotes : 0;

    if (topArtist && topArtistShare >= 0.42 && topArtist.requestCount >= 2) {
        return {
            title: "Loyal to the Sound",
            badge: "vinyl",
            description: `When this room found its favorite artist, nobody let go. ${topArtist.artist} anchored the night.`,
        };
    }

    if (artistDiversity >= 0.78 && uniqueArtists >= 4) {
        return {
            title: "Open Relationship",
            badge: "heart-lock",
            description: `Why commit to one sound when the whole room has this much range? You jumped across ${uniqueArtists} different artists all night.`,
        };
    }

    if (topTrackShare >= 0.28 && mostWantedTrack) {
        return {
            title: "Main Character Energy",
            badge: "spark",
            description: `One track stole the entire room's spotlight. Everybody was waiting for ${mostWantedTrack.title} to drop.`,
        };
    }

    if (playRate >= 0.75) {
        return {
            title: "In Sync",
            badge: "orbit",
            description: `The DJ and the floor were locked on the exact same wavelength — ${Math.round(playRate * 100)}% of requests made it to the speakers.`,
        };
    }

    return {
        title: "All-Night Curators",
        badge: "waves",
        description: "A little bit of everything, voted into shape by a crowd that clearly knew what it wanted.",
    };
}

export function pickThemeVariant(roomCode: string): RecapThemeVariant {
    const normalized = roomCode.trim().toUpperCase();
    let hash = 2166136261;
    for (let i = 0; i < normalized.length; i++) {
        hash ^= normalized.charCodeAt(i);
        hash = Math.imul(hash, 16777619);
    }
    return RECAP_THEME_VARIANTS[(hash >>> 0) % RECAP_THEME_VARIANTS.length]!;
}

export function computeRecapStats(
    room: RecapSourceRoom,
    requests: RecapSourceRequest[],
    votes: RecapSourceVote[] = [],
): RoomRecapStats {
    interface TrackAccumulator {
        spotifyTrackId: string;
        title: string;
        artist: string;
        albumArtUrl?: string;
        spotifyLink: string;
        votes: number;
        playCount: number;
        requestCount: number;
        durationMs?: number;
        earliestPlayedAtMs: number | null;
    }

    const trackMap = new Map<string, TrackAccumulator>();
    const requestById = new Map<string, RecapSourceRequest>();
    const participantIds = new Set<string>();

    let totalPlayed = 0;
    let totalVotes = 0;
    let totalPlayedDurationMs = 0;
    let hasPlayedDuration = false;

    const playedWithOrder: { request: RecapSourceRequest; orderMs: number; index: number }[] = [];

    requests.forEach((req, index) => {
        if (req._id !== undefined && req._id !== null) {
            requestById.set(String(req._id), req);
        }

        if (typeof req.guestId === "string" && req.guestId.trim()) {
            participantIds.add(req.guestId.trim());
        }

        const votesCount = safeVotes(req.votes);
        totalVotes += votesCount;

        const played = isPlayedStatus(req.status);
        if (played) {
            totalPlayed += 1;
            const orderMs = toTimestampMs(req.playedAt) ?? toTimestampMs(req.createdAt) ?? Number.MAX_SAFE_INTEGER;
            playedWithOrder.push({ request: req, orderMs, index });

            const d = req.track.durationMs;
            if (typeof d === "number" && Number.isFinite(d) && d > 0) {
                totalPlayedDurationMs += d;
                hasPlayedDuration = true;
            }
        }

        const trackId = req.track.spotifyTrackId;
        const playedAtMs = played ? toTimestampMs(req.playedAt) : null;
        const validArt = typeof req.track.albumArtUrl === "string" && req.track.albumArtUrl.trim()
            ? req.track.albumArtUrl
            : undefined;
        const validDuration =
            typeof req.track.durationMs === "number" && Number.isFinite(req.track.durationMs) && req.track.durationMs > 0
                ? Math.round(req.track.durationMs)
                : undefined;

        const existing = trackMap.get(trackId);
        if (!existing) {
            trackMap.set(trackId, {
                spotifyTrackId: trackId,
                title: req.track.title,
                artist: req.track.artist,
                albumArtUrl: validArt,
                spotifyLink: req.track.spotifyLink,
                votes: votesCount,
                playCount: played ? 1 : 0,
                requestCount: 1,
                durationMs: validDuration,
                earliestPlayedAtMs: playedAtMs,
            });
        } else {
            existing.votes += votesCount;
            existing.requestCount += 1;
            if (played) existing.playCount += 1;
            if (!existing.albumArtUrl && validArt) existing.albumArtUrl = validArt;
            if (existing.durationMs === undefined && validDuration !== undefined) existing.durationMs = validDuration;
            if (playedAtMs !== null && (existing.earliestPlayedAtMs === null || playedAtMs < existing.earliestPlayedAtMs)) {
                existing.earliestPlayedAtMs = playedAtMs;
            }
        }
    });

    for (const vote of votes) {
        if (typeof vote.guestId === "string" && vote.guestId.trim()) {
            participantIds.add(vote.guestId.trim());
        }
    }

    const groupedByTrackId = new Map<string, RecapTrackSummary>();
    const allTracks: RecapTrackSummary[] = [];

    for (const acc of trackMap.values()) {
        const summary: RecapTrackSummary = {
            spotifyTrackId: acc.spotifyTrackId,
            title: acc.title,
            artist: acc.artist,
            ...(acc.albumArtUrl ? { albumArtUrl: acc.albumArtUrl } : {}),
            spotifyLink: acc.spotifyLink,
            votes: acc.votes,
            playCount: acc.playCount,
            requestCount: acc.requestCount,
            played: acc.playCount > 0,
            ...(acc.durationMs !== undefined ? { durationMs: acc.durationMs } : {}),
            playedAt: acc.earliestPlayedAtMs !== null ? new Date(acc.earliestPlayedAtMs).toISOString() : null,
        };
        groupedByTrackId.set(acc.spotifyTrackId, summary);
        allTracks.push(summary);
    }

    allTracks.sort(
        (a, b) =>
            b.votes - a.votes ||
            b.playCount - a.playCount ||
            b.requestCount - a.requestCount ||
            a.title.localeCompare(b.title),
    );

    const topSongs = allTracks.slice(0, 5);
    const mostWantedTrack = topSongs[0] ?? null;

    // Group artists using already vote-ranked tracks so the first albumArtUrl encountered
    // belongs to that artist's highest-voted track.
    const artistMap = new Map<string, RecapArtistSummary>();
    for (const track of allTracks) {
        const displayArtist = track.artist.trim();
        if (!displayArtist) continue;
        const key = displayArtist.toLowerCase();
        const existing = artistMap.get(key);
        if (!existing) {
            artistMap.set(key, {
                artist: displayArtist,
                playCount: track.playCount,
                requestCount: track.requestCount,
                totalVotes: track.votes,
                ...(track.albumArtUrl ? { albumArtUrl: track.albumArtUrl } : {}),
            });
        } else {
            existing.playCount += track.playCount;
            existing.requestCount += track.requestCount;
            existing.totalVotes += track.votes;
            if (!existing.albumArtUrl && track.albumArtUrl) {
                existing.albumArtUrl = track.albumArtUrl;
            }
        }
    }

    const topArtists = Array.from(artistMap.values())
        .sort(
            (a, b) =>
                b.totalVotes - a.totalVotes ||
                b.playCount - a.playCount ||
                b.requestCount - a.requestCount ||
                a.artist.localeCompare(b.artist),
        )
        .slice(0, 5);

    const startMs = toTimestampMs(room.createdAt);
    const endMs = toTimestampMs(room.endedAt) ?? toTimestampMs(room.updatedAt);
    const durationMinutes =
        startMs !== null && endMs !== null && endMs > startMs
            ? Math.max(1, Math.round((endMs - startMs) / 60_000))
            : null;

    const minutesOfMusicPlayed = hasPlayedDuration
        ? Math.max(1, Math.round(totalPlayedDurationMs / 60_000))
        : null;

    playedWithOrder.sort((a, b) => a.orderMs - b.orderMs || a.index - b.index);

    const toOccurrenceSummary = (req: RecapSourceRequest): RecapTrackSummary => {
        const base = groupedByTrackId.get(req.track.spotifyTrackId)!;
        const playedAtMs = toTimestampMs(req.playedAt);
        return {
            ...base,
            playedAt: playedAtMs !== null ? new Date(playedAtMs).toISOString() : (base.playedAt ?? null),
        };
    };

    const openerTrack = playedWithOrder.length >= 1 ? toOccurrenceSummary(playedWithOrder[0]!.request) : null;
    const closerTrack =
        playedWithOrder.length >= 2 ? toOccurrenceSummary(playedWithOrder[playedWithOrder.length - 1]!.request) : null;

    const peakMoment = computePeakMoment(requests, votes, requestById, groupedByTrackId);
    const listeningAge = computeListeningAge(requests);
    const soundStatus = computeSoundStatus(
        requests.length,
        totalPlayed,
        totalVotes,
        artistMap.size,
        mostWantedTrack,
        topArtists,
    );

    return {
        totalRequests: requests.length,
        totalPlayed,
        totalVotes,
        uniqueParticipants: participantIds.size,
        durationMinutes,
        minutesOfMusicPlayed,
        topSongs,
        topArtists,
        mostWantedTrack,
        openerTrack,
        closerTrack,
        peakMoment,
        listeningAge,
        soundStatus,
    };
}

function computePeakMoment(
    requests: RecapSourceRequest[],
    votes: RecapSourceVote[],
    requestById: Map<string, RecapSourceRequest>,
    groupedByTrackId: Map<string, RecapTrackSummary>,
): RecapPeakMoment | null {
    interface ActivityEvent {
        ts: number;
        spotifyTrackId?: string;
        title?: string;
        artist?: string;
        votes: number;
    }

    const voteEvents: ActivityEvent[] = [];
    for (const vote of votes) {
        const ts = toTimestampMs(vote.createdAt);
        if (ts === null) continue;
        const req = vote.requestId !== undefined && vote.requestId !== null
            ? requestById.get(String(vote.requestId))
            : undefined;
        const summary = req ? groupedByTrackId.get(req.track.spotifyTrackId) : undefined;
        voteEvents.push({
            ts,
            spotifyTrackId: req?.track.spotifyTrackId,
            title: req?.track.title,
            artist: req?.track.artist,
            votes: summary?.votes ?? safeVotes(req?.votes),
        });
    }

    const events: ActivityEvent[] = voteEvents.length > 0
        ? voteEvents
        : requests
            .map((req) => {
                const ts = toTimestampMs(req.createdAt);
                if (ts === null) return null;
                const summary = groupedByTrackId.get(req.track.spotifyTrackId);
                return {
                    ts,
                    spotifyTrackId: req.track.spotifyTrackId,
                    title: req.track.title,
                    artist: req.track.artist,
                    votes: summary?.votes ?? safeVotes(req.votes),
                };
            })
            .filter((event): event is NonNullable<typeof event> => event !== null);

    if (events.length < MIN_PEAK_ACTIVITY) return null;

    events.sort((a, b) => a.ts - b.ts);

    let bestLeft = 0;
    let bestRight = 0;
    let bestCount = 0;
    let right = 0;

    for (let left = 0; left < events.length; left++) {
        const startTs = events[left]!.ts;
        while (right < events.length && events[right]!.ts - startTs <= PEAK_WINDOW_MS) {
            right++;
        }
        const count = right - left;
        if (count > bestCount) {
            bestCount = count;
            bestLeft = left;
            bestRight = right;
        }
    }

    if (bestCount < MIN_PEAK_ACTIVITY) return null;

    const windowStartMs = events[bestLeft]!.ts;
    const windowEndMs = windowStartMs + PEAK_WINDOW_MS;

    // Pick the highest-voted track active in the winning window.
    const candidates = new Map<string, { title: string; artist: string; votes: number; windowHits: number }>();
    for (let i = bestLeft; i < bestRight; i++) {
        const event = events[i]!;
        if (!event.title || !event.artist) continue;
        const key = event.spotifyTrackId ?? `${event.title}::${event.artist}`;
        const existing = candidates.get(key);
        if (!existing) {
            candidates.set(key, {
                title: event.title,
                artist: event.artist,
                votes: event.votes,
                windowHits: 1,
            });
        } else {
            existing.windowHits += 1;
            if (event.votes > existing.votes) existing.votes = event.votes;
        }
    }

    let topCandidate: { title: string; artist: string; votes: number; windowHits: number } | null = null;
    for (const candidate of candidates.values()) {
        if (
            !topCandidate ||
            candidate.votes > topCandidate.votes ||
            (candidate.votes === topCandidate.votes && candidate.windowHits > topCandidate.windowHits) ||
            (candidate.votes === topCandidate.votes &&
                candidate.windowHits === topCandidate.windowHits &&
                candidate.title.localeCompare(topCandidate.title) < 0)
        ) {
            topCandidate = candidate;
        }
    }

    return {
        windowStart: new Date(windowStartMs).toISOString(),
        windowEnd: new Date(windowEndMs).toISOString(),
        activityCount: bestCount,
        ...(topCandidate
            ? { topTrackTitle: topCandidate.title, topTrackArtist: topCandidate.artist }
            : {}),
    };
}

function scheduleRecapAiGeneration(roomIdKey: string) {
    if (inFlightAiRooms.has(roomIdKey)) return;

    if (!isRecapAiConfigured()) {
        void RoomRecap.updateOne(
            { roomId: roomIdKey, aiStatus: "pending" },
            { $set: { aiStatus: "disabled", aiError: null } },
        ).catch((err) => {
            logger.warn({ err, roomId: roomIdKey }, "Failed to disable pending room recap AI status");
        });
        return;
    }

    inFlightAiRooms.add(roomIdKey);

    void (async () => {
        let roomCreatorId: Types.ObjectId | null = null;
        let roomNameForUsage: string | null = null;
        let planAtEvent: "free" | "pro" | "studio" = "free";
        try {
            const [room, recap, requests] = await Promise.all([
                Room.findById(roomIdKey).select("roomName roomDescription roomCreator createdAt endedAt updatedAt").lean(),
                RoomRecap.findOne({ roomId: roomIdKey }).lean(),
                Request.find({ roomId: roomIdKey })
                    .select("status votes playedAt createdAt track.title track.artist")
                    .lean(),
            ]);

            if (!room || !recap || recap.aiStatus !== "pending") return;

            roomCreatorId = room.roomCreator;
            roomNameForUsage = room.roomName;

            const allowance = await checkAiFeatureAllowance(room.roomCreator, "recap_ai_insight");
            planAtEvent = allowance.plan;

            if (!allowance.allowed) {
                await RoomRecap.updateOne(
                    { roomId: room._id },
                    {
                        $set: {
                            aiStatus: "limit_reached",
                            aiError: allowance.reason ?? "AI usage limit reached for your plan.",
                        },
                    },
                );
                await recordUsageEvent({
                    userId: room.roomCreator,
                    type: "ai_recap_insight",
                    category: "ai",
                    credits: 0,
                    resourceId: String(room._id),
                    resourceLabel: room.roomName,
                    status: "blocked",
                    planAtEvent: allowance.plan,
                    metadata: { reason: allowance.reason },
                }).catch((usageErr) => {
                    logger.warn({ err: usageErr, roomId: roomIdKey }, "Failed to record blocked recap AI usage event");
                });
                return;
            }

            const playedTracks = requests
                .filter((r) => isPlayedStatus(r.status))
                .sort(
                    (a, b) =>
                        (toTimestampMs(a.playedAt) ?? toTimestampMs(a.createdAt) ?? Number.MAX_SAFE_INTEGER) -
                        (toTimestampMs(b.playedAt) ?? toTimestampMs(b.createdAt) ?? Number.MAX_SAFE_INTEGER),
                )
                .slice(0, 40)
                .map((r) => ({
                    title: r.track.title,
                    artist: r.track.artist,
                    votes: safeVotes(r.votes),
                }));

            const unplayedRequests = requests
                .filter((r) => !isPlayedStatus(r.status))
                .sort((a, b) => safeVotes(b.votes) - safeVotes(a.votes))
                .slice(0, 10)
                .map((r) => ({
                    title: r.track.title,
                    artist: r.track.artist,
                    votes: safeVotes(r.votes),
                }));

            const { insight, model, usage } = await generateRecapAiInsight({
                roomName: room.roomName,
                roomDescription: room.roomDescription,
                durationMinutes: recap.stats.durationMinutes,
                playedTracks,
                unplayedRequests,
            });

            const updateSet: Record<string, unknown> = {
                aiStatus: "ready",
                aiInsight: insight,
                aiModel: model,
                aiError: null,
            };

            if (
                !recap.stats.listeningAge &&
                typeof insight.estimatedListeningAge === "number" &&
                Number.isFinite(insight.estimatedListeningAge)
            ) {
                const clampedAge = clampListeningAge(insight.estimatedListeningAge);
                const comment = insight.listeningAgeComment?.trim() || getListeningAgeComment(clampedAge);
                updateSet["stats.listeningAge"] = {
                    age: clampedAge,
                    averageReleaseYear: null,
                    comment,
                };
            }

            await RoomRecap.updateOne(
                { roomId: room._id },
                {
                    $set: updateSet,
                },
            );

            await recordUsageEvent({
                userId: room.roomCreator,
                type: "ai_recap_insight",
                category: "ai",
                credits: allowance.creditsRequired,
                tokens: {
                    input: usage.inputTokens,
                    output: usage.outputTokens,
                    total: usage.totalTokens,
                },
                model,
                resourceId: String(room._id),
                resourceLabel: room.roomName,
                status: "completed",
                planAtEvent: allowance.plan,
            }).catch((usageErr) => {
                logger.warn({ err: usageErr, roomId: roomIdKey }, "Failed to record completed recap AI usage event");
            });
        } catch (err) {
            const message = err instanceof Error ? err.message.slice(0, 300) : "Recap AI generation failed.";
            logger.warn({ err, roomId: roomIdKey }, "Room recap AI generation failed");
            await RoomRecap.updateOne(
                { roomId: roomIdKey },
                {
                    $set: {
                        aiStatus: "failed",
                        aiError: message,
                    },
                },
            ).catch((updateErr) => {
                logger.warn({ err: updateErr, roomId: roomIdKey }, "Failed to persist room recap AI failure state");
            });
            if (roomCreatorId) {
                await recordUsageEvent({
                    userId: roomCreatorId,
                    type: "ai_recap_insight",
                    category: "ai",
                    credits: 0,
                    resourceId: roomIdKey,
                    resourceLabel: roomNameForUsage,
                    status: "failed",
                    planAtEvent,
                    metadata: { error: message },
                }).catch((usageErr) => {
                    logger.warn({ err: usageErr, roomId: roomIdKey }, "Failed to record failed recap AI usage event");
                });
            }
        } finally {
            inFlightAiRooms.delete(roomIdKey);
        }
    })();
}

export async function ensureRoomRecap(roomId: Types.ObjectId | string): Promise<RoomRecapRecord | null> {
    let recap = await RoomRecap.findOne({ roomId }).lean();

    if (!recap) {
        const room = await Room.findById(roomId).lean();
        if (!room) return null;

        const [requests, votes] = await Promise.all([
            Request.find({ roomId: room._id }).select("+guestId").lean(),
            Vote.find({ roomId: room._id }).select("guestId requestId createdAt").lean(),
        ]);

        const stats = computeRecapStats(room, requests, votes);
        const themeVariant = pickThemeVariant(room.roomCode);
        const uniqueTrackCount = new Set(requests.map((r) => r.track.spotifyTrackId)).size;
        const initialAiStatus: RecapAiStatus =
            isRecapAiConfigured() && uniqueTrackCount >= 2 ? "pending" : "disabled";

        const insertPayload: Omit<RoomRecapRecord, "createdAt" | "updatedAt"> = {
            roomId: room._id,
            roomCode: room.roomCode,
            themeVariant,
            stats,
            aiStatus: initialAiStatus,
            aiInsight: null,
            aiModel: null,
            aiError: null,
            generatedAt: new Date(),
        };

        try {
            recap = await RoomRecap.findOneAndUpdate(
                { roomId: room._id },
                { $setOnInsert: insertPayload },
                { upsert: true, returnDocument: "after" },
            ).lean();
        } catch (err) {
            if ((err as { code?: number }).code !== 11000) throw err;
            recap = await RoomRecap.findOne({ roomId: room._id }).lean();
        }
    }

    if (recap && recap.aiStatus === "pending") {
        scheduleRecapAiGeneration(String(recap.roomId));
    }

    return recap;
}

export async function triggerRoomRecapGeneration(roomId: Types.ObjectId | string): Promise<RoomRecapRecord | null> {
    return ensureRoomRecap(roomId);
}

export async function requestRoomRecapAiInsight(
    roomId: Types.ObjectId | string,
): Promise<RoomRecapRecord | null> {
    const recap = await ensureRoomRecap(roomId);
    if (!recap) return null;
    if (recap.aiStatus === "ready" || recap.aiStatus === "pending") {
        return recap;
    }

    const updated = await RoomRecap.findOneAndUpdate(
        { roomId: recap.roomId },
        { $set: { aiStatus: "pending", aiError: null } },
        { returnDocument: "after" },
    ).lean();

    if (updated) {
        scheduleRecapAiGeneration(String(updated.roomId));
    }
    return updated;
}

export function formatRoomRecapResponse(
    room: {
        _id: Types.ObjectId | string;
        roomCode: string;
        roomName: string;
        roomDescription: string;
        roomCreator: Types.ObjectId | string;
        createdAt?: Date | string | null;
        endedAt?: Date | string | null;
        updatedAt?: Date | string | null;
    },
    recap: {
        themeVariant: RecapThemeVariant;
        stats: RoomRecapStats;
        aiStatus: RecapAiStatus;
        aiInsight?: RoomRecapAiInsight | null;
        generatedAt?: Date | string | null;
    },
    djUsername: string | null | undefined,
): RoomRecapResponse {
    return {
        roomId: String(room._id),
        roomCode: room.roomCode,
        roomName: room.roomName,
        roomDescription: room.roomDescription,
        djUsername: djUsername ?? null,
        roomCreatorId: String(room.roomCreator),
        startedAt: room.createdAt ? new Date(room.createdAt).toISOString() : null,
        endedAt: room.endedAt
            ? new Date(room.endedAt).toISOString()
            : (room.updatedAt ? new Date(room.updatedAt).toISOString() : null),
        themeVariant: recap.themeVariant,
        stats: recap.stats,
        aiStatus: recap.aiStatus,
        aiInsight: recap.aiInsight ?? null,
        generatedAt: recap.generatedAt ? new Date(recap.generatedAt).toISOString() : new Date().toISOString(),
    };
}

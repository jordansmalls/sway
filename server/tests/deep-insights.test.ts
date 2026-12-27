import { afterEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import mongoose from "mongoose";
import jwt from "jsonwebtoken";
import { app } from "../src/app";
import config from "../src/config/config";
import User from "../src/models/user.model";
import Room from "../src/models/room.model";
import SongRequest from "../src/models/request.model";
import Vote from "../src/models/vote.model";
import RoomVisit from "../src/models/room-visit.model";
import Crate from "../src/models/crate.model";
import CrateTrack from "../src/models/crate-track.model";
import LibraryImport from "../src/models/library-import.model";
import Tracklist from "../src/models/tracklist.model";
import DeepInsightsReport from "../src/models/deep-insights-report.model";
import UsageEvent from "../src/models/usage-event.model";
import { generateDeepInsightsForUser } from "../src/services/deep-insights.service";
import { buildTrackFingerprint } from "../src/utils/serato-parser";

const JWT_SECRET = "testsecretjwt_supersecure_32bytes_1234567";

const makeCookie = (userId: string) => {
    const token = jwt.sign({ userId }, JWT_SECRET);
    return `jwt=${token}`;
};

const createUser = async (username: string, admin = false) =>
    User.create({
        username,
        email: `${username}@example.com`,
        password: "password123",
        hasUsername: true,
        admin,
    });

const makeTrack = (
    id: string,
    title: string,
    artist: string,
    extra: { explicit?: boolean; releaseYear?: number; durationMs?: number } = {},
) => ({
    spotifyTrackId: id,
    title,
    artist,
    albumArtUrl: `https://example.com/art/${id}.jpg`,
    spotifyLink: `https://open.spotify.com/track/${id}`,
    spotifyURI: `spotify:track:${id}`,
    explicit: extra.explicit ?? false,
    releaseYear: extra.releaseYear ?? 2020,
    durationMs: extra.durationMs ?? 210_000,
});

const originalNodeEnv = process.env.NODE_ENV;
const originalConfigNodeEnv = config.node_env;
const originalOpenAiKey = process.env.OPENAI_API_KEY;
const originalConfigOpenAiKey = config.openai_api_key;

afterEach(() => {
    vi.restoreAllMocks();
    process.env.NODE_ENV = originalNodeEnv;
    config.node_env = originalConfigNodeEnv;
    if (originalOpenAiKey === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = originalOpenAiKey;
    config.openai_api_key = originalConfigOpenAiKey;
});

async function seedRichDjDataset(djId: mongoose.Types.ObjectId) {
    const now = new Date();
    const dayMs = 24 * 60 * 60 * 1000;
    const minMs = 60 * 1000;

    // Room 1: 45 days ago (prior 30-day window), Friday 22:00 UTC, 2 hours
    const r1Start = new Date(now.getTime() - 45 * dayMs);
    r1Start.setUTCHours(22, 0, 0, 0);
    const r1End = new Date(r1Start.getTime() + 120 * minMs);

    // Room 2: 10 days ago (recent 30-day window), 3 hours, clean-only room
    const r2Start = new Date(now.getTime() - 10 * dayMs);
    r2Start.setUTCHours(23, 0, 0, 0);
    const r2End = new Date(r2Start.getTime() + 180 * minMs);

    // Room 3: 3 days ago (recent 30-day window), 2 hours
    const r3Start = new Date(now.getTime() - 3 * dayMs);
    r3Start.setUTCHours(23, 0, 0, 0);
    const r3End = new Date(r3Start.getTime() + 120 * minMs);

    const insertedRooms = (await Room.insertMany(
        [
            {
                roomName: "Warehouse Warmup",
                roomDescription: "Early season club night",
                roomCode: "DI001",
                roomCreator: djId,
                active: false,
                allowExplicit: true,
                uniqueGuests: 24,
                peakConcurrentGuests: 16,
                createdAt: r1Start,
                endedAt: r1End,
                updatedAt: r1End,
            },
            {
                roomName: "Rooftop Sunset Clean",
                roomDescription: "Corporate rooftop mixer",
                roomCode: "DI002",
                roomCreator: djId,
                active: false,
                allowExplicit: false,
                uniqueGuests: 58,
                peakConcurrentGuests: 41,
                createdAt: r2Start,
                endedAt: r2End,
                updatedAt: r2End,
            },
            {
                roomName: "Midnight Terrace",
                roomDescription: "Peak weekend dancefloor",
                roomCode: "DI003",
                roomCreator: djId,
                active: false,
                allowExplicit: true,
                uniqueGuests: 72,
                peakConcurrentGuests: 52,
                createdAt: r3Start,
                endedAt: r3End,
                updatedAt: r3End,
            },
        ],
        { timestamps: false } as any,
    )) as unknown as Array<{ _id: mongoose.Types.ObjectId }>;
    const [room1, room2, room3] = insertedRooms as [
        { _id: mongoose.Types.ObjectId },
        { _id: mongoose.Types.ObjectId },
        { _id: mongoose.Types.ObjectId },
    ];

    const reqDocs = (await SongRequest.insertMany(
        [
            // Room 1 requests (Warm-up + Peak + Closing)
            {
                roomId: room1._id,
                status: "played",
                votes: 4,
                guestId: "guest-1",
                createdAt: new Date(r1Start.getTime() + 10 * minMs),
                playedAt: new Date(r1Start.getTime() + 18 * minMs),
                track: makeTrack("t-anthem", "Midnight Groove", "Kaytranada", {
                    explicit: false,
                    releaseYear: 2016,
                    durationMs: 240_000,
                }),
            },
            {
                roomId: room1._id,
                status: "played",
                votes: 1,
                guestId: "guest-2",
                createdAt: new Date(r1Start.getTime() + 70 * minMs),
                playedAt: new Date(r1Start.getTime() + 82 * minMs),
                track: makeTrack("t-gem", "Deep Velvet", "Disclosure", {
                    explicit: false,
                    releaseYear: 2013,
                    durationMs: 220_000,
                }),
            },
            {
                roomId: room1._id,
                status: "rejected",
                votes: 7,
                guestId: "guest-3",
                createdAt: new Date(r1Start.getTime() + 105 * minMs),
                track: makeTrack("t-missed", "Unplayed Banger", "Fred again..", {
                    explicit: true,
                    releaseYear: 2023,
                    durationMs: 200_000,
                }),
            },
            // Room 2 requests (clean room)
            {
                roomId: room2._id,
                status: "played",
                votes: 5,
                guestId: "guest-1",
                createdAt: new Date(r2Start.getTime() + 15 * minMs),
                playedAt: new Date(r2Start.getTime() + 21 * minMs),
                track: makeTrack("t-anthem", "Midnight Groove", "Kaytranada", {
                    explicit: false,
                    releaseYear: 2016,
                    durationMs: 240_000,
                }),
            },
            {
                roomId: room2._id,
                status: "played",
                votes: 6,
                guestId: "guest-4",
                createdAt: new Date(r2Start.getTime() + 100 * minMs),
                playedAt: new Date(r2Start.getTime() + 110 * minMs),
                track: makeTrack("t-gap", "Crate Missing Hit", "Peggy Gou", {
                    explicit: false,
                    releaseYear: 2023,
                    durationMs: 215_000,
                }),
            },
            {
                roomId: room2._id,
                status: "rejected",
                votes: 1,
                guestId: "guest-5",
                createdAt: new Date(r2Start.getTime() + 150 * minMs),
                track: makeTrack("t-skip-1", "Skipped Tune One", "Skipped Artist", {
                    explicit: true,
                    releaseYear: 2005,
                    durationMs: 190_000,
                }),
            },
            // Room 3 requests
            {
                roomId: room3._id,
                status: "played",
                votes: 8,
                guestId: "guest-1",
                createdAt: new Date(r3Start.getTime() + 12 * minMs),
                playedAt: new Date(r3Start.getTime() + 18 * minMs),
                track: makeTrack("t-anthem", "Midnight Groove", "Kaytranada", {
                    explicit: false,
                    releaseYear: 2016,
                    durationMs: 240_000,
                }),
            },
            {
                roomId: room3._id,
                status: "played",
                votes: 4,
                guestId: "guest-6",
                createdAt: new Date(r3Start.getTime() + 65 * minMs),
                playedAt: new Date(r3Start.getTime() + 73 * minMs),
                track: makeTrack("t-closer", "Last Light", "RUFUS DU SOL", {
                    explicit: false,
                    releaseYear: 2021,
                    durationMs: 260_000,
                }),
            },
            {
                roomId: room3._id,
                status: "pending",
                votes: 9,
                guestId: "guest-2",
                createdAt: new Date(r3Start.getTime() + 75 * minMs),
                track: makeTrack("t-missed", "Unplayed Banger", "Fred again..", {
                    explicit: true,
                    releaseYear: 2023,
                    durationMs: 200_000,
                }),
            },
            {
                roomId: room3._id,
                status: "rejected",
                votes: 1,
                guestId: "guest-7",
                createdAt: new Date(r3Start.getTime() + 95 * minMs),
                track: makeTrack("t-skip-2", "Skipped Tune Two", "Skipped Artist", {
                    explicit: false,
                    releaseYear: 2004,
                    durationMs: 195_000,
                }),
            },
        ],
        { timestamps: false } as any,
    )) as unknown as Array<{ _id: mongoose.Types.ObjectId }>;
    await RoomVisit.insertMany([
        {
            roomId: room1._id,
            guestId: "guest-1",
            firstJoinedAt: r1Start,
            lastSeenAt: new Date(r1Start.getTime() + 60 * minMs),
        },
        {
            roomId: room2._id,
            guestId: "guest-1",
            firstJoinedAt: r2Start,
            lastSeenAt: new Date(r2Start.getTime() + 90 * minMs),
        },
        {
            roomId: room3._id,
            guestId: "guest-1",
            firstJoinedAt: r3Start,
            lastSeenAt: new Date(r3Start.getTime() + 80 * minMs),
        },
        {
            roomId: room1._id,
            guestId: "guest-2",
            firstJoinedAt: r1Start,
            lastSeenAt: new Date(r1Start.getTime() + 40 * minMs),
        },
        {
            roomId: room3._id,
            guestId: "guest-2",
            firstJoinedAt: r3Start,
            lastSeenAt: new Date(r3Start.getTime() + 50 * minMs),
        },
        {
            roomId: room2._id,
            guestId: "guest-4",
            firstJoinedAt: r2Start,
            lastSeenAt: new Date(r2Start.getTime() + 30 * minMs),
        },
    ]);

    // Votes (guest-1 casts 5 votes -> power voter)
    await Vote.insertMany([
        { roomId: room1._id, requestId: reqDocs[0]!._id, guestId: "guest-1" },
        { roomId: room1._id, requestId: reqDocs[1]!._id, guestId: "guest-1" },
        { roomId: room2._id, requestId: reqDocs[3]!._id, guestId: "guest-1" },
        { roomId: room2._id, requestId: reqDocs[4]!._id, guestId: "guest-1" },
        { roomId: room3._id, requestId: reqDocs[6]!._id, guestId: "guest-1" },
        { roomId: room3._id, requestId: reqDocs[8]!._id, guestId: "guest-2" },
    ]);

    // Serato Library: contains "Midnight Groove" (matches live requests), missing "Crate Missing Hit" & "Unplayed Banger"
    const libImport = await LibraryImport.create({
        userId: djId,
        source: "serato",
        status: "completed",
        crateCount: 1,
        trackCount: 2,
        uniqueTrackCount: 2,
    });
    const crate = await Crate.create({
        userId: djId,
        importId: libImport._id,
        name: "Peak House",
        slug: "peak-house",
        trackCount: 2,
        uniqueTrackCount: 2,
        avgBpm: 124,
    });
    await CrateTrack.insertMany([
        {
            userId: djId,
            crateId: crate._id,
            importId: libImport._id,
            position: 0,
            fingerprint: buildTrackFingerprint("Kaytranada", "Midnight Groove"),
            title: "Midnight Groove",
            artist: "Kaytranada",
            normalizedArtist: "kaytranada",
            genre: "House",
            normalizedGenre: "house",
            bpm: 122,
            camelotKey: "8A",
            spotifyTrackId: "t-anthem",
        },
        {
            userId: djId,
            crateId: crate._id,
            importId: libImport._id,
            position: 1,
            fingerprint: buildTrackFingerprint("Disclosure", "Deep Velvet"),
            title: "Deep Velvet",
            artist: "Disclosure",
            normalizedArtist: "disclosure",
            genre: "House",
            normalizedGenre: "house",
            bpm: 126,
            camelotKey: "8A",
            spotifyTrackId: "t-gem",
        },
    ]);

    await Tracklist.create({
        userId: djId,
        title: "Warmup Essentials",
        visibility: "private",
        tracks: [{ title: "Midnight Groove", artist: "Kaytranada", bpm: 122, key: "8A" }],
    });

    return { rooms: [room1, room2, room3] };
}

describe("Weekly Deep Insights API & Service", () => {
    describe("Authorization and validation", () => {
        it("rejects unauthenticated requests with 401 and cross-user requests with 403", async () => {
            const djA = await createUser("deep_dj_a");
            const djB = await createUser("deep_dj_b");

            const unauthGet = await request(app).get(`/api/analytics/${djA._id}/deep-insights`);
            expect(unauthGet.status).toBe(401);

            const unauthPost = await request(app).post(
                `/api/analytics/${djA._id}/deep-insights/generate`,
            );
            expect(unauthPost.status).toBe(401);

            const forbiddenGet = await request(app)
                .get(`/api/analytics/${djA._id}/deep-insights`)
                .set("Cookie", [makeCookie(djB._id.toString())]);
            expect(forbiddenGet.status).toBe(403);

            const forbiddenPost = await request(app)
                .post(`/api/analytics/${djA._id}/deep-insights/generate`)
                .set("Cookie", [makeCookie(djB._id.toString())]);
            expect(forbiddenPost.status).toBe(403);

            const invalidUser = await request(app)
                .get("/api/analytics/not-valid/deep-insights")
                .set("Cookie", [makeCookie(djA._id.toString())]);
            expect(invalidUser.status).toBe(400);

            const missingUser = await request(app)
                .get(`/api/analytics/${new mongoose.Types.ObjectId()}/deep-insights`)
                .set("Cookie", [makeCookie(djA._id.toString())]);
            expect(missingUser.status).toBe(404);
        });
    });

    describe("Comprehensive deterministic analytics & snapshot persistence", () => {
        it("computes habits, events, experiences, music DNA, crate bridge, and persists snapshots", async () => {
            delete process.env.OPENAI_API_KEY;
            config.openai_api_key = undefined;

            const dj = await createUser("deep_metrics_dj");
            await seedRichDjDataset(dj._id);

            const initialRes = await request(app)
                .get(`/api/analytics/${dj._id}/deep-insights`)
                .set("Cookie", [makeCookie(dj._id.toString())]);

            expect(initialRes.status).toBe(200);
            expect(initialRes.body.latestReport).toBeNull();
            expect(initialRes.body.history).toEqual([]);
            expect(initialRes.body.cooldown.canGenerate).toBe(true);
            expect(initialRes.body.cooldown.enforced).toBe(false);

            const genRes = await request(app)
                .post(`/api/analytics/${dj._id}/deep-insights/generate`)
                .set("Cookie", [makeCookie(dj._id.toString())]);

            expect(genRes.status).toBe(201);
            expect(genRes.body.success).toBe(true);

            const report = genRes.body.report;
            expect(report.aiStatus).toBe("disabled");
            expect(report.synthesis.headline).toBeTruthy();
            expect(report.synthesis.keyDiscoveries.length).toBeGreaterThanOrEqual(3);
            expect(report.synthesis.nextSetPlaybook.length).toBeGreaterThanOrEqual(3);
            expect(report.synthesis.bookingPitch).toContain("@deep_metrics_dj");

            // Overview
            const { overview, habits, events, experiences, musicDna } = report.metrics;
            expect(overview.roomsHosted).toBe(3);
            expect(overview.completedRooms).toBe(3);
            expect(overview.requestsReceived).toBe(10);
            expect(overview.requestsPlayed).toBe(6);
            expect(overview.requestsRejected).toBe(3);
            expect(overview.playRate).toBe(60);
            expect(overview.momentum.recentRooms).toBe(2);
            expect(overview.momentum.priorRooms).toBe(1);
            expect(overview.momentum.roomsDelta).toBe(1);
            expect(overview.scorecard.overall).toBeGreaterThan(0);
            expect(overview.archetype.title).toBeTruthy();

            // Habits (4 requests land in hour 0 UTC: 00:05, 00:15, 00:35, 00:40)
            expect(habits.signatureDay).toBeTruthy();
            expect(habits.peakHourUtc).toBe(0);
            expect(habits.chronoProfile).toBe("Late-Night Headliner");
            expect(habits.decisionTiming.sampleSize).toBe(6);
            expect(habits.decisionTiming.medianMinutesToPlay).toBeGreaterThan(0);
            expect(habits.decisionTiming.fastestDropMinutes).toBe(6);
            expect(habits.cadence.avgRoomDurationMinutes).toBe(140);
            expect(habits.explicitPolicy.cleanRoomsCount).toBe(1);
            expect(habits.explicitPolicy.explicitAllowedRoomsCount).toBe(2);

            // Events & 4-phase set arc
            expect(events.setPhases).toHaveLength(4);
            const totalPhaseReqs = events.setPhases.reduce(
                (s: number, p: any) => s + p.requestsReceived,
                0,
            );
            expect(totalPhaseReqs).toBe(10);
            expect(events.highlights.biggestCrowdRoom?.roomCode).toBe("DI003");
            expect(events.highlights.longestSetRoom?.roomCode).toBe("DI002");
            expect(events.roomPerformance).toHaveLength(3);

            // Experiences
            expect(experiences.consensus.highVotePlayRate).toBeGreaterThan(
                experiences.consensus.singleVotePlayRate,
            );
            expect(experiences.consensus.missedAnthems[0]?.spotifyTrackId).toBe("t-missed");
            expect(experiences.consensus.missedAnthems[0]?.totalVotes).toBe(16);
            expect(experiences.guestRetention.returningVisitors).toBe(2);
            expect(experiences.guestRetention.maxRoomsByOneGuest).toBe(3);
            expect(experiences.guestRetention.powerVotersCount).toBe(1);
            expect(experiences.guestRetention.avgDwellMinutes).toBeGreaterThan(40);
            expect(experiences.eraProfile.listeningAge).toBeGreaterThanOrEqual(18);
            expect(experiences.eraProfile.decades.length).toBeGreaterThanOrEqual(2);
            expect(experiences.signatureOpeners[0]?.spotifyTrackId).toBe("t-anthem");

            // Music DNA & Crate Bridge
            expect(musicDna.provenAnthems[0]?.spotifyTrackId).toBe("t-anthem");
            expect(musicDna.provenAnthems[0]?.roomCount).toBe(3);
            expect(musicDna.mostReliableArtists[0]?.artist).toBe("Kaytranada");
            expect(musicDna.mostSkippedArtists.map((a: any) => a.artist)).toEqual(
                expect.arrayContaining(["Fred again..", "Skipped Artist"]),
            );
            expect(musicDna.crateBridge.hasLibrary).toBe(true);
            expect(musicDna.crateBridge.totalCrates).toBe(1);
            expect(musicDna.crateBridge.libraryOverlapRate).toBe(40); // 4 of 10 requests matched
            expect(musicDna.crateBridge.avgCrateBpm).toBe(124);
            expect(musicDna.crateBridge.dominantCamelotKey).toBe("8A");
            expect(musicDna.crateBridge.tracklistCount).toBe(1);
            expect(
                musicDna.crateBridge.crateGaps.some((g: any) => g.spotifyTrackId === "t-missed"),
            ).toBe(true);

            // Second GET returns the latest report + history
            const fetchedRes = await request(app)
                .get(`/api/analytics/${dj._id}/deep-insights`)
                .set("Cookie", [makeCookie(dj._id.toString())]);

            expect(fetchedRes.status).toBe(200);
            expect(fetchedRes.body.latestReport._id).toBe(report._id);
            expect(fetchedRes.body.history).toHaveLength(1);

            // Fetch specific historical snapshot by ID + verify IDOR protection
            const byIdRes = await request(app)
                .get(`/api/analytics/${dj._id}/deep-insights/${report._id}`)
                .set("Cookie", [makeCookie(dj._id.toString())]);
            expect(byIdRes.status).toBe(200);
            expect(byIdRes.body.report._id).toBe(report._id);

            const otherDj = await createUser("other_snapshot_dj");
            const idorRes = await request(app)
                .get(`/api/analytics/${otherDj._id}/deep-insights/${report._id}`)
                .set("Cookie", [makeCookie(otherDj._id.toString())]);
            expect(idorRes.status).toBe(404);
        });
    });

    describe("Weekly 1x/week production cooldown enforcement", () => {
        it("enforces once-every-7-days limit in production and unlocks after 7 days", async () => {
            delete process.env.OPENAI_API_KEY;
            config.openai_api_key = undefined;
            process.env.NODE_ENV = "production";
            config.node_env = "production";

            const dj = await createUser("prod_weekly_dj");

            // First generation in production succeeds
            const first = await request(app)
                .post(`/api/analytics/${dj._id}/deep-insights/generate`)
                .set("Cookie", [makeCookie(dj._id.toString())]);

            expect(first.status).toBe(201);
            expect(first.body.cooldown.enforced).toBe(true);
            expect(first.body.cooldown.cooldownDays).toBe(7);
            expect(first.body.cooldown.canGenerate).toBe(false);
            expect(first.body.cooldown.remainingMs).toBeGreaterThan(0);
            expect(first.body.cooldown.nextAvailableAt).toBeTruthy();

            // Immediate second attempt in production is blocked with 429
            const second = await request(app)
                .post(`/api/analytics/${dj._id}/deep-insights/generate`)
                .set("Cookie", [makeCookie(dj._id.toString())]);

            expect(second.status).toBe(429);
            expect(second.body.success).toBe(false);
            expect(second.body.code).toBe("WEEKLY_INSIGHTS_COOLDOWN");
            expect(second.body.cooldown.canGenerate).toBe(false);
            expect(second.body.latestReportId).toBe(first.body.report._id);

            // Backdate the stored report by 8 days -> generation unlocks!
            const eightDaysAgo = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000);
            await DeepInsightsReport.updateOne(
                { _id: first.body.report._id },
                { $set: { generatedAt: eightDaysAgo } },
            );

            const third = await request(app)
                .post(`/api/analytics/${dj._id}/deep-insights/generate`)
                .set("Cookie", [makeCookie(dj._id.toString())]);

            expect(third.status).toBe(201);
            expect(third.body.report._id).not.toBe(first.body.report._id);
            expect(third.body.cooldown.canGenerate).toBe(false);
        });

        it("allows unlimited regeneration outside production while keeping snapshot history", async () => {
            delete process.env.OPENAI_API_KEY;
            config.openai_api_key = undefined;
            process.env.NODE_ENV = "development";
            config.node_env = "development";

            const dj = await createUser("dev_unlimited_dj");

            const first = await request(app)
                .post(`/api/analytics/${dj._id}/deep-insights/generate`)
                .set("Cookie", [makeCookie(dj._id.toString())]);
            expect(first.status).toBe(201);
            expect(first.body.cooldown.enforced).toBe(false);
            expect(first.body.cooldown.canGenerate).toBe(true);

            const second = await request(app)
                .post(`/api/analytics/${dj._id}/deep-insights/generate`)
                .set("Cookie", [makeCookie(dj._id.toString())]);
            expect(second.status).toBe(201);

            const listRes = await request(app)
                .get(`/api/analytics/${dj._id}/deep-insights`)
                .set("Cookie", [makeCookie(dj._id.toString())]);
            expect(listRes.body.history).toHaveLength(2);
        });
    });

    describe("AI synthesis integration and fallback resilience", () => {
        it("stores AI synthesis when OpenAI responds with valid schema JSON", async () => {
            const dj = await createUser("ai_ready_dj");
            await seedRichDjDataset(dj._id);

            const mockAiPayload = {
                headline: "Your Friday rooftop crowds lock in fast and reward harmonic house cuts.",
                archetypeNarrative:
                    "You convert high-vote picks rapidly while keeping a tight crate-to-floor pulse.",
                keyDiscoveries: [
                    {
                        category: "Habits",
                        title: "Sub-10 Minute Peak Response",
                        insight: "Your fastest accepted tracks hit the speakers in 6 minutes.",
                        impact: "high",
                    },
                    {
                        category: "Experiences",
                        title: "Repeat Floor Superfans",
                        insight: "Multiple guests followed your rooms across consecutive events.",
                        impact: "high",
                    },
                    {
                        category: "Crate Strategy",
                        title: "High-Vote Crate Gaps Ready",
                        insight: "Adding top unplayed requests closes your crate overlap gap.",
                        impact: "medium",
                    },
                ],
                blindSpots: [
                    "Unplayed Banger collected 16 votes across two rooms without dropping.",
                    "Skipped Artist keeps showing up without making the speakers.",
                ],
                nextSetPlaybook: [
                    {
                        step: "Add Unplayed Banger to your Peak House crate.",
                        rationale: "16 crowd votes prove reliable peak-hour payoff.",
                    },
                    {
                        step: "Keep opening with Midnight Groove.",
                        rationale: "It anchored all 3 rooms with strong early engagement.",
                    },
                    {
                        step: "Tag clean edits for corporate rooftop sets.",
                        rationale: "Protects your explicit policy without losing energy.",
                    },
                ],
                bookingPitch:
                    "@ai_ready_dj packs interactive rooms with returning fans and a 60% request-sync rate backed by verified live telemetry.",
            };

            const mockFetch = vi.fn().mockResolvedValue({
                ok: true,
                status: 200,
                json: async () => ({
                    model: "gpt-5-mini",
                    output_text: JSON.stringify(mockAiPayload),
                    usage: {
                        input_tokens: 940,
                        output_tokens: 410,
                        total_tokens: 1350,
                    },
                }),
            }) as unknown as typeof fetch;

            const result = await generateDeepInsightsForUser(dj._id, {
                enforceWeeklyLimit: false,
                aiOptions: {
                    apiKey: "test-openai-key",
                    model: "gpt-5-mini",
                    fetchImpl: mockFetch,
                },
            });

            expect(mockFetch).toHaveBeenCalledTimes(1);
            expect(result.report.aiStatus).toBe("ready");
            expect(result.report.aiModel).toBe("gpt-5-mini");
            expect(result.report.aiInsight?.headline).toBe(mockAiPayload.headline);
            expect(result.report.synthesis.headline).toBe(mockAiPayload.headline);
            expect(result.aiAllowance.creditsUsed).toBe(15);
            expect(result.aiAllowance.creditsRemaining).toBe(15);
            expect(result.aiAllowance.insightsUsed).toBe(1);

            // Verify usage feeds directly into GET /api/usage/summary (quotas, tokens, daily bar, feature allowance, recent activity).
            const usageRes = await request(app)
                .get("/api/usage/summary?range=7d")
                .set("Cookie", [makeCookie(dj._id.toString())])
                .expect(200);

            const usage = usageRes.body.usage;
            expect(usage.quotas.aiInsights).toMatchObject({
                used: 1,
                limit: 3,
                remaining: 2,
            });
            expect(usage.quotas.aiCredits).toMatchObject({
                used: 15,
                limit: 30,
                remaining: 15,
                tokensUsed: 1350,
                inputTokens: 940,
                outputTokens: 410,
            });
            const deepFeature = usage.featureAllowance.find(
                (f: { key: string }) => f.key === "deep_weekly_insight",
            );
            expect(deepFeature).toMatchObject({
                status: "live",
                creditsPerRun: 15,
                runsUsedInWindow: 1,
                creditsUsedInWindow: 15,
                remainingRunsInWindow: 1,
            });
            const totalChartInsights = usage.dailySeries.reduce(
                (sum: number, day: { insightsCreated: number }) => sum + day.insightsCreated,
                0,
            );
            const totalChartCredits = usage.dailySeries.reduce(
                (sum: number, day: { aiCreditsUsed: number }) => sum + day.aiCreditsUsed,
                0,
            );
            expect(totalChartInsights).toBe(1);
            expect(totalChartCredits).toBe(15);
            expect(usage.recentEvents[0]).toMatchObject({
                type: "ai_deep_weekly_insight",
                credits: 15,
                tokensTotal: 1350,
                status: "completed",
                resourceLabel: "Weekly Deep Insights",
            });
        });

        it("blocks OpenAI synthesis and logs a blocked usage event when account AI credits are exhausted", async () => {
            const dj = await createUser("ai_limit_dj");
            await seedRichDjDataset(dj._id);

            // Exhaust 20 of 30 Free AI credits with two recap insights -> only 10 credits left (< 15 required).
            await UsageEvent.insertMany([
                {
                    userId: dj._id,
                    type: "ai_recap_insight",
                    category: "ai",
                    credits: 10,
                    tokens: { input: 300, output: 100, total: 400 },
                    status: "completed",
                    planAtEvent: "free",
                    resourceLabel: "Night 1",
                },
                {
                    userId: dj._id,
                    type: "ai_recap_insight",
                    category: "ai",
                    credits: 10,
                    tokens: { input: 300, output: 100, total: 400 },
                    status: "completed",
                    planAtEvent: "free",
                    resourceLabel: "Night 2",
                },
            ]);

            const fetchSpy = vi.fn();

            const result = await generateDeepInsightsForUser(dj._id, {
                enforceWeeklyLimit: false,
                aiOptions: {
                    apiKey: "test-openai-key",
                    fetchImpl: fetchSpy as unknown as typeof fetch,
                },
            });

            expect(fetchSpy).not.toHaveBeenCalled();
            expect(result.report.aiStatus).toBe("limit_reached");
            expect(result.report.aiInsight).toBeNull();
            expect(result.report.aiError).toContain("Not enough AI credits");
            expect(result.report.synthesis.headline).toBeTruthy();

            const blockedEvent = await UsageEvent.findOne({
                userId: dj._id,
                type: "ai_deep_weekly_insight",
            }).lean();
            expect(blockedEvent).toMatchObject({
                status: "blocked",
                credits: 0,
            });
        });

        it("falls back gracefully to deterministic synthesis and charges zero credits when OpenAI fails", async () => {
            const dj = await createUser("ai_fallback_dj");
            await seedRichDjDataset(dj._id);

            const failingFetch = vi.fn().mockResolvedValue({
                ok: false,
                status: 503,
                json: async () => ({ error: { message: "Upstream service overloaded" } }),
            }) as unknown as typeof fetch;

            const result = await generateDeepInsightsForUser(dj._id, {
                enforceWeeklyLimit: false,
                aiOptions: {
                    apiKey: "test-openai-key",
                    fetchImpl: failingFetch,
                },
            });

            expect(result.report.aiStatus).toBe("failed");
            expect(result.report.aiInsight).toBeNull();
            expect(result.report.synthesis.headline).toBeTruthy();
            expect(result.report.synthesis.keyDiscoveries.length).toBeGreaterThanOrEqual(3);
            expect(result.aiAllowance.creditsUsed).toBe(0);

            const failedEvent = await UsageEvent.findOne({
                userId: dj._id,
                type: "ai_deep_weekly_insight",
            }).lean();
            expect(failedEvent).toMatchObject({
                status: "failed",
                credits: 0,
            });
        });
    });
});

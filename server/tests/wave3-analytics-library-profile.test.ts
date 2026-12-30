import { describe, expect, it } from "vitest";
import request from "supertest";
import mongoose, { Types } from "mongoose";
import jwt from "jsonwebtoken";
import { app } from "../src/app";
import User from "../src/models/user.model";
import Room from "../src/models/room.model";
import SongRequest from "../src/models/request.model";
import {
    computeMixFit,
    evaluateCamelotCompatibility,
    ingestLibraryMetadata,
} from "../src/services/library-import.service";

const JWT_SECRET = "testsecretjwt_supersecure_32bytes_1234567";

const makeCookie = (userId: string) => {
    const token = jwt.sign({ userId }, JWT_SECRET);
    return `jwt=${token}`;
};

const createUser = async (username: string, overrides: Record<string, unknown> = {}) =>
    User.create({
        username,
        email: `${username}@example.com`,
        password: "password123",
        hasUsername: true,
        ...overrides,
    });

const makeTrack = (
    id: string,
    title: string,
    artist: string,
    options: { durationMs?: number; albumArtUrl?: string | null } = {},
) => ({
    spotifyTrackId: id,
    title,
    artist,
    albumArtUrl:
        options.albumArtUrl === undefined
            ? `https://example.com/art/${id}.jpg`
            : options.albumArtUrl ?? undefined,
    spotifyLink: `https://open.spotify.com/track/${id}`,
    spotifyURI: `spotify:track:${id}`,
    ...(options.durationMs !== undefined ? { durationMs: options.durationMs } : {}),
});

const DAY_MS = 86_400_000;

describe("Wave 3: Analytics Overview, Crate Gaps, Library Search, Anchor Mix Fit, and Profile/History", () => {
    describe("GET /api/analytics/:userId/overview", () => {
        it("enforces auth, ownership, and range validation", async () => {
            const dj = await createUser("ov_owner");
            const other = await createUser("ov_other");

            await request(app).get(`/api/analytics/${dj._id}/overview`).expect(401);

            await request(app)
                .get(`/api/analytics/${dj._id}/overview`)
                .set("Cookie", [makeCookie(other._id.toString())])
                .expect(403);

            await request(app)
                .get("/api/analytics/not-a-valid-id/overview")
                .set("Cookie", [makeCookie(dj._id.toString())])
                .expect(400);

            const invalidRange = await request(app)
                .get(`/api/analytics/${dj._id}/overview?range=1y`)
                .set("Cookie", [makeCookie(dj._id.toString())]);
            expect(invalidRange.status).toBe(400);
            expect(invalidRange.body).toMatchObject({
                success: false,
                error: "Invalid range",
            });
        });

        it("computes current, previous, and deltas for 7d, 30d, 90d, and returns null previous/deltas for all", async () => {
            const dj = await createUser("ov_metrics_dj");
            const now = Date.now();

            const [recentRoom1, recentRoom2, prev7dRoom, prev30dRoom, oldRoom] = await Promise.all([
                Room.collection.insertOne({
                    roomName: "Recent Set 1",
                    roomDescription: "2 days ago",
                    roomCode: "OV001",
                    roomCreator: dj._id,
                    active: false,
                    createdAt: new Date(now - 2 * DAY_MS),
                    updatedAt: new Date(now - 2 * DAY_MS),
                }),
                Room.collection.insertOne({
                    roomName: "Recent Set 2",
                    roomDescription: "4 days ago",
                    roomCode: "OV002",
                    roomCreator: dj._id,
                    active: false,
                    createdAt: new Date(now - 4 * DAY_MS),
                    updatedAt: new Date(now - 4 * DAY_MS),
                }),
                Room.collection.insertOne({
                    roomName: "Prior Week Set",
                    roomDescription: "10 days ago",
                    roomCode: "OV003",
                    roomCreator: dj._id,
                    active: false,
                    createdAt: new Date(now - 10 * DAY_MS),
                    updatedAt: new Date(now - 10 * DAY_MS),
                }),
                Room.collection.insertOne({
                    roomName: "Prior Month Set",
                    roomDescription: "40 days ago",
                    roomCode: "OV004",
                    roomCreator: dj._id,
                    active: false,
                    createdAt: new Date(now - 40 * DAY_MS),
                    updatedAt: new Date(now - 40 * DAY_MS),
                }),
                Room.collection.insertOne({
                    roomName: "Archive Set",
                    roomDescription: "120 days ago",
                    roomCode: "OV005",
                    roomCreator: dj._id,
                    active: false,
                    createdAt: new Date(now - 120 * DAY_MS),
                    updatedAt: new Date(now - 120 * DAY_MS),
                }),
            ]);

            await SongRequest.insertMany(
                [
                    // Within current 7d: 4 requests, 3 played, 10 votes, 600_000ms (10 min)
                    {
                        roomId: recentRoom1.insertedId,
                        status: "played",
                        votes: 4,
                        createdAt: new Date(now - 1 * DAY_MS),
                        playedAt: new Date(now - 1 * DAY_MS),
                        track: makeTrack("ov-1", "Track 1", "Artist A", { durationMs: 240_000 }),
                    },
                    {
                        roomId: recentRoom1.insertedId,
                        status: "played",
                        votes: 2,
                        createdAt: new Date(now - 2 * DAY_MS),
                        playedAt: new Date(now - 2 * DAY_MS),
                        track: makeTrack("ov-2", "Track 2", "Artist A", { durationMs: 180_000 }),
                    },
                    {
                        roomId: recentRoom2.insertedId,
                        status: "played",
                        votes: 3,
                        createdAt: new Date(now - 3 * DAY_MS),
                        playedAt: new Date(now - 3 * DAY_MS),
                        track: makeTrack("ov-3", "Track 3", "Artist B", { durationMs: 180_000 }),
                    },
                    {
                        roomId: recentRoom2.insertedId,
                        status: "rejected",
                        votes: 1,
                        createdAt: new Date(now - 4 * DAY_MS),
                        track: makeTrack("ov-4", "Track 4", "Artist B", { durationMs: 300_000 }),
                    },
                    // Within previous 7d (10 days ago): 2 requests, 1 played, 5 votes, 300_000ms (5 min)
                    {
                        roomId: prev7dRoom.insertedId,
                        status: "played",
                        votes: 3,
                        createdAt: new Date(now - 10 * DAY_MS),
                        playedAt: new Date(now - 10 * DAY_MS),
                        track: makeTrack("ov-5", "Track 5", "Artist C", { durationMs: 300_000 }),
                    },
                    {
                        roomId: prev7dRoom.insertedId,
                        status: "pending",
                        votes: 2,
                        createdAt: new Date(now - 11 * DAY_MS),
                        track: makeTrack("ov-6", "Track 6", "Artist C", { durationMs: 240_000 }),
                    },
                    // Within previous 30d (40 days ago): 1 request, 1 played, 8 votes, 240_000ms (4 min)
                    {
                        roomId: prev30dRoom.insertedId,
                        status: "played",
                        votes: 8,
                        createdAt: new Date(now - 40 * DAY_MS),
                        playedAt: new Date(now - 40 * DAY_MS),
                        track: makeTrack("ov-7", "Track 7", "Artist D", { durationMs: 240_000 }),
                    },
                    // Older than 90d (120 days ago): 1 request, 0 played, 4 votes
                    {
                        roomId: oldRoom.insertedId,
                        status: "rejected",
                        votes: 4,
                        createdAt: new Date(now - 120 * DAY_MS),
                        track: makeTrack("ov-8", "Track 8", "Artist E", { durationMs: 200_000 }),
                    },
                ],
                { timestamps: false } as any,
            );

            const cookie = makeCookie(dj._id.toString());

            // 7d range
            const res7d = await request(app)
                .get(`/api/analytics/${dj._id}/overview?range=7d`)
                .set("Cookie", [cookie])
                .expect(200);

            expect(res7d.body.success).toBe(true);
            expect(res7d.body.range).toBe("7d");
            expect(res7d.body.current).toEqual({
                totalRooms: 2,
                totalRequests: 4,
                totalPlayedRequests: 3,
                totalVotes: 10,
                playRate: 75,
                totalMinutesPlayed: 10,
            });
            expect(res7d.body.previous).toEqual({
                totalRooms: 1,
                totalRequests: 2,
                totalPlayedRequests: 1,
                totalVotes: 5,
                playRate: 50,
                totalMinutesPlayed: 5,
            });
            expect(res7d.body.deltas).toEqual({
                rooms: { current: 2, previous: 1, change: 1, percentChange: 100 },
                requests: { current: 4, previous: 2, change: 2, percentChange: 100 },
                playedRequests: { current: 3, previous: 1, change: 2, percentChange: 200 },
                votes: { current: 10, previous: 5, change: 5, percentChange: 100 },
                minutesPlayed: { current: 10, previous: 5, change: 5, percentChange: 100 },
            });

            // Default range (30d): current includes recent 7d + 10d ago (3 rooms, 6 req, 4 played, 15 votes, 15 min)
            // previous 30d includes 40d ago (1 room, 1 req, 1 played, 8 votes, 4 min)
            const res30d = await request(app)
                .get(`/api/analytics/${dj._id}/overview`)
                .set("Cookie", [cookie])
                .expect(200);

            expect(res30d.body.range).toBe("30d");
            expect(res30d.body.current).toEqual({
                totalRooms: 3,
                totalRequests: 6,
                totalPlayedRequests: 4,
                totalVotes: 15,
                playRate: 66.7,
                totalMinutesPlayed: 15,
            });
            expect(res30d.body.previous).toEqual({
                totalRooms: 1,
                totalRequests: 1,
                totalPlayedRequests: 1,
                totalVotes: 8,
                playRate: 100,
                totalMinutesPlayed: 4,
            });
            expect(res30d.body.deltas.requests).toEqual({
                current: 6,
                previous: 1,
                change: 5,
                percentChange: 500,
            });

            // All range: previous and deltas are null
            const resAll = await request(app)
                .get(`/api/analytics/${dj._id}/overview?range=all`)
                .set("Cookie", [cookie])
                .expect(200);

            expect(resAll.body.range).toBe("all");
            expect(resAll.body.current).toEqual({
                totalRooms: 5,
                totalRequests: 8,
                totalPlayedRequests: 5,
                totalVotes: 27,
                playRate: 62.5,
                totalMinutesPlayed: 19,
            });
            expect(resAll.body.previous).toBeNull();
            expect(resAll.body.deltas).toBeNull();
        });
    });

    describe("GET /api/analytics/:userId/crate-gaps", () => {
        it("returns hasLibrary: false before import, then identifies missing tracks sorted and capped at 50", async () => {
            const dj = await createUser("gaps_dj");
            const other = await createUser("gaps_other");
            const cookie = makeCookie(dj._id.toString());

            await request(app).get(`/api/analytics/${dj._id}/crate-gaps`).expect(401);
            await request(app)
                .get(`/api/analytics/${dj._id}/crate-gaps`)
                .set("Cookie", [makeCookie(other._id.toString())])
                .expect(403);

            const room = await Room.create({
                roomName: "Crate Gaps Room",
                roomDescription: "Testing gaps",
                roomCode: "GAP01",
                roomCreator: dj._id,
                active: false,
            });

            const baseTime = new Date("2026-06-05T20:00:00.000Z");
            await SongRequest.insertMany(
                [
                    // Owned via exact match
                    {
                        roomId: room._id,
                        status: "played",
                        votes: 10,
                        createdAt: new Date(baseTime.getTime() + 1_000),
                        track: makeTrack("g-owned-1", "One More Time (Radio Edit)", "Daft Punk"),
                    },
                    // Owned via artist + base-title fallback ("Latch" -> "Latch (Clean)")
                    {
                        roomId: room._id,
                        status: "played",
                        votes: 8,
                        createdAt: new Date(baseTime.getTime() + 2_000),
                        track: makeTrack("g-owned-2", "Latch", "Disclosure, Sam Smith"),
                    },
                    // Missing track #1: 3 requests, 2 played, 12 votes
                    {
                        roomId: room._id,
                        status: "played",
                        votes: 5,
                        createdAt: new Date(baseTime.getTime() + 3_000),
                        track: makeTrack("g-miss-1", "Missing Banger", "Guest Fav"),
                    },
                    {
                        roomId: room._id,
                        status: "played",
                        votes: 4,
                        createdAt: new Date(baseTime.getTime() + 4_000),
                        track: makeTrack("g-miss-1", "Missing Banger", "Guest Fav"),
                    },
                    {
                        roomId: room._id,
                        status: "pending",
                        votes: 3,
                        createdAt: new Date(baseTime.getTime() + 5_000),
                        track: makeTrack("g-miss-1", "Missing Banger", "Guest Fav"),
                    },
                    // Missing track #2: 1 request, 0 played, 25 votes
                    {
                        roomId: room._id,
                        status: "rejected",
                        votes: 25,
                        createdAt: new Date(baseTime.getTime() + 6_000),
                        track: makeTrack("g-miss-2", "High Vote Gap", "Crowd Artist"),
                    },
                    // Missing track #3: 1 request, 0 played, 5 votes
                    {
                        roomId: room._id,
                        status: "pending",
                        votes: 5,
                        createdAt: new Date(baseTime.getTime() + 7_000),
                        track: makeTrack("g-miss-3", "Low Vote Gap", "Another Artist", {
                            albumArtUrl: null,
                        }),
                    },
                ],
                { timestamps: false } as any,
            );

            // Before library import
            const beforeRes = await request(app)
                .get(`/api/analytics/${dj._id}/crate-gaps`)
                .set("Cookie", [cookie])
                .expect(200);
            expect(beforeRes.body).toEqual({
                success: true,
                hasLibrary: false,
                totalUniqueTracks: 5,
                missingCount: 0,
                gaps: [],
            });

            // Import library with One More Time & Latch (Clean)
            await ingestLibraryMetadata(dj._id, {
                source: "serato",
                crates: [
                    {
                        name: "Main Crate",
                        source: "serato_crate",
                        tracks: [
                            { title: "One More Time", artist: "Daft Punk", bpm: 123 },
                            { title: "Latch (Clean)", artist: "Disclosure", bpm: 122 },
                        ],
                    },
                ],
            });

            const afterRes = await request(app)
                .get(`/api/analytics/${dj._id}/crate-gaps`)
                .set("Cookie", [cookie])
                .expect(200);

            expect(afterRes.body.success).toBe(true);
            expect(afterRes.body.hasLibrary).toBe(true);
            expect(afterRes.body.totalUniqueTracks).toBe(5);
            expect(afterRes.body.missingCount).toBe(3);
            expect(afterRes.body.gaps).toHaveLength(3);
            expect(afterRes.body.gaps[0]).toEqual({
                spotifyTrackId: "g-miss-1",
                title: "Missing Banger",
                artist: "Guest Fav",
                albumImage: "https://example.com/art/g-miss-1.jpg",
                requestCount: 3,
                playedCount: 2,
                totalVotes: 12,
                lastRequestedAt: new Date(baseTime.getTime() + 5_000).toISOString(),
            });
            expect(afterRes.body.gaps[1].spotifyTrackId).toBe("g-miss-2");
            expect(afterRes.body.gaps[2]).toMatchObject({
                spotifyTrackId: "g-miss-3",
                albumImage: null,
            });

            // Seed 52 more unique missing tracks to verify cap at 50 while missingCount reflects total
            const extraMissing = Array.from({ length: 52 }, (_, idx) => ({
                roomId: room._id,
                status: "pending",
                votes: 1,
                createdAt: new Date(baseTime.getTime() + (10 + idx) * 1_000),
                track: makeTrack(`g-extra-${idx}`, `Extra Missing ${idx}`, "Extra Artist"),
            }));
            await SongRequest.insertMany(extraMissing, { timestamps: false } as any);

            const cappedRes = await request(app)
                .get(`/api/analytics/${dj._id}/crate-gaps`)
                .set("Cookie", [cookie])
                .expect(200);
            expect(cappedRes.body.totalUniqueTracks).toBe(57);
            expect(cappedRes.body.missingCount).toBe(55);
            expect(cappedRes.body.gaps).toHaveLength(50);
            expect(cappedRes.body.gaps[0].spotifyTrackId).toBe("g-miss-1");
        });
    });

    describe("GET /api/library/tracks", () => {
        it("filters by escaped regex q, bpmMin/bpmMax, key, genre, and supports cursor pagination", async () => {
            const dj = await createUser("lib_search_dj");
            const other = await createUser("lib_search_other");
            const cookie = makeCookie(dj._id.toString());

            await request(app).get("/api/library/tracks").expect(401);

            await ingestLibraryMetadata(dj._id, {
                source: "serato",
                crates: [
                    {
                        name: "Club Tools",
                        source: "serato_crate",
                        tracks: [
                            {
                                title: "Midnight Groove (remix)[1]",
                                artist: "Alpha + Beta",
                                album: "Late Nights",
                                genre: "Deep House",
                                bpm: 124,
                                musicalKey: "Am",
                            },
                            {
                                title: "Sunrise Anthem",
                                artist: "Gamma",
                                album: "Festival Vol. 2",
                                genre: "Tech House",
                                bpm: 128,
                                camelotKey: "8A",
                            },
                            {
                                title: "Slow Jam",
                                artist: "Delta",
                                album: "Afterhours",
                                genre: "R&B",
                                bpm: 92,
                                musicalKey: "Dmaj",
                            },
                            {
                                title: "Fast Breaks",
                                artist: "Epsilon",
                                album: "Jungle Sessions",
                                genre: "Drum+Bass",
                                bpm: 174,
                                musicalKey: "Fm",
                            },
                            {
                                title: "Peak Energy",
                                artist: "Zeta",
                                album: "Club Weapons",
                                genre: "Deep House",
                                bpm: 126,
                                camelotKey: "9A",
                            },
                        ],
                    },
                ],
            });

            // User isolation
            const otherRes = await request(app)
                .get("/api/library/tracks")
                .set("Cookie", [makeCookie(other._id.toString())])
                .expect(200);
            expect(otherRes.body.tracks).toEqual([]);

            // Escaped regex special chars in q
            const regexRes = await request(app)
                .get("/api/library/tracks")
                .query({ q: "(remix)[1]" })
                .set("Cookie", [cookie])
                .expect(200);
            expect(regexRes.body.tracks).toHaveLength(1);
            expect(regexRes.body.tracks[0]).toMatchObject({
                title: "Midnight Groove (remix)[1]",
                crateName: "Club Tools",
                crateSource: "serato_crate",
            });

            // Search by album
            const albumRes = await request(app)
                .get("/api/library/tracks")
                .query({ q: "Festival Vol. 2" })
                .set("Cookie", [cookie])
                .expect(200);
            expect(albumRes.body.tracks).toHaveLength(1);
            expect(albumRes.body.tracks[0].title).toBe("Sunrise Anthem");

            // BPM range filter
            const bpmRes = await request(app)
                .get("/api/library/tracks")
                .query({ bpmMin: "124", bpmMax: "128" })
                .set("Cookie", [cookie])
                .expect(200);
            expect(bpmRes.body.tracks).toHaveLength(3);
            expect(bpmRes.body.tracks.every((t: any) => t.bpm >= 124 && t.bpm <= 128)).toBe(true);

            // Invalid BPM params -> 400
            await request(app)
                .get("/api/library/tracks")
                .query({ bpmMin: "notanumber" })
                .set("Cookie", [cookie])
                .expect(400);
            await request(app)
                .get("/api/library/tracks")
                .query({ bpmMin: "130", bpmMax: "120" })
                .set("Cookie", [cookie])
                .expect(400);

            // Key filter: Camelot ("8a" matches both Am -> 8A and camelotKey 8A) and musical key ("Dmaj" -> 10B)
            const key8aRes = await request(app)
                .get("/api/library/tracks")
                .query({ key: "8a" })
                .set("Cookie", [cookie])
                .expect(200);
            expect(key8aRes.body.tracks).toHaveLength(2);

            const keyDmajRes = await request(app)
                .get("/api/library/tracks")
                .query({ key: "dmaj" })
                .set("Cookie", [cookie])
                .expect(200);
            expect(keyDmajRes.body.tracks).toHaveLength(1);
            expect(keyDmajRes.body.tracks[0].title).toBe("Slow Jam");

            // Genre filter with regex special char "+"
            const genreRes = await request(app)
                .get("/api/library/tracks")
                .query({ genre: "Drum+Bass" })
                .set("Cookie", [cookie])
                .expect(200);
            expect(genreRes.body.tracks).toHaveLength(1);
            expect(genreRes.body.tracks[0].title).toBe("Fast Breaks");

            // Combined q + key + genre + bpm
            const combinedRes = await request(app)
                .get("/api/library/tracks")
                .query({ q: "Alpha + Beta", key: "8A", genre: "Deep House", bpmMin: "120", bpmMax: "125" })
                .set("Cookie", [cookie])
                .expect(200);
            expect(combinedRes.body.tracks).toHaveLength(1);
            expect(combinedRes.body.tracks[0].title).toBe("Midnight Groove (remix)[1]");

            // Stable cursor pagination (walk all 5 tracks, limit=2)
            const seenIds: string[] = [];
            let cursor: string | null = null;
            let pages = 0;
            do {
                const pageRes: request.Response = await request(app)
                    .get("/api/library/tracks")
                    .query(cursor ? { limit: "2", cursor } : { limit: "2" })
                    .set("Cookie", [cookie])
                    .expect(200);
                pages += 1;
                for (const track of pageRes.body.tracks) {
                    seenIds.push(track._id);
                }
                cursor = pageRes.body.pagination.nextCursor;
                if (pages < 3) {
                    expect(pageRes.body.pagination.hasMore).toBe(true);
                    expect(cursor).toBeTruthy();
                } else {
                    expect(pageRes.body.pagination.hasMore).toBe(false);
                    expect(cursor).toBeNull();
                }
            } while (cursor);

            expect(pages).toBe(3);
            expect(seenIds).toHaveLength(5);
            expect(new Set(seenIds).size).toBe(5);

            // Malformed cursor -> 400
            await request(app)
                .get("/api/library/tracks")
                .query({ cursor: "bad-cursor" })
                .set("Cookie", [cookie])
                .expect(400);
        });
    });

    describe("Camelot Wheel Helper & POST /api/library/match with anchorTrack", () => {
        it("evaluates Camelot wheel compatibility accurately across all transition types", () => {
            expect(evaluateCamelotCompatibility("8A", "8A")).toBe("exact");
            expect(evaluateCamelotCompatibility("8a", "Am")).toBe("exact");
            expect(evaluateCamelotCompatibility("8A", "7A")).toBe("adjacent");
            expect(evaluateCamelotCompatibility("8A", "9A")).toBe("adjacent");
            expect(evaluateCamelotCompatibility("12A", "1A")).toBe("adjacent");
            expect(evaluateCamelotCompatibility("1A", "12A")).toBe("adjacent");
            expect(evaluateCamelotCompatibility("8A", "8B")).toBe("relative");
            expect(evaluateCamelotCompatibility("10B", "10A")).toBe("relative");
            expect(evaluateCamelotCompatibility("8A", "10A")).toBe("energy_boost");
            expect(evaluateCamelotCompatibility("11A", "1A")).toBe("energy_boost");
            expect(evaluateCamelotCompatibility("12B", "2B")).toBe("energy_boost");
            expect(evaluateCamelotCompatibility("8A", "6A")).toBe("clash");
            expect(evaluateCamelotCompatibility("8A", "9B")).toBe("clash");
            expect(evaluateCamelotCompatibility("8A", "3B")).toBe("clash");
            expect(evaluateCamelotCompatibility("8A", null)).toBe("unknown");
            expect(evaluateCamelotCompatibility(null, "8A")).toBe("unknown");
            expect(evaluateCamelotCompatibility("not-a-key", "8A")).toBe("unknown");

            // Composite score sanity & monotonicity
            const emptyFit = computeMixFit({
                anchorBpm: null,
                anchorCamelotKey: null,
                candidateBpm: null,
                candidateCamelotKey: null,
                sharedCrateCount: 0,
            });
            expect(emptyFit).toEqual({
                bpmDelta: null,
                camelotCompatibility: "unknown",
                sharedCrateCount: 0,
                score: null,
            });

            const exactShared = computeMixFit({
                anchorBpm: 124,
                anchorCamelotKey: "8A",
                candidateBpm: 124,
                candidateCamelotKey: "8A",
                sharedCrateCount: 2,
            });
            const clashFar = computeMixFit({
                anchorBpm: 124,
                anchorCamelotKey: "8A",
                candidateBpm: 144,
                candidateCamelotKey: "3B",
                sharedCrateCount: 0,
            });
            expect(exactShared.score).toBe(100);
            expect(clashFar.score).toBeLessThan(30);
        });

        it("enriches POST /api/library/match with mixFit when anchorTrack is provided while preserving legacy output when omitted", async () => {
            const dj = await createUser("mixfit_dj");
            const cookie = makeCookie(dj._id.toString());

            await ingestLibraryMetadata(dj._id, {
                source: "serato",
                crates: [
                    {
                        name: "Peak Hour",
                        source: "serato_crate",
                        tracks: [
                            { title: "Anchor Song", artist: "DJ Anchor", bpm: 124, camelotKey: "8A" },
                            { title: "Exact Fit", artist: "Artist 1", bpm: 124, camelotKey: "8A" },
                            { title: "Adjacent Fit", artist: "Artist 2", bpm: 126, camelotKey: "9A" },
                            { title: "Energy Boost", artist: "Artist 3", bpm: 128, camelotKey: "10A" },
                        ],
                    },
                    {
                        name: "Late Night",
                        source: "serato_crate",
                        tracks: [
                            { title: "Anchor Song", artist: "DJ Anchor", bpm: 124, camelotKey: "8A" },
                            { title: "Exact Fit", artist: "Artist 1", bpm: 124, camelotKey: "8A" },
                            { title: "Relative Key", artist: "Artist 4", bpm: 122, camelotKey: "8B" },
                        ],
                    },
                    {
                        name: "Warmup",
                        source: "serato_crate",
                        tracks: [
                            { title: "Clash Track", artist: "Artist 5", bpm: 100, camelotKey: "3B" },
                        ],
                    },
                ],
            });

            const candidates = [
                { id: "c-exact", title: "Exact Fit", artist: "Artist 1" },
                { id: "c-adj", title: "Adjacent Fit", artist: "Artist 2" },
                { id: "c-boost", title: "Energy Boost", artist: "Artist 3" },
                { id: "c-rel", title: "Relative Key", artist: "Artist 4" },
                { id: "c-clash", title: "Clash Track", artist: "Artist 5" },
                { id: "c-miss", title: "Not In Crate", artist: "Nobody" },
            ];

            // Without anchorTrack -> legacy shape (no mixFit property)
            const legacyRes = await request(app)
                .post("/api/library/match")
                .set("Cookie", [cookie])
                .send({ tracks: candidates })
                .expect(200);
            expect(legacyRes.body.matches["c-exact"]).not.toHaveProperty("mixFit");
            expect(legacyRes.body.matches["c-miss"]).not.toHaveProperty("mixFit");

            // With anchorTrack resolved from library
            const withLibraryAnchor = await request(app)
                .post("/api/library/match")
                .set("Cookie", [cookie])
                .send({
                    tracks: candidates,
                    anchorTrack: { title: "Anchor Song", artist: "DJ Anchor" },
                })
                .expect(200);

            expect(withLibraryAnchor.body.matches["c-exact"].mixFit).toEqual({
                bpmDelta: 0,
                camelotCompatibility: "exact",
                sharedCrateCount: 2,
                score: 100,
            });
            expect(withLibraryAnchor.body.matches["c-adj"].mixFit).toMatchObject({
                bpmDelta: 2,
                camelotCompatibility: "adjacent",
                sharedCrateCount: 1,
            });
            expect(withLibraryAnchor.body.matches["c-boost"].mixFit).toMatchObject({
                bpmDelta: 4,
                camelotCompatibility: "energy_boost",
                sharedCrateCount: 1,
            });
            expect(withLibraryAnchor.body.matches["c-rel"].mixFit).toMatchObject({
                bpmDelta: -2,
                camelotCompatibility: "relative",
                sharedCrateCount: 1,
            });
            expect(withLibraryAnchor.body.matches["c-clash"].mixFit).toMatchObject({
                bpmDelta: -24,
                camelotCompatibility: "clash",
                sharedCrateCount: 0,
            });
            expect(withLibraryAnchor.body.matches["c-exact"].mixFit.score).toBeGreaterThan(
                withLibraryAnchor.body.matches["c-clash"].mixFit.score,
            );
            expect(withLibraryAnchor.body.matches["c-miss"].mixFit).toEqual({
                bpmDelta: null,
                camelotCompatibility: "unknown",
                sharedCrateCount: 0,
                score: null,
            });

            // With fallback BPM/key when anchorTrack is not in library
            const withFallbackAnchor = await request(app)
                .post("/api/library/match")
                .set("Cookie", [cookie])
                .send({
                    tracks: [{ id: "c-exact", title: "Exact Fit", artist: "Artist 1" }],
                    anchorTrack: {
                        title: "External Deck Track",
                        artist: "Unimported Artist",
                        bpm: 120,
                        key: "Dm", // 7A -> adjacent to 8A
                    },
                })
                .expect(200);

            expect(withFallbackAnchor.body.matches["c-exact"].mixFit).toMatchObject({
                bpmDelta: 4,
                camelotCompatibility: "adjacent",
                sharedCrateCount: 0,
            });
            expect(withFallbackAnchor.body.matches["c-exact"].mixFit.score).toBeTypeOf("number");

            // Invalid anchorTrack -> 400
            await request(app)
                .post("/api/library/match")
                .set("Cookie", [cookie])
                .send({ tracks: [], anchorTrack: "invalid" })
                .expect(400);
        });
    });

    describe("Public Profile activeRoom & Inactive Rooms Opt-in Cursor Pagination", () => {
        it("includes activeRoom summary (or null) on GET /api/users/:username/profile", async () => {
            const dj = await createUser("profile_active_dj");

            // No active room yet
            const beforeRes = await request(app)
                .get("/api/users/profile_active_dj/profile")
                .expect(200);
            expect(beforeRes.body.success).toBe(true);
            expect(beforeRes.body.activeRoom).toBeNull();
            expect(beforeRes.body.user.username).toBe("profile_active_dj");

            // Create active room
            const liveRoom = await Room.create({
                roomName: "Live Rooftop Session",
                roomDescription: "Sunset house & disco",
                roomCode: "LIVE9",
                roomQr: "data:image/png;base64,SHOULD_NOT_LEAK",
                roomCreator: dj._id,
                active: true,
                allowExplicit: false,
            });

            const afterRes = await request(app)
                .get("/api/users/profile_active_dj/profile")
                .expect(200);
            expect(afterRes.body.activeRoom).toEqual({
                _id: liveRoom._id.toString(),
                roomName: "Live Rooftop Session",
                roomCode: "LIVE9",
                roomDescription: "Sunset house & disco",
                allowExplicit: false,
                createdAt: liveRoom.createdAt.toISOString(),
            });
            expect(afterRes.body.activeRoom).not.toHaveProperty("roomQr");
        });

        it("keeps legacy shape without pagination params and paginates stably by createdAt desc, _id desc when cursor/limit provided", async () => {
            const dj = await createUser("inactive_cursor_dj");
            const cookie = makeCookie(dj._id.toString());

            // Create 5 inactive rooms (two sharing identical createdAt to verify _id tie-breaker) + 1 active room
            const t1 = new Date("2026-06-01T18:00:00.000Z");
            const t2 = new Date("2026-06-02T18:00:00.000Z");
            const t3 = new Date("2026-06-03T18:00:00.000Z");
            const t4 = new Date("2026-06-04T18:00:00.000Z");

            const idTieLow = new Types.ObjectId("665c00000000000000000001");
            const idTieHigh = new Types.ObjectId("665c00000000000000000002");

            await Room.collection.insertMany([
                {
                    _id: new Types.ObjectId(),
                    roomName: "Room 1 Oldest",
                    roomDescription: "First",
                    roomCode: "IN001",
                    roomQr: "secret-qr",
                    roomCreator: dj._id,
                    active: false,
                    createdAt: t1,
                    updatedAt: t1,
                },
                {
                    _id: idTieLow,
                    roomName: "Room 2 Tie Low",
                    roomDescription: "Second",
                    roomCode: "IN002",
                    roomCreator: dj._id,
                    active: false,
                    createdAt: t2,
                    updatedAt: t2,
                },
                {
                    _id: idTieHigh,
                    roomName: "Room 3 Tie High",
                    roomDescription: "Third",
                    roomCode: "IN003",
                    roomCreator: dj._id,
                    active: false,
                    createdAt: t2,
                    updatedAt: t2,
                },
                {
                    _id: new Types.ObjectId(),
                    roomName: "Room 4",
                    roomDescription: "Fourth",
                    roomCode: "IN004",
                    roomCreator: dj._id,
                    active: false,
                    createdAt: t3,
                    updatedAt: t3,
                },
                {
                    _id: new Types.ObjectId(),
                    roomName: "Room 5 Newest",
                    roomDescription: "Fifth",
                    roomCode: "IN005",
                    roomCreator: dj._id,
                    active: false,
                    createdAt: t4,
                    updatedAt: t4,
                },
                {
                    _id: new Types.ObjectId(),
                    roomName: "Active Should Not Appear",
                    roomDescription: "Live",
                    roomCode: "ACT01",
                    roomCreator: dj._id,
                    active: true,
                    createdAt: new Date("2026-06-05T18:00:00.000Z"),
                    updatedAt: new Date("2026-06-05T18:00:00.000Z"),
                },
            ]);

            // Legacy call (no limit/cursor): exact existing shape without pagination
            const legacyRes = await request(app)
                .get(`/api/users/${dj._id}/inactive`)
                .set("Cookie", [cookie])
                .expect(200);
            expect(legacyRes.body.success).toBe(true);
            expect(legacyRes.body.inactiveRooms).toHaveLength(5);
            expect(legacyRes.body).not.toHaveProperty("pagination");
            expect(legacyRes.body.inactiveRooms.every((r: any) => !("roomQr" in r))).toBe(true);

            // Opt-in cursor pagination (limit=2)
            const collectedCodes: string[] = [];
            let cursor: string | null = null;
            let pageCount = 0;

            do {
                const pageRes: request.Response = await request(app)
                    .get(`/api/users/${dj._id}/inactive`)
                    .query(cursor ? { limit: "2", cursor } : { limit: "2" })
                    .set("Cookie", [cookie])
                    .expect(200);
                pageCount += 1;
                expect(pageRes.body.pagination.limit).toBe(2);
                for (const room of pageRes.body.inactiveRooms) {
                    collectedCodes.push(room.roomCode);
                    expect(room).not.toHaveProperty("roomQr");
                }
                cursor = pageRes.body.pagination.nextCursor;
                if (pageCount < 3) {
                    expect(pageRes.body.pagination.hasMore).toBe(true);
                    expect(cursor).toBeTruthy();
                } else {
                    expect(pageRes.body.pagination.hasMore).toBe(false);
                    expect(cursor).toBeNull();
                }
            } while (cursor);

            expect(pageCount).toBe(3);
            // Sorted createdAt desc, _id desc -> IN005, IN004, IN003 (idTieHigh), IN002 (idTieLow), IN001
            expect(collectedCodes).toEqual(["IN005", "IN004", "IN003", "IN002", "IN001"]);

            // Also supports bare ObjectId cursor
            const objectIdCursorRes = await request(app)
                .get(`/api/users/${dj._id}/inactive`)
                .query({ limit: "2", cursor: idTieHigh.toString() })
                .set("Cookie", [cookie])
                .expect(200);
            expect(objectIdCursorRes.body.inactiveRooms.map((r: any) => r.roomCode)).toEqual([
                "IN002",
                "IN001",
            ]);
            expect(objectIdCursorRes.body.pagination.hasMore).toBe(false);

            // Invalid cursor & limit -> 400
            await request(app)
                .get(`/api/users/${dj._id}/inactive`)
                .query({ cursor: "not-valid-cursor" })
                .set("Cookie", [cookie])
                .expect(400);

            await request(app)
                .get(`/api/users/${dj._id}/inactive`)
                .query({ limit: "0" })
                .set("Cookie", [cookie])
                .expect(400);
        });
    });
});

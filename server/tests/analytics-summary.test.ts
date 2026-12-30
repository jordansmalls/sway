import { afterEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import mongoose from "mongoose";
import jwt from "jsonwebtoken";
import { app } from "../src/app";
import User from "../src/models/user.model";
import Room from "../src/models/room.model";
import SongRequest from "../src/models/request.model";
import { ingestLibraryMetadata } from "../src/services/library-import.service";

const JWT_SECRET = "testsecretjwt_supersecure_32bytes_1234567";

const makeCookie = (userId: string) => {
    const token = jwt.sign({ userId }, JWT_SECRET);
    return `jwt=${token}`;
};

const makeTrack = (
    id: string,
    title: string,
    artist: string,
    explicit?: boolean,
    durationMs?: number,
) => ({
    spotifyTrackId: id,
    title,
    artist,
    albumArtUrl: `https://example.com/art/${id}.jpg`,
    spotifyLink: `https://open.spotify.com/track/${id}`,
    spotifyURI: `spotify:track:${id}`,
    ...(explicit === undefined ? {} : { explicit }),
    ...(durationMs === undefined ? {} : { durationMs }),
});

const createUser = async (username: string) =>
    User.create({
        username,
        email: `${username}@example.com`,
        password: "password123",
        hasUsername: true,
    });

afterEach(() => {
    vi.restoreAllMocks();
});

describe("Analytics summary, public profile, and user controller fixes", () => {
    describe("GET /api/analytics/:userId/summary", () => {
        it("returns totals, top 5 played artists, and top 10 requested/played/upvoted songs in one aggregation", async () => {
            const dj = await createUser("summary_dj");
            const otherDj = await createUser("other_dj");

            const [room1, room2, otherRoom] = await Promise.all([
                Room.create({
                    roomName: "Friday Set",
                    roomDescription: "Main floor",
                    roomCode: "SUM01",
                    roomCreator: dj._id,
                    active: false,
                }),
                Room.create({
                    roomName: "Saturday Set",
                    roomDescription: "Rooftop",
                    roomCode: "SUM02",
                    roomCreator: dj._id,
                    active: true,
                }),
                Room.create({
                    roomName: "Other DJ Room",
                    roomDescription: "Should not leak into summary_dj",
                    roomCode: "OTH01",
                    roomCreator: otherDj._id,
                    active: true,
                }),
            ]);

            const baseTime = new Date("2026-06-01T20:00:00.000Z");

            // Seed 12 distinct tracks so top-10 capping is exercised, plus 6 artists so top-5 artist capping is exercised.
            const requests: any[] = [
                // Track A: requested 4 times across rooms, played 2 times, 10 total votes (explicit: true)
                {
                    roomId: room1._id,
                    status: "played",
                    votes: 4,
                    playedAt: new Date(baseTime.getTime() + 1_000),
                    createdAt: new Date(baseTime.getTime() + 1_000),
                    track: makeTrack("track-a", "Alpha Anthem", "Artist One", false),
                },
                {
                    roomId: room2._id,
                    status: "played",
                    votes: 3,
                    playedAt: new Date(baseTime.getTime() + 2_000),
                    createdAt: new Date(baseTime.getTime() + 2_000),
                    track: makeTrack("track-a", "Alpha Anthem", "Artist One", true),
                },
                {
                    roomId: room1._id,
                    status: "rejected",
                    votes: 2,
                    createdAt: new Date(baseTime.getTime() + 3_000),
                    track: makeTrack("track-a", "Alpha Anthem", "Artist One"),
                },
                {
                    roomId: room2._id,
                    status: "pending",
                    votes: 1,
                    createdAt: new Date(baseTime.getTime() + 4_000),
                    track: makeTrack("track-a", "Alpha Anthem", "Artist One"),
                },

                // Track B: played 3 times (highest playCount), 6 votes
                {
                    roomId: room1._id,
                    status: "played",
                    votes: 2,
                    playedAt: new Date(baseTime.getTime() + 5_000),
                    createdAt: new Date(baseTime.getTime() + 5_000),
                    track: makeTrack("track-b", "Beta Beat", "Artist Two", false),
                },
                {
                    roomId: room1._id,
                    status: "played",
                    votes: 2,
                    playedAt: new Date(baseTime.getTime() + 6_000),
                    createdAt: new Date(baseTime.getTime() + 6_000),
                    track: makeTrack("track-b", "Beta Beat", "Artist Two", false),
                },
                {
                    roomId: room2._id,
                    status: "played",
                    votes: 2,
                    playedAt: new Date(baseTime.getTime() + 7_000),
                    createdAt: new Date(baseTime.getTime() + 7_000),
                    track: makeTrack("track-b", "Beta Beat", "Artist Two", false),
                },

                // Track C: never played (rejected), huge votes -> #1 mostUpvoted, excluded from mostPlayed
                {
                    roomId: room1._id,
                    status: "rejected",
                    votes: 50,
                    createdAt: new Date(baseTime.getTime() + 8_000),
                    track: makeTrack("track-c", "Crowd Favorite", "Artist Never Played"),
                },

                // Track D: played 2 times (Artist Three)
                {
                    roomId: room1._id,
                    status: "played",
                    votes: 5,
                    playedAt: new Date(baseTime.getTime() + 9_000),
                    createdAt: new Date(baseTime.getTime() + 9_000),
                    track: makeTrack("track-d", "Delta Drop", "Artist Three"),
                },
                {
                    roomId: room2._id,
                    status: "played",
                    votes: 4,
                    playedAt: new Date(baseTime.getTime() + 10_000),
                    createdAt: new Date(baseTime.getTime() + 10_000),
                    track: makeTrack("track-d", "Delta Drop", "Artist Three"),
                },

                // Track E: played 2 times (Artist Four)
                {
                    roomId: room1._id,
                    status: "played",
                    votes: 1,
                    playedAt: new Date(baseTime.getTime() + 11_000),
                    createdAt: new Date(baseTime.getTime() + 11_000),
                    track: makeTrack("track-e", "Echo Groove", "Artist Four"),
                },
                {
                    roomId: room2._id,
                    status: "played",
                    votes: 1,
                    playedAt: new Date(baseTime.getTime() + 12_000),
                    createdAt: new Date(baseTime.getTime() + 12_000),
                    track: makeTrack("track-e", "Echo Groove", "Artist Four"),
                },

                // Track F: played 1 time (Artist Five)
                {
                    roomId: room1._id,
                    status: "played",
                    votes: 1,
                    playedAt: new Date(baseTime.getTime() + 13_000),
                    createdAt: new Date(baseTime.getTime() + 13_000),
                    track: makeTrack("track-f", "Foxtrot Flow", "Artist Five"),
                },

                // Track G: played 1 time (Artist Six — loses alphabetical tie to Artist Five for top 5)
                {
                    roomId: room1._id,
                    status: "played",
                    votes: 1,
                    playedAt: new Date(baseTime.getTime() + 14_000),
                    createdAt: new Date(baseTime.getTime() + 14_000),
                    track: makeTrack("track-g", "Gamma Glide", "Artist Six"),
                },
            ];

            // Add 6 more played tracks (total 13 distinct tracks, 12 played) to verify top-10 limits.
            for (let i = 1; i <= 6; i++) {
                requests.push({
                    roomId: room1._id,
                    status: "played",
                    votes: 1,
                    playedAt: new Date(baseTime.getTime() + (20 + i) * 1_000),
                    createdAt: new Date(baseTime.getTime() + (20 + i) * 1_000),
                    track: makeTrack(`track-z-${i}`, `Zeta ${i}`, "Artist Two"),
                });
            }

            // Other DJ's request should never be counted.
            requests.push({
                roomId: otherRoom._id,
                status: "played",
                votes: 999,
                playedAt: new Date(baseTime.getTime() + 50_000),
                createdAt: new Date(baseTime.getTime() + 50_000),
                track: makeTrack("other-track", "Other Track", "Other Artist"),
            });

            await SongRequest.insertMany(requests, { timestamps: false } as any);

            const roomFindSpy = vi.spyOn(Room, "find");
            const aggregateSpy = vi.spyOn(SongRequest, "aggregate");

            const res = await request(app).get(`/api/analytics/${dj._id}/summary`);

            expect(res.status).toBe(200);
            expect(res.body.success).toBe(true);
            expect(roomFindSpy).toHaveBeenCalledTimes(1);
            expect(aggregateSpy).toHaveBeenCalledTimes(1);

            // Totals: 2 rooms, 20 total requests for summary_dj, 17 played
            expect(res.body.totals).toEqual({
                roomsHosted: 2,
                requestsReceived: 20,
                requestsPlayed: 17,
                totalDurationMs: 0,
                totalMinutesPlayed: 0,
                trackedPlayedCount: 0,
                crateOverlap: {
                    hasLibrary: false,
                    matchedPlayedCount: 0,
                    totalPlayedCount: 17,
                    percentage: null,
                },
            });

            // Most played artists (top 5): Artist Two (3 + 6 = 9), Artist Four (2), Artist One (2), Artist Three (2), Artist Five (1)
            expect(res.body.mostPlayedArtists).toEqual([
                { artist: "Artist Two", playCount: 9 },
                { artist: "Artist Four", playCount: 2 },
                { artist: "Artist One", playCount: 2 },
                { artist: "Artist Three", playCount: 2 },
                { artist: "Artist Five", playCount: 1 },
            ]);

            // Top-10 caps
            expect(res.body.mostRequestedSongs).toHaveLength(10);
            expect(res.body.mostPlayedSongs).toHaveLength(10);
            expect(res.body.mostUpvotedSongs).toHaveLength(10);

            // Most requested: Track A (4) -> Track B (3) -> Track D (2, 9 votes) -> Track E (2, 2 votes)
            expect(res.body.mostRequestedSongs[0]).toMatchObject({
                spotifyTrackId: "track-a",
                title: "Alpha Anthem",
                artist: "Artist One",
                albumArtUrl: "https://example.com/art/track-a.jpg",
                spotifyLink: "https://open.spotify.com/track/track-a",
                spotifyURI: "spotify:track:track-a",
                explicit: true,
                requestCount: 4,
                playCount: 2,
                totalVotes: 10,
            });
            expect(res.body.mostRequestedSongs[1].spotifyTrackId).toBe("track-b");

            // Most played: Track B (3 plays) -> Track D (2 plays, 9 votes) -> Track A (2 plays, 7 played votes) -> Track E (2 plays, 2 votes)
            expect(res.body.mostPlayedSongs[0]).toMatchObject({
                spotifyTrackId: "track-b",
                playCount: 3,
                explicit: false,
            });
            expect(res.body.mostPlayedSongs[1].spotifyTrackId).toBe("track-d");
            expect(res.body.mostPlayedSongs[2].spotifyTrackId).toBe("track-a");
            expect(
                res.body.mostPlayedSongs.some((s: any) => s.spotifyTrackId === "track-c"),
            ).toBe(false);

            // Most upvoted: Track C (50 votes, legacy unknown explicit omitted) -> Track A (10 votes) -> Track D (9 votes)
            expect(res.body.mostUpvotedSongs[0]).toMatchObject({
                spotifyTrackId: "track-c",
                totalVotes: 50,
            });
            expect(res.body.mostUpvotedSongs[0]).not.toHaveProperty("explicit");
            expect(res.body.mostUpvotedSongs[1].spotifyTrackId).toBe("track-a");
            expect(res.body.mostUpvotedSongs[2].spotifyTrackId).toBe("track-d");

            // Backwards-compatible standalone most-played-songs endpoint sorts by playCount desc, totalVotes desc, title asc
            const standalonePlayed = await request(app).get(
                `/api/analytics/${dj._id}/most-played-songs`,
            );
            expect(standalonePlayed.status).toBe(200);
            expect(standalonePlayed.body.songs[0].spotifyTrackId).toBe("track-b");
            expect(standalonePlayed.body.songs[1].spotifyTrackId).toBe("track-d");
            expect(standalonePlayed.body.songs[2].spotifyTrackId).toBe("track-a");
        });

        it("returns zero totals and empty lists for a user with no rooms", async () => {
            const emptyUser = await createUser("empty_dj");
            const aggregateSpy = vi.spyOn(SongRequest, "aggregate");

            const res = await request(app).get(`/api/analytics/${emptyUser._id}/summary`);

            expect(res.status).toBe(200);
            expect(aggregateSpy).not.toHaveBeenCalled();
            expect(res.body).toEqual({
                success: true,
                totals: {
                    roomsHosted: 0,
                    requestsReceived: 0,
                    requestsPlayed: 0,
                    totalDurationMs: 0,
                    totalMinutesPlayed: 0,
                    trackedPlayedCount: 0,
                    crateOverlap: {
                        hasLibrary: false,
                        matchedPlayedCount: 0,
                        totalPlayedCount: 0,
                        percentage: null,
                    },
                },
                mostPlayedArtists: [],
                mostRequestedSongs: [],
                mostPlayedSongs: [],
                mostUpvotedSongs: [],
            });
        });

        it("returns roomsHosted > 0 with zero request totals when rooms have no requests", async () => {
            const quietDj = await createUser("quiet_dj");
            await Room.create({
                roomName: "Quiet Room",
                roomDescription: "No requests yet",
                roomCode: "QUIET",
                roomCreator: quietDj._id,
                active: false,
            });

            const res = await request(app).get(`/api/analytics/${quietDj._id}/summary`);

            expect(res.status).toBe(200);
            expect(res.body).toEqual({
                success: true,
                totals: {
                    roomsHosted: 1,
                    requestsReceived: 0,
                    requestsPlayed: 0,
                    totalDurationMs: 0,
                    totalMinutesPlayed: 0,
                    trackedPlayedCount: 0,
                    crateOverlap: {
                        hasLibrary: false,
                        matchedPlayedCount: 0,
                        totalPlayedCount: 0,
                        percentage: null,
                    },
                },
                mostPlayedArtists: [],
                mostRequestedSongs: [],
                mostPlayedSongs: [],
                mostUpvotedSongs: [],
            });
        });

        it("computes totalDurationMs, totalMinutesPlayed, trackedPlayedCount, and live crateOverlap", async () => {
            const dj = await createUser("crate_overlap_dj");
            await ingestLibraryMetadata(dj._id, {
                source: "serato",
                crates: [
                    {
                        name: "Peak Hour",
                        source: "serato_crate",
                        tracks: [
                            { title: "One More Time", artist: "Daft Punk", bpm: 123 },
                            { title: "Latch (Clean)", artist: "Disclosure", bpm: 122 },
                        ],
                    },
                ],
            });

            // Before hosting any rooms, hasLibrary should already be true with percentage: null.
            const beforeRoomsRes = await request(app).get(`/api/analytics/${dj._id}/summary`);
            expect(beforeRoomsRes.status).toBe(200);
            expect(beforeRoomsRes.body.totals.crateOverlap).toEqual({
                hasLibrary: true,
                matchedPlayedCount: 0,
                totalPlayedCount: 0,
                percentage: null,
            });

            const room = await Room.create({
                roomName: "Crate Night",
                roomDescription: "Overlap test",
                roomCode: "CRATE",
                roomCreator: dj._id,
                active: false,
            });

            await SongRequest.insertMany([
                // Exact match played twice (240s + 240s = 480_000ms)
                {
                    roomId: room._id,
                    status: "played",
                    votes: 4,
                    playedAt: new Date("2026-06-02T20:00:00.000Z"),
                    track: makeTrack("t-1", "One More Time", "Daft Punk", false, 240_000),
                },
                {
                    roomId: room._id,
                    status: "played",
                    votes: 2,
                    playedAt: new Date("2026-06-02T20:10:00.000Z"),
                    track: makeTrack("t-1", "One More Time", "Daft Punk", false, 240_000),
                },
                // Artist + base-title fallback match ("Latch" matches "Latch (Clean)"), 210_000ms
                {
                    roomId: room._id,
                    status: "played",
                    votes: 5,
                    playedAt: new Date("2026-06-02T20:20:00.000Z"),
                    track: makeTrack("t-2", "Latch", "Disclosure", false, 210_000),
                },
                // Played song NOT in crate, missing durationMs (legacy row -> trackedPlayedCount stays 3)
                {
                    roomId: room._id,
                    status: "played",
                    votes: 3,
                    playedAt: new Date("2026-06-02T20:30:00.000Z"),
                    track: makeTrack("t-3", "Unowned Song", "Other Artist", false),
                },
                // Pending song with durationMs must NOT count toward totalDurationMs or crateOverlap
                {
                    roomId: room._id,
                    status: "pending",
                    votes: 9,
                    track: makeTrack("t-4", "One More Time", "Daft Punk", false, 999_000),
                },
            ]);

            const res = await request(app).get(`/api/analytics/${dj._id}/summary`);
            expect(res.status).toBe(200);
            expect(res.body.totals).toEqual({
                roomsHosted: 1,
                requestsReceived: 5,
                requestsPlayed: 4,
                totalDurationMs: 690_000,
                totalMinutesPlayed: 12, // Math.round(690_000 / 60_000) = Math.round(11.5) = 12
                trackedPlayedCount: 3,
                crateOverlap: {
                    hasLibrary: true,
                    matchedPlayedCount: 3,
                    totalPlayedCount: 4,
                    percentage: 75,
                },
            });
        });

        it("returns 400 for an invalid userId and 404 for a non-existent userId", async () => {
            const invalidRes = await request(app).get("/api/analytics/not-a-valid-id/summary");
            expect(invalidRes.status).toBe(400);
            expect(invalidRes.body.success).toBe(false);

            const missingId = new mongoose.Types.ObjectId().toString();
            const missingRes = await request(app).get(`/api/analytics/${missingId}/summary`);
            expect(missingRes.status).toBe(404);
            expect(missingRes.body).toEqual({
                success: false,
                error: "Resource not found",
                message: "User not found.",
            });
        });

        it("skips redundant User.findById on request-activity when requesting own analytics", async () => {
            const dj = await createUser("activity_dj");
            const findByIdSpy = vi.spyOn(User, "findById");

            const res = await request(app)
                .get(`/api/analytics/${dj._id}/request-activity?range=7d`)
                .set("Cookie", [makeCookie(dj._id.toString())]);

            expect(res.status).toBe(200);
            expect(res.body.success).toBe(true);
            // Called only once by protect middleware, not again by requestActivity.
            expect(findByIdSpy).toHaveBeenCalledTimes(1);
        });
    });

    describe("GET /api/users/:username/profile", () => {
        it("returns public user metadata, totals, and top songs in one round-trip", async () => {
            const dj = await createUser("public_dj");
            const room = await Room.create({
                roomName: "Club Night",
                roomDescription: "Public profile test",
                roomCode: "PUB01",
                roomCreator: dj._id,
                active: false,
            });

            await SongRequest.create([
                {
                    roomId: room._id,
                    status: "played",
                    votes: 8,
                    playedAt: new Date(),
                    track: makeTrack("pub-1", "Spotlight", "Headliner", false),
                },
                {
                    roomId: room._id,
                    status: "pending",
                    votes: 15,
                    track: makeTrack("pub-2", "Encore", "Opener", true),
                },
            ]);

            const res = await request(app).get("/api/users/public_dj/profile");

            expect(res.status).toBe(200);
            expect(res.body.success).toBe(true);
            expect(res.body.user).toEqual({
                _id: dj._id.toString(),
                username: "public_dj",
                createdAt: dj.createdAt.toISOString(),
            });
            expect(res.body.user).not.toHaveProperty("email");
            expect(res.body.user).not.toHaveProperty("password");
            expect(res.body.totals).toEqual({
                roomsHosted: 1,
                requestsReceived: 2,
                requestsPlayed: 1,
                totalDurationMs: 0,
                totalMinutesPlayed: 0,
                trackedPlayedCount: 0,
            });
            expect(res.body.songs.mostRequested).toHaveLength(2);
            expect(res.body.songs.mostPlayed).toHaveLength(1);
            expect(res.body.songs.mostPlayed[0].spotifyTrackId).toBe("pub-1");
            expect(res.body.songs.mostUpvoted[0].spotifyTrackId).toBe("pub-2");
        });

        it("returns 404 for an unknown username", async () => {
            const res = await request(app).get("/api/users/nonexistent_dj_xyz/profile");

            expect(res.status).toBe(404);
            expect(res.body).toEqual({
                success: false,
                error: "Resource not found",
                message: "User not found.",
            });
        });
    });

    describe("User controller fixes", () => {
        it("GET /api/users/:userId/inactive omits roomQr while keeping request counts", async () => {
            const dj = await createUser("history_dj");
            const inactiveRoom = await Room.create({
                roomName: "Past Event",
                roomDescription: "Archived room with QR",
                roomCode: "HIS01",
                roomQr: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAUA",
                roomCreator: dj._id,
                active: false,
            });

            await SongRequest.create([
                {
                    roomId: inactiveRoom._id,
                    status: "played",
                    votes: 3,
                    playedAt: new Date(),
                    track: makeTrack("his-1", "Memory", "DJ Past"),
                },
                {
                    roomId: inactiveRoom._id,
                    status: "pending",
                    votes: 1,
                    track: makeTrack("his-2", "Unplayed", "DJ Past"),
                },
            ]);

            const res = await request(app)
                .get(`/api/users/${dj._id}/inactive`)
                .set("Cookie", [makeCookie(dj._id.toString())]);

            expect(res.status).toBe(200);
            expect(res.body.success).toBe(true);
            expect(res.body.inactiveRooms).toHaveLength(1);
            expect(res.body.inactiveRooms[0]).not.toHaveProperty("roomQr");
            expect(res.body.inactiveRooms[0]).toMatchObject({
                roomName: "Past Event",
                roomCode: "HIS01",
                requestsTotal: 2,
                requestsPlayed: 1,
            });
        });

        it("GET /api/users/me returns the authenticated user directly without User.findOne", async () => {
            await createUser("first_user");
            const secondUser = await createUser("second_user");
            await Room.create({
                roomName: "Live Room",
                roomDescription: "Active set",
                roomCode: "LIV01",
                roomCreator: secondUser._id,
                active: true,
            });

            const findOneSpy = vi.spyOn(User, "findOne");

            const res = await request(app)
                .get("/api/users/me")
                .set("Cookie", [makeCookie(secondUser._id.toString())]);

            expect(res.status).toBe(200);
            // Mongoose's findById delegates to findOne({ _id }) once inside protect; getUserProfile does not query User again.
            expect(findOneSpy).toHaveBeenCalledTimes(1);
            expect(res.body).toMatchObject({
                success: true,
                user: {
                    _id: secondUser._id.toString(),
                    username: "second_user",
                    email: "second_user@example.com",
                    hasActiveRoom: true,
                    hasUsername: true,
                },
            });
            expect(res.body.user).not.toHaveProperty("password");
        });

        it("validates ObjectId on active room endpoints and skips redundant User.findById on own has-active-room", async () => {
            const dj = await createUser("active_check_dj");

            const invalidActiveRes = await request(app).get(
                "/api/users/not-an-object-id/rooms/active",
            );
            expect(invalidActiveRes.status).toBe(400);
            expect(invalidActiveRes.body.success).toBe(false);

            const invalidHasActiveRes = await request(app)
                .get("/api/users/not-an-object-id/has-active-room")
                .set("Cookie", [makeCookie(dj._id.toString())]);
            expect(invalidHasActiveRes.status).toBe(400);
            expect(invalidHasActiveRes.body.success).toBe(false);

            const findByIdSpy = vi.spyOn(User, "findById");
            const ownHasActiveRes = await request(app)
                .get(`/api/users/${dj._id}/has-active-room`)
                .set("Cookie", [makeCookie(dj._id.toString())]);

            expect(ownHasActiveRes.status).toBe(200);
            expect(ownHasActiveRes.body).toEqual({
                success: true,
                hasActiveRoom: false,
            });
            // Called once by protect middleware, not duplicated in fetchUserHasActiveRoom.
            expect(findByIdSpy).toHaveBeenCalledTimes(1);
        });
    });
});

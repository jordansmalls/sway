import { afterEach, describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";
import jwt from "jsonwebtoken";
import { app } from "../src/app";
import {
    compressionMiddleware,
    MAX_COMPRESS_BYTES,
    weakenEtag,
} from "../src/middlewares/compression.middleware";
import { TtlCache } from "../src/utils/ttl-cache";
import User from "../src/models/user.model";
import Room from "../src/models/room.model";
import SongRequest from "../src/models/request.model";
import RoomRecap from "../src/models/room-recap.model";
import Crate from "../src/models/crate.model";
import CrateTrack from "../src/models/crate-track.model";
import TrackConnection from "../src/models/track-connection.model";
import LibraryImport from "../src/models/library-import.model";
import Tracklist from "../src/models/tracklist.model";
import DeepInsightsReport from "../src/models/deep-insights-report.model";
import { ingestLibraryMetadata } from "../src/services/library-import.service";
import * as roomPresence from "../src/services/room-presence";
import * as boothPresence from "../src/services/booth-presence";
import * as requestController from "../src/controllers/request.controller";

const JWT_SECRET = "testsecretjwt_supersecure_32bytes_1234567";

const makeCookie = (userId: string, sessionVersion = 0) =>
    `jwt=${jwt.sign({ userId, sessionVersion }, JWT_SECRET)}`;

const buildCompressionTestApp = () => {
    const testApp = express();
    testApp.use(compressionMiddleware);

    testApp.get("/strong-etag", (_req, res) => {
        res.setHeader("ETag", '"strong-v1"');
        res.json({ data: "x".repeat(4096) });
    });

    testApp.get("/weak-etag", (_req, res) => {
        res.setHeader("ETag", 'W/"weak-v1"');
        res.json({ data: "y".repeat(4096) });
    });

    testApp.get("/oversized", (_req, res) => {
        res.setHeader("ETag", '"giant-v1"');
        res.type("text/plain").send("z".repeat(MAX_COMPRESS_BYTES + 128));
    });

    testApp.get("/tiny", (_req, res) => {
        res.setHeader("ETag", '"tiny-v1"');
        res.json({ ok: true });
    });

    return testApp;
};

afterEach(() => {
    vi.restoreAllMocks();
});

describe("B2: Async compression middleware", () => {
    it("weakens strong ETags to W/ and preserves existing weak ETags under gzip and brotli", async () => {
        const testApp = buildCompressionTestApp();

        expect(weakenEtag('"abc"')).toBe('W/"abc"');
        expect(weakenEtag('W/"abc"')).toBe('W/"abc"');

        const brRes = await request(testApp)
            .get("/strong-etag")
            .set("Accept-Encoding", "br");
        expect(brRes.status).toBe(200);
        expect(brRes.headers["content-encoding"]).toBe("br");
        expect(brRes.headers["vary"]).toContain("Accept-Encoding");
        expect(brRes.headers["etag"]).toBe('W/"strong-v1"');
        expect(brRes.body.data).toBe("x".repeat(4096));

        const gzipRes = await request(testApp)
            .get("/weak-etag")
            .set("Accept-Encoding", "gzip");
        expect(gzipRes.status).toBe(200);
        expect(gzipRes.headers["content-encoding"]).toBe("gzip");
        expect(gzipRes.headers["etag"]).toBe('W/"weak-v1"');
        expect(gzipRes.body.data).toBe("y".repeat(4096));
    });

    it("passes payloads above MAX_COMPRESS_BYTES through uncompressed cleanly", async () => {
        const testApp = buildCompressionTestApp();

        const res = await request(testApp)
            .get("/oversized")
            .set("Accept-Encoding", "br, gzip");
        expect(res.status).toBe(200);
        expect(res.headers["content-encoding"]).toBeUndefined();
        expect(res.headers["etag"]).toBe('"giant-v1"');
        expect(res.text.length).toBe(MAX_COMPRESS_BYTES + 128);
    });

    it("does not compress payloads below MIN_COMPRESSIBLE_BYTES", async () => {
        const testApp = buildCompressionTestApp();

        const res = await request(testApp)
            .get("/tiny")
            .set("Accept-Encoding", "br, gzip");
        expect(res.status).toBe(200);
        expect(res.headers["content-encoding"]).toBeUndefined();
        expect(res.headers["etag"]).toBe('"tiny-v1"');
        expect(res.body).toEqual({ ok: true });
    });
});

describe("B3: TtlCache & immutable ended-room HTTP Cache-Control", () => {
    it("enforces bounded LRU eviction, TTL expiry, prefix deletion, and in-flight dedup", async () => {
        vi.useFakeTimers();
        try {
            const cache = new TtlCache<string, number>({ maxEntries: 2, ttlMs: 1_000 });
            cache.set("u1:1", 10);
            cache.set("u1:0", 20);
            // Touch u1:1 so u1:0 becomes LRU.
            expect(cache.get("u1:1")).toBe(10);
            cache.set("u2:1", 30);

            expect(cache.get("u1:0")).toBeUndefined();
            expect(cache.get("u1:1")).toBe(10);
            expect(cache.get("u2:1")).toBe(30);

            expect(cache.deleteByPrefix("u1:")).toBe(1);
            expect(cache.get("u1:1")).toBeUndefined();
            expect(cache.get("u2:1")).toBe(30);

            // TTL expiration
            vi.advanceTimersByTime(1_001);
            expect(cache.get("u2:1")).toBeUndefined();

            // In-flight deduplication
            let calls = 0;
            let resolveLoader!: (value: number) => void;
            const loader = () => {
                calls += 1;
                return new Promise<number>((resolve) => {
                    resolveLoader = resolve;
                });
            };
            const p1 = cache.getOrLoad("shared", loader);
            const p2 = cache.getOrLoad("shared", loader);
            expect(calls).toBe(1);
            resolveLoader(99);
            expect(await Promise.all([p1, p2])).toEqual([99, 99]);
            expect(cache.get("shared")).toBe(99);

            // Rejection cleans up in-flight so subsequent attempts retry
            let failOnce = true;
            await expect(
                cache.getOrLoad("flaky", async () => {
                    if (failOnce) {
                        failOnce = false;
                        throw new Error("transient");
                    }
                    return 42;
                }),
            ).rejects.toThrow("transient");
            expect(await cache.getOrLoad("flaky", async () => 42)).toBe(42);
        } finally {
            vi.useRealTimers();
        }
    });

    it("sets public Cache-Control on ended room recap (ready/disabled only) and ended played requests", async () => {
        const dj = await User.create({
            username: "cache_dj",
            email: "cache_dj@example.com",
            password: "password123",
            hasUsername: true,
        });

        const [endedRoom, activeRoom] = await Promise.all([
            Room.create({
                roomName: "Ended Set",
                roomDescription: "Done",
                roomCode: "END01",
                roomCreator: dj._id,
                active: false,
                endedAt: new Date(),
            }),
            Room.create({
                roomName: "Live Set",
                roomDescription: "Ongoing",
                roomCode: "LIV02",
                roomCreator: dj._id,
                active: true,
            }),
        ]);

        const playedEndedRes = await request(app).get("/api/rooms/END01/fetch/spotify/played");
        expect(playedEndedRes.status).toBe(200);
        expect(playedEndedRes.headers["cache-control"]).toBe(
            "public, max-age=300, stale-while-revalidate=600",
        );

        const playedActiveRes = await request(app).get("/api/rooms/LIV02/fetch/spotify/played");
        expect(playedActiveRes.status).toBe(200);
        expect(playedActiveRes.headers["cache-control"]).toBeUndefined();

        // Pending recap should NOT be publicly cached.
        await RoomRecap.create({
            roomId: endedRoom._id,
            roomCode: endedRoom.roomCode,
            themeVariant: "yellow",
            stats: {
                totalRequests: 0,
                totalPlayed: 0,
                totalVotes: 0,
                uniqueParticipants: 0,
                durationMinutes: 10,
                minutesOfMusicPlayed: 0,
                topSongs: [],
                topArtists: [],
                mostWantedTrack: null,
                openerTrack: null,
                closerTrack: null,
                peakMoment: null,
                listeningAge: null,
                soundStatus: null,
            },
            aiStatus: "pending",
        });

        const pendingRecapRes = await request(app).get("/api/rooms/END01/recap");
        expect(pendingRecapRes.status).toBe(200);
        expect(pendingRecapRes.headers["cache-control"]).toBeUndefined();

        // Ready recap SHOULD get public Cache-Control.
        await RoomRecap.updateOne({ roomId: endedRoom._id }, { $set: { aiStatus: "ready" } });
        const readyRecapRes = await request(app).get("/api/rooms/END01/recap");
        expect(readyRecapRes.status).toBe(200);
        expect(readyRecapRes.headers["cache-control"]).toBe(
            "public, max-age=300, stale-while-revalidate=600",
        );

        // Disabled recap SHOULD also get public Cache-Control.
        await RoomRecap.updateOne({ roomId: endedRoom._id }, { $set: { aiStatus: "disabled" } });
        const disabledRecapRes = await request(app).get("/api/rooms/END01/recap");
        expect(disabledRecapRes.status).toBe(200);
        expect(disabledRecapRes.headers["cache-control"]).toBe(
            "public, max-age=300, stale-while-revalidate=600",
        );
    });
});

describe("B4: Stage-and-swap safety on replaceExisting failure", () => {
    it("preserves prior crates, tracks, and connections if replaceExisting fails mid-import", async () => {
        const dj = await User.create({
            username: "stage_dj",
            email: "stage_dj@example.com",
            password: "password123",
            hasUsername: true,
        });

        await ingestLibraryMetadata(dj._id, {
            source: "serato",
            crates: [
                {
                    name: "Classic House",
                    source: "serato_crate",
                    tracks: [
                        { title: "One More Time", artist: "Daft Punk", bpm: 123 },
                        { title: "Music Sounds Better With You", artist: "Stardust", bpm: 124 },
                    ],
                },
                {
                    name: "Keep Me",
                    source: "serato_crate",
                    tracks: [{ title: "Around The World", artist: "Daft Punk", bpm: 121 }],
                },
            ],
        });

        const beforeCrates = await Crate.find({ userId: dj._id }).sort({ slug: 1 }).lean();
        const beforeTrackCount = await CrateTrack.countDocuments({ userId: dj._id });
        const beforeConnCount = await TrackConnection.countDocuments({ userId: dj._id });
        expect(beforeCrates).toHaveLength(2);
        expect(beforeTrackCount).toBe(3);
        expect(beforeConnCount).toBe(1);

        // Simulate failure during CrateTrack.insertMany on a replaceExisting import that both
        // overlaps an existing crate slug ("classic house") and adds a brand-new crate ("new crate").
        vi.spyOn(CrateTrack, "insertMany").mockRejectedValueOnce(new Error("Simulated disk full"));

        await expect(
            ingestLibraryMetadata(dj._id, {
                source: "serato",
                replaceExisting: true,
                crates: [
                    {
                        name: "Classic House",
                        source: "serato_crate",
                        tracks: [{ title: "Brand New Track", artist: "Someone", bpm: 128 }],
                    },
                    {
                        name: "New Crate",
                        source: "serato_crate",
                        tracks: [{ title: "Another New Track", artist: "Another", bpm: 130 }],
                    },
                ],
            }),
        ).rejects.toThrow("Simulated disk full");

        // Prior library must be completely intact and the failed import marked failed.
        const afterCrates = await Crate.find({ userId: dj._id }).sort({ slug: 1 }).lean();
        expect(afterCrates.map((c) => ({ slug: c.slug, trackCount: c.trackCount }))).toEqual(
            beforeCrates.map((c) => ({ slug: c.slug, trackCount: c.trackCount })),
        );
        expect(await CrateTrack.countDocuments({ userId: dj._id })).toBe(beforeTrackCount);
        expect(await TrackConnection.countDocuments({ userId: dj._id })).toBe(beforeConnCount);

        const latestImport = await LibraryImport.findOne({ userId: dj._id })
            .sort({ createdAt: -1 })
            .lean();
        expect(latestImport?.status).toBe("failed");
    });
});

describe("B5: Full deleteAccount cascade", () => {
    it("ends active rooms, finalizes playing requests, clears presence, and purges library/personal artifacts", async () => {
        const [dj, otherDj] = await Promise.all([
            User.create({
                username: "cascade_dj",
                email: "cascade_dj@example.com",
                password: "password123",
                hasUsername: true,
            }),
            User.create({
                username: "bystander_dj",
                email: "bystander_dj@example.com",
                password: "password123",
                hasUsername: true,
            }),
        ]);

        const [activeRoom, endedRoom, otherRoom] = await Promise.all([
            Room.create({
                roomName: "Active Cascade Room",
                roomDescription: "Live",
                roomCode: "CAS01",
                roomCreator: dj._id,
                active: true,
            }),
            Room.create({
                roomName: "Ended Cascade Room",
                roomDescription: "Past",
                roomCode: "CAS02",
                roomCreator: dj._id,
                active: false,
                endedAt: new Date("2026-05-01T00:00:00.000Z"),
            }),
            Room.create({
                roomName: "Other DJ Room",
                roomDescription: "Untouched",
                roomCode: "OTH99",
                roomCreator: otherDj._id,
                active: true,
            }),
        ]);

        // Seed a currently-playing request in the active room and spy on presence/socket cleanup.
        const playingReq = await SongRequest.create({
            roomId: activeRoom._id,
            status: "playing",
            votes: 5,
            playedAt: null,
            track: {
                spotifyTrackId: "sp-playing-1",
                title: "Currently Playing",
                artist: "Live Artist",
                spotifyLink: "https://open.spotify.com/track/sp-playing-1",
                spotifyURI: "spotify:track:sp-playing-1",
            },
        });
        const clearRoomPresenceSpy = vi.spyOn(roomPresence, "clearRoomPresence");
        const clearBoothPresenceSpy = vi.spyOn(boothPresence, "clearBoothPresence");
        const emitRoomEndedSpy = vi.spyOn(requestController, "emitRoomEnded");

        // Seed library, tracklist, room recap, and deep insights report for both DJs.
        await ingestLibraryMetadata(dj._id, {
            source: "serato",
            crates: [
                {
                    name: "DJ Crate",
                    source: "serato_crate",
                    tracks: [
                        { title: "Track 1", artist: "Artist 1", bpm: 120 },
                        { title: "Track 2", artist: "Artist 2", bpm: 122 },
                    ],
                },
            ],
        });
        await ingestLibraryMetadata(otherDj._id, {
            source: "serato",
            crates: [
                {
                    name: "Bystander Crate",
                    source: "serato_crate",
                    tracks: [{ title: "Keep Track", artist: "Keep Artist", bpm: 125 }],
                },
            ],
        });

        await Promise.all([
            Tracklist.create({ userId: dj._id, title: "My Set", tracks: [] }),
            Tracklist.create({ userId: otherDj._id, title: "Other Set", tracks: [] }),
            RoomRecap.create({
                roomId: endedRoom._id,
                roomCode: endedRoom.roomCode,
                themeVariant: "lime",
                stats: {
                    totalRequests: 0,
                    totalPlayed: 0,
                    totalVotes: 0,
                    uniqueParticipants: 0,
                    durationMinutes: 15,
                    minutesOfMusicPlayed: 0,
                    topSongs: [],
                    topArtists: [],
                    mostWantedTrack: null,
                    openerTrack: null,
                    closerTrack: null,
                    peakMoment: null,
                    listeningAge: null,
                    soundStatus: null,
                },
                aiStatus: "disabled",
            }),
            RoomRecap.create({
                roomId: otherRoom._id,
                roomCode: otherRoom.roomCode,
                themeVariant: "yellow",
                stats: {
                    totalRequests: 0,
                    totalPlayed: 0,
                    totalVotes: 0,
                    uniqueParticipants: 0,
                    durationMinutes: 15,
                    minutesOfMusicPlayed: 0,
                    topSongs: [],
                    topArtists: [],
                    mostWantedTrack: null,
                    openerTrack: null,
                    closerTrack: null,
                    peakMoment: null,
                    listeningAge: null,
                    soundStatus: null,
                },
                aiStatus: "disabled",
            }),
            DeepInsightsReport.create({
                userId: dj._id,
                version: 1,
                generatedAt: new Date(),
                window: {
                    periodStart: null,
                    periodEnd: new Date(),
                    recentDays: 30,
                    totalRoomsAnalyzed: 1,
                    totalRequestsAnalyzed: 1,
                    totalVotesAnalyzed: 1,
                },
                metrics: {} as any,
                aiStatus: "disabled",
                fallbackNarrative: {
                    headline: "Test",
                    archetypeNarrative: "Test",
                    keyDiscoveries: [],
                    blindSpots: [],
                    nextSetPlaybook: [],
                    bookingPitch: "Test",
                },
            }),
        ]);

        const res = await request(app)
            .delete("/api/users/profile")
            .set("Cookie", makeCookie(String(dj._id), dj.sessionVersion));

        expect(res.status).toBe(200);
        expect(res.body.success).toBe(true);

        // Active room ended and playing request finalized to played.
        const updatedActiveRoom = await Room.findById(activeRoom._id).lean();
        expect(updatedActiveRoom?.active).toBe(false);
        expect(updatedActiveRoom?.endedAt).toBeTruthy();

        const updatedPlayingReq = await SongRequest.findById(playingReq._id).lean();
        expect(updatedPlayingReq?.status).toBe("played");
        expect(updatedPlayingReq?.playedAt).toBeTruthy();
        expect(updatedPlayingReq?.completedAt).toBeTruthy();

        // Live presence cleared and room_ended emitted for the active room only.
        expect(clearRoomPresenceSpy).toHaveBeenCalledWith(String(activeRoom._id));
        expect(clearBoothPresenceSpy).toHaveBeenCalledWith(String(activeRoom._id));
        expect(emitRoomEndedSpy).toHaveBeenCalledWith(String(activeRoom._id));

        // All personal library & artifact collections purged for deleted user.
        expect(await Crate.countDocuments({ userId: dj._id })).toBe(0);
        expect(await CrateTrack.countDocuments({ userId: dj._id })).toBe(0);
        expect(await TrackConnection.countDocuments({ userId: dj._id })).toBe(0);
        expect(await LibraryImport.countDocuments({ userId: dj._id })).toBe(0);
        expect(await Tracklist.countDocuments({ userId: dj._id })).toBe(0);
        expect(await RoomRecap.countDocuments({ roomId: endedRoom._id })).toBe(0);
        expect(await DeepInsightsReport.countDocuments({ userId: dj._id })).toBe(0);

        // Bystander DJ's data must remain completely untouched.
        expect((await Room.findById(otherRoom._id).lean())?.active).toBe(true);
        expect(await Crate.countDocuments({ userId: otherDj._id })).toBe(1);
        expect(await CrateTrack.countDocuments({ userId: otherDj._id })).toBe(1);
        expect(await Tracklist.countDocuments({ userId: otherDj._id })).toBe(1);
        expect(await RoomRecap.countDocuments({ roomId: otherRoom._id })).toBe(1);
    });
});

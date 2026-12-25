import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import mongoose from "mongoose";
import request from "supertest";
import { app } from "../src/app";
import config from "../src/config/config";
import Room from "../src/models/room.model";
import SongRequest from "../src/models/request.model";
import RoomRecap from "../src/models/room-recap.model";
import Vote from "../src/models/vote.model";
import User from "../src/models/user.model";
import { initSocketIO } from "../src/controllers/request.controller";
import { generateRecapAiInsight } from "../src/services/recap-ai.service";
import { computeRecapStats, pickThemeVariant } from "../src/services/room-recap.service";
import { getSpotifyTrack, normalize } from "../src/services/spotify-client";
import { resolveRequestTrack } from "../src/services/request-track";

const emit = vi.fn();

const register = async (email: string, username = "dj_recap") => {
    const response = await request(app).post("/api/auth").send({ email, password: "password123" });
    expect(response.status).toBe(201);
    const cookies = response.headers["set-cookie"];
    const cookie = (Array.isArray(cookies) ? cookies[0] : cookies)?.split(";")[0];
    if (!cookie) throw new Error("Registration did not set an auth cookie.");
    await User.findByIdAndUpdate(response.body.user._id, { username, hasUsername: true });
    return { id: response.body.user._id as string, cookie, username };
};

const originalOpenAiKey = process.env.OPENAI_API_KEY;
const originalOpenAiModel = process.env.OPENAI_MODEL;
const originalConfigOpenAiKey = config.openai_api_key;
const originalConfigOpenAiModel = config.openai_model;

beforeEach(async () => {
    await Promise.all([Room.init(), SongRequest.init(), RoomRecap.init(), Vote.init()]);
    emit.mockClear();
    initSocketIO({ to: () => ({ emit }) });
    delete process.env.OPENAI_API_KEY;
    delete process.env.OPENAI_MODEL;
    config.openai_api_key = undefined;
    config.openai_model = "gpt-5-mini";
});

afterEach(() => {
    vi.restoreAllMocks();
    if (originalOpenAiKey === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = originalOpenAiKey;
    if (originalOpenAiModel === undefined) delete process.env.OPENAI_MODEL;
    else process.env.OPENAI_MODEL = originalOpenAiModel;
    config.openai_api_key = originalConfigOpenAiKey;
    config.openai_model = originalConfigOpenAiModel;
});

describe("Room Recap API & Lifecycle", () => {
    it("returns 404 for unknown rooms and 409 for live rooms", async () => {
        const owner = await register("live-recap@example.com");
        const created = await request(app)
            .post("/api/rooms")
            .set("Cookie", owner.cookie)
            .send({ roomName: "Friday Loft", roomDescription: "House and classics" })
            .expect(201);
        const roomCode = String(created.body.newRoom.roomCode);

        await request(app).get("/api/rooms/NOPE1/recap").expect(404);
        const liveRes = await request(app).get(`/api/rooms/${roomCode}/recap`).expect(409);
        expect(liveRes.body.success).toBe(false);
    });

    it("saves track durationMs, finalizes playing track & endedAt on endRoom, caches RoomRecap, and cleans up on deleteRoom", async () => {
        const owner = await register("recap-owner@example.com", "dj_jay");
        const created = await request(app)
            .post("/api/rooms")
            .set("Cookie", owner.cookie)
            .send({ roomName: "Midnight Terrace", roomDescription: "Late night grooves" })
            .expect(201);
        const roomId = String(created.body.newRoom._id);
        const roomCode = String(created.body.newRoom.roomCode);

        // Backdate room creation by 90 minutes so durationMinutes is meaningful.
        const startedAt = new Date(Date.now() - 90 * 60_000);
        await Room.findByIdAndUpdate(roomId, { createdAt: startedAt }, { timestamps: false });

        // Create requests via the API (with duration_ms fallback when Spotify isn't mocked/available or via direct docs).
        const t1 = new Date(startedAt.getTime() + 10 * 60_000);
        const t2 = new Date(startedAt.getTime() + 12 * 60_000);
        const t3 = new Date(startedAt.getTime() + 14 * 60_000);

        const [req1, req2, req3] = await SongRequest.create([
            {
                roomId,
                status: "played",
                votes: 5,
                guestId: "guest-1",
                playedAt: t1,
                completedAt: t2,
                createdAt: t1,
                track: {
                    spotifyTrackId: "trackA0000000000000001",
                    title: "One More Time",
                    artist: "Daft Punk",
                    albumArtUrl: "https://i.scdn.co/image/art-a",
                    spotifyLink: "https://open.spotify.com/track/trackA0000000000000001",
                    spotifyURI: "spotify:track:trackA0000000000000001",
                    durationMs: 320_000,
                    releaseYear: 2001,
                },
            },
            {
                roomId,
                status: "playing",
                votes: 9,
                guestId: "guest-2",
                playedAt: t2,
                createdAt: t2,
                track: {
                    spotifyTrackId: "trackB0000000000000002",
                    title: "Levitating",
                    artist: "Dua Lipa",
                    albumArtUrl: "https://i.scdn.co/image/art-b",
                    spotifyLink: "https://open.spotify.com/track/trackB0000000000000002",
                    spotifyURI: "spotify:track:trackB0000000000000002",
                    durationMs: 204_000,
                    releaseYear: 2020,
                },
            },
            {
                roomId,
                status: "pending",
                votes: 3,
                guestId: "guest-3",
                createdAt: t3,
                track: {
                    spotifyTrackId: "trackC0000000000000003",
                    title: "Starboy",
                    artist: "The Weeknd",
                    albumArtUrl: "https://i.scdn.co/image/art-c",
                    spotifyLink: "https://open.spotify.com/track/trackC0000000000000003",
                    spotifyURI: "spotify:track:trackC0000000000000003",
                    durationMs: 230_000,
                    releaseYear: 2016,
                },
            },
        ]);

        await Vote.create([
            { roomId, requestId: req1!._id, guestId: "guest-1", createdAt: t1 },
            { roomId, requestId: req2!._id, guestId: "guest-2", createdAt: t2 },
            { roomId, requestId: req2!._id, guestId: "guest-4", createdAt: t2 },
            { roomId, requestId: req3!._id, guestId: "guest-3", createdAt: t3 },
        ]);

        await request(app)
            .put("/api/rooms/end")
            .set("Cookie", owner.cookie)
            .send({ roomId })
            .expect(200);

        const endedRoom = await Room.findById(roomId).lean();
        expect(endedRoom?.active).toBe(false);
        expect(endedRoom?.endedAt).toBeTruthy();

        // The previously "playing" track should now be finalized as "played".
        const finalized = await SongRequest.findById(req2!._id).lean();
        expect(finalized?.status).toBe("played");
        expect(finalized?.completedAt).toBeTruthy();

        // Concurrent GETs should return identical cached recap without creating duplicate docs.
        const [resA, resB, resC] = await Promise.all([
            request(app).get(`/api/rooms/${roomCode.toLowerCase()}/recap`).expect(200),
            request(app).get(`/api/rooms/${roomCode}/recap`).expect(200),
            request(app).get(`/api/rooms/${roomCode}/recap`).expect(200),
        ]);

        expect(await RoomRecap.countDocuments({ roomId })).toBe(1);
        expect(resA.body.recap).toEqual(resB.body.recap);
        expect(resB.body.recap).toEqual(resC.body.recap);

        const recap = resA.body.recap;
        expect(recap).toMatchObject({
            roomId,
            roomCode,
            roomName: "Midnight Terrace",
            djUsername: "dj_jay",
            roomCreatorId: owner.id,
            themeVariant: pickThemeVariant(roomCode),
            aiStatus: "disabled",
            aiInsight: null,
        });
        expect(recap.stats.totalRequests).toBe(3);
        expect(recap.stats.totalPlayed).toBe(2);
        expect(recap.stats.totalVotes).toBe(17);
        expect(recap.stats.uniqueParticipants).toBe(4);
        expect(recap.stats.minutesOfMusicPlayed).toBe(Math.round((320_000 + 204_000) / 60_000));
        expect(recap.stats.mostWantedTrack?.title).toBe("Levitating");
        expect(recap.stats.openerTrack?.title).toBe("One More Time");
        expect(recap.stats.closerTrack?.title).toBe("Levitating");
        expect(recap.stats.peakMoment).toMatchObject({
            activityCount: 4,
            topTrackTitle: "Levitating",
        });
        const expectedAvgYear = Math.round((5 * 2001 + 9 * 2020 + 3 * 2016) / 17);
        const expectedAge = Math.max(18, Math.min(72, Math.round(20 + Math.max(0, new Date().getFullYear() - expectedAvgYear) * 1.15)));
        expect(recap.stats.listeningAge).toEqual({
            age: expectedAge,
            averageReleaseYear: expectedAvgYear,
            comment: expect.any(String),
        });
        expect(recap.stats.listeningAge.comment.length).toBeGreaterThan(10);
        expect(recap.stats.soundStatus).toEqual({
            title: "Main Character Energy",
            badge: "spark",
            description: "One track stole the entire room's spotlight. Everybody was waiting for Levitating to drop.",
        });

        // Room details endpoint also surfaces endedAt & djUsername.
        const details = await request(app).get(`/api/rooms/${roomCode}?includeQr=false`).expect(200);
        expect(details.body.roomDetails.endedAt).toBeTruthy();
        expect(details.body.roomDetails.djUsername).toBe("dj_jay");

        // Deleting the room cleans up its RoomRecap too.
        await request(app)
            .delete(`/api/rooms/${roomId}`)
            .set("Cookie", owner.cookie)
            .expect(200);
        expect(await RoomRecap.countDocuments({ roomId })).toBe(0);
    });

    it("generates AI insight via OpenAI Responses API when OPENAI_API_KEY is configured and handles background transition", async () => {
        process.env.OPENAI_API_KEY = "sk-test-recap-key";
        process.env.OPENAI_MODEL = "gpt-5-mini";

        const fakeInsight = {
            vibeTitle: "Neon Groove Pulse",
            topGenre: "French House",
            headline: "The night lifted from classic electro into sparkling disco-pop.",
            connection: {
                tracks: ["One More Time — Daft Punk", "Levitating — Dua Lipa"],
                insight: "Both ride tight four-on-the-floor disco basslines built for hands-up choruses.",
            },
            crowdNote: "The room locked into dancefloor anthems from the very first vote.",
            estimatedListeningAge: 34,
            listeningAgeComment: "This room definitely knows every chorus from the iPod era to today.",
        };

        const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
            new Response(
                JSON.stringify({
                    model: "gpt-5-mini",
                    output_text: JSON.stringify(fakeInsight),
                }),
                { status: 200, headers: { "Content-Type": "application/json" } },
            ),
        );

        const owner = await register("ai-recap@example.com", "dj_ai");
        const room = await Room.create({
            roomName: "Neon Pulse",
            roomDescription: "Disco & House",
            roomCode: "AIREC",
            roomCreator: new mongoose.Types.ObjectId(owner.id),
            active: false,
            endedAt: new Date(),
        });

        await SongRequest.create([
            {
                roomId: room._id,
                status: "played",
                votes: 7,
                requestedBy: "SecretGuestName",
                playedAt: new Date(),
                track: {
                    spotifyTrackId: "aiTrack100000000000001",
                    title: "One More Time",
                    artist: "Daft Punk",
                    spotifyLink: "https://open.spotify.com/track/aiTrack100000000000001",
                    spotifyURI: "spotify:track:aiTrack100000000000001",
                },
            },
            {
                roomId: room._id,
                status: "played",
                votes: 5,
                requestedBy: "AnotherGuest",
                playedAt: new Date(),
                track: {
                    spotifyTrackId: "aiTrack200000000000002",
                    title: "Levitating",
                    artist: "Dua Lipa",
                    spotifyLink: "https://open.spotify.com/track/aiTrack200000000000002",
                    spotifyURI: "spotify:track:aiTrack200000000000002",
                },
            },
        ]);

        const first = await request(app).get("/api/rooms/AIREC/recap").expect(200);
        expect(["pending", "ready"]).toContain(first.body.recap.aiStatus);

        // Wait briefly for the background fetch promise to resolve and persist.
        await vi.waitFor(async () => {
            const doc = await RoomRecap.findOne({ roomId: room._id }).lean();
            expect(doc?.aiStatus).toBe("ready");
        });

        const second = await request(app).get("/api/rooms/AIREC/recap").expect(200);
        expect(second.body.recap.aiStatus).toBe("ready");
        expect(second.body.recap.aiInsight).toEqual(fakeInsight);
        // Legacy room without track.releaseYear gets listeningAge backfilled from AI.
        expect(second.body.recap.stats.listeningAge).toEqual({
            age: 34,
            averageReleaseYear: null,
            comment: "This room definitely knows every chorus from the iPod era to today.",
        });

        expect(fetchSpy).toHaveBeenCalledTimes(1);
        const [url, init] = fetchSpy.mock.calls[0]!;
        expect(url).toBe("https://api.openai.com/v1/responses");
        const sentBody = JSON.parse(String(init?.body));
        expect(sentBody.model).toBe("gpt-5-mini");
        expect(sentBody.store).toBe(false);
        expect(sentBody.reasoning).toEqual({ effort: "low" });
        expect(sentBody.text.format.schema.required).toEqual(
            expect.arrayContaining(["estimatedListeningAge", "listeningAgeComment"]),
        );
        expect(sentBody.input[0].content).toContain("group voice");
        // Ensure guest PII never leaks into the OpenAI prompt.
        expect(JSON.stringify(sentBody)).not.toContain("SecretGuestName");
        expect(JSON.stringify(sentBody)).not.toContain("AnotherGuest");
    });
});

describe("generateRecapAiInsight unit tests", () => {
    it("parses nested Responses API output[].content[].text and throws on non-2xx errors", async () => {
        const mockFetch = vi.fn<typeof fetch>().mockResolvedValueOnce(
            new Response(
                JSON.stringify({
                    model: "gpt-5-mini-2025",
                    output: [
                        {
                            type: "message",
                            content: [
                                {
                                    type: "output_text",
                                    text: JSON.stringify({
                                        vibeTitle: "Late Night Bounce",
                                        topGenre: "R&B / Pop",
                                        headline: "Smooth vocals kept the floor moving.",
                                        connection: {
                                            tracks: ["Track A", "Track B"],
                                            insight: "Both share hypnotic synth chords.",
                                        },
                                        crowdNote: "High energy across the board.",
                                    }),
                                },
                            ],
                        },
                    ],
                }),
                { status: 200 },
            ),
        );

        const result = await generateRecapAiInsight(
            {
                roomName: "Test Room",
                playedTracks: [
                    { title: "Track A", artist: "Artist A", votes: 4 },
                    { title: "Track B", artist: "Artist B", votes: 3 },
                ],
            },
            { apiKey: "sk-unit", model: "gpt-5-mini", fetchImpl: mockFetch },
        );

        expect(result.model).toBe("gpt-5-mini-2025");
        expect(result.insight.vibeTitle).toBe("Late Night Bounce");

        const failFetch = vi.fn<typeof fetch>().mockResolvedValueOnce(
            new Response(JSON.stringify({ error: { message: "Rate limit" } }), { status: 429 }),
        );
        await expect(
            generateRecapAiInsight(
                { roomName: "Test Room", playedTracks: [] },
                { apiKey: "sk-unit", fetchImpl: failFetch },
            ),
        ).rejects.toThrow("429");
    });
});

describe("Demo Recap Endpoint", () => {
    it("blocks recap while demo room is active and serves curated static recap after end without OpenAI calls", async () => {
        process.env.OPENAI_API_KEY = "sk-should-not-be-called";
        const fetchSpy = vi.spyOn(globalThis, "fetch");

        const created = await request(app).post("/api/demo/session").expect(201);
        const { djToken, guestToken, room } = created.body;

        await request(app)
            .get(`/api/demo/api/rooms/${room.roomCode}/recap`)
            .set("X-Demo-Token", guestToken)
            .expect(409);

        await request(app)
            .put("/api/demo/api/rooms/end")
            .set("X-Demo-Token", djToken)
            .send({ roomId: room._id })
            .expect(200);

        const recapRes = await request(app)
            .get(`/api/demo/api/rooms/${room.roomCode}/recap`)
            .set("X-Demo-Token", guestToken)
            .expect(200);

        expect(recapRes.body.success).toBe(true);
        expect(recapRes.body.recap.aiStatus).toBe("ready");
        expect(recapRes.body.recap.aiInsight).toBeTruthy();
        expect(recapRes.body.recap.stats.totalPlayed).toBeGreaterThanOrEqual(4);
        expect(recapRes.body.recap.stats.minutesOfMusicPlayed).toBeGreaterThan(0);
        expect(recapRes.body.recap.stats.listeningAge).toEqual({
            age: expect.any(Number),
            averageReleaseYear: expect.any(Number),
            comment: expect.any(String),
        });
        expect(recapRes.body.recap.stats.listeningAge.age).toBeGreaterThanOrEqual(18);
        expect(recapRes.body.recap.stats.listeningAge.age).toBeLessThanOrEqual(72);
        expect(recapRes.body.recap.stats.soundStatus).toEqual({
            title: "Open Relationship",
            badge: "heart-lock",
            description: expect.stringContaining("different artists all night"),
        });
        expect(recapRes.body.recap.djUsername).toBe("demo_dj");
        expect(fetchSpy).not.toHaveBeenCalled();
    });
});

describe("releaseYear capture, listeningAge, and group soundStatus", () => {
    it("parses releaseYear from Spotify album.release_date and omits it when invalid or absent", () => {
        const baseRaw = {
            id: "0DiWol3AO6WpXZgp0goxAV",
            name: "One More Time",
            artists: [{ name: "Daft Punk" }],
            duration_ms: 320357,
            album: { name: "Discovery", images: [{ url: "https://i.scdn.co/image/art" }] },
        };

        expect(normalize({ ...baseRaw, album: { ...baseRaw.album, release_date: "2001-03-12" } }).releaseYear).toBe(2001);
        expect(normalize({ ...baseRaw, album: { ...baseRaw.album, release_date: "1976" } }).releaseYear).toBe(1976);
        expect("releaseYear" in normalize(baseRaw)).toBe(false);
        expect("releaseYear" in normalize({ ...baseRaw, album: { ...baseRaw.album, release_date: "1850-01-01" } })).toBe(false);
        expect("releaseYear" in normalize({ ...baseRaw, album: { ...baseRaw.album, release_date: "invalid" } })).toBe(false);
    });

    it("captures releaseYear from canonical Spotify track or falls back to client releaseYear", async () => {
        vi.mocked(getSpotifyTrack).mockResolvedValueOnce({
            id: "0DiWol3AO6WpXZgp0goxAV",
            name: "One More Time",
            artist: "Daft Punk",
            duration_ms: 320357,
            uri: "spotify:track:0DiWol3AO6WpXZgp0goxAV",
            explicit: false,
            releaseYear: 2001,
        });

        const fromSpotify = await resolveRequestTrack({
            id: "0DiWol3AO6WpXZgp0goxAV",
            name: "Client Title",
            artist: "Client Artist",
            releaseYear: 2024,
        });
        expect(fromSpotify.releaseYear).toBe(2001);

        // When Spotify is unavailable (default mock rejects 503), fall back to client releaseYear if valid.
        const fromClient = await resolveRequestTrack({
            id: "39LLxExYz6ewLAcYrzQQyP",
            name: "Levitating",
            artist: "Dua Lipa",
            releaseYear: 2020,
        });
        expect(fromClient.releaseYear).toBe(2020);

        const omitted = await resolveRequestTrack({
            id: "39LLxExYz6ewLAcYrzQQyP",
            name: "Levitating",
            artist: "Dua Lipa",
            releaseYear: 1800,
        });
        expect("releaseYear" in omitted).toBe(false);
    });

    it("computes vote-weighted listeningAge and witty comments across all age brackets", () => {
        const currentYear = new Date().getFullYear();
        const makeReq = (id: string, releaseYear: number | undefined, votes: number) => ({
            status: "played",
            votes,
            track: {
                spotifyTrackId: id,
                title: `Song ${id}`,
                artist: `Artist ${id}`,
                spotifyLink: `https://open.spotify.com/track/${id}`,
                releaseYear,
            },
        });

        const cases: [number, string][] = [
            [currentYear, "Fresh off the algorithm. Nobody in this room remembers burning a CD."],
            [currentYear - 5, "Right on the pulse. Aux privileges officially earned for the whole room."],
            [currentYear - 12, "Prime nostalgia territory. Everyone in here definitely sang every chorus."],
            [currentYear - 22, "Certified throwback energy. This crowd peaked with an iPod Classic in their pocket."],
            [currentYear - 31, "Old souls on the dancefloor — timeless taste and zero skips."],
            [currentYear - 42, "Vinyl-shelf legends. This room's music taste predates Wi-Fi."],
        ];

        for (const [year, expectedComment] of cases) {
            const stats = computeRecapStats({}, [makeReq("t1", year, 5)]);
            expect(stats.listeningAge?.averageReleaseYear).toBe(year);
            expect(stats.listeningAge?.comment).toBe(expectedComment);
        }

        // Weighted average favors higher-voted track.
        const weighted = computeRecapStats({}, [
            makeReq("old", 1980, 1),
            makeReq("new", currentYear, 9),
        ]);
        const expectedAvg = Math.round((1980 * 1 + currentYear * 9) / 10);
        expect(weighted.listeningAge?.averageReleaseYear).toBe(expectedAvg);

        // Returns null when no request has a valid releaseYear.
        const none = computeRecapStats({}, [makeReq("no-year", undefined, 4)]);
        expect(none.listeningAge).toBeNull();
    });

    it("selects the right group-voiced soundStatus for each room archetype", () => {
        const mk = (id: string, artist: string, votes: number, status = "pending") => ({
            status,
            votes,
            track: {
                spotifyTrackId: id,
                title: `Track ${id}`,
                artist,
                spotifyLink: `https://open.spotify.com/track/${id}`,
            },
        });

        // < 2 requests -> null
        expect(computeRecapStats({}, [mk("1", "Daft Punk", 5, "played")]).soundStatus).toBeNull();

        // 1. Loyal to the Sound (topArtistShare >= 0.42 && requestCount >= 2)
        const loyal = computeRecapStats({}, [
            mk("1", "Daft Punk", 6, "played"),
            mk("2", "Daft Punk", 5, "played"),
            mk("3", "Dua Lipa", 4, "pending"),
        ]);
        expect(loyal.soundStatus).toEqual({
            title: "Loyal to the Sound",
            badge: "vinyl",
            description: "When this room found its favorite artist, nobody let go. Daft Punk anchored the night.",
        });

        // 2. Open Relationship (artistDiversity >= 0.78 && uniqueArtists >= 4)
        const openRel = computeRecapStats({}, [
            mk("1", "Artist A", 3, "played"),
            mk("2", "Artist B", 3, "played"),
            mk("3", "Artist C", 3, "pending"),
            mk("4", "Artist D", 3, "pending"),
        ]);
        expect(openRel.soundStatus).toEqual({
            title: "Open Relationship",
            badge: "heart-lock",
            description: "Why commit to one sound when the whole room has this much range? You jumped across 4 different artists all night.",
        });

        // 3. Main Character Energy (topTrackShare >= 0.28)
        const mainChar = computeRecapStats({}, [
            mk("1", "Artist A", 6, "pending"),
            mk("2", "Artist B", 2, "pending"),
            mk("3", "Artist C", 2, "pending"),
        ]);
        expect(mainChar.soundStatus).toEqual({
            title: "Main Character Energy",
            badge: "spark",
            description: "One track stole the entire room's spotlight. Everybody was waiting for Track 1 to drop.",
        });

        // 4. In Sync (playRate >= 0.75)
        const inSync = computeRecapStats({}, [
            mk("1", "Artist A", 2, "played"),
            mk("2", "Artist A", 2, "played"),
            mk("3", "Artist B", 2, "played"),
            mk("4", "Artist B", 2, "played"),
            mk("5", "Artist C", 2, "played"),
            mk("6", "Artist C", 2, "pending"),
        ]);
        expect(inSync.soundStatus).toEqual({
            title: "In Sync",
            badge: "orbit",
            description: "The DJ and the floor were locked on the exact same wavelength — 83% of requests made it to the speakers.",
        });

        // 5. All-Night Curators (default)
        const curators = computeRecapStats({}, [
            mk("1", "Artist A", 2, "played"),
            mk("2", "Artist A", 2, "pending"),
            mk("3", "Artist B", 2, "pending"),
            mk("4", "Artist B", 2, "pending"),
            mk("5", "Artist C", 2, "pending"),
            mk("6", "Artist C", 2, "pending"),
        ]);
        expect(curators.soundStatus).toEqual({
            title: "All-Night Curators",
            badge: "waves",
            description: "A little bit of everything, voted into shape by a crowd that clearly knew what it wanted.",
        });
    });
});

describe("computeRecapStats edge cases", () => {
    it("handles empty rooms cleanly without crashing", () => {
        const stats = computeRecapStats({ createdAt: new Date(), endedAt: new Date() }, [], []);
        expect(stats).toMatchObject({
            totalRequests: 0,
            totalPlayed: 0,
            totalVotes: 0,
            uniqueParticipants: 0,
            minutesOfMusicPlayed: null,
            topSongs: [],
            topArtists: [],
            mostWantedTrack: null,
            openerTrack: null,
            closerTrack: null,
            peakMoment: null,
            listeningAge: null,
            soundStatus: null,
        });
    });
});

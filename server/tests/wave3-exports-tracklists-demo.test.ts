import { beforeEach, describe, expect, it } from "vitest";
import mongoose from "mongoose";
import jwt from "jsonwebtoken";
import request from "supertest";
import { app } from "../src/app";
import config from "../src/config/config";
import Room from "../src/models/room.model";
import SongRequest from "../src/models/request.model";
import Tracklist from "../src/models/tracklist.model";
import User from "../src/models/user.model";
import Crate from "../src/models/crate.model";
import CrateTrack from "../src/models/crate-track.model";
import LibraryImport from "../src/models/library-import.model";
import { demoCreationLimiter } from "../src/demo/demo.routes";
import { parseRekordboxXmlText, parseVirtualDjM3uText } from "../src/utils/dj-library-parser";

function makeCookie(userId: string, sessionVersion = 0): string {
    const jwtSecret = config.jwt_secret;
    if (!jwtSecret) throw new Error("Test JWT secret is not configured.");
    return `jwt=${jwt.sign({ userId, sessionVersion }, jwtSecret)}`;
}

function parseCsv(csv: string): string[][] {
    const rows: string[][] = [];
    let row: string[] = [];
    let cell = "";
    let quoted = false;
    for (let index = 0; index < csv.length; index++) {
        const ch = csv[index];
        if (ch === '"') {
            if (quoted && csv[index + 1] === '"') {
                cell += '"';
                index++;
            } else {
                quoted = !quoted;
            }
        } else if (!quoted && ch === ",") {
            row.push(cell);
            cell = "";
        } else if (!quoted && (ch === "\n" || ch === "\r")) {
            rows.push([...row, cell]);
            row = [];
            cell = "";
            if (ch === "\r" && csv[index + 1] === "\n") index++;
        } else {
            cell += ch;
        }
    }
    expect(quoted).toBe(false);
    if (row.length || cell) rows.push([...row, cell]);
    return rows;
}

describe("Wave 3 — M3U & Rekordbox XML tracklist exports (A20a)", () => {
    const roomCode = "DJSET";
    let roomId: string;
    let ownerCookie: string;
    let otherCookie: string;

    beforeEach(async () => {
        const [owner, other] = await Promise.all([
            User.create({ email: "w3-export-owner@example.com", password: "password123", username: "w3_owner" }),
            User.create({ email: "w3-export-other@example.com", password: "password123", username: "w3_other" }),
        ]);
        ownerCookie = makeCookie(String(owner._id), owner.sessionVersion);
        otherCookie = makeCookie(String(other._id), other.sessionVersion);

        const room = await Room.create({
            roomName: `Club <Night> & "Bass" 'Set'`,
            roomDescription: "Late night grooves",
            roomCode,
            roomCreator: owner._id,
            active: false,
        });
        roomId = String(room._id);

        await SongRequest.collection.insertMany([
            {
                roomId: room._id,
                status: "played",
                votes: 6,
                playedAt: new Date("2026-10-10T21:15:00.000Z"),
                createdAt: new Date("2026-10-10T21:00:00.000Z"),
                updatedAt: new Date("2026-10-10T21:15:00.000Z"),
                requestedBy: `Alex & "Sam"`,
                track: {
                    spotifyTrackId: "trackSecond00000000002",
                    title: `Second <Track> & "Mix"\r\nLive`,
                    artist: `Artist 'B'\nCrew`,
                    spotifyLink: "https://open.spotify.com/track/trackSecond00000000002",
                    spotifyURI: "spotify:track:trackSecond00000000002",
                },
            },
            {
                roomId: room._id,
                status: "played",
                votes: 10,
                playedAt: new Date("2026-10-10T20:30:00.000Z"),
                createdAt: new Date("2026-10-10T20:15:00.000Z"),
                updatedAt: new Date("2026-10-10T20:30:00.000Z"),
                requestedBy: "Jordan",
                track: {
                    spotifyTrackId: "trackFirst000000000001",
                    title: "One More Time",
                    artist: "Daft Punk",
                    durationMs: 320357,
                    spotifyLink: "https://open.spotify.com/track/trackFirst000000000001",
                    spotifyURI: "spotify:track:trackFirst000000000001",
                },
            },
            {
                roomId: room._id,
                status: "pending",
                votes: 99,
                playedAt: null,
                createdAt: new Date("2026-10-10T20:00:00.000Z"),
                updatedAt: new Date("2026-10-10T20:00:00.000Z"),
                requestedBy: "Queued Guest",
                track: {
                    spotifyTrackId: "trackPending0000000003",
                    title: "Never Played",
                    artist: "Unplayed DJ",
                    durationMs: 200000,
                    spotifyLink: "https://open.spotify.com/track/trackPending0000000003",
                    spotifyURI: "spotify:track:trackPending0000000003",
                },
            },
        ]);
    });

    it("exports played tracks in chronological order as valid Extended M3U with sanitized lines", async () => {
        const res = await request(app)
            .get(`/api/exports/${roomCode}/tracklist/m3u`)
            .set("Cookie", ownerCookie)
            .expect(200);

        expect(res.headers["content-type"]).toBe("audio/x-mpegurl; charset=utf-8");
        expect(res.headers["content-disposition"]).toBe(`attachment; filename="tracklist-${roomCode}.m3u"`);

        const m3uText = typeof res.text === "string" ? res.text : Buffer.from(res.body).toString("utf8");
        const lines = m3uText.split("\n");
        expect(lines[0]).toBe("#EXTM3U");
        expect(lines[1]).toBe("#EXTINF:320,Daft Punk - One More Time");
        expect(lines[2]).toBe("spotify:track:trackFirst000000000001");
        expect(lines[3]).toBe(`#EXTINF:-1,Artist 'B' Crew - Second <Track> & "Mix" Live`);
        expect(lines[4]).toBe("spotify:track:trackSecond00000000002");
        expect(lines).toHaveLength(5);
        expect(m3uText).not.toContain("Never Played");

        // Round-trip through Sway's own M3U parser
        const parsed = parseVirtualDjM3uText(m3uText, "tracklist.m3u").tracks;
        expect(parsed).toHaveLength(2);
        expect(parsed[0]).toMatchObject({ artist: "Daft Punk", title: "One More Time", durationSeconds: 320 });
        expect(parsed[1]).toMatchObject({
            artist: "Artist 'B' Crew",
            title: `Second <Track> & "Mix" Live`,
        });

        // Also works when addressed by room ObjectId
        const byId = await request(app)
            .get(`/api/exports/${roomId}/tracklist/m3u`)
            .set("Cookie", ownerCookie)
            .expect(200);
        const byIdText = typeof byId.text === "string" ? byId.text : Buffer.from(byId.body).toString("utf8");
        expect(byIdText).toBe(m3uText);
    });

    it("exports played tracks as valid Rekordbox DJ_PLAYLISTS XML with proper XML attribute escaping", async () => {
        const res = await request(app)
            .get(`/api/exports/${roomCode}/tracklist/rekordbox`)
            .set("Cookie", ownerCookie)
            .expect(200);

        expect(res.headers["content-type"]).toBe("application/xml; charset=utf-8");
        expect(res.headers["content-disposition"]).toBe(
            `attachment; filename="tracklist-${roomCode}-rekordbox.xml"`,
        );

        expect(res.text).toContain('<DJ_PLAYLISTS Version="1.0.0">');
        expect(res.text).toContain('<PRODUCT Name="Sway" Version="1.0.0" Company="Sway"/>');
        expect(res.text).toContain('<COLLECTION Entries="2">');
        expect(res.text).toContain(
            'Name="Club &lt;Night&gt; &amp; &quot;Bass&quot; &apos;Set&apos;" Type="1" KeyType="0" Entries="2"',
        );
        expect(res.text).toContain('TrackID="1" Name="One More Time" Artist="Daft Punk" TotalTime="320"');
        expect(res.text).toContain(
            'Name="Second &lt;Track&gt; &amp; &quot;Mix&quot;\r\nLive" Artist="Artist &apos;B&apos;\nCrew" TotalTime="0"',
        );
        expect(res.text).toContain('Alex &amp; &quot;Sam&quot;');
        expect(res.text).toContain('<TRACK Key="1"/>');
        expect(res.text).toContain('<TRACK Key="2"/>');
        expect(res.text).not.toContain("Never Played");

        // Round-trip through Sway's own Rekordbox XML parser
        const parsed = parseRekordboxXmlText(res.text);
        expect(parsed.productName).toBe("Sway");
        expect(parsed.collectionTracks).toHaveLength(2);
        expect(parsed.playlists).toHaveLength(1);
        expect(parsed.playlists[0]?.name).toBe(`Club <Night> & "Bass" 'Set'`);
        expect(parsed.playlists[0]?.tracks).toHaveLength(2);
        expect(parsed.playlists[0]?.tracks[0]).toMatchObject({
            title: "One More Time",
            artist: "Daft Punk",
            durationSeconds: 320,
        });
    });

    it.each(["m3u", "rekordbox"] as const)("enforces auth, ownership, inactive-room, and empty checks for %s", async (format) => {
        await request(app).get(`/api/exports/${roomCode}/tracklist/${format}`).expect(401);
        await request(app).get(`/api/exports/${roomCode}/tracklist/${format}`).set("Cookie", otherCookie).expect(403);
        await request(app).get(`/api/exports/NOPE1/tracklist/${format}`).set("Cookie", ownerCookie).expect(404);

        await Room.updateOne({ _id: roomId }, { active: true });
        await request(app).get(`/api/exports/${roomCode}/tracklist/${format}`).set("Cookie", ownerCookie).expect(400);

        await Room.updateOne({ _id: roomId }, { active: false });
        await SongRequest.deleteMany({ roomId });
        await request(app).get(`/api/exports/${roomCode}/tracklist/${format}`).set("Cookie", ownerCookie).expect(404);
    });
});

describe("Wave 3 — Custom Tracklist exports (A20b)", () => {
    let ownerCookie: string;
    let otherCookie: string;
    let privateTracklistId: string;
    let publicTracklistId: string;

    beforeEach(async () => {
        const [owner, other] = await Promise.all([
            User.create({ email: "w3-tl-owner@example.com", password: "password123", username: "w3_tl_owner" }),
            User.create({ email: "w3-tl-other@example.com", password: "password123", username: "w3_tl_other" }),
        ]);
        ownerCookie = makeCookie(String(owner._id), owner.sessionVersion);
        otherCookie = makeCookie(String(other._id), other.sessionVersion);

        const privateDoc = await Tracklist.create({
            userId: owner._id,
            title: "Secret Rooftop Set",
            description: "Private notes",
            visibility: "private",
            tracks: [
                {
                    title: "=HYPERLINK(\"http://evil\",\"Click\")",
                    artist: "+BadArtist",
                    bpm: 124,
                    key: "@8A",
                    note: "\t-formula note",
                    spotifyTrackId: "sp123",
                    spotifyLink: "https://open.spotify.com/track/sp123",
                },
                {
                    title: "Clean Track",
                    artist: "Clean Artist",
                    bpm: null,
                    key: null,
                    note: null,
                    spotifyTrackId: null,
                    spotifyLink: null,
                },
            ],
        });
        privateTracklistId = String(privateDoc._id);

        const publicDoc = await Tracklist.create({
            userId: owner._id,
            title: "Public Festival Set",
            description: "Open to all",
            visibility: "public",
            tracks: [
                {
                    title: "Sunrise Anthem",
                    artist: "Solaris",
                    bpm: 126,
                    key: "9A",
                    note: "Peak drop",
                    spotifyTrackId: "sp999",
                    spotifyLink: "https://open.spotify.com/track/sp999",
                },
            ],
        });
        publicTracklistId = String(publicDoc._id);
    });

    it("exports custom tracklist JSON, CSV (with formula neutralization), and TXT for owner", async () => {
        const jsonRes = await request(app)
            .get(`/api/exports/tracklists/${privateTracklistId}/json`)
            .set("Cookie", ownerCookie)
            .expect(200);
        expect(jsonRes.body).toMatchObject({
            success: true,
            tracklist: {
                _id: privateTracklistId,
                title: "Secret Rooftop Set",
                visibility: "private",
            },
        });
        expect(jsonRes.body.tracklist.tracks).toHaveLength(2);
        expect(jsonRes.body.tracklist.tracks[0]).toMatchObject({
            position: 1,
            title: `=HYPERLINK("http://evil","Click")`,
            bpm: 124,
            key: "@8A",
        });

        const csvRes = await request(app)
            .get(`/api/exports/tracklists/${privateTracklistId}/csv`)
            .set("Cookie", ownerCookie)
            .expect(200);
        expect(csvRes.headers["content-type"]).toMatch(/^text\/csv/);
        expect(csvRes.headers["content-disposition"]).toBe(
            `attachment; filename="tracklist-${privateTracklistId}.csv"`,
        );
        const rows = parseCsv(csvRes.text);
        expect(rows[0]).toEqual(["Position", "Title", "Artist", "BPM", "Key", "Note", "Spotify Link"]);
        expect(rows[1]).toEqual([
            "1",
            `'=HYPERLINK("http://evil","Click")`,
            "'+BadArtist",
            "124",
            "'@8A",
            "'-formula note",
            "https://open.spotify.com/track/sp123",
        ]);
        expect(rows[2]).toEqual(["2", "Clean Track", "Clean Artist", "", "", "", ""]);

        const txtRes = await request(app)
            .get(`/api/exports/tracklists/${privateTracklistId}/txt`)
            .set("Cookie", ownerCookie)
            .expect(200);
        expect(txtRes.headers["content-type"]).toMatch(/^text\/plain/);
        expect(txtRes.headers["content-disposition"]).toBe(
            `attachment; filename="tracklist-${privateTracklistId}.txt"`,
        );
        expect(txtRes.text).toContain("Secret Rooftop Set");
        expect(txtRes.text).toContain("Clean Track");
    });

    it.each(["json", "csv", "txt"] as const)(
        "enforces privacy and auth on custom tracklist %s export",
        async (format) => {
            await request(app).get(`/api/exports/tracklists/${publicTracklistId}/${format}`).expect(401);
            // Another authenticated user can export a public tracklist
            await request(app)
                .get(`/api/exports/tracklists/${publicTracklistId}/${format}`)
                .set("Cookie", otherCookie)
                .expect(200);
            // Another authenticated user gets 403 on a private tracklist
            await request(app)
                .get(`/api/exports/tracklists/${privateTracklistId}/${format}`)
                .set("Cookie", otherCookie)
                .expect(403);
            // Missing tracklist -> 404, malformed id -> 400
            await request(app)
                .get(`/api/exports/tracklists/${new mongoose.Types.ObjectId()}/${format}`)
                .set("Cookie", ownerCookie)
                .expect(404);
            await request(app)
                .get(`/api/exports/tracklists/not-an-object-id/${format}`)
                .set("Cookie", ownerCookie)
                .expect(400);
        },
    );
});

describe("Wave 3 — Create Tracklist from Room & Crate (A21a) + Public Cursor Pagination", () => {
    let ownerId: string;
    let ownerCookie: string;
    let otherCookie: string;

    beforeEach(async () => {
        const [owner, other] = await Promise.all([
            User.create({ email: "w3-create-owner@example.com", password: "password123", username: "w3_creator" }),
            User.create({ email: "w3-create-other@example.com", password: "password123", username: "w3_other_dj" }),
        ]);
        ownerId = String(owner._id);
        ownerCookie = makeCookie(ownerId, owner.sessionVersion);
        otherCookie = makeCookie(String(other._id), other.sessionVersion);
    });

    it("creates a tracklist from a room's played songs with defaults and overrides", async () => {
        const room = await Room.create({
            roomName: "Rooftop Sunset",
            roomDescription: "Warm sunset disco",
            roomCode: "SUN01",
            roomCreator: ownerId,
            active: false,
        });

        await SongRequest.create([
            {
                roomId: room._id,
                status: "played",
                votes: 3,
                playedAt: new Date("2026-06-01T22:00:00.000Z"),
                track: {
                    spotifyTrackId: "sp-second",
                    title: "Second Track",
                    artist: "Artist B",
                    spotifyLink: "https://open.spotify.com/track/sp-second",
                    spotifyURI: "spotify:track:sp-second",
                    albumArtUrl: "https://img.test/second.jpg",
                },
            },
            {
                roomId: room._id,
                status: "played",
                votes: 8,
                playedAt: new Date("2026-06-01T21:00:00.000Z"),
                track: {
                    spotifyTrackId: "sp-first",
                    title: "First Track",
                    artist: "Artist A",
                    spotifyLink: "https://open.spotify.com/track/sp-first",
                    spotifyURI: "spotify:track:sp-first",
                    albumArtUrl: "https://img.test/first.jpg",
                },
            },
            {
                roomId: room._id,
                status: "pending",
                votes: 50,
                track: {
                    spotifyTrackId: "sp-pending",
                    title: "Skipped Track",
                    artist: "Artist C",
                    spotifyLink: "https://open.spotify.com/track/sp-pending",
                    spotifyURI: "spotify:track:sp-pending",
                },
            },
        ]);

        // Auth / validation checks
        await request(app).post(`/api/tracklists/from-room/${room._id}`).expect(401);
        await request(app).post("/api/tracklists/from-room/bad-id").set("Cookie", ownerCookie).expect(400);
        await request(app)
            .post(`/api/tracklists/from-room/${new mongoose.Types.ObjectId()}`)
            .set("Cookie", ownerCookie)
            .expect(404);
        await request(app).post(`/api/tracklists/from-room/${room._id}`).set("Cookie", otherCookie).expect(403);

        // Default metadata
        const defaultRes = await request(app)
            .post(`/api/tracklists/from-room/${room._id}`)
            .set("Cookie", ownerCookie)
            .send({})
            .expect(201);
        expect(defaultRes.body.success).toBe(true);
        expect(defaultRes.body.tracklist).toMatchObject({
            title: "Rooftop Sunset Tracklist",
            description: "Warm sunset disco",
            visibility: "private",
            trackCount: 2,
            coverArtUrl: "https://img.test/first.jpg",
        });
        expect(defaultRes.body.tracklist.tracks.map((t: { title: string }) => t.title)).toEqual([
            "First Track",
            "Second Track",
        ]);

        // Overrides with isPublic
        const overrideRes = await request(app)
            .post(`/api/tracklists/from-room/${room._id}`)
            .set("Cookie", ownerCookie)
            .send({ title: "Custom Sunset Archive", description: "Best night", isPublic: true })
            .expect(201);
        expect(overrideRes.body.tracklist).toMatchObject({
            title: "Custom Sunset Archive",
            description: "Best night",
            visibility: "public",
            trackCount: 2,
        });
    });

    it("creates a tracklist from an owned crate, maps metadata, and bounds at 300 tracks", async () => {
        const importDoc = await LibraryImport.create({
            userId: ownerId,
            source: "serato",
            status: "completed",
            crateCount: 1,
            trackCount: 305,
        });
        const crate = await Crate.create({
            userId: ownerId,
            importId: importDoc._id,
            source: "serato_crate",
            name: "Peak Hour Weapons",
            slug: "peak-hour-weapons",
            trackCount: 305,
        });

        const crateTrackDocs = Array.from({ length: 305 }, (_, index) => ({
            userId: new mongoose.Types.ObjectId(ownerId),
            crateId: crate._id,
            importId: importDoc._id,
            position: index,
            fingerprint: `artist-${index}::track-${index}`,
            title: `Crate Track ${index + 1}`,
            artist: `Crate Artist ${index + 1}`,
            normalizedArtist: `crate artist ${index + 1}`,
            bpm: index === 0 ? 128 : 120,
            camelotKey: index === 0 ? "8A" : null,
            musicalKey: index === 1 ? "Em" : null,
            comment: index === 0 ? "Huge drop" : null,
            spotifyTrackId: index === 0 ? "spCrateTrack01" : null,
        }));
        await CrateTrack.insertMany(crateTrackDocs);

        // Auth / validation checks
        await request(app).post(`/api/tracklists/from-crate/${crate._id}`).expect(401);
        await request(app).post("/api/tracklists/from-crate/invalid").set("Cookie", ownerCookie).expect(400);
        await request(app)
            .post(`/api/tracklists/from-crate/${new mongoose.Types.ObjectId()}`)
            .set("Cookie", ownerCookie)
            .expect(404);
        await request(app).post(`/api/tracklists/from-crate/${crate._id}`).set("Cookie", otherCookie).expect(403);

        const res = await request(app)
            .post(`/api/tracklists/from-crate/${crate._id}`)
            .set("Cookie", ownerCookie)
            .send({ description: "Exported from Serato", isPublic: true })
            .expect(201);

        expect(res.body.success).toBe(true);
        expect(res.body.tracklist).toMatchObject({
            title: "Peak Hour Weapons",
            description: "Exported from Serato",
            visibility: "public",
            trackCount: 300,
        });
        expect(res.body.tracklist.tracks[0]).toMatchObject({
            position: 1,
            title: "Crate Track 1",
            artist: "Crate Artist 1",
            bpm: 128,
            key: "8A",
            note: "Huge drop",
            spotifyTrackId: "spCrateTrack01",
            spotifyLink: "https://open.spotify.com/track/spCrateTrack01",
        });
        expect(res.body.tracklist.tracks[1]).toMatchObject({
            position: 2,
            title: "Crate Track 2",
            key: "Em",
        });
    });

    it("supports opt-in cursor pagination on public tracklists while staying backwards-compatible", async () => {
        const base = Date.parse("2026-07-01T12:00:00.000Z");
        const createdIds: string[] = [];
        // Create 5 public tracklists with explicit timestamps (including a tie to verify _id tie-breaking)
        const timestamps = [0, 1000, 2000, 2000, 3000];
        for (let i = 0; i < 5; i++) {
            const doc = await Tracklist.create({
                userId: ownerId,
                title: `House Mix ${i + 1}`,
                description: "Club selection",
                visibility: "public",
                tracks: [{ title: `Song ${i + 1}`, artist: "DJ Cursor" }],
                createdAt: new Date(base + timestamps[i]!),
                updatedAt: new Date(base + timestamps[i]!),
            });
            createdIds.push(String(doc._id));
        }

        // Backwards-compatible default call (no cursor)
        const allRes = await request(app).get("/api/tracklists/public").expect(200);
        expect(allRes.body.success).toBe(true);
        expect(allRes.body.tracklists).toHaveLength(5);
        expect(allRes.body.hasMore).toBe(false);
        expect(allRes.body.nextCursor).toBeNull();

        // Paginate 2 at a time using nextCursor
        const collected: string[] = [];
        let cursor: string | null = null;
        let pages = 0;
        do {
            const url: string = cursor
                ? `/api/tracklists/public?limit=2&cursor=${encodeURIComponent(cursor)}`
                : "/api/tracklists/public?limit=2";
            const pageRes = await request(app).get(url).expect(200);
            expect(pageRes.body.success).toBe(true);
            for (const item of pageRes.body.tracklists) {
                collected.push(item._id);
            }
            cursor = pageRes.body.nextCursor;
            pages++;
            if (pages < 3) {
                expect(pageRes.body.hasMore).toBe(true);
                expect(typeof cursor).toBe("string");
            } else {
                expect(pageRes.body.hasMore).toBe(false);
                expect(cursor).toBeNull();
            }
        } while (cursor);

        expect(pages).toBe(3);
        expect(collected).toHaveLength(5);
        expect(new Set(collected).size).toBe(5);
        expect(collected).toEqual(allRes.body.tracklists.map((t: { _id: string }) => t._id));

        // Works with q + cursor together
        const qPage1 = await request(app).get("/api/tracklists/public?q=House%20Mix&limit=2").expect(200);
        expect(qPage1.body.tracklists).toHaveLength(2);
        expect(qPage1.body.hasMore).toBe(true);
        const qPage2 = await request(app)
            .get(`/api/tracklists/public?q=House%20Mix&limit=2&cursor=${encodeURIComponent(qPage1.body.nextCursor)}`)
            .expect(200);
        expect(qPage2.body.tracklists).toHaveLength(2);
        expect(qPage2.body.tracklists.every((t: { _id: string }) => !qPage1.body.tracklists.some((p: { _id: string }) => p._id === t._id))).toBe(true);

        // Plain ObjectId cursor works
        const firstId = allRes.body.tracklists[0]._id;
        const byIdCursor = await request(app).get(`/api/tracklists/public?cursor=${firstId}&limit=10`).expect(200);
        expect(byIdCursor.body.tracklists).toHaveLength(4);
        expect(byIdCursor.body.tracklists.some((t: { _id: string }) => t._id === firstId)).toBe(false);

        // Plain ISO date cursor works
        const isoCutoff = new Date(base + 2500).toISOString();
        const byIsoCursor = await request(app)
            .get(`/api/tracklists/public?cursor=${encodeURIComponent(isoCutoff)}`)
            .expect(200);
        expect(byIsoCursor.body.tracklists).toHaveLength(4);

        // Malformed cursor returns 400
        await request(app).get("/api/tracklists/public?cursor=definitely-not-valid").expect(400);
    });
});

describe("Wave 3 — Demo mock for POST /api/demo/api/library/match (A21b)", () => {
    beforeEach(() => {
        demoCreationLimiter.resetKey("127.0.0.1");
    });

    it("returns deterministic crate match responses matching the real library/match contract", async () => {
        const sessionRes = await request(app).post("/api/demo/session").expect(201);
        const { djToken, room } = sessionRes.body;

        // Requires demo token
        await request(app).post("/api/demo/api/library/match").send({ tracks: [] }).expect(401);

        // Validation errors mirror real endpoint
        await request(app)
            .post("/api/demo/api/library/match")
            .set("X-Demo-Token", djToken)
            .send({ tracks: "not-an-array" })
            .expect(400);
        await request(app)
            .post("/api/demo/api/library/match")
            .set("X-Demo-Token", djToken)
            .send({ tracks: [{ id: "", title: "No Id" }] })
            .expect(400);

        const submittedTracks = [
            { id: "req-1", title: "DtMF", artist: "Bad Bunny" },
            { id: "req-2", title: "Dancing Queen", artist: "ABBA" },
            { id: "req-3", title: "Free Mind", artist: "Tems" },
            ...Array.from({ length: 12 }, (_, idx) => ({
                id: `custom-${idx}`,
                title: `Arbitrary Track ${idx}`,
                artist: `Indie Artist ${idx}`,
            })),
        ];

        const first = await request(app)
            .post("/api/demo/api/library/match")
            .set("X-Demo-Token", djToken)
            .send({ tracks: submittedTracks })
            .expect(200);

        expect(first.body.success).toBe(true);
        expect(first.body.hasLibrary).toBe(true);
        expect(Object.keys(first.body.matches)).toHaveLength(submittedTracks.length);

        // Seeded demo tracks have realistic curated crate info
        expect(first.body.matches["req-1"]).toMatchObject({
            inCrate: true,
            bpm: 126,
            camelotKey: "8A",
            musicalKey: "Am",
            crateNames: expect.arrayContaining(["Peak Hour"]),
        });
        expect(first.body.matches["req-2"]).toMatchObject({
            inCrate: true,
            crateNames: expect.arrayContaining(["Classics"]),
        });
        expect(first.body.matches["req-3"]).toMatchObject({
            inCrate: true,
            crateNames: expect.arrayContaining(["Warm Up"]),
        });

        // Deterministic across calls
        const second = await request(app)
            .post("/api/demo/api/library/match")
            .set("X-Demo-Token", djToken)
            .send({ tracks: submittedTracks })
            .expect(200);
        expect(second.body).toEqual(first.body);

        // Arbitrary tracks include both matched and unmatched entries with valid contract shapes
        const arbitraryResults = Array.from({ length: 12 }, (_, idx) => first.body.matches[`custom-${idx}`]);
        expect(arbitraryResults.some((m) => m.inCrate === true && m.crateNames.length > 0 && typeof m.bpm === "number")).toBe(true);
        expect(arbitraryResults.some((m) => m.inCrate === false && m.crateNames.length === 0 && m.bpm === null)).toBe(true);

        // Still works even after ending the demo room
        await request(app)
            .put("/api/demo/api/rooms/end")
            .set("X-Demo-Token", djToken)
            .send({ roomId: room._id })
            .expect(200);
        await request(app)
            .post("/api/demo/api/library/match")
            .set("X-Demo-Token", djToken)
            .send({ tracks: [{ id: "req-1", title: "DtMF", artist: "Bad Bunny" }] })
            .expect(200);
    });
});

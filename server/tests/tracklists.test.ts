import { describe, expect, it } from "vitest";
import request from "supertest";
import mongoose from "mongoose";
import { app } from "../src/app";
import Request from "../src/models/request.model";
import Room from "../src/models/room.model";
import User from "../src/models/user.model";
import { authCookie } from "./cookies";

const register = async (email: string, username: string) => {
    const response = await request(app).post("/api/auth").send({ email, password: "password123" }).expect(201);
    const cookie = authCookie(response);
    const user = await User.findById(response.body.user._id);
    if (!user) throw new Error("Registered user was not saved.");
    user.username = username;
    await user.save();
    return { id: String(user._id), cookie };
};

const create = (cookie: string, body: Record<string, unknown>) => request(app).post("/api/tracklists").set("Cookie", cookie).send(body);
const track = (overrides: Record<string, unknown> = {}) => ({ title: "Night Drive", artist: "DJ Example", ...overrides });

describe("Tracklists API", () => {
    it("requires authentication for private endpoints", async () => {
        await request(app).post("/api/tracklists").send({ title: "Set" }).expect(401);
        await request(app).get("/api/tracklists").expect(401);
        await request(app).get("/api/tracklists/rooms").expect(401);
        await request(app).patch(`/api/tracklists/${new mongoose.Types.ObjectId()}`).send({ title: "Set" }).expect(401);
        await request(app).delete(`/api/tracklists/${new mongoose.Types.ObjectId()}`).expect(401);
    });

    it("creates private tracklists by default and validates submitted data", async () => {
        const owner = await register("owner@example.com", "dj_owner");
        const created = await create(owner.cookie, { title: "  Warm Up  ", description: "  early set ", tracks: [track({ albumArtUrl: "https://img.test/cover.jpg" })] }).expect(201);
        expect(created.body).toMatchObject({ success: true, tracklist: {
            title: "Warm Up", description: "early set", visibility: "private", trackCount: 1,
            coverArtUrl: "https://img.test/cover.jpg", owner: { _id: owner.id, username: "dj_owner" }, isOwner: true,
            tracks: [{ title: "Night Drive", position: 1, bpm: null, key: null, note: null, spotifyTrackId: null, spotifyLink: null, albumArtUrl: "https://img.test/cover.jpg" }],
        } });

        const invalidBodies: Record<string, unknown>[] = [
            {},
            { title: "x".repeat(121) },
            { title: "Set", description: "x".repeat(1001) },
            { title: "Set", tracks: [{ title: " ", artist: "DJ" }] },
            { title: "Set", tracks: [{ title: "Song", artist: " " }] },
            { title: "Set", tracks: [{ title: "Song", artist: "DJ", bpm: 401 }] },
            { title: "Set", tracks: [{ title: "Song", artist: "DJ", bpm: "120" }] },
            { title: "Set", tracks: [{ title: "Song", artist: "DJ", key: "x".repeat(17) }] },
            { title: "Set", tracks: [{ title: "Song", artist: "DJ", note: "x".repeat(501) }] },
            { title: "Set", tracks: [{ title: "Song", artist: "DJ", spotifyTrackId: "x".repeat(65) }] },
            { title: "Set", tracks: [{ title: "Song", artist: "DJ", spotifyLink: "javascript:alert(1)" }] },
            { title: "Set", tracks: [{ title: "Song", artist: "DJ", spotifyLink: "not-a-url" }] },
            { title: "Set", tracks: [{ title: "Song", artist: "DJ", albumArtUrl: "data:text/html,<script>alert(1)</script>" }] },
            { title: "Set", visibility: "friends" },
            { title: "Set", tracks: [null] },
            { title: "Set", tracks: Array.from({ length: 301 }, () => track()) },
        ];
        for (const body of invalidBodies) {
            const response = await create(owner.cookie, body);
            expect(response.status).toBe(400);
            expect(response.body).toMatchObject({ success: false, error: expect.any(String), message: expect.any(String) });
        }
        await create(owner.cookie, { title: "Set", tracks: {} }).expect(400);
        await request(app).post("/api/tracklists").set("Cookie", owner.cookie).send([]).expect(400);
    });

    it("ignores forged ownership fields and protects private reads from caching or invalid tokens", async () => {
        const owner = await register("owner@example.com", "dj_owner");
        const other = await register("other@example.com", "dj_other");
        const forgedId = new mongoose.Types.ObjectId().toString();

        const created = await create(owner.cookie, {
            title: "Owner Set",
            userId: other.id,
            owner: { _id: other.id, username: "dj_other" },
            _id: forgedId,
            tracks: [track({ bpm: 124.5, spotifyLink: "https://open.spotify.com/track/123" })],
        }).expect(201);
        const id = created.body.tracklist._id;
        expect(id).not.toBe(forgedId);
        expect(created.body.tracklist.owner._id).toBe(owner.id);
        expect(created.body.tracklist.tracks[0]).toMatchObject({ bpm: 124.5, spotifyLink: "https://open.spotify.com/track/123" });

        // PATCH also ignores forged ownership fields and rejects malformed bodies without mutating.
        await request(app).patch(`/api/tracklists/${id}`).set("Cookie", owner.cookie)
            .send({ userId: other.id, visibility: "public" }).expect(200)
            .expect(({ body }) => expect(body.tracklist.owner._id).toBe(owner.id));
        await request(app).patch(`/api/tracklists/${id}`).set("Cookie", owner.cookie).send([]).expect(400);

        const forgedCookie = "jwt=eyJhbGciOiJIUzI1NiJ9.eyJ1c2VySWQiOiIwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAifQ.invalid";
        // Public tracklist stays readable even with an invalid cookie (as anonymous).
        await request(app).get(`/api/tracklists/${id}`).set("Cookie", forgedCookie).expect(200)
            .expect(({ body, headers }) => {
                expect(body.tracklist.isOwner).toBe(false);
                expect(headers.vary?.toLowerCase()).toContain("cookie");
            });

        // Switch back to private: invalid cookie fails closed with 404, owner gets no-store.
        await request(app).patch(`/api/tracklists/${id}`).set("Cookie", owner.cookie).send({ visibility: "private" }).expect(200);
        await request(app).get(`/api/tracklists/${id}`).set("Cookie", forgedCookie).expect(404);
        await request(app).get(`/api/tracklists/${id}`).set("Cookie", owner.cookie).expect(200)
            .expect(({ headers }) => {
                expect(headers["cache-control"]).toBe("private, no-store");
                expect(headers.vary?.toLowerCase()).toContain("cookie");
            });
        await request(app).get("/api/tracklists").set("Cookie", owner.cookie).expect(200)
            .expect(({ headers }) => expect(headers["cache-control"]).toBe("private, no-store"));
    });

    it("handles malformed public query parameters without failing", async () => {
        const owner = await register("owner@example.com", "dj_owner");
        await create(owner.cookie, { title: "Open Air", visibility: "public", tracks: [track(), track({ title: "Track 2" })] }).expect(201);

        await request(app).get("/api/tracklists/public?q=a&q=b&username=x&username=y&limit=abc").expect(200)
            .expect(({ body }) => {
                expect(body.tracklists).toHaveLength(1);
                expect(body.tracklists[0].trackCount).toBe(2);
            });
        await request(app).get("/api/tracklists/public?limit=0").expect(200)
            .expect(({ body }) => expect(body.tracklists).toHaveLength(1));
        await request(app).get("/api/tracklists/public?limit=500").expect(200)
            .expect(({ body }) => expect(body.tracklists).toHaveLength(1));
        await request(app).get(`/api/tracklists/public?q=${"a".repeat(250)}`).expect(200)
            .expect(({ body }) => expect(body.tracklists).toEqual([]));
    });

    it("lists only the owner's tracklists privately and returns public summaries with search and owner filters", async () => {
        const owner = await register("owner@example.com", "dj_owner");
        const other = await register("other@example.com", "dj_other");
        await create(owner.cookie, { title: "Private Mix", tracks: [track()] }).expect(201);
        const publicSet = await create(owner.cookie, { title: "Sunrise Session", visibility: "public", description: "deep house", tracks: [track({ title: "Blue Horizon", artist: "Nova" })] }).expect(201);
        await create(other.cookie, { title: "Other Public", visibility: "public" }).expect(201);

        await request(app).get("/api/tracklists").set("Cookie", owner.cookie).expect(200).expect(({ body }) => {
            expect(body.tracklists).toHaveLength(2);
            expect(body.tracklists.map((item: any) => item.visibility)).toEqual(expect.arrayContaining(["private", "public"]));
            expect(body.tracklists[0]._id).toBe(publicSet.body.tracklist._id);
            expect(body.tracklists.every((item: any) => !("owner" in item) && !("tracks" in item))).toBe(true);
        });
        await request(app).get("/api/tracklists/public").expect(200).expect(({ body }) => {
            expect(body.tracklists).toHaveLength(2);
            expect(body.tracklists.every((item: any) => item.visibility === "public" && item.owner?._id)).toBe(true);
        });
        await request(app).get("/api/tracklists/public?q=blue%20HORIZON").expect(200).expect(({ body }) => {
            expect(body.tracklists).toHaveLength(1);
            expect(body.tracklists[0].title).toBe("Sunrise Session");
        });
        await request(app).get("/api/tracklists/public?q=%5B%2A%5D").expect(200).expect(({ body }) => expect(body.tracklists).toHaveLength(0));
        await request(app).get("/api/tracklists/public?username=DJ_OWNER").expect(200).expect(({ body }) => {
            expect(body.tracklists).toHaveLength(1);
            expect(body.tracklists[0].owner.username).toBe("dj_owner");
        });
        await request(app).get("/api/tracklists/public?username=no_such_user").expect(200).expect(({ body }) => expect(body.tracklists).toEqual([]));
        await request(app).get("/api/tracklists/public?limit=1").expect(200).expect(({ body }) => expect(body.tracklists).toHaveLength(1));
    });

    it("enforces public/private detail visibility and treats unknown or malformed IDs as not found", async () => {
        const owner = await register("owner@example.com", "dj_owner");
        const other = await register("other@example.com", "dj_other");
        const privateSet = await create(owner.cookie, { title: "Private" }).expect(201);
        const publicSet = await create(owner.cookie, { title: "Public", visibility: "public", tracks: [track()] }).expect(201);

        const publicDetail = await request(app).get(`/api/tracklists/${publicSet.body.tracklist._id}`).expect(200);
        expect(publicDetail.body.tracklist).toMatchObject({ owner: { username: "dj_owner" }, isOwner: false, tracks: [{ position: 1 }] });
        await request(app).get(`/api/tracklists/${publicSet.body.tracklist._id}`).set("Cookie", other.cookie).expect(200);
        await request(app).get(`/api/tracklists/${privateSet.body.tracklist._id}`).set("Cookie", owner.cookie).expect(200).expect(({ body }) => expect(body.tracklist.isOwner).toBe(true));
        await request(app).get(`/api/tracklists/${privateSet.body.tracklist._id}`).set("Cookie", other.cookie).expect(404).expect(({ body }) => expect(body).toMatchObject({ success: false, error: "Resource not found", message: "Tracklist not found." }));
        await request(app).get(`/api/tracklists/${privateSet.body.tracklist._id}`).expect(404);
        await request(app).get(`/api/tracklists/${new mongoose.Types.ObjectId()}`).expect(404);
        await request(app).get("/api/tracklists/not-an-id").expect(404);
    });

    it("updates owned tracklists, replaces and reorders tracks, toggles visibility, and enforces ownership", async () => {
        const owner = await register("owner@example.com", "dj_owner");
        const other = await register("other@example.com", "dj_other");
        const created = await create(owner.cookie, { title: "Draft", visibility: "public", tracks: [track(), track({ title: "Second", artist: "Artist 2" })] }).expect(201);
        const id = created.body.tracklist._id;

        const updated = await request(app).patch(`/api/tracklists/${id}`).set("Cookie", owner.cookie).send({ title: " Final ", description: " Set notes ", tracks: [track({ title: "Closer", albumArtUrl: "https://img.test/last.jpg" }), track({ title: "Opener" })] }).expect(200);
        expect(updated.body.tracklist).toMatchObject({ title: "Final", description: "Set notes", visibility: "public", trackCount: 2, coverArtUrl: "https://img.test/last.jpg", isOwner: true, tracks: [{ title: "Closer", position: 1 }, { title: "Opener", position: 2 }] });
        await request(app).patch(`/api/tracklists/${id}`).set("Cookie", other.cookie).send({ title: "Hijack" }).expect(403);
        await request(app).patch(`/api/tracklists/${new mongoose.Types.ObjectId()}`).set("Cookie", owner.cookie).send({ title: "Nope" }).expect(404);
        await request(app).patch("/api/tracklists/not-an-id").set("Cookie", owner.cookie).send({ title: "Nope" }).expect(404);
        await request(app).patch(`/api/tracklists/${id}`).set("Cookie", owner.cookie).send({ visibility: "private" }).expect(200);
        await request(app).get("/api/tracklists/public").expect(200).expect(({ body }) => expect(body.tracklists.some((item: any) => item._id === id)).toBe(false));
    });

    it("deletes only for the owner and returns the deleted ID", async () => {
        const owner = await register("owner@example.com", "dj_owner");
        const other = await register("other@example.com", "dj_other");
        const created = await create(owner.cookie, { title: "To delete" }).expect(201);
        const id = created.body.tracklist._id;
        await request(app).delete(`/api/tracklists/${id}`).set("Cookie", other.cookie).expect(403);
        await request(app).delete(`/api/tracklists/${id}`).set("Cookie", owner.cookie).expect(200).expect(({ body }) => expect(body).toEqual({ success: true, deletedTracklistId: id }));
        await request(app).get(`/api/tracklists/${id}`).set("Cookie", owner.cookie).expect(404);
        await request(app).delete(`/api/tracklists/${id}`).set("Cookie", owner.cookie).expect(404);
    });

    it("lists tracklist summaries for the user's past rooms with played counts, votes, and first play-order cover art", async () => {
        const owner = await register("owner@example.com", "dj_owner");
        const other = await register("other@example.com", "dj_other");

        const emptyResponse = await request(app).get("/api/tracklists/rooms").set("Cookie", owner.cookie).expect(200);
        expect(emptyResponse.headers["cache-control"]).toBe("private, no-store");
        expect(emptyResponse.body).toEqual({ success: true, roomTracklists: [] });

        const pastRoomWithTracks = await Room.create({
            roomName: "Rooftop Sunset",
            roomDescription: "House & disco classics",
            roomCode: "ROOF1",
            roomCreator: owner.id,
            active: false,
        });
        const pastRoomEmpty = await Room.create({
            roomName: "Quiet Soundcheck",
            roomDescription: "Testing the decks",
            roomCode: "TEST2",
            roomCreator: owner.id,
            active: false,
        });
        const activeRoom = await Room.create({
            roomName: "Live Right Now",
            roomDescription: "Still playing",
            roomCode: "LIVE3",
            roomCreator: owner.id,
            active: true,
        });
        const otherPastRoom = await Room.create({
            roomName: "Other DJ Room",
            roomDescription: "Not visible to owner",
            roomCode: "OTHR4",
            roomCreator: other.id,
            active: false,
        });

        await Request.create([
            {
                roomId: pastRoomWithTracks._id,
                status: "played",
                votes: 4,
                playedAt: new Date("2026-06-01T22:15:00.000Z"),
                track: {
                    spotifyTrackId: "sp-late",
                    title: "Closer",
                    artist: "DJ B",
                    albumArtUrl: "https://img.test/late.jpg",
                    spotifyLink: "https://open.spotify.com/track/sp-late",
                    spotifyURI: "spotify:track:sp-late",
                },
            },
            {
                roomId: pastRoomWithTracks._id,
                status: "played",
                votes: 7,
                playedAt: new Date("2026-06-01T21:00:00.000Z"),
                track: {
                    spotifyTrackId: "sp-no-art",
                    title: "Opener No Art",
                    artist: "DJ A",
                    spotifyLink: "https://open.spotify.com/track/sp-no-art",
                    spotifyURI: "spotify:track:sp-no-art",
                },
            },
            {
                roomId: pastRoomWithTracks._id,
                status: "played",
                votes: 3,
                playedAt: new Date("2026-06-01T21:30:00.000Z"),
                track: {
                    spotifyTrackId: "sp-first-art",
                    title: "First With Art",
                    artist: "DJ C",
                    albumArtUrl: "https://img.test/first-art.jpg",
                    spotifyLink: "https://open.spotify.com/track/sp-first-art",
                    spotifyURI: "spotify:track:sp-first-art",
                },
            },
            {
                roomId: pastRoomWithTracks._id,
                status: "pending",
                votes: 99,
                track: {
                    spotifyTrackId: "sp-pending",
                    title: "Never Played",
                    artist: "DJ D",
                    albumArtUrl: "https://img.test/pending.jpg",
                    spotifyLink: "https://open.spotify.com/track/sp-pending",
                    spotifyURI: "spotify:track:sp-pending",
                },
            },
            {
                roomId: activeRoom._id,
                status: "played",
                votes: 5,
                playedAt: new Date("2026-06-02T21:00:00.000Z"),
                track: {
                    spotifyTrackId: "sp-active",
                    title: "Active Track",
                    artist: "DJ Live",
                    albumArtUrl: "https://img.test/active.jpg",
                    spotifyLink: "https://open.spotify.com/track/sp-active",
                    spotifyURI: "spotify:track:sp-active",
                },
            },
            {
                roomId: otherPastRoom._id,
                status: "played",
                votes: 2,
                playedAt: new Date("2026-06-02T21:00:00.000Z"),
                track: {
                    spotifyTrackId: "sp-other",
                    title: "Other Track",
                    artist: "DJ Other",
                    albumArtUrl: "https://img.test/other.jpg",
                    spotifyLink: "https://open.spotify.com/track/sp-other",
                    spotifyURI: "spotify:track:sp-other",
                },
            },
        ]);

        const response = await request(app).get("/api/tracklists/rooms").set("Cookie", owner.cookie).expect(200);
        expect(response.headers["cache-control"]).toBe("private, no-store");
        expect(response.body.success).toBe(true);
        expect(response.body.roomTracklists).toHaveLength(2);

        const byCode = new Map(response.body.roomTracklists.map((item: any) => [item.roomCode, item]));
        expect(byCode.has("LIVE3")).toBe(false);
        expect(byCode.has("OTHR4")).toBe(false);
        expect(byCode.get("ROOF1")).toMatchObject({
            _id: String(pastRoomWithTracks._id),
            roomId: String(pastRoomWithTracks._id),
            roomCode: "ROOF1",
            title: "Rooftop Sunset",
            description: "House & disco classics",
            trackCount: 3,
            totalVotes: 14,
            coverArtUrl: "https://img.test/first-art.jpg",
        });
        expect(byCode.get("TEST2")).toMatchObject({
            _id: String(pastRoomEmpty._id),
            roomId: String(pastRoomEmpty._id),
            roomCode: "TEST2",
            title: "Quiet Soundcheck",
            description: "Testing the decks",
            trackCount: 0,
            totalVotes: 0,
            coverArtUrl: null,
        });
    });
});

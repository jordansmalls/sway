import { beforeEach, describe, expect, it, vi } from "vitest";
import mongoose from "mongoose";
import request from "supertest";
import { app } from "../src/app";
import Room from "../src/models/room.model";
import SongRequest from "../src/models/request.model";
import { initSocketIO } from "../src/controllers/request.controller";

const emit = vi.fn();
let roomId: string;
const track = { id: "track-one", name: "First song", artist: "Artist" };
const add = (song = track) => request(app).post("/api/requests").send({ roomId, requestedBy: "First guest", track: song });

beforeEach(async () => {
    await SongRequest.init();
    emit.mockClear();
    initSocketIO({ to: () => ({ emit }) });
    const room = await Room.create({ roomName: "Queue", roomDescription: "Queue tests", roomCode: "QUEUE", roomCreator: new mongoose.Types.ObjectId() });
    roomId = String(room._id);
});

describe("Request queue", () => {
    it("turns duplicate submissions into votes on the original request", async () => {
        const first = await add();
        const second = await request(app).post("/api/requests").send({ roomId, requestedBy: "Another guest", track });
        expect(first.status).toBe(201);
        expect(second.status).toBe(200);
        expect(second.body.alreadyQueued).toBe(true);
        expect(second.body.request._id).toBe(first.body.request._id);
        expect(second.body.request.requestedBy).toBe("First guest");
        expect(second.body.request.createdAt).toBe(first.body.request.createdAt);
        expect(second.body.request.votes).toBe(2);
        expect(await SongRequest.countDocuments({ roomId })).toBe(1);
        expect(emit.mock.calls.map(([event]) => event)).toEqual(["request:created", "request:updated"]);
    });

    it("keeps one request and every vote when guests submit simultaneously", async () => {
        const responses = await Promise.all(Array.from({ length: 8 }, () => add()));
        expect(responses.every((response) => [200, 201].includes(response.status))).toBe(true);
        expect(await SongRequest.countDocuments({ roomId })).toBe(1);
        expect((await SongRequest.findOne({ roomId }))?.votes).toBe(8);
    });

    it("lists a room's requests in one read: sorted, filtered, 404 for a missing room", async () => {
        const base = (id: string, status: "pending" | "played", votes: number) => ({ roomId, status, votes, requestedBy: "Guest", guestId: "hidden-guest",
            track: { spotifyTrackId: id, title: id, artist: "Artist", spotifyLink: `https://open.spotify.com/track/${id}`, spotifyURI: `spotify:track:${id}` } });
        await SongRequest.create([base("low", "pending", 1), base("high", "pending", 5), base("done", "played", 9)]);
        // A row written before playedAt and completedAt existed.
        await SongRequest.collection.insertOne({ ...base("legacy", "played", 0), roomId: new mongoose.Types.ObjectId(roomId), createdAt: new Date(0) });

        const all = await request(app).get(`/api/requests/${roomId}/requests`).expect(200);
        expect(all.body.requests.map((item: any) => item.track.spotifyTrackId)).toEqual(["done", "high", "low", "legacy"]);
        for (const item of all.body.requests) {
            expect(item.hasVoted).toBe(false);
            expect(item.guestId).toBeUndefined();
        }
        expect(all.body.requests.at(-1)).toMatchObject({ playedAt: null, completedAt: null });
        const pending = await request(app).get(`/api/requests/${roomId}/filter?status=pending`).expect(200);
        expect(pending.body.requests.map((item: any) => item.track.spotifyTrackId)).toEqual(["high", "low"]);

        const missing = String(new mongoose.Types.ObjectId());
        await request(app).get(`/api/requests/${missing}/requests`).expect(404);
        await request(app).get(`/api/requests/${missing}/filter?status=pending`).expect(404);
    });

    it("supports ?scope=active to return only pending and playing requests", async () => {
        const base = (id: string, status: "pending" | "playing" | "played" | "rejected", votes: number) => ({
            roomId,
            status,
            votes,
            requestedBy: "Guest",
            guestId: "hidden-guest",
            track: {
                spotifyTrackId: id,
                title: id,
                artist: "Artist",
                spotifyLink: `https://open.spotify.com/track/${id}`,
                spotifyURI: `spotify:track:${id}`,
            },
        });
        await SongRequest.create([
            base("queued-low", "pending", 1),
            base("queued-high", "pending", 5),
            base("now-playing", "playing", 3),
            base("finished", "played", 10),
            base("declined", "rejected", 8),
        ]);

        const active = await request(app).get(`/api/requests/${roomId}/requests?scope=active`).expect(200);
        expect(active.body.requests.map((item: { track: { spotifyTrackId: string } }) => item.track.spotifyTrackId))
            .toEqual(["queued-high", "now-playing", "queued-low"]);
        expect(active.body.requests.every((item: { status: string }) => ["pending", "playing"].includes(item.status))).toBe(true);

        const all = await request(app).get(`/api/requests/${roomId}/requests`).expect(200);
        expect(all.body.requests).toHaveLength(5);
    });

    it("returns 404 for invalid ObjectIds instead of 500 CastErrors", async () => {
        for (const path of [
            "/api/requests/not-an-id/requests",
            "/api/requests/not-an-id/requests?scope=active",
            "/api/requests/not-an-id/filter?status=pending",
            "/api/requests/not-an-id",
        ]) {
            const response = await request(app).get(path).expect(404);
            expect(response.body).toEqual({
                success: false,
                error: "Resource not found",
                message: expect.any(String),
            });
        }
    });

    it("includes roomId in request:deleted emits on delete and replay undo", async () => {
        const auth = await request(app).post("/api/auth").send({ email: "dj-del@example.com", password: "password123" });
        const cookies = auth.headers["set-cookie"];
        const cookie = String(Array.isArray(cookies) ? cookies[0] : cookies).split(";")[0]!;
        const ownedRoom = await Room.create({
            roomName: "Owned",
            roomDescription: "Delete emit tests",
            roomCode: "DELRM",
            roomCreator: auth.body.user._id,
        });
        const ownedRoomId = String(ownedRoom._id);

        const toDelete = await SongRequest.create({
            roomId: ownedRoomId,
            status: "pending",
            track: {
                spotifyTrackId: "del-track",
                title: "Delete Me",
                artist: "Artist",
                spotifyLink: "https://open.spotify.com/track/del-track",
                spotifyURI: "spotify:track:del-track",
            },
        });
        emit.mockClear();

        await request(app)
            .delete(`/api/requests/${toDelete._id}/delete`)
            .set("Cookie", cookie)
            .expect(200);
        expect(emit).toHaveBeenCalledWith("request:deleted", {
            roomId: ownedRoomId,
            requestId: String(toDelete._id),
        });

        const playedOriginal = await SongRequest.create({
            roomId: ownedRoomId,
            status: "played",
            track: {
                spotifyTrackId: "replay-track",
                title: "Replay Me",
                artist: "Artist",
                spotifyLink: "https://open.spotify.com/track/replay-track",
                spotifyURI: "spotify:track:replay-track",
            },
        });
        const replayRes = await request(app)
            .put(`/api/requests/${playedOriginal._id}/mark-playing`)
            .set("Cookie", cookie)
            .expect(200);
        const replayId = replayRes.body.request._id;
        emit.mockClear();

        await request(app)
            .put(`/api/requests/${replayId}/undo-playing`)
            .set("Cookie", cookie)
            .expect(200);
        expect(emit).toHaveBeenCalledWith("request:deleted", {
            roomId: ownedRoomId,
            requestId: replayId,
        });
    });

    it("uses oldest-first order for ties and moves a song up when voted for", async () => {
        const first = await add();
        const second = await add({ ...track, id: "track-two", name: "Second song" });
        const ids = [first.body.request._id, second.body.request._id];
        for (const path of ["requests", "filter?status=pending"]) {
            const response = await request(app).get(`/api/requests/${roomId}/${path}`);
            expect(response.body.requests.map((item: { _id: string }) => item._id)).toEqual(ids);
        }
        await request(app).put("/api/requests/vote").send({ requestId: ids[1] });
        const voted = await request(app).get(`/api/requests/${roomId}/requests`);
        expect(voted.body.requests.map((item: { _id: string }) => item._id)).toEqual([...ids].reverse());
    });

    it("votes on playing songs but allows a new request after a song has been played", async () => {
        const first = await add();
        const id = first.body.request._id;
        await SongRequest.findByIdAndUpdate(id, { status: "playing" });
        const playing = await add();
        expect(playing.body.request._id).toBe(id);
        expect(playing.body.request.status).toBe("playing");
        await SongRequest.findByIdAndUpdate(id, { status: "played" });
        const again = await add();
        expect(again.status).toBe(201);
        expect(again.body.request._id).not.toBe(id);
        expect(again.body.request.votes).toBe(1);
    });

    it("keeps requests in different rooms separate", async () => {
        const first = await add();
        const other = await Room.create({ roomName: "Other", roomDescription: "Other room", roomCode: "OTHER", roomCreator: new mongoose.Types.ObjectId() });
        const second = await request(app).post("/api/requests").send({ roomId: String(other._id), track });
        expect(second.status).toBe(201);
        expect(second.body.request._id).not.toBe(first.body.request._id);
    });
});

describe("Played tracklist", () => {
    it("returns ISO timestamps in play order, even across noon", async () => {
        const times = ["2026-10-10T14:00:00.000Z", "2026-10-10T10:00:00.000Z", "2026-10-10T12:30:00.000Z"];
        for (const [index, playedAt] of times.entries()) {
            const created = await add({ ...track, id: `track-${index}`, name: `Song ${index}` });
            await SongRequest.findByIdAndUpdate(created.body.request._id, { status: "played", playedAt: new Date(playedAt) });
        }
        const response = await request(app).get("/api/rooms/QUEUE/fetch/spotify/played");
        expect(response.status).toBe(200);
        expect(response.body.data.map((item: { playedAt: string }) => item.playedAt)).toEqual([...times].sort());
        expect(Number.isNaN(Date.parse(response.body.data[0].requestedAt))).toBe(false);
    });
});

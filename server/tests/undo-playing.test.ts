import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import mongoose from "mongoose";
import request from "supertest";
import { app } from "../src/app";
import Room from "../src/models/room.model";
import SongRequest from "../src/models/request.model";
import Vote from "../src/models/vote.model";
import { initSocketIO } from "../src/controllers/request.controller";

const emit = vi.fn();
let roomId: string;
let ownerId: string;
let ownerCookie: string;
let otherCookie: string;

const track = (id: string) => ({
    id, name: `Song ${id}`, artist: "Artist",
    spotifyLink: `https://open.spotify.com/track/${id}`, spotifyURI: `spotify:track:${id}`,
});
const add = (id: string, status: "pending" | "playing" | "played" | "rejected" = "pending") => SongRequest.create({
    roomId, status, track: {
        spotifyTrackId: id, title: `Song ${id}`, artist: "Artist",
        spotifyLink: `https://open.spotify.com/track/${id}`, spotifyURI: `spotify:track:${id}`,
    },
});
const submit = (id: string) => request(app).post("/api/requests").send({ roomId, requestedBy: "Guest", track: track(id) });
const mark = (id: unknown, to: "playing" | "played" = "playing", cookie = ownerCookie) =>
    request(app).put(`/api/requests/${id}/mark-${to}`).set("Cookie", cookie);
const undo = (id: unknown, cookie = ownerCookie) =>
    request(app).put(`/api/requests/${id}/undo-playing`).set("Cookie", cookie);

beforeEach(async () => {
    await SongRequest.init();
    const auth = await request(app).post("/api/auth").send({ email: "undo@example.com", password: "password123" });
    ownerId = auth.body.user._id;
    const cookies = auth.headers["set-cookie"];
    ownerCookie = String(Array.isArray(cookies) ? cookies[0] : cookies).split(";")[0]!;
    const other = await request(app).post("/api/auth").send({ email: "other-undo@example.com", password: "password123" });
    const otherCookies = other.headers["set-cookie"];
    otherCookie = String(Array.isArray(otherCookies) ? otherCookies[0] : otherCookies).split(";")[0]!;
    const room = await Room.create({ roomName: "Undo", roomDescription: "Undo tests", roomCode: "UNDO", roomCreator: ownerId });
    roomId = String(room._id);
    initSocketIO({ to: (roomName: string) => ({ emit: (event: string, data: unknown) => emit(roomName, event, data) }) });
    emit.mockClear();
});

describe("Undo mark as playing", () => {
    it("reverts a playing request to pending, clears timestamps, keeps votes, and broadcasts", async () => {
        const created = await submit("one").expect(201);
        const requestId = created.body.request._id;
        await request(app).put("/api/requests/vote").send({ requestId }).expect(200);
        const playing = await mark(requestId).expect(200);
        expect(playing.body.demoted).toEqual([]);
        expect(playing.body.changed).toBe(true);
        expect(playing.body.request).not.toHaveProperty("demotedRequestId");
        emit.mockClear();

        const response = await undo(requestId).expect(200);
        expect(response.body).toMatchObject({
            success: true,
            changed: true,
            deleted: false,
            restored: null,
            request: { _id: requestId, status: "pending", playedAt: null, completedAt: null, votes: 2 },
        });
        expect(response.body.request).not.toHaveProperty("demotedRequestId");
        expect(await SongRequest.findById(requestId).lean()).toMatchObject({
            status: "pending", votes: 2, playedAt: null, completedAt: null,
        });
        expect(emit.mock.calls.map(([room, event]) => [room, event])).toEqual([[`room-${roomId}`, "request:updated"]]);
    });

    it("restores the previously playing track automatically without client-supplied IDs and hides internal fields", async () => {
        const first = await add("first");
        const second = await add("second");
        await mark(first._id).expect(200);
        const firstPlayedAt = (await SongRequest.findById(first._id).lean())!.playedAt;

        const playing = await mark(second._id).expect(200);
        expect(playing.body.demoted).toHaveLength(1);
        expect(playing.body.demoted[0]).toMatchObject({ _id: String(first._id), status: "played" });
        expect(playing.body.request).not.toHaveProperty("demotedRequestId");
        emit.mockClear();

        const response = await undo(second._id).expect(200);
        expect(response.body).toMatchObject({
            success: true,
            changed: true,
            deleted: false,
            request: { _id: String(second._id), status: "pending", playedAt: null, completedAt: null },
            restored: { _id: String(first._id), status: "playing", completedAt: null },
        });
        expect(response.body.request).not.toHaveProperty("demotedRequestId");
        expect(response.body.restored).not.toHaveProperty("demotedRequestId");
        const restored = await SongRequest.findById(first._id).lean();
        expect(restored).toMatchObject({ status: "playing", completedAt: null });
        expect(restored!.playedAt?.getTime()).toBe(firstPlayedAt?.getTime());
        expect(await SongRequest.countDocuments({ roomId, status: "playing" })).toBe(1);
        expect(emit.mock.calls.map(([room, event]) => [room, event])).toEqual([
            [`room-${roomId}`, "request:updated"],
            [`room-${roomId}`, "request:playing"],
        ]);
        const list = await request(app).get(`/api/requests/${roomId}/requests`).expect(200);
        expect(list.body.requests.every((item: Record<string, unknown>) => !("demotedRequestId" in item))).toBe(true);
    });

    it("does not restore a manually completed track even if timestamps collide", async () => {
        const first = await add("manual-first");
        const second = await add("manual-second");
        await mark(first._id).expect(200);
        await mark(first._id, "played").expect(200);
        await mark(second._id).expect(200);
        // Simulate a same-millisecond completedAt / playedAt collision.
        const secondPlayedAt = (await SongRequest.findById(second._id).lean())!.playedAt;
        await SongRequest.updateOne({ _id: first._id }, { $set: { completedAt: secondPlayedAt } });

        const response = await undo(second._id).expect(200);
        expect(response.body.restored).toBeNull();
        expect(await SongRequest.findById(first._id).lean()).toMatchObject({ status: "played" });
        expect(await SongRequest.findById(second._id).lean()).toMatchObject({ status: "pending" });
    });

    it("removes a synthetic replay row and its votes while restoring the previous playing track", async () => {
        const original = await add("replay");
        await mark(original._id).expect(200);
        await mark(original._id, "played").expect(200);
        const previous = await add("previous-playing");
        await mark(previous._id).expect(200);
        const originalBefore = await SongRequest.findById(original._id).lean();

        const replay = await mark(original._id).expect(200);
        const replayId = replay.body.request._id;
        expect(replay.body.request).toMatchObject({ status: "playing", replayOf: String(original._id) });
        const guest = `sway_guest=${randomUUID()}`;
        await request(app).put("/api/requests/vote").set("Cookie", guest).send({ requestId: replayId }).expect(200);
        expect(await Vote.countDocuments({ requestId: replayId })).toBe(1);
        emit.mockClear();

        const response = await undo(replayId).expect(200);
        expect(response.body).toMatchObject({
            success: true,
            changed: true,
            deleted: true,
            request: null,
            removedRequestId: replayId,
            restored: { _id: String(previous._id), status: "playing" },
        });
        expect(await SongRequest.findById(replayId)).toBeNull();
        expect(await Vote.countDocuments({ requestId: replayId })).toBe(0);
        expect(await SongRequest.findById(original._id).lean()).toEqual(originalBefore);
        expect(await SongRequest.findById(previous._id).lean()).toMatchObject({ status: "playing" });
        expect(emit.mock.calls.map(([room, event]) => [room, event])).toEqual([
            [`room-${roomId}`, "request:deleted"],
            [`room-${roomId}`, "request:playing"],
        ]);
    });

    it("reverts a promoted pending re-request to pending without deleting it", async () => {
        const previous = await add("prev-promoted");
        await mark(previous._id).expect(200);
        const original = await add("re-request", "played");
        const pending = await add("re-request");
        await SongRequest.updateOne({ _id: pending._id }, { votes: 7 });
        const playing = await mark(original._id).expect(200);
        expect(playing.body.request._id).toBe(String(pending._id));
        emit.mockClear();

        const response = await undo(pending._id).expect(200);
        expect(response.body).toMatchObject({
            success: true,
            changed: true,
            deleted: false,
            request: { _id: String(pending._id), status: "pending", votes: 7 },
            restored: { _id: String(previous._id), status: "playing" },
        });
        expect(await SongRequest.findById(pending._id).lean()).toMatchObject({ status: "pending", votes: 7 });
        expect(await SongRequest.findById(previous._id).lean()).toMatchObject({ status: "playing" });
    });

    it("is idempotent on repeat and simultaneous undo clicks", async () => {
        const previous = await add("idem-prev");
        const current = await add("idem-curr");
        await mark(previous._id).expect(200);
        await mark(current._id).expect(200);
        emit.mockClear();

        const responses = await Promise.all([undo(current._id), undo(current._id)]);
        responses.forEach((response) => expect(response.status).toBe(200));
        expect(responses.filter((r) => r.body.changed)).toHaveLength(1);
        expect(responses.filter((r) => !r.body.changed)).toHaveLength(1);
        expect(await SongRequest.findById(current._id).lean()).toMatchObject({ status: "pending" });
        expect(await SongRequest.findById(previous._id).lean()).toMatchObject({ status: "playing" });
        expect(emit.mock.calls.filter(([, event]) => event === "request:updated")).toHaveLength(1);
        expect(emit.mock.calls.filter(([, event]) => event === "request:playing")).toHaveLength(1);
    });

    it("rejects undo with 409 when playback moved on, demoted track changed, or previous track was re-queued", async () => {
        const first = await add("conflict-first");
        const second = await add("conflict-second");
        await mark(first._id).expect(200);
        await mark(second._id).expect(200);
        emit.mockClear();

        // First is no longer playing -> 409
        expect((await undo(first._id)).status).toBe(409);

        // Previous track re-queued by a guest -> 409 without mutating anything
        await add("conflict-first");
        const beforeRequeue = await SongRequest.find({ roomId }).sort({ _id: 1 }).lean();
        const requeued = await undo(second._id);
        expect(requeued.status).toBe(409);
        expect(requeued.body.message).toContain("queued again");
        expect(await SongRequest.find({ roomId }).sort({ _id: 1 }).lean()).toEqual(beforeRequeue);
        expect(emit).not.toHaveBeenCalled();

        // Remove the re-request, then alter the demoted row's completedAt -> 409
        await SongRequest.deleteOne({ roomId, status: "pending", "track.spotifyTrackId": "conflict-first" });
        await SongRequest.updateOne({ _id: first._id }, { $set: { completedAt: new Date("2020-01-01") } });
        const changed = await undo(second._id);
        expect(changed.status).toBe(409);
        expect(await SongRequest.findById(second._id).lean()).toMatchObject({ status: "playing" });
        expect(emit).not.toHaveBeenCalled();
    });

    it("enforces auth, room ownership, and 404 for missing requests/rooms", async () => {
        const row = await add("auth");
        await mark(row._id).expect(200);

        expect((await request(app).put(`/api/requests/${row._id}/undo-playing`)).status).toBe(401);
        expect((await undo(row._id, otherCookie)).status).toBe(403);
        expect((await undo(new mongoose.Types.ObjectId().toString())).status).toBe(404);

        await Room.deleteOne({ _id: roomId });
        expect((await undo(row._id)).status).toBe(404);
    });
});

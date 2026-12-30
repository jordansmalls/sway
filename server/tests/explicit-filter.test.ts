import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import mongoose from "mongoose";
import request from "supertest";
import { app } from "../src/app";
import Room from "../src/models/room.model";
import SongRequest from "../src/models/request.model";
import Vote from "../src/models/vote.model";
import { initSocketIO } from "../src/controllers/request.controller";
import { withQueueAdmission } from "../src/services/guest-votes";
import { getSpotifyTrack, normalize, type SpotifyCatalogTrack } from "../src/services/spotify-client";
import { authCookie } from "./cookies";

const emit = vi.fn();
const id = "4uLU6hMCjMI75M1A2tKUQC";
const raw = { id, name: "Canonical title", artists: [{ name: "Canonical artist" }], album: { name: "Album", images: [{ url: "https://i.scdn.co/image/canonical" }] }, duration_ms: 123000 };
const canonical = (explicit: boolean): SpotifyCatalogTrack => ({ ...normalize(raw), explicit });
// The client always claims the track is clean; only Spotify's answer counts.
const track = { id, name: "Client title", artist: "Client artist", explicit: false };
const add = (roomId: string, guest = randomUUID()) =>
    request(app).post("/api/requests").set("Cookie", `sway_guest=${guest}`).send({ roomId, track });
const room = async (allowExplicit: boolean) =>
    String((await Room.create({ roomName: "Filter", roomDescription: "Explicit filter", roomCode: "FILTR", roomCreator: new mongoose.Types.ObjectId(), allowExplicit }))._id);

const expectNothingWritten = async () => {
    expect(await SongRequest.countDocuments()).toBe(0);
    expect(await Vote.countDocuments()).toBe(0);
    expect(emit).not.toHaveBeenCalled();
};

beforeEach(async () => {
    await SongRequest.init();
    emit.mockClear();
    vi.mocked(getSpotifyTrack).mockClear();
    initSocketIO({ to: () => ({ emit }) });
});

describe("Explicit filter on requests", () => {
    it("admits an explicit track when the room allows explicit songs", async () => {
        const roomId = await room(true);
        vi.mocked(getSpotifyTrack).mockResolvedValueOnce(canonical(true));

        await add(roomId).expect(201);
        expect((await SongRequest.findOne({ roomId }))?.track.explicit).toBe(true);
    });

    it("rejects an explicit track in a blocking room without writing, voting, or emitting", async () => {
        const roomId = await room(false);
        vi.mocked(getSpotifyTrack).mockResolvedValueOnce(canonical(true));

        const response = await add(roomId).expect(422);
        expect(response.body).toEqual({ success: false, code: "EXPLICIT_BLOCKED", error: "Unprocessable Entity: explicit track", message: "This room isn't accepting explicit songs." });
        await expectNothingWritten();
    });

    it("admits a clean track in a blocking room", async () => {
        const roomId = await room(false);
        vi.mocked(getSpotifyTrack).mockResolvedValueOnce(canonical(false));

        await add(roomId).expect(201);
        expect((await SongRequest.findOne({ roomId }))?.track.explicit).toBe(false);
    });

    it("fails closed when Spotify can't confirm the track in a blocking room", async () => {
        const roomId = await room(false);

        const response = await add(roomId).expect(503);
        expect(response.body).toMatchObject({ success: false, message: "We couldn't check this song right now, please try again shortly." });
        await expectNothingWritten();
    });

    it("keeps the outage fallback when the room allows explicit songs", async () => {
        const roomId = await room(true);

        await add(roomId).expect(201);
        expect((await SongRequest.findOne({ roomId }))?.track.title).toBe("Client title");
    });

    it("blocks duplicate requests for a queued explicit track once the DJ turns the filter on, but not upvotes, and toggles back", async () => {
        const dj = authCookie(await request(app).post("/api/auth").send({ email: "dj@example.com", password: "password123" }).expect(201));
        const roomId = (await request(app).post("/api/rooms").set("Cookie", dj).send({ roomName: "Live set", roomDescription: "Tonight" }).expect(201)).body.newRoom._id;
        vi.mocked(getSpotifyTrack).mockResolvedValueOnce(canonical(true));

        const first = await add(roomId).expect(201);
        await request(app).put(`/api/rooms/${roomId}`).set("Cookie", dj).send({ allowExplicit: false }).expect(200);
        emit.mockClear();

        const blocked = await add(roomId).expect(422);
        expect(blocked.body.error).toBe("Unprocessable Entity: explicit track");
        expect(await SongRequest.countDocuments({ roomId })).toBe(1);
        expect(await Vote.countDocuments({ roomId })).toBe(1);
        expect(emit).not.toHaveBeenCalled();

        // D5: upvoting the existing row is not blocked.
        const upvote = await request(app).put("/api/requests/vote").set("Cookie", `sway_guest=${randomUUID()}`).send({ requestId: first.body.request._id }).expect(200);
        expect(upvote.body.request.votes).toBe(2);

        await request(app).put(`/api/rooms/${roomId}`).set("Cookie", dj).send({ allowExplicit: true }).expect(200);
        const allowed = await add(roomId).expect(200);
        expect(allowed.body).toMatchObject({ alreadyQueued: true, request: { votes: 3 } });
    });

    it("checks a legacy queued row with Spotify before accepting a duplicate", async () => {
        const roomId = await room(false);
        // Written before track.explicit existed.
        await SongRequest.collection.insertOne({ roomId: new mongoose.Types.ObjectId(roomId), status: "pending", votes: 1, requestedBy: null, guestId: "legacy-guest",
            playedAt: null, completedAt: null, createdAt: new Date(), updatedAt: new Date(),
            track: { spotifyTrackId: id, title: "Legacy title", artist: "Legacy artist", spotifyLink: `https://open.spotify.com/track/${id}`, spotifyURI: `spotify:track:${id}` } });
        vi.mocked(getSpotifyTrack).mockResolvedValueOnce(canonical(true));

        await add(roomId).expect(422);
        expect(getSpotifyTrack).toHaveBeenCalledExactlyOnceWith(id);
        expect(await Vote.countDocuments()).toBe(0);
        expect((await SongRequest.findOne({ roomId }))?.votes).toBe(1);
        expect(emit).not.toHaveBeenCalled();
    });

    it("rejects a request whose Spotify lookup was still pending when the DJ turned the filter on", async () => {
        const dj = authCookie(await request(app).post("/api/auth").send({ email: "racer@example.com", password: "password123" }).expect(201));
        const roomId = (await request(app).post("/api/rooms").set("Cookie", dj).send({ roomName: "Live set", roomDescription: "Tonight" }).expect(201)).body.newRoom._id;
        let finishLookup!: (track: SpotifyCatalogTrack) => void;
        vi.mocked(getSpotifyTrack).mockReturnValueOnce(new Promise((resolve) => { finishLookup = resolve; }));

        const pending = add(roomId).then((response) => response);
        await vi.waitFor(() => expect(getSpotifyTrack).toHaveBeenCalledOnce());
        await request(app).put(`/api/rooms/${roomId}`).set("Cookie", dj).send({ allowExplicit: false }).expect(200);
        emit.mockClear();
        finishLookup(canonical(true));

        expect((await pending).status).toBe(422);
        await expectNothingWritten();
    });

    it("also rejects explicit tracks submitted by the authenticated room owner (D7)", async () => {
        const dj = authCookie(await request(app).post("/api/auth").send({ email: "owner@example.com", password: "password123" }).expect(201));
        const roomId = (await request(app).post("/api/rooms").set("Cookie", dj).send({ roomName: "Clean set", roomDescription: "No explicit", allowExplicit: false }).expect(201)).body.newRoom._id;
        vi.mocked(getSpotifyTrack).mockResolvedValueOnce(canonical(true));

        const response = await request(app)
            .post("/api/requests")
            .set("Cookie", [dj, `sway_guest=${randomUUID()}`])
            .send({ roomId, track })
            .expect(422);
        expect(response.body).toEqual({ success: false, code: "EXPLICIT_BLOCKED", error: "Unprocessable Entity: explicit track", message: "This room isn't accepting explicit songs." });
        await expectNothingWritten();
    });

    it("fails closed with 503 on a legacy queued row when Spotify is unavailable and admits it when Spotify confirms clean", async () => {
        const roomId = await room(false);
        await SongRequest.collection.insertOne({ roomId: new mongoose.Types.ObjectId(roomId), status: "pending", votes: 1, requestedBy: null, guestId: "legacy-guest",
            playedAt: null, completedAt: null, createdAt: new Date(), updatedAt: new Date(),
            track: { spotifyTrackId: id, title: "Legacy title", artist: "Legacy artist", spotifyLink: `https://open.spotify.com/track/${id}`, spotifyURI: `spotify:track:${id}` } });

        // Default getSpotifyTrack mock rejects with 503.
        const unavailable = await add(roomId).expect(503);
        expect(unavailable.body).toEqual({ success: false, error: "Service Unavailable", message: "We couldn't check this song right now, please try again shortly." });
        expect(await Vote.countDocuments()).toBe(0);
        expect((await SongRequest.findOne({ roomId }))?.votes).toBe(1);
        expect(emit).not.toHaveBeenCalled();

        // Once Spotify confirms the legacy row is clean, the duplicate request is admitted as a vote.
        vi.mocked(getSpotifyTrack).mockResolvedValueOnce(canonical(false));
        const admitted = await add(roomId).expect(200);
        expect(admitted.body).toMatchObject({ alreadyQueued: true, request: { votes: 2 } });
        expect(await Vote.countDocuments({ roomId })).toBe(1);
        expect(emit).toHaveBeenCalledOnce();
    });

    it("releases the queue admission lock before calling Spotify when retrying a legacy queued row after a setting flip", async () => {
        const roomId = await room(true);
        await SongRequest.collection.insertOne({ roomId: new mongoose.Types.ObjectId(roomId), status: "pending", votes: 1, requestedBy: null, guestId: "legacy-guest",
            playedAt: null, completedAt: null, createdAt: new Date(), updatedAt: new Date(),
            track: { spotifyTrackId: id, title: "Legacy title", artist: "Legacy artist", spotifyLink: `https://open.spotify.com/track/${id}`, spotifyURI: `spotify:track:${id}` } });

        let releaseGate!: () => void;
        const gate = new Promise<void>((resolve) => { releaseGate = resolve; });
        const lockHeld = withQueueAdmission(roomId, () => gate);

        // Wait until the pre-lock check finishes while allowExplicit is still true (so Spotify is not called pre-lock).
        const originalFindOne = SongRequest.findOne.bind(SongRequest);
        let preCheckDone!: () => void;
        const preCheckReady = new Promise<void>((resolve) => { preCheckDone = resolve; });
        const findOneSpy = vi.spyOn(SongRequest, "findOne").mockImplementationOnce(((...args: unknown[]) => {
            const query = (originalFindOne as (...a: unknown[]) => any)(...args);
            const originalSelect = query.select.bind(query);
            query.select = (...selectArgs: unknown[]) => originalSelect(...selectArgs).then((doc: unknown) => {
                preCheckDone();
                return doc;
            });
            return query;
        }) as typeof SongRequest.findOne);

        let finishLookup!: (resolved: SpotifyCatalogTrack) => void;
        vi.mocked(getSpotifyTrack).mockReturnValueOnce(new Promise((resolve) => { finishLookup = resolve; }));

        const pending = add(roomId).then((response) => response);
        await preCheckReady;
        findOneSpy.mockRestore();
        expect(getSpotifyTrack).not.toHaveBeenCalled();

        // Flip the room to clean while the lock is held, then release the lock so the request enters attempt 0.
        await Room.updateOne({ _id: roomId }, { allowExplicit: false });
        releaseGate();
        await lockHeld;

        // Attempt 0 exits the lock and calls Spotify outside it.
        await vi.waitFor(() => expect(getSpotifyTrack).toHaveBeenCalledExactlyOnceWith(id));

        // Prove the lock is NOT held while Spotify is in flight.
        expect(await withQueueAdmission(roomId, async () => "acquired")).toBe("acquired");

        finishLookup(canonical(true));
        const response = await pending;
        expect(response.status).toBe(422);
        expect(await Vote.countDocuments()).toBe(0);
        expect((await SongRequest.findOne({ roomId }))?.votes).toBe(1);
        expect(emit).not.toHaveBeenCalled();
    });

    it("canonicalizes uppercase hex room IDs onto the same queue admission lock in both updateRoom and createRequest", async () => {
        const dj = authCookie(await request(app).post("/api/auth").send({ email: "canon@example.com", password: "password123" }).expect(201));
        const roomId: string = (await request(app).post("/api/rooms").set("Cookie", dj).send({ roomName: "Canon", roomDescription: "Lock key" }).expect(201)).body.newRoom._id;
        const upperRoomId = roomId.toUpperCase();

        // 1. updateRoom with uppercase hex waits on the canonical lowercase lock.
        let releaseUpdateGate!: () => void;
        const updateGate = new Promise<void>((resolve) => { releaseUpdateGate = resolve; });
        const updateLock = withQueueAdmission(roomId, () => updateGate);

        let updateDone = false;
        const updateReq = request(app).put(`/api/rooms/${upperRoomId}`).set("Cookie", dj).send({ allowExplicit: false }).then((res) => {
            updateDone = true;
            return res;
        });
        await new Promise((resolve) => setTimeout(resolve, 40));
        expect(updateDone).toBe(false);
        expect((await Room.findById(roomId).lean())?.allowExplicit).toBe(true);

        releaseUpdateGate();
        await updateLock;
        expect((await updateReq).status).toBe(200);
        expect((await Room.findById(roomId).lean())?.allowExplicit).toBe(false);

        // 2. createRequest with uppercase hex waits on the canonical lowercase lock.
        let releaseCreateGate!: () => void;
        const createGate = new Promise<void>((resolve) => { releaseCreateGate = resolve; });
        const createLock = withQueueAdmission(roomId, () => createGate);
        vi.mocked(getSpotifyTrack).mockResolvedValueOnce(canonical(false));

        let createDone = false;
        const createReq = add(upperRoomId).then((res) => {
            createDone = true;
            return res;
        });
        await vi.waitFor(() => expect(getSpotifyTrack).toHaveBeenCalledOnce());
        await new Promise((resolve) => setTimeout(resolve, 40));
        expect(createDone).toBe(false);
        expect(await SongRequest.countDocuments({ roomId })).toBe(0);

        releaseCreateGate();
        await createLock;
        expect((await createReq).status).toBe(201);
        expect(await SongRequest.countDocuments({ roomId })).toBe(1);
    });

    it("rejects with 409 when a room ends while a request is waiting on the queue admission lock", async () => {
        const roomId = await room(true);
        let releaseGate!: () => void;
        const gate = new Promise<void>((resolve) => { releaseGate = resolve; });
        const lockHeld = withQueueAdmission(roomId, () => gate);
        vi.mocked(getSpotifyTrack).mockResolvedValueOnce(canonical(false));

        const pending = add(roomId).then((response) => response);
        await vi.waitFor(() => expect(getSpotifyTrack).toHaveBeenCalledOnce());

        await Room.updateOne({ _id: roomId }, { active: false });
        releaseGate();
        await lockHeld;

        const response = await pending;
        expect(response.status).toBe(409);
        expect(response.body).toEqual({
            success: false,
            code: "ROOM_ENDED",
            error: "Conflict - room has ended",
            message: "This room has ended and is no longer accepting requests.",
        });
        await expectNothingWritten();
    });
});

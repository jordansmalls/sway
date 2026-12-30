import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import mongoose from "mongoose";
import request from "supertest";
import { app } from "../src/app";
import Room from "../src/models/room.model";
import SongRequest from "../src/models/request.model";
import Vote from "../src/models/vote.model";
import User from "../src/models/user.model";
import RoomModerator from "../src/models/room-moderator.model";
import { initSocketIO } from "../src/controllers/request.controller";
import { getSpotifyTrack, normalize, type SpotifyCatalogTrack } from "../src/services/spotify-client";
import { authCookie } from "./cookies";

const emit = vi.fn();
let ownerId: string;
let ownerCookie: string;
let roomId: string;
let roomCode: string;

const guestCookie = () => `sway_guest=${randomUUID()}`;

const seedTrack = (id: string, extra: Record<string, unknown> = {}) => ({
    spotifyTrackId: id,
    title: `Track ${id}`,
    artist: `Artist ${id}`,
    albumArtUrl: `https://i.scdn.co/image/${id}`,
    spotifyLink: `https://open.spotify.com/track/${id}`,
    spotifyURI: `spotify:track:${id}`,
    ...extra,
});

const canonicalTrack = (
    id: string,
    opts: { explicit?: boolean; previewUrl?: string | null } = {},
): SpotifyCatalogTrack => ({
    ...normalize({
        id,
        name: `Canonical ${id}`,
        artists: [{ name: `Artist ${id}` }],
        album: { name: "Album", images: [{ url: `https://i.scdn.co/image/${id}` }] },
        duration_ms: 180_000,
        preview_url: opts.previewUrl ?? null,
        explicit: opts.explicit ?? false,
    }),
});

async function createAcceptedModerator(email: string, targetRoomId: string) {
    const auth = await request(app).post("/api/auth").send({ email, password: "password123" }).expect(201);
    const modCookie = authCookie(auth);
    const modId = auth.body.user._id as string;
    await User.updateOne({ _id: modId }, { $set: { "featureFlags.moderators": true } });
    await RoomModerator.create({
        roomId: targetRoomId,
        userId: modId,
        invitedBy: ownerId,
        status: "accepted",
        acceptedAt: new Date(),
    });
    return { modId, modCookie };
}

beforeEach(async () => {
    await SongRequest.init();
    emit.mockClear();
    vi.mocked(getSpotifyTrack).mockClear();
    initSocketIO({ to: () => ({ emit }) });

    const auth = await request(app)
        .post("/api/auth")
        .send({ email: "dj-wave3@example.com", password: "password123" })
        .expect(201);
    ownerId = auth.body.user._id;
    ownerCookie = authCookie(auth);
    await User.updateOne({ _id: ownerId }, { $set: { username: "djwave3" } });

    const room = await Room.create({
        roomName: "Wave 3 Room",
        roomDescription: "Queue moderation, guest fairness, display",
        roomCode: "WAVE3",
        roomCreator: ownerId,
        uniqueGuests: 12,
        peakConcurrentGuests: 7,
    });
    roomId = String(room._id);
    roomCode = room.roomCode;
});

describe("A19 — GET /api/rooms/:roomCode/display", () => {
    it("returns a single rich display payload with top 5 upNext, latest 5 recentlyPlayed, stats, QR, and no private fields", async () => {
        await SongRequest.create({
            roomId,
            status: "playing",
            votes: 14,
            playedAt: new Date("2026-10-10T22:00:00.000Z"),
            requestedBy: "VIP",
            guestId: "secret-playing-guest",
            boothNote: "Drop at midnight",
            boothNoteBy: "djwave3",
            boothFlagged: true,
            dedication: "Happy birthday!",
            track: seedTrack("now-playing"),
        });

        // 7 pending songs with varying votes; top 5 should be returned in votes DESC, createdAt ASC order
        for (let i = 1; i <= 7; i++) {
            await SongRequest.create({
                roomId,
                status: "pending",
                votes: i,
                guestId: `secret-pending-${i}`,
                boothNote: `Secret note ${i}`,
                boothFlagged: true,
                track: seedTrack(`pending-${i}`),
            });
        }

        // 6 played songs; latest 5 by playedAt DESC should be returned
        for (let i = 1; i <= 6; i++) {
            await SongRequest.create({
                roomId,
                status: "played",
                votes: 2,
                playedAt: new Date(`2026-10-10T20:0${i}:00.000Z`),
                guestId: `secret-played-${i}`,
                boothNote: "Private played note",
                track: seedTrack(`played-${i}`),
            });
        }

        // Rejected song counts in totalRequests and totalVotes, not pending/played
        await SongRequest.create({
            roomId,
            status: "rejected",
            votes: 3,
            rejectedReason: "Not the vibe",
            rejectedAt: new Date(),
            guestId: "secret-rejected",
            track: seedTrack("rejected-1"),
        });

        const res = await request(app).get(`/api/rooms/  wave3  /display`).expect(200);

        expect(res.body.success).toBe(true);
        expect(res.body.room).toMatchObject({
            _id: roomId,
            roomName: "Wave 3 Room",
            roomDescription: "Queue moderation, guest fairness, display",
            roomCode: "WAVE3",
            active: true,
            allowExplicit: true,
            acceptingRequests: true,
            maxPendingPerGuest: 5,
            endedAt: null,
            djUsername: "djwave3",
            liveGuests: 0,
            uniqueGuests: 12,
            peakConcurrentGuests: 7,
        });
        expect(res.body.qrDataUrl).toMatch(/^data:image\/png;base64,/);

        expect(res.body.nowPlaying.track.spotifyTrackId).toBe("now-playing");
        expect(res.body.nowPlaying.dedication).toBe("Happy birthday!");
        expect(res.body.nowPlaying.guestId).toBeUndefined();
        expect(res.body.nowPlaying.boothNote).toBeUndefined();
        expect(res.body.nowPlaying.boothNoteBy).toBeUndefined();
        expect(res.body.nowPlaying.boothFlagged).toBeUndefined();

        expect(res.body.upNext).toHaveLength(5);
        expect(res.body.upNext.map((r: any) => r.track.spotifyTrackId)).toEqual([
            "pending-7",
            "pending-6",
            "pending-5",
            "pending-4",
            "pending-3",
        ]);
        for (const item of [...res.body.upNext, ...res.body.recentlyPlayed]) {
            expect(item.guestId).toBeUndefined();
            expect(item.boothNote).toBeUndefined();
            expect(item.boothNoteBy).toBeUndefined();
            expect(item.boothFlagged).toBeUndefined();
        }

        expect(res.body.recentlyPlayed).toHaveLength(5);
        expect(res.body.recentlyPlayed.map((r: any) => r.track.spotifyTrackId)).toEqual([
            "played-6",
            "played-5",
            "played-4",
            "played-3",
            "played-2",
        ]);

        // totalRequests = 1 playing + 7 pending + 6 played + 1 rejected = 15
        // totalVotes = 14 + (1+2+3+4+5+6+7=28) + (6*2=12) + 3 = 57
        expect(res.body.stats).toEqual({
            totalRequests: 15,
            pendingCount: 7,
            playedCount: 6,
            totalVotes: 57,
        });
    });

    it("returns 404 when room code does not exist", async () => {
        const res = await request(app).get("/api/rooms/NOPE9/display").expect(404);
        expect(res.body.success).toBe(false);
    });
});

describe("B9 — Queue Moderation & Steering API", () => {
    it("updates acceptingRequests and maxPendingPerGuest (owner-only, validated) and enforces pause + custom cap", async () => {
        const { modCookie } = await createAcceptedModerator("mod-settings@example.com", roomId);

        // Validation errors
        await request(app)
            .put(`/api/rooms/${roomId}`)
            .set("Cookie", ownerCookie)
            .send({ acceptingRequests: "no" })
            .expect(400);
        await request(app)
            .put(`/api/rooms/${roomId}`)
            .set("Cookie", ownerCookie)
            .send({ maxPendingPerGuest: 0 })
            .expect(400);
        await request(app)
            .put(`/api/rooms/${roomId}`)
            .set("Cookie", ownerCookie)
            .send({ maxPendingPerGuest: 51 })
            .expect(400);
        await request(app)
            .put(`/api/rooms/${roomId}`)
            .set("Cookie", ownerCookie)
            .send({ maxPendingPerGuest: 2.5 })
            .expect(400);

        // Moderators cannot update room settings (owner-only)
        await request(app)
            .put(`/api/rooms/${roomId}`)
            .set("Cookie", modCookie)
            .send({ acceptingRequests: false })
            .expect(403);

        // Seed one existing song before pausing
        const guestA = guestCookie();
        const seeded = await request(app)
            .post("/api/requests")
            .set("Cookie", guestA)
            .send({ roomId, track: { id: "already-in-queue", name: "Existing", artist: "Artist" } })
            .expect(201);

        emit.mockClear();
        const updated = await request(app)
            .put(`/api/rooms/${roomId}`)
            .set("Cookie", ownerCookie)
            .send({ acceptingRequests: false, maxPendingPerGuest: 2 })
            .expect(200);
        expect(updated.body.updatedRoom).toMatchObject({
            acceptingRequests: false,
            maxPendingPerGuest: 2,
        });
        expect(emit).toHaveBeenCalledWith("room:updated", expect.objectContaining({
            roomId,
            acceptingRequests: false,
            maxPendingPerGuest: 2,
        }));

        // Guest submitting a NEW song is blocked with 409 REQUESTS_PAUSED
        const guestB = guestCookie();
        const pausedRes = await request(app)
            .post("/api/requests")
            .set("Cookie", guestB)
            .send({ roomId, track: { id: "blocked-while-paused", name: "New", artist: "Artist" } })
            .expect(409);
        expect(pausedRes.body).toMatchObject({
            success: false,
            code: "REQUESTS_PAUSED",
            error: "Requests are paused",
            message: "The DJ has paused new song requests.",
        });

        // Guest voting on existing pending request still works while paused
        await request(app)
            .put("/api/requests/vote")
            .set("Cookie", guestB)
            .send({ requestId: seeded.body.request._id })
            .expect(200);

        // DJ can still queue new songs while paused
        await request(app)
            .post("/api/requests")
            .set("Cookie", [ownerCookie, guestCookie()])
            .send({ roomId, track: { id: "dj-override-track", name: "DJ Pick", artist: "DJ" } })
            .expect(201);

        // Resume intake and verify custom maxPendingPerGuest=2 cap
        await request(app)
            .put(`/api/rooms/${roomId}`)
            .set("Cookie", ownerCookie)
            .send({ acceptingRequests: true })
            .expect(200);

        const capGuest = guestCookie();
        await request(app)
            .post("/api/requests")
            .set("Cookie", capGuest)
            .send({ roomId, track: { id: "cap-1", name: "Cap 1", artist: "Artist" } })
            .expect(201);
        await request(app)
            .post("/api/requests")
            .set("Cookie", capGuest)
            .send({ roomId, track: { id: "cap-2", name: "Cap 2", artist: "Artist" } })
            .expect(201);
        const overCap = await request(app)
            .post("/api/requests")
            .set("Cookie", capGuest)
            .send({ roomId, track: { id: "cap-3", name: "Cap 3", artist: "Artist" } })
            .expect(409);
        expect(overCap.body.code).toBe("GUEST_QUEUE_LIMIT");
    });

    it("supports reject with reason, blocks guest re-request spam with TRACK_REJECTED, and restores cleanly", async () => {
        const guest = guestCookie();
        const created = await request(app)
            .post("/api/requests")
            .set("Cookie", guest)
            .send({ roomId, track: { id: "spam-track", name: "Spam Song", artist: "Artist" } })
            .expect(201);
        const reqId = created.body.request._id as string;

        // Invalid reason > 200 chars -> 400
        await request(app)
            .put(`/api/requests/${reqId}/reject`)
            .set("Cookie", ownerCookie)
            .send({ reason: "x".repeat(201) })
            .expect(400);

        // Unauthorized user -> 403
        const stranger = authCookie(
            await request(app).post("/api/auth").send({ email: "stranger@example.com", password: "password123" }).expect(201),
        );
        await request(app)
            .put(`/api/requests/${reqId}/reject`)
            .set("Cookie", stranger)
            .send({ reason: "Nope" })
            .expect(403);

        // Accepted moderator can reject
        const { modCookie } = await createAcceptedModerator("mod-reject@example.com", roomId);
        emit.mockClear();
        const rejected = await request(app)
            .put(`/api/requests/${reqId}/reject`)
            .set("Cookie", modCookie)
            .send({ reason: "  Too slow for peak hour  " })
            .expect(200);
        expect(rejected.body.request).toMatchObject({
            status: "rejected",
            rejectedReason: "Too slow for peak hour",
        });
        expect(rejected.body.request.rejectedAt).toBeTruthy();
        expect(rejected.body.request.guestId).toBeUndefined();
        expect(emit).toHaveBeenCalledWith("request:updated", expect.anything());

        // Guest attempting to re-submit the rejected track is blocked with 409 TRACK_REJECTED
        const reReq = await request(app)
            .post("/api/requests")
            .set("Cookie", guestCookie())
            .send({ roomId, track: { id: "spam-track", name: "Spam Song", artist: "Artist" } })
            .expect(409);
        expect(reReq.body).toMatchObject({
            success: false,
            code: "TRACK_REJECTED",
            error: "Track was rejected",
            message: "This song was declined by the DJ for this room.",
        });

        // Restore rejected track back to pending
        emit.mockClear();
        const restored = await request(app)
            .put(`/api/requests/${reqId}/restore`)
            .set("Cookie", ownerCookie)
            .expect(200);
        expect(restored.body.request).toMatchObject({
            status: "pending",
            rejectedReason: null,
            rejectedAt: null,
        });
        expect(emit).toHaveBeenCalledWith("request:updated", expect.anything());

        // Reject again, DJ queues the same track, then restore must 409 conflict
        await request(app)
            .put(`/api/requests/${reqId}/reject`)
            .set("Cookie", ownerCookie)
            .send({ reason: "Duplicate test" })
            .expect(200);
        await request(app)
            .post("/api/requests")
            .set("Cookie", [ownerCookie, guestCookie()])
            .send({ roomId, track: { id: "spam-track", name: "Spam Song", artist: "Artist" } })
            .expect(201);
        await request(app)
            .put(`/api/requests/${reqId}/restore`)
            .set("Cookie", ownerCookie)
            .expect(409);
    });

    it("purges only pending explicit requests and their votes via POST /api/rooms/:roomId/purge-explicit", async () => {
        const exp1 = await SongRequest.create({ roomId, status: "pending", votes: 2, track: seedTrack("exp-1", { explicit: true }) });
        const exp2 = await SongRequest.create({ roomId, status: "pending", votes: 1, track: seedTrack("exp-2", { explicit: true }) });
        const clean = await SongRequest.create({ roomId, status: "pending", votes: 1, track: seedTrack("clean-1", { explicit: false }) });
        const unknown = await SongRequest.create({ roomId, status: "pending", votes: 1, track: seedTrack("unk-1") });
        const playingExp = await SongRequest.create({ roomId, status: "playing", votes: 5, track: seedTrack("play-exp", { explicit: true }) });

        await Vote.create([
            { requestId: exp1._id, roomId, guestId: randomUUID() },
            { requestId: clean._id, roomId, guestId: randomUUID() },
        ]);

        emit.mockClear();
        const res = await request(app)
            .post(`/api/rooms/${roomId}/purge-explicit`)
            .set("Cookie", ownerCookie)
            .expect(200);

        expect(res.body.success).toBe(true);
        expect(res.body.purgedCount).toBe(2);
        expect(res.body.purgedIds.sort()).toEqual([String(exp1._id), String(exp2._id)].sort());

        expect(await SongRequest.findById(exp1._id)).toBeNull();
        expect(await SongRequest.findById(exp2._id)).toBeNull();
        expect(await SongRequest.findById(clean._id)).not.toBeNull();
        expect(await SongRequest.findById(unknown._id)).not.toBeNull();
        expect(await SongRequest.findById(playingExp._id)).not.toBeNull();
        expect(await Vote.countDocuments({ requestId: exp1._id })).toBe(0);
        expect(await Vote.countDocuments({ requestId: clean._id })).toBe(1);
        expect(emit.mock.calls.filter(([event]) => event === "request:deleted")).toHaveLength(2);
    });

    it("supports PUT /api/requests/batch for delete and reject actions", async () => {
        const p1 = await SongRequest.create({ roomId, status: "pending", votes: 1, track: seedTrack("b-1") });
        const p2 = await SongRequest.create({ roomId, status: "pending", votes: 1, track: seedTrack("b-2") });
        const p3 = await SongRequest.create({ roomId, status: "pending", votes: 1, track: seedTrack("b-3") });
        const playing = await SongRequest.create({ roomId, status: "playing", votes: 3, track: seedTrack("b-playing") });
        await Vote.create({ requestId: p1._id, roomId, guestId: randomUUID() });

        // Validation: invalid action / empty / >100 IDs
        await request(app)
            .put("/api/requests/batch")
            .set("Cookie", ownerCookie)
            .send({ roomId, requestIds: [], action: "delete" })
            .expect(400);
        await request(app)
            .put("/api/requests/batch")
            .set("Cookie", ownerCookie)
            .send({ roomId, requestIds: [String(p1._id)], action: "archive" })
            .expect(400);

        // Batch delete p1 + playing (playing must be untouched!)
        emit.mockClear();
        const delRes = await request(app)
            .put("/api/requests/batch")
            .set("Cookie", ownerCookie)
            .send({ roomId, requestIds: [String(p1._id), String(playing._id)], action: "delete" })
            .expect(200);
        expect(delRes.body).toEqual({
            success: true,
            action: "delete",
            affectedCount: 1,
            affectedIds: [String(p1._id)],
        });
        expect(await SongRequest.findById(p1._id)).toBeNull();
        expect(await Vote.countDocuments({ requestId: p1._id })).toBe(0);
        expect(await SongRequest.findById(playing._id)).not.toBeNull();
        expect(emit).toHaveBeenCalledWith("request:deleted", { roomId, requestId: String(p1._id) });

        // Batch reject p2 + p3 with reason
        emit.mockClear();
        const rejRes = await request(app)
            .put("/api/requests/batch")
            .set("Cookie", ownerCookie)
            .send({ roomId, requestIds: [String(p2._id), String(p3._id)], action: "reject", reason: "Closing soon" })
            .expect(200);
        expect(rejRes.body.affectedCount).toBe(2);
        expect(rejRes.body.affectedIds.sort()).toEqual([String(p2._id), String(p3._id)].sort());
        const updatedP2 = await SongRequest.findById(p2._id).lean();
        expect(updatedP2?.status).toBe("rejected");
        expect(updatedP2?.rejectedReason).toBe("Closing soon");
        expect(updatedP2?.rejectedAt).toBeInstanceOf(Date);
        expect(emit.mock.calls.filter(([event]) => event === "request:updated")).toHaveLength(2);
    });
});

describe("B10 — Guest Feedback, Fairness & Opt-In Pagination API", () => {
    it("persists track.previewUrl from Spotify and validates requestedBy & dedication", async () => {
        vi.mocked(getSpotifyTrack).mockResolvedValueOnce(
            canonicalTrack("prev-1", { previewUrl: "https://p.scdn.co/mp3-preview/abc123" }),
        );

        const created = await request(app)
            .post("/api/requests")
            .set("Cookie", guestCookie())
            .send({
                roomId,
                requestedBy: "  DJ Fan  ",
                dedication: "  For Sarah's birthday!  ",
                track: { id: "prev-1", name: "Ignored", artist: "Ignored" },
            })
            .expect(201);

        expect(created.body.request.requestedBy).toBe("DJ Fan");
        expect(created.body.request.dedication).toBe("For Sarah's birthday!");
        expect(created.body.request.track.previewUrl).toBe("https://p.scdn.co/mp3-preview/abc123");

        // Null previewUrl when unavailable
        vi.mocked(getSpotifyTrack).mockResolvedValueOnce(canonicalTrack("prev-2", { previewUrl: null }));
        const noPreview = await request(app)
            .post("/api/requests")
            .set("Cookie", guestCookie())
            .send({ roomId, track: { id: "prev-2", name: "No Preview", artist: "Artist" } })
            .expect(201);
        expect(noPreview.body.request.track.previewUrl).toBeNull();
        expect(noPreview.body.request.dedication).toBeNull();

        // Validation: requestedBy > 50 chars
        const longName = await request(app)
            .post("/api/requests")
            .set("Cookie", guestCookie())
            .send({ roomId, requestedBy: "a".repeat(51), track: { id: "bad-1", name: "Bad", artist: "Artist" } })
            .expect(400);
        expect(longName.body).toEqual({
            success: false,
            error: "Invalid requester name",
            message: "Name must be 50 characters or fewer.",
        });

        // Validation: dedication > 140 chars or non-string
        const longDed = await request(app)
            .post("/api/requests")
            .set("Cookie", guestCookie())
            .send({ roomId, dedication: "d".repeat(141), track: { id: "bad-2", name: "Bad", artist: "Artist" } })
            .expect(400);
        expect(longDed.body).toEqual({
            success: false,
            error: "Invalid dedication",
            message: "Dedication must be 140 characters or fewer.",
        });

        const nonStringDed = await request(app)
            .post("/api/requests")
            .set("Cookie", guestCookie())
            .send({ roomId, dedication: 12345, track: { id: "bad-3", name: "Bad", artist: "Artist" } })
            .expect(400);
        expect(nonStringDed.body.error).toBe("Invalid dedication");
    });

    it("supports DELETE /api/requests/:requestId/vote (unvote) safely without dropping below 0", async () => {
        const guest1 = guestCookie();
        const guest2 = guestCookie();
        const created = await request(app)
            .post("/api/requests")
            .set("Cookie", guest1)
            .send({ roomId, track: { id: "unvote-track", name: "Unvote Me", artist: "Artist" } })
            .expect(201);
        const reqId = created.body.request._id as string;

        await request(app).put("/api/requests/vote").set("Cookie", guest2).send({ requestId: reqId }).expect(200);
        expect((await SongRequest.findById(reqId))?.votes).toBe(2);

        emit.mockClear();
        const unvoted = await request(app)
            .delete(`/api/requests/${reqId}/vote`)
            .set("Cookie", guest2)
            .expect(200);
        expect(unvoted.body).toMatchObject({
            success: true,
            hasVoted: false,
            request: { _id: reqId, votes: 1, hasVoted: false },
        });
        expect(emit).toHaveBeenCalledWith("request:updated", expect.anything());

        // Second unvote by same guest -> 404 Vote not found
        const again = await request(app)
            .delete(`/api/requests/${reqId}/vote`)
            .set("Cookie", guest2)
            .expect(404);
        expect(again.body).toEqual({
            success: false,
            error: "Vote not found",
            message: "You have not voted for this song.",
        });

        // Cannot unvote a playing request -> 409
        await request(app).put(`/api/requests/${reqId}/mark-playing`).set("Cookie", ownerCookie).expect(200);
        await request(app)
            .delete(`/api/requests/${reqId}/vote`)
            .set("Cookie", guest1)
            .expect(409);
    });

    it("supports DELETE /api/requests/:requestId/withdraw for own pending requests only (403 others, 409 playing/played)", async () => {
        const ownerGuest = guestCookie();
        const otherGuest = guestCookie();

        const created = await request(app)
            .post("/api/requests")
            .set("Cookie", ownerGuest)
            .send({ roomId, track: { id: "withdraw-1", name: "Withdraw Me", artist: "Artist" } })
            .expect(201);
        const reqId = created.body.request._id as string;

        // Another guest cannot withdraw -> 403
        const forbidden = await request(app)
            .delete(`/api/requests/${reqId}/withdraw`)
            .set("Cookie", otherGuest)
            .expect(403);
        expect(forbidden.body.error).toBe("Forbidden");

        // Owner guest withdraws own pending request -> 200
        emit.mockClear();
        const withdrawn = await request(app)
            .delete(`/api/requests/${reqId}/withdraw`)
            .set("Cookie", ownerGuest)
            .expect(200);
        expect(withdrawn.body).toEqual({ success: true, withdrawnId: reqId });
        expect(await SongRequest.findById(reqId)).toBeNull();
        expect(await Vote.countDocuments({ requestId: reqId })).toBe(0);
        expect(emit).toHaveBeenCalledWith("request:deleted", { requestId: reqId, roomId });

        // Owner guest cannot withdraw a playing or played request -> 409
        const second = await request(app)
            .post("/api/requests")
            .set("Cookie", ownerGuest)
            .send({ roomId, track: { id: "withdraw-2", name: "Playing Song", artist: "Artist" } })
            .expect(201);
        const secondId = second.body.request._id as string;
        await request(app).put(`/api/requests/${secondId}/mark-playing`).set("Cookie", ownerCookie).expect(200);
        await request(app)
            .delete(`/api/requests/${secondId}/withdraw`)
            .set("Cookie", ownerGuest)
            .expect(409);
        await request(app).put(`/api/requests/${secondId}/mark-played`).set("Cookie", ownerCookie).expect(200);
        await request(app)
            .delete(`/api/requests/${secondId}/withdraw`)
            .set("Cookie", ownerGuest)
            .expect(409);
    });

    it("returns isMine without leaking guestId, additive meta counts, and opt-in cursor pagination on list endpoints", async () => {
        await Room.updateOne({ _id: roomId }, { $set: { maxPendingPerGuest: 7 } });

        const guestA = guestCookie();
        const guestB = guestCookie();
        const guestAId = guestA.split("=")[1]!;
        const guestBId = guestB.split("=")[1]!;

        await SongRequest.create([
            { roomId, status: "pending", votes: 10, guestId: guestAId, track: seedTrack("p-1") },
            { roomId, status: "pending", votes: 8, guestId: guestBId, track: seedTrack("p-2") },
            { roomId, status: "pending", votes: 6, guestId: guestAId, track: seedTrack("p-3") },
            { roomId, status: "pending", votes: 4, guestId: guestBId, track: seedTrack("p-4") },
            { roomId, status: "played", votes: 2, guestId: guestAId, track: seedTrack("p-5") },
        ]);

        // 1. Full list (no pagination params) -> no pagination object, accurate isMine + meta, zero guestId leakage
        const full = await request(app)
            .get(`/api/requests/${roomId}/requests`)
            .set("Cookie", guestA)
            .expect(200);
        expect(full.body.requests).toHaveLength(5);
        expect(full.body.pagination).toBeUndefined();
        expect(full.body.meta).toEqual({
            guestPendingCount: 2,
            maxPendingPerGuest: 7,
            roomPendingCount: 4,
            maxRoomPending: 200,
        });
        expect(full.body.requests.map((r: any) => ({ id: r.track.spotifyTrackId, isMine: r.isMine }))).toEqual([
            { id: "p-1", isMine: true },
            { id: "p-2", isMine: false },
            { id: "p-3", isMine: true },
            { id: "p-4", isMine: false },
            { id: "p-5", isMine: true },
        ]);
        for (const item of full.body.requests) {
            expect(item.guestId).toBeUndefined();
        }

        // 2. Opt-in pagination on GET /api/requests/:roomId/requests
        const page1 = await request(app)
            .get(`/api/requests/${roomId}/requests?limit=2`)
            .set("Cookie", guestA)
            .expect(200);
        expect(page1.body.requests.map((r: any) => r.track.spotifyTrackId)).toEqual(["p-1", "p-2"]);
        expect(page1.body.pagination).toEqual({ limit: 2, hasMore: true, nextCursor: "2" });

        const page2 = await request(app)
            .get(`/api/requests/${roomId}/requests?limit=2&cursor=${page1.body.pagination.nextCursor}`)
            .set("Cookie", guestA)
            .expect(200);
        expect(page2.body.requests.map((r: any) => r.track.spotifyTrackId)).toEqual(["p-3", "p-4"]);
        expect(page2.body.pagination).toEqual({ limit: 2, hasMore: true, nextCursor: "4" });

        const page3 = await request(app)
            .get(`/api/requests/${roomId}/requests?limit=2&cursor=${page2.body.pagination.nextCursor}`)
            .set("Cookie", guestA)
            .expect(200);
        expect(page3.body.requests.map((r: any) => r.track.spotifyTrackId)).toEqual(["p-5"]);
        expect(page3.body.pagination).toEqual({ limit: 2, hasMore: false, nextCursor: null });

        // Invalid pagination params -> 400
        await request(app).get(`/api/requests/${roomId}/requests?limit=0`).expect(400);
        await request(app).get(`/api/requests/${roomId}/requests?limit=101`).expect(400);
        await request(app).get(`/api/requests/${roomId}/requests?limit=2&cursor=invalid`).expect(400);

        // 3. GET /api/rooms/:roomCode/fetch/requests also exposes isMine, meta, and opt-in pagination without guestId
        const roomFetch = await request(app)
            .get(`/api/rooms/${roomCode}/fetch/requests?limit=2`)
            .set("Cookie", guestA)
            .expect(200);
        expect(roomFetch.body.data).toHaveLength(2);
        expect(roomFetch.body.data.map((d: any) => d.isMine)).toEqual([true, false]);
        expect(roomFetch.body.data.every((d: any) => d.guestId === undefined)).toBe(true);
        expect(roomFetch.body.meta).toEqual({
            guestPendingCount: 2,
            maxPendingPerGuest: 7,
            roomPendingCount: 4,
            maxRoomPending: 200,
        });
        expect(roomFetch.body.pagination).toEqual({ limit: 2, hasMore: true, nextCursor: "2" });

        // 4. Missing roomId still returns 404
        const missingRoomId = String(new mongoose.Types.ObjectId());
        await request(app).get(`/api/requests/${missingRoomId}/requests?limit=5`).expect(404);
    });
});

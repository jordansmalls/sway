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
import CrateTrack from "../src/models/crate-track.model";
import { initSocketIO } from "../src/controllers/request.controller";
import { getSpotifyTrack, normalize, type SpotifyCatalogTrack } from "../src/services/spotify-client";
import {
    isTrackBlockedByDoNotPlay,
    sanitizeDoNotPlayInput,
    serializeDoNotPlay,
} from "../src/services/room-guardrails";
import { buildTrackFingerprint } from "../src/utils/serato-parser";
import { authCookie } from "./cookies";

const emit = vi.fn();
const guestCookie = () => `sway_guest=${randomUUID()}`;

const canonicalTrack = (
    id: string,
    name: string,
    artist: string,
): SpotifyCatalogTrack => ({
    ...normalize({
        id,
        name,
        artists: [{ name: artist }],
        album: { name: "Album", images: [{ url: `https://i.scdn.co/image/${id}` }] },
        duration_ms: 195_000,
        preview_url: null,
        explicit: false,
    }),
});

async function registerDj(email: string, username?: string) {
    const auth = await request(app)
        .post("/api/auth")
        .send({ email, password: "password123" })
        .expect(201);
    const cookie = authCookie(auth);
    const userId = String(auth.body.user._id);
    if (username) {
        await User.updateOne({ _id: userId }, { $set: { username, hasUsername: true } });
    }
    return { userId, cookie };
}

async function createAcceptedModerator(email: string, roomId: string, invitedBy: string) {
    const mod = await registerDj(email);
    await User.updateOne({ _id: mod.userId }, { $set: { "featureFlags.moderators": true } });
    await RoomModerator.create({
        roomId,
        userId: mod.userId,
        invitedBy,
        status: "accepted",
        acceptedAt: new Date(),
    });
    return mod;
}

async function seedCrateTrack(userId: string, artist: string, title: string, position = 0) {
    const crateId = new mongoose.Types.ObjectId();
    const importId = new mongoose.Types.ObjectId();
    return CrateTrack.create({
        userId: new mongoose.Types.ObjectId(userId),
        crateId,
        importId,
        position,
        fingerprint: buildTrackFingerprint(artist, title),
        title,
        artist,
        normalizedArtist: artist.trim().toLowerCase(),
    });
}

beforeEach(async () => {
    await Promise.all([Room.init(), SongRequest.init(), CrateTrack.init()]);
    emit.mockClear();
    vi.mocked(getSpotifyTrack).mockClear();
    initSocketIO({ to: () => ({ emit }) });
});

describe("room-guardrails service unit tests", () => {
    it("sanitizes, trims, deduplicates case-insensitively, and caps Do Not Play inputs at 100 tracks and 100 artists", () => {
        expect("error" in sanitizeDoNotPlayInput(null)).toBe(true);
        expect("error" in sanitizeDoNotPlayInput([])).toBe(true);
        expect("error" in sanitizeDoNotPlayInput({ tracks: "nope" })).toBe(true);
        expect("error" in sanitizeDoNotPlayInput({ artists: 123 })).toBe(true);
        expect("error" in sanitizeDoNotPlayInput({ tracks: [{ title: "   ", artist: "A" }] })).toBe(true);
        expect("error" in sanitizeDoNotPlayInput({ tracks: [{ title: "Valid", artist: 42 }] })).toBe(true);
        expect("error" in sanitizeDoNotPlayInput({ tracks: [{ title: "Valid", spotifyTrackId: 42 }] })).toBe(true);
        expect("error" in sanitizeDoNotPlayInput({ artists: [42] })).toBe(true);

        const manyTracks = Array.from({ length: 120 }, (_, i) => ({
            spotifyTrackId: `sp-${i}`,
            title: `  Track ${i}  `,
            artist: `  Artist ${i}  `,
        }));
        const manyArtists = Array.from({ length: 120 }, (_, i) => `  Artist ${i}  `);

        const parsed = sanitizeDoNotPlayInput({
            tracks: [
                { spotifyTrackId: "  id-1  ", title: "  Baby Shark ", artist: " Pinkfong " },
                { spotifyTrackId: "ID-1", title: "Duplicate by ID", artist: "Other" },
                { title: "baby shark!", artist: "pinkfong" },
                ...manyTracks,
            ],
            artists: ["  Drake ", "drake", "   ", ...manyArtists],
        });

        expect("value" in parsed).toBe(true);
        if ("value" in parsed) {
            expect(parsed.value.tracks).toHaveLength(100);
            expect(parsed.value.tracks[0]).toEqual({
                spotifyTrackId: "id-1",
                title: "Baby Shark",
                artist: "Pinkfong",
            });
            expect(parsed.value.artists).toHaveLength(100);
            expect(parsed.value.artists[0]).toBe("Drake");
        }
    });

    it("matches Do Not Play rules accurately without false positives", () => {
        const list = {
            tracks: [
                { spotifyTrackId: "sp-blocked", title: "Cha Cha Slide", artist: "DJ Casper" },
                { spotifyTrackId: null, title: "Don't Stop Believin'", artist: "Journey" },
                { spotifyTrackId: null, title: "Macarena", artist: "" },
            ],
            artists: ["Drake", "Simon & Garfunkel"],
        };

        // Spotify ID match
        expect(
            isTrackBlockedByDoNotPlay({ spotifyTrackId: "sp-blocked", title: "Different", artist: "Other" }, list),
        ).toMatchObject({ blocked: true, reason: "track" });

        // Normalized title + artist match (punctuation/apostrophe/case differences)
        expect(
            isTrackBlockedByDoNotPlay({ spotifyTrackId: "other-1", title: "Dont Stop Believin", artist: "journey" }, list),
        ).toMatchObject({ blocked: true, reason: "track" });

        // Title-only match when blocked entry has empty artist
        expect(
            isTrackBlockedByDoNotPlay({ spotifyTrackId: "other-2", title: "MACARENA!", artist: "Los Del Rio" }, list),
        ).toMatchObject({ blocked: true, reason: "track" });

        // Artist match: exact, comma-separated, &, feat., ft.
        expect(
            isTrackBlockedByDoNotPlay({ title: "God's Plan", artist: "Drake" }, list),
        ).toMatchObject({ blocked: true, reason: "artist", matchedValue: "Drake" });
        expect(
            isTrackBlockedByDoNotPlay({ title: "Jimmy Cooks", artist: "21 Savage, Drake" }, list),
        ).toMatchObject({ blocked: true, reason: "artist", matchedValue: "Drake" });
        expect(
            isTrackBlockedByDoNotPlay({ title: "Life Is Good", artist: "Future & Drake" }, list),
        ).toMatchObject({ blocked: true, reason: "artist", matchedValue: "Drake" });
        expect(
            isTrackBlockedByDoNotPlay({ title: "Wait For U", artist: "Future feat. Drake" }, list),
        ).toMatchObject({ blocked: true, reason: "artist", matchedValue: "Drake" });
        expect(
            isTrackBlockedByDoNotPlay({ title: "Sound of Silence", artist: "Simon & Garfunkel" }, list),
        ).toMatchObject({ blocked: true, reason: "artist", matchedValue: "Simon & Garfunkel" });

        // Must NOT false-positive on substring or unrelated full name
        expect(
            isTrackBlockedByDoNotPlay({ title: "Forest Song", artist: "Mandrake" }, list),
        ).toEqual({ blocked: false });
        expect(
            isTrackBlockedByDoNotPlay({ title: "Rock On", artist: "The Mandrake Project" }, list),
        ).toEqual({ blocked: false });
        expect(
            isTrackBlockedByDoNotPlay({ title: "I Found a Way", artist: "Drake Bell" }, list),
        ).toEqual({ blocked: false });

        // serializeDoNotPlay strips extra subdoc properties like _id
        expect(
            serializeDoNotPlay({
                tracks: [{ _id: "mongo-id", spotifyTrackId: "abc", title: "Song", artist: "Artist" }],
                artists: ["Drake"],
            }),
        ).toEqual({
            tracks: [{ spotifyTrackId: "abc", title: "Song", artist: "Artist" }],
            artists: ["Drake"],
        });
    });
});

describe("Wave 4C — Pre-Event Collection Mode & Go Live", () => {
    it("creates a room in preEventMode with scheduledAt, accepts guest requests/votes, and transitions via POST /go-live", async () => {
        const dj = await registerDj("preevent-dj@example.com", "dj_preevent");
        const scheduledIso = "2027-06-15T20:00:00.000Z";

        // Validation checks on create
        await request(app)
            .post("/api/rooms")
            .set("Cookie", dj.cookie)
            .send({ roomName: "Bad", roomDescription: "Bad", preEventMode: "yes" })
            .expect(400);
        await request(app)
            .post("/api/rooms")
            .set("Cookie", dj.cookie)
            .send({ roomName: "Bad", roomDescription: "Bad", scheduledAt: "not-a-date" })
            .expect(400);
        await request(app)
            .post("/api/rooms")
            .set("Cookie", dj.cookie)
            .send({ roomName: "Bad", roomDescription: "Bad", crateOnlyMode: 1 })
            .expect(400);
        await request(app)
            .post("/api/rooms")
            .set("Cookie", dj.cookie)
            .send({ roomName: "Bad", roomDescription: "Bad", maxPendingPerGuest: 99 })
            .expect(400);

        const created = await request(app)
            .post("/api/rooms")
            .set("Cookie", dj.cookie)
            .send({
                roomName: "Sarah & Mike Wedding",
                roomDescription: "Drop your dancefloor requests before Saturday!",
                preEventMode: true,
                scheduledAt: scheduledIso,
                maxPendingPerGuest: 3,
                crateOnlyMode: false,
            })
            .expect(201);

        const roomId = String(created.body.newRoom._id);
        const roomCode = String(created.body.newRoom.roomCode);

        expect(created.body.newRoom).toMatchObject({
            preEventMode: true,
            scheduledAt: scheduledIso,
            crateOnlyMode: false,
            acceptingRequests: true,
            maxPendingPerGuest: 3,
            doNotPlay: { tracks: [], artists: [] },
        });

        // Verify all room read payloads expose the exact shared guardrail contract
        const [details, joined, activeRoomRes, displayRes, summaryRes] = await Promise.all([
            request(app).get(`/api/rooms/${roomCode}`).expect(200),
            request(app).post("/api/rooms/join").send({ roomCode }).expect(200),
            request(app).get(`/api/users/${dj.userId}/rooms/active`).expect(200),
            request(app).get(`/api/rooms/${roomCode}/display`).expect(200),
            request(app).get("/api/rooms/active/summary").set("Cookie", dj.cookie).expect(200),
        ]);

        const expectedContract = {
            preEventMode: true,
            scheduledAt: scheduledIso,
            crateOnlyMode: false,
            acceptingRequests: true,
            maxPendingPerGuest: 3,
            doNotPlay: { tracks: [], artists: [] },
        };

        expect(details.body.roomDetails).toMatchObject(expectedContract);
        expect(joined.body.roomDetails).toMatchObject(expectedContract);
        expect(activeRoomRes.body.activeRoom).toMatchObject(expectedContract);
        expect(displayRes.body.room).toMatchObject(expectedContract);
        expect(summaryRes.body.activeRoom).toMatchObject(expectedContract);

        // Guests can submit requests and vote in pre-event mode
        const guest1 = guestCookie();
        const guest2 = guestCookie();
        const reqRes = await request(app)
            .post("/api/requests")
            .set("Cookie", guest1)
            .send({
                roomId,
                requestedBy: "Bridesmaid",
                track: { id: "pre-track-1", name: "September", artist: "Earth, Wind & Fire" },
            })
            .expect(201);
        const requestId = String(reqRes.body.request._id);

        const voteRes = await request(app)
            .put("/api/requests/vote")
            .set("Cookie", guest2)
            .send({ requestId })
            .expect(200);
        expect(voteRes.body.request.votes).toBe(2);

        // Moderators and other users cannot call go-live
        const mod = await createAcceptedModerator("mod-golive@example.com", roomId, dj.userId);
        await request(app)
            .post(`/api/rooms/${roomId}/go-live`)
            .set("Cookie", mod.cookie)
            .expect(403);

        // Owner transitions the room to live
        emit.mockClear();
        const liveRes = await request(app)
            .post(`/api/rooms/${roomId}/go-live`)
            .set("Cookie", dj.cookie)
            .expect(200);

        expect(liveRes.body).toMatchObject({
            success: true,
            message: "Room is now live!",
            room: {
                _id: roomId,
                preEventMode: false,
                scheduledAt: scheduledIso,
                crateOnlyMode: false,
                acceptingRequests: true,
                maxPendingPerGuest: 3,
                doNotPlay: { tracks: [], artists: [] },
            },
        });

        expect(emit).toHaveBeenCalledWith(
            "room:updated",
            expect.objectContaining({
                roomId,
                preEventMode: false,
                scheduledAt: expect.anything(),
            }),
        );

        const detailsAfter = await request(app).get(`/api/rooms/${roomCode}`).expect(200);
        expect(detailsAfter.body.roomDetails.preEventMode).toBe(false);
        expect(detailsAfter.body.roomDetails.scheduledAt).toBe(scheduledIso);

        // Ending the room makes go-live return 409 ROOM_ENDED
        await request(app).put("/api/rooms/end").set("Cookie", dj.cookie).send({ roomId }).expect(200);
        const endedLive = await request(app)
            .post(`/api/rooms/${roomId}/go-live`)
            .set("Cookie", dj.cookie)
            .expect(409);
        expect(endedLive.body.code).toBe("ROOM_ENDED");
    });
});

describe("Wave 4C — Per-room & Reusable DJ Do Not Play Lists", () => {
    it("blocks tracks by spotifyTrackId, normalized title+artist, and banned artist (with no substring false positives) while allowing DJ overrides", async () => {
        const dj = await registerDj("dnp-dj@example.com", "dj_dnp");
        const created = await request(app)
            .post("/api/rooms")
            .set("Cookie", dj.cookie)
            .send({
                roomName: "Wedding Reception",
                roomDescription: "Curated vibes only",
                doNotPlay: {
                    tracks: [
                        { spotifyTrackId: "sp-chicken-dance", title: "Chicken Dance", artist: "Werner Thomas" },
                        { title: "Don't Stop Believin'", artist: "Journey" },
                        { title: "Electric Slide", artist: "" },
                    ],
                    artists: ["Drake"],
                },
            })
            .expect(201);

        const roomId = String(created.body.newRoom._id);
        expect(created.body.newRoom.doNotPlay).toEqual({
            tracks: [
                { spotifyTrackId: "sp-chicken-dance", title: "Chicken Dance", artist: "Werner Thomas" },
                { spotifyTrackId: null, title: "Don't Stop Believin'", artist: "Journey" },
                { spotifyTrackId: null, title: "Electric Slide", artist: "" },
            ],
            artists: ["Drake"],
        });
        // Ensure Mongoose _id was stripped from serialized track entries
        expect(created.body.newRoom.doNotPlay.tracks[0]._id).toBeUndefined();

        emit.mockClear();

        // 1. Blocked by spotifyTrackId
        const byId = await request(app)
            .post("/api/requests")
            .set("Cookie", guestCookie())
            .send({
                roomId,
                track: { id: "sp-chicken-dance", name: "Totally Different Title", artist: "Other" },
            })
            .expect(409);
        expect(byId.body).toEqual({
            success: false,
            code: "TRACK_BLOCKED",
            error: "Not available for this event",
            message: "Not available for this event.",
        });

        // 2. Blocked by normalized title + artist (punctuation/case differences)
        const byTitleArtist = await request(app)
            .post("/api/requests")
            .set("Cookie", guestCookie())
            .send({
                roomId,
                track: { id: "other-journey-id", name: "dont stop believin", artist: "JOURNEY" },
            })
            .expect(409);
        expect(byTitleArtist.body.code).toBe("TRACK_BLOCKED");

        // 3. Blocked by title-only rule when artist is empty
        const byTitleOnly = await request(app)
            .post("/api/requests")
            .set("Cookie", guestCookie())
            .send({
                roomId,
                track: { id: "slide-id", name: "Electric Slide!", artist: "Marcia Griffiths" },
            })
            .expect(409);
        expect(byTitleOnly.body.code).toBe("TRACK_BLOCKED");

        // 4. Blocked by banned artist ("Drake" blocks "21 Savage, Drake" even via canonical Spotify metadata)
        vi.mocked(getSpotifyTrack).mockResolvedValueOnce(
            canonicalTrack("sp-jimmy-cooks", "Jimmy Cooks", "21 Savage, Drake"),
        );
        const byArtistCollab = await request(app)
            .post("/api/requests")
            .set("Cookie", guestCookie())
            .send({
                roomId,
                track: { id: "sp-jimmy-cooks", name: "Spoofed Name", artist: "Spoofed Artist" },
            })
            .expect(409);
        expect(byArtistCollab.body.code).toBe("TRACK_BLOCKED");

        // Nothing written or emitted for any blocked submission
        expect(await SongRequest.countDocuments({ roomId })).toBe(0);
        expect(await Vote.countDocuments({ roomId })).toBe(0);
        expect(emit).not.toHaveBeenCalled();

        // 5. Artist "Mandrake" is NOT false-positived by banning "Drake"
        const mandrake = await request(app)
            .post("/api/requests")
            .set("Cookie", guestCookie())
            .send({
                roomId,
                track: { id: "sp-mandrake", name: "Forest Groove", artist: "Mandrake" },
            })
            .expect(201);
        expect(mandrake.body.request.track.artist).toBe("Mandrake");

        // 6. DJ owner can override Do Not Play and queue a blocked artist track
        const djOverride = await request(app)
            .post("/api/requests")
            .set("Cookie", [dj.cookie, guestCookie()])
            .send({
                roomId,
                track: { id: "sp-drake-override", name: "One Dance", artist: "Drake" },
            })
            .expect(201);
        expect(djOverride.body.request.track.artist).toBe("Drake");

        // 7. Owner can update doNotPlay via PUT /api/rooms/:roomId and it emits room:updated
        emit.mockClear();
        const updated = await request(app)
            .put(`/api/rooms/${roomId}`)
            .set("Cookie", dj.cookie)
            .send({
                doNotPlay: {
                    tracks: [],
                    artists: ["Nickelback"],
                },
            })
            .expect(200);
        expect(updated.body.updatedRoom.doNotPlay).toEqual({
            tracks: [],
            artists: ["Nickelback"],
        });
        expect(emit).toHaveBeenCalledWith(
            "room:updated",
            expect.objectContaining({
                roomId,
                doNotPlay: { tracks: [], artists: ["Nickelback"] },
            }),
        );

        // Now Drake is allowed and Nickelback is blocked
        await request(app)
            .post("/api/requests")
            .set("Cookie", guestCookie())
            .send({
                roomId,
                track: { id: "sp-drake-allowed", name: "Passionfruit", artist: "Drake" },
            })
            .expect(201);
        const nbBlocked = await request(app)
            .post("/api/requests")
            .set("Cookie", guestCookie())
            .send({
                roomId,
                track: { id: "sp-nickelback", name: "Photograph", artist: "Nickelback" },
            })
            .expect(409);
        expect(nbBlocked.body.code).toBe("TRACK_BLOCKED");
    });

    it("supports GET/PUT /api/users/do-not-play, exposes defaultDoNotPlay on /api/users/me, and applies useDefaultDoNotPlay on room creation", async () => {
        const dj = await registerDj("default-dnp@example.com", "dj_default_dnp");

        // Defaults to empty
        const initialGet = await request(app)
            .get("/api/users/do-not-play")
            .set("Cookie", dj.cookie)
            .expect(200);
        expect(initialGet.body).toEqual({
            success: true,
            doNotPlay: { tracks: [], artists: [] },
        });

        const meInitial = await request(app)
            .get("/api/users/me")
            .set("Cookie", dj.cookie)
            .expect(200);
        expect(meInitial.body.user.defaultDoNotPlay).toEqual({ tracks: [], artists: [] });

        // Reject invalid payloads
        await request(app)
            .put("/api/users/do-not-play")
            .set("Cookie", dj.cookie)
            .send({ tracks: "not-an-array" })
            .expect(400);

        // Save reusable DJ-level Do Not Play list
        const saved = await request(app)
            .put("/api/users/do-not-play")
            .set("Cookie", dj.cookie)
            .send({
                tracks: [
                    { spotifyTrackId: "sp-ymca", title: "  Y.M.C.A. ", artist: " Village People " },
                ],
                artists: ["  Kid Rock  ", "kid rock"],
            })
            .expect(200);

        expect(saved.body).toEqual({
            success: true,
            message: "Default Do Not Play list updated.",
            doNotPlay: {
                tracks: [{ spotifyTrackId: "sp-ymca", title: "Y.M.C.A.", artist: "Village People" }],
                artists: ["Kid Rock"],
            },
        });

        const meAfter = await request(app)
            .get("/api/users/me")
            .set("Cookie", dj.cookie)
            .expect(200);
        expect(meAfter.body.user.defaultDoNotPlay).toEqual({
            tracks: [{ spotifyTrackId: "sp-ymca", title: "Y.M.C.A.", artist: "Village People" }],
            artists: ["Kid Rock"],
        });

        // Create room with useDefaultDoNotPlay: true + an extra per-room track -> merged cleanly
        const created = await request(app)
            .post("/api/rooms")
            .set("Cookie", dj.cookie)
            .send({
                roomName: "Saturday Gala",
                roomDescription: "Black tie",
                useDefaultDoNotPlay: true,
                doNotPlay: {
                    tracks: [{ title: "Cotton Eye Joe", artist: "Rednex" }],
                    artists: ["Pitbull"],
                },
            })
            .expect(201);

        const roomId = String(created.body.newRoom._id);
        expect(created.body.newRoom.doNotPlay).toEqual({
            tracks: [
                { spotifyTrackId: "sp-ymca", title: "Y.M.C.A.", artist: "Village People" },
                { spotifyTrackId: null, title: "Cotton Eye Joe", artist: "Rednex" },
            ],
            artists: ["Kid Rock", "Pitbull"],
        });

        // Both inherited default and room-specific entries are enforced
        const blockedDefault = await request(app)
            .post("/api/requests")
            .set("Cookie", guestCookie())
            .send({
                roomId,
                track: { id: "sp-kid-rock", name: "All Summer Long", artist: "Kid Rock" },
            })
            .expect(409);
        expect(blockedDefault.body.code).toBe("TRACK_BLOCKED");

        const blockedExtra = await request(app)
            .post("/api/requests")
            .set("Cookie", guestCookie())
            .send({
                roomId,
                track: { id: "sp-cotton", name: "Cotton Eye Joe", artist: "Rednex" },
            })
            .expect(409);
        expect(blockedExtra.body.code).toBe("TRACK_BLOCKED");
    });
});

describe("Wave 4C — Crate-Only Mode", () => {
    it("blocks tracks outside the DJ's CrateTrack library with 409 CRATE_ONLY_BLOCKED and admits tracks in the crate", async () => {
        const dj = await registerDj("crate-dj@example.com", "dj_crate");

        const created = await request(app)
            .post("/api/rooms")
            .set("Cookie", dj.cookie)
            .send({
                roomName: "Vinyl & Serato Only",
                roomDescription: "Requests strictly from my imported crates",
                crateOnlyMode: true,
            })
            .expect(201);

        const roomId = String(created.body.newRoom._id);
        expect(created.body.newRoom.crateOnlyMode).toBe(true);

        // Before DJ imports any crates, guest requests are blocked with CRATE_ONLY_BLOCKED
        const emptyLibBlocked = await request(app)
            .post("/api/requests")
            .set("Cookie", guestCookie())
            .send({
                roomId,
                track: { id: "sp-levels", name: "Levels", artist: "Avicii" },
            })
            .expect(409);
        expect(emptyLibBlocked.body).toEqual({
            success: false,
            code: "CRATE_ONLY_BLOCKED",
            error: "Crate-only mode",
            message: "Only tracks from the DJ's library can be requested in this room.",
        });

        // Seed tracks in DJ's imported CrateTrack library
        await seedCrateTrack(dj.userId, "Avicii", "Levels", 0);
        await seedCrateTrack(dj.userId, "Daft Punk", "One More Time", 1);

        // Track NOT in DJ's library is blocked
        emit.mockClear();
        const notInCrate = await request(app)
            .post("/api/requests")
            .set("Cookie", guestCookie())
            .send({
                roomId,
                track: { id: "sp-random", name: "Random Song", artist: "Unknown Indie Band" },
            })
            .expect(409);
        expect(notInCrate.body.code).toBe("CRATE_ONLY_BLOCKED");
        expect(await SongRequest.countDocuments({ roomId })).toBe(0);
        expect(emit).not.toHaveBeenCalled();

        // Exact match in DJ's library is admitted
        const exactInCrate = await request(app)
            .post("/api/requests")
            .set("Cookie", guestCookie())
            .send({
                roomId,
                track: { id: "sp-levels-exact", name: "Levels", artist: "Avicii" },
            })
            .expect(201);
        expect(exactInCrate.body.request.track.title).toBe("Levels");

        // Remaster / Radio Edit / feat. decorated title matching base track in DJ's library is admitted
        const radioEditInCrate = await request(app)
            .post("/api/requests")
            .set("Cookie", guestCookie())
            .send({
                roomId,
                track: { id: "sp-levels-radio", name: "Levels - Radio Edit", artist: "Avicii" },
            })
            .expect(201);
        expect(radioEditInCrate.body.request.track.title).toBe("Levels - Radio Edit");

        const featInCrate = await request(app)
            .post("/api/requests")
            .set("Cookie", guestCookie())
            .send({
                roomId,
                track: {
                    id: "sp-daft-feat",
                    name: "One More Time (feat. Romanthony)",
                    artist: "Daft Punk, Romanthony",
                },
            })
            .expect(201);
        expect(featInCrate.body.request.track.title).toBe("One More Time (feat. Romanthony)");

        // DJ owner can override crate-only mode and queue any track
        await request(app)
            .post("/api/requests")
            .set("Cookie", [dj.cookie, guestCookie()])
            .send({
                roomId,
                track: { id: "sp-dj-pick", name: "Off-Crate Special", artist: "Guest Artist" },
            })
            .expect(201);

        // Turning crateOnlyMode off immediately opens guest requests to non-crate tracks
        emit.mockClear();
        const toggledOff = await request(app)
            .put(`/api/rooms/${roomId}`)
            .set("Cookie", dj.cookie)
            .send({ crateOnlyMode: false })
            .expect(200);
        expect(toggledOff.body.updatedRoom.crateOnlyMode).toBe(false);
        expect(emit).toHaveBeenCalledWith(
            "room:updated",
            expect.objectContaining({
                roomId,
                crateOnlyMode: false,
            }),
        );

        await request(app)
            .post("/api/requests")
            .set("Cookie", guestCookie())
            .send({
                roomId,
                track: { id: "sp-now-open", name: "Random Song", artist: "Unknown Indie Band" },
            })
            .expect(201);
    });
});

import { beforeEach, describe, expect, it, vi } from "vitest";
import mongoose from "mongoose";
import request from "supertest";
import { app } from "../src/app";
import Room from "../src/models/room.model";
import SongRequest from "../src/models/request.model";
import { initSocketIO } from "../src/controllers/request.controller";
import { authCookie } from "./cookies";

const emit = vi.fn();

const register = async (email: string) => {
    const response = await request(app).post("/api/auth").send({ email, password: "password123" }).expect(201);
    return authCookie(response);
};
const create = (cookie: string, body: Record<string, unknown> = {}) =>
    request(app).post("/api/rooms").set("Cookie", cookie).send({ roomName: "Live set", roomDescription: "Tonight", ...body });

beforeEach(async () => {
    await Room.init();
    emit.mockClear();
    initSocketIO({ to: () => ({ emit }) });
});

describe("Room allowExplicit setting", () => {
    it("defaults to true", async () => {
        const dj = await register("dj@example.com");
        const created = await create(dj).expect(201);

        expect(created.body.newRoom.allowExplicit).toBe(true);
        expect(await Room.findById(created.body.newRoom._id).lean()).toMatchObject({ allowExplicit: true });
    });

    it("persists false when the room is created with it", async () => {
        const dj = await register("dj@example.com");
        const created = await create(dj, { allowExplicit: false }).expect(201);

        expect(created.body.newRoom.allowExplicit).toBe(false);
        expect(await Room.findById(created.body.newRoom._id).lean()).toMatchObject({ allowExplicit: false });
    });

    it("rejects a non-boolean allowExplicit on create", async () => {
        const dj = await register("dj@example.com");
        const response = await create(dj, { allowExplicit: "false" }).expect(400);

        expect(response.body).toMatchObject({
            success: false,
            error: "Invalid Credentials: allowExplicit must be a boolean",
            message: expect.any(String),
        });
        expect(await Room.countDocuments()).toBe(0);
    });

    it("updates only allowExplicit, leaves name and description alone, and emits room:updated", async () => {
        const dj = await register("dj@example.com");
        const roomId = (await create(dj).expect(201)).body.newRoom._id;

        const response = await request(app).put(`/api/rooms/${roomId}`).set("Cookie", dj).send({ allowExplicit: false }).expect(200);

        expect(response.body.updatedRoom).toMatchObject({ roomName: "Live set", roomDescription: "Tonight", allowExplicit: false });
        expect(await Room.findById(roomId).lean()).toMatchObject({ roomName: "Live set", roomDescription: "Tonight", allowExplicit: false });
        expect(emit).toHaveBeenCalledExactlyOnceWith("room:updated", {
            roomId,
            roomName: "Live set",
            roomDescription: "Tonight",
            allowExplicit: false,
        });
    });

    it("rejects a non-boolean allowExplicit on update", async () => {
        const dj = await register("dj@example.com");
        const roomId = (await create(dj).expect(201)).body.newRoom._id;

        const response = await request(app).put(`/api/rooms/${roomId}`).set("Cookie", dj).send({ allowExplicit: "false" }).expect(400);

        expect(response.body).toMatchObject({ success: false, error: "Invalid Credentials: allowExplicit must be a boolean" });
        expect(await Room.findById(roomId).lean()).toMatchObject({ allowExplicit: true });
        expect(emit).not.toHaveBeenCalled();
    });

    it("forbids a non-owner from changing the setting", async () => {
        const dj = await register("dj@example.com");
        const other = await register("other@example.com");
        const roomId = (await create(dj).expect(201)).body.newRoom._id;

        await request(app).put(`/api/rooms/${roomId}`).set("Cookie", other).send({ allowExplicit: false }).expect(403);

        expect(await Room.findById(roomId).lean()).toMatchObject({ allowExplicit: true });
        expect(emit).not.toHaveBeenCalled();
    });

    it("exposes allowExplicit on room details, join, and the active summary", async () => {
        const dj = await register("dj@example.com");
        const { roomCode } = (await create(dj, { allowExplicit: false }).expect(201)).body.newRoom;

        const details = await request(app).get(`/api/rooms/${roomCode}`).expect(200);
        expect(details.body.roomDetails.allowExplicit).toBe(false);

        const joined = await request(app).post("/api/rooms/join").send({ roomCode }).expect(200);
        expect(joined.body.roomDetails.allowExplicit).toBe(false);

        const summary = await request(app).get("/api/rooms/active/summary").set("Cookie", dj).expect(200);
        expect(summary.body.activeRoom.allowExplicit).toBe(false);
    });

    it("exposes explicit true/false and omits it when unknown on fetch/requests and fetch/spotify/played", async () => {
        const dj = await register("queue@example.com");
        const created = (await create(dj).expect(201)).body.newRoom;
        const roomObjectId = new mongoose.Types.ObjectId(created._id);
        const now = new Date();
        await SongRequest.collection.insertMany([
            {
                roomId: roomObjectId, status: "played", votes: 3, requestedBy: "A", guestId: "g1",
                playedAt: new Date(now.getTime() - 3000), completedAt: now, createdAt: now, updatedAt: now,
                track: { spotifyTrackId: "exp1", title: "Explicit Song", artist: "Artist", spotifyLink: "https://open.spotify.com/track/exp1", spotifyURI: "spotify:track:exp1", explicit: true },
            },
            {
                roomId: roomObjectId, status: "played", votes: 2, requestedBy: "B", guestId: "g2",
                playedAt: new Date(now.getTime() - 2000), completedAt: now, createdAt: now, updatedAt: now,
                track: { spotifyTrackId: "cln1", title: "Clean Song", artist: "Artist", spotifyLink: "https://open.spotify.com/track/cln1", spotifyURI: "spotify:track:cln1", explicit: false },
            },
            {
                roomId: roomObjectId, status: "played", votes: 1, requestedBy: "C", guestId: "g3",
                playedAt: new Date(now.getTime() - 1000), completedAt: now, createdAt: now, updatedAt: now,
                track: { spotifyTrackId: "unk1", title: "Legacy Song", artist: "Artist", spotifyLink: "https://open.spotify.com/track/unk1", spotifyURI: "spotify:track:unk1" },
            },
        ]);

        for (const path of [`/api/rooms/${created.roomCode}/fetch/requests`, `/api/rooms/${created.roomCode}/fetch/spotify/played`]) {
            const response = await request(app).get(path).expect(200);
            const byTitle = new Map(response.body.data.map((row: { title: string; explicit?: boolean }) => [row.title, row]));
            expect(byTitle.get("Explicit Song")).toMatchObject({ explicit: true });
            expect(byTitle.get("Clean Song")).toMatchObject({ explicit: false });
            expect(byTitle.get("Legacy Song")).toBeDefined();
            expect(byTitle.get("Legacy Song")).not.toHaveProperty("explicit");
        }
    });

    it("normalizes allowExplicit to true for legacy rooms missing the field on lean and non-lean reads", async () => {
        const authRes = await request(app).post("/api/auth").send({ email: "legacy-room@example.com", password: "password123" }).expect(201);
        const dj = authCookie(authRes);
        const userId = authRes.body.user._id;
        const creatorId = new mongoose.Types.ObjectId(userId);
        const now = new Date();

        await Room.collection.insertMany([
            {
                roomName: "Legacy Active",
                roomDescription: "Created before allowExplicit existed",
                roomCode: "LEGAC",
                roomCreator: creatorId,
                active: true,
                createdAt: now,
                updatedAt: now,
            },
            {
                roomName: "Legacy Past",
                roomDescription: "Ended before allowExplicit existed",
                roomCode: "LEGPA",
                roomCreator: creatorId,
                active: false,
                createdAt: now,
                updatedAt: now,
            },
        ]);

        const details = await request(app).get("/api/rooms/LEGAC").expect(200);
        expect(details.body.roomDetails.allowExplicit).toBe(true);

        const summary = await request(app).get("/api/rooms/active/summary").set("Cookie", dj).expect(200);
        expect(summary.body.activeRoom.allowExplicit).toBe(true);

        const inactive = await request(app).get(`/api/users/${userId}/inactive`).set("Cookie", dj).expect(200);
        expect(inactive.body.inactiveRooms).toHaveLength(1);
        expect(inactive.body.inactiveRooms[0].allowExplicit).toBe(true);
    });
});

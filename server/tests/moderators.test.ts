import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { io as createClient, type Socket as ClientSocket } from "socket.io-client";
import { app } from "../src/app";
import { initSocket } from "../src/socket";
import Room from "../src/models/room.model";
import SongRequest from "../src/models/request.model";
import RoomModerator from "../src/models/room-moderator.model";
import ModeratorMessage from "../src/models/moderator-message.model";
import { initSocketIO } from "../src/controllers/request.controller";
import { initModeratorSocketIO } from "../src/services/moderator-socket";

type Account = { id: string; username: string; cookie: string };

const registerWithUsername = async (
    email: string,
    username: string,
    accountRole?: "dj" | "moderator",
    enableFlag = true,
): Promise<Account> => {
    const signupRes = await request(app)
        .post("/api/auth")
        .send({ email, password: "password123" });
    expect(signupRes.status).toBe(201);
    const cookies = signupRes.headers["set-cookie"];
    const cookie = (Array.isArray(cookies) ? cookies[0] : cookies)?.split(";")[0];
    if (!cookie?.startsWith("jwt=")) throw new Error("Missing jwt cookie");

    const usernameRes = await request(app)
        .post("/api/auth/username")
        .set("Cookie", cookie)
        .send({ username });
    expect(usernameRes.status).toBe(201);

    if (enableFlag) {
        const flagRes = await request(app)
            .post("/api/users/feature-flags/toggle")
            .set("Cookie", cookie)
            .send({ code: "mods" });
        expect(flagRes.status).toBe(200);
        expect(flagRes.body.enabled).toBe(true);
    }

    if (accountRole === "moderator") {
        const roleRes = await request(app)
            .put("/api/users/profile")
            .set("Cookie", cookie)
            .send({ accountRole: "moderator" });
        expect(roleRes.status).toBe(200);
    }

    return { id: String(signupRes.body.user._id), username: username.toLowerCase(), cookie };
};

const createRoomFor = async (host: Account, roomName = "Friday Set") => {
    const res = await request(app)
        .post("/api/rooms")
        .set("Cookie", host.cookie)
        .send({ roomName, roomDescription: "Live booth requests" });
    expect(res.status).toBe(201);
    return {
        roomId: String(res.body.newRoom._id),
        roomCode: String(res.body.newRoom.roomCode),
    };
};

const createSongRequest = async (roomId: string, trackId: string) => {
    const res = await request(app).post("/api/requests").send({
        roomId,
        requestedBy: "Guest",
        track: { id: trackId, name: `Track ${trackId}`, artist: "Artist" },
    });
    expect(res.status).toBe(201);
    return String(res.body.request._id);
};

describe("Multi-tenant room moderators and booth chat", () => {
    const emitSpy = vi.fn();
    const socketsLeaveSpy = vi.fn();

    beforeEach(async () => {
        await Promise.all([SongRequest.init(), RoomModerator.init(), ModeratorMessage.init()]);
        emitSpy.mockClear();
        socketsLeaveSpy.mockClear();
        const stubIo = {
            to: (room: string) => ({
                emit: (event: string, data: unknown) => emitSpy(room, event, data),
            }),
            in: (room: string) => ({
                socketsLeave: (targetRoom: string) => socketsLeaveSpy(room, targetRoom),
            }),
        };
        initSocketIO(stubIo);
        initModeratorSocketIO(stubIo);
    });

    it("locks all moderator features behind the per-account feature flag and toggles via passcode", async () => {
        // Public signup cannot opt into moderator role while feature-flagged.
        const blockedSignup = await request(app)
            .post("/api/auth")
            .send({ email: "blocked-mod@example.com", password: "password123", accountRole: "moderator" });
        expect(blockedSignup.status).toBe(403);

        const unflagged = await registerWithUsername("plain@example.com", "plain_dj", undefined, false);
        const meBefore = await request(app).get("/api/users/me").set("Cookie", unflagged.cookie).expect(200);
        expect(meBefore.body.user.featureFlags).toEqual({
            moderators: false,
            recapShareCard: false,
            demoVibeSearch: false,
        });

        const { roomId, roomCode } = await createRoomFor(unflagged, "Plain Room");
        const reqId = await createSongRequest(roomId, "trk-flag");

        // Room details omit viewerRole when the flag is disabled.
        const roomDetails = await request(app)
            .get(`/api/rooms/${roomCode}`)
            .set("Cookie", unflagged.cookie)
            .expect(200);
        expect(roomDetails.body.roomDetails.viewerRole).toBeUndefined();

        // All moderator, chat, role-switch, and booth-note endpoints reject with 403.
        await request(app).get("/api/rooms/moderated").set("Cookie", unflagged.cookie).expect(403);
        await request(app).get(`/api/rooms/${roomId}/moderators`).set("Cookie", unflagged.cookie).expect(403);
        await request(app)
            .post(`/api/rooms/${roomId}/moderators/invite`)
            .set("Cookie", unflagged.cookie)
            .send({ username: "anyone" })
            .expect(403);
        await request(app).get(`/api/rooms/${roomId}/messages`).set("Cookie", unflagged.cookie).expect(403);
        await request(app)
            .put(`/api/requests/${reqId}/booth-note`)
            .set("Cookie", unflagged.cookie)
            .send({ boothFlagged: true })
            .expect(403);
        await request(app)
            .put("/api/users/profile")
            .set("Cookie", unflagged.cookie)
            .send({ accountRole: "moderator" })
            .expect(403);

        // Wrong or missing passcode is rejected.
        await request(app)
            .post("/api/users/feature-flags/toggle")
            .set("Cookie", unflagged.cookie)
            .send({ code: "" })
            .expect(400);
        await request(app)
            .post("/api/users/feature-flags/toggle")
            .set("Cookie", unflagged.cookie)
            .send({ code: "wrong" })
            .expect(403);

        // Valid passcode ("mods") enables the flag.
        const enabledRes = await request(app)
            .post("/api/users/feature-flags/toggle")
            .set("Cookie", unflagged.cookie)
            .send({ code: "mods" })
            .expect(200);
        expect(enabledRes.body.enabled).toBe(true);
        expect(enabledRes.body.user.featureFlags).toEqual({
            moderators: true,
            recapShareCard: false,
            demoVibeSearch: false,
        });

        await request(app).get("/api/rooms/moderated").set("Cookie", unflagged.cookie).expect(200);

        // Switching to moderator then disabling the flag resets accountRole cleanly to "dj".
        await request(app)
            .put("/api/users/profile")
            .set("Cookie", unflagged.cookie)
            .send({ accountRole: "moderator" })
            .expect(200);
        const disabledRes = await request(app)
            .post("/api/users/feature-flags/toggle")
            .set("Cookie", unflagged.cookie)
            .send({ code: "mods" })
            .expect(200);
        expect(disabledRes.body.enabled).toBe(false);
        expect(disabledRes.body.user.featureFlags).toEqual({
            moderators: false,
            recapShareCard: false,
            demoVibeSearch: false,
        });
        expect(disabledRes.body.user.accountRole).toBe("dj");

        // Demo Vibe Search flag toggles cleanly via its passcode ("demo-vibe-search").
        const demoVibeOn = await request(app)
            .post("/api/users/feature-flags/toggle")
            .set("Cookie", unflagged.cookie)
            .send({ code: "demo-vibe-search" })
            .expect(200);
        expect(demoVibeOn.body.flag).toBe("demoVibeSearch");
        expect(demoVibeOn.body.enabled).toBe(true);
        expect(demoVibeOn.body.user.featureFlags).toEqual({
            moderators: false,
            recapShareCard: false,
            demoVibeSearch: true,
        });

        const demoVibeOff = await request(app)
            .post("/api/users/feature-flags/toggle")
            .set("Cookie", unflagged.cookie)
            .send({ code: "demo-vibe-search" })
            .expect(200);
        expect(demoVibeOff.body.enabled).toBe(false);
        expect(demoVibeOff.body.user.featureFlags).toEqual({
            moderators: false,
            recapShareCard: false,
            demoVibeSearch: false,
        });
    });

    it("supports DJ and moderator account roles once flagged and blocks moderator accounts from creating rooms", async () => {
        const badRole = await request(app)
            .post("/api/auth")
            .send({ email: "bad@example.com", password: "password123", accountRole: "superadmin" });
        expect(badRole.status).toBe(400);

        const dj = await registerWithUsername("dj@example.com", "dj_host");
        const mod = await registerWithUsername("mod@example.com", "mod_helper", "moderator");

        const djMe = await request(app).get("/api/users/me").set("Cookie", dj.cookie).expect(200);
        expect(djMe.body.user.accountRole).toBe("dj");

        const modMe = await request(app).get("/api/users/me").set("Cookie", mod.cookie).expect(200);
        expect(modMe.body.user.accountRole).toBe("moderator");

        // Moderator accounts cannot create rooms until switching to DJ.
        const blockedCreate = await request(app)
            .post("/api/rooms")
            .set("Cookie", mod.cookie)
            .send({ roomName: "Nope", roomDescription: "Blocked" });
        expect(blockedCreate.status).toBe(403);

        // Switching role in profile unlocks room creation.
        const switched = await request(app)
            .put("/api/users/profile")
            .set("Cookie", mod.cookie)
            .send({ accountRole: "dj" })
            .expect(200);
        expect(switched.body.user.accountRole).toBe("dj");

        await request(app)
            .post("/api/rooms")
            .set("Cookie", mod.cookie)
            .send({ roomName: "Allowed Now", roomDescription: "Upgraded to DJ" })
            .expect(201);
    });

    it("handles username invites, accept/decline, request moderation, and owner-only boundaries", async () => {
        const host = await registerWithUsername("host@example.com", "host_dj");
        const mod = await registerWithUsername("mod1@example.com", "mc_assist", "moderator");
        const bystander = await registerWithUsername("other@example.com", "other_dj");

        const { roomId, roomCode } = await createRoomFor(host, "Club Night");
        const req1 = await createSongRequest(roomId, "trk1");
        const req2 = await createSongRequest(roomId, "trk2");

        // Non-owner cannot invite.
        await request(app)
            .post(`/api/rooms/${roomId}/moderators/invite`)
            .set("Cookie", bystander.cookie)
            .send({ username: mod.username })
            .expect(403);

        // Cannot invite self or missing user.
        await request(app)
            .post(`/api/rooms/${roomId}/moderators/invite`)
            .set("Cookie", host.cookie)
            .send({ username: host.username })
            .expect(400);
        await request(app)
            .post(`/api/rooms/${roomId}/moderators/invite`)
            .set("Cookie", host.cookie)
            .send({ username: "does_not_exist" })
            .expect(404);

        // Host invites moderator with leading @ and mixed case.
        const inviteRes = await request(app)
            .post(`/api/rooms/${roomId}/moderators/invite`)
            .set("Cookie", host.cookie)
            .send({ username: "  @MC_Assist " })
            .expect(201);
        expect(inviteRes.body.moderator).toMatchObject({
            userId: mod.id,
            username: "mc_assist",
            status: "pending",
        });

        // Duplicate invite rejected.
        await request(app)
            .post(`/api/rooms/${roomId}/moderators/invite`)
            .set("Cookie", host.cookie)
            .send({ username: "mc_assist" })
            .expect(409);

        // Pending invitee appears in /moderated invites and sees pending_moderator viewerRole.
        const modDashboardPending = await request(app)
            .get("/api/rooms/moderated")
            .set("Cookie", mod.cookie)
            .expect(200);
        expect(modDashboardPending.body.invites).toHaveLength(1);
        expect(modDashboardPending.body.invites[0]).toMatchObject({
            roomId,
            roomCode,
            hostUsername: "host_dj",
        });

        const pendingDetails = await request(app)
            .get(`/api/rooms/${roomCode}`)
            .set("Cookie", mod.cookie)
            .expect(200);
        expect(pendingDetails.body.roomDetails.viewerRole).toBe("pending_moderator");

        // Pending invitee CANNOT moderate requests or read booth chat yet.
        await request(app)
            .put(`/api/requests/${req1}/mark-playing`)
            .set("Cookie", mod.cookie)
            .expect(403);
        await request(app)
            .get(`/api/rooms/${roomId}/messages`)
            .set("Cookie", mod.cookie)
            .expect(403);

        // Decline and re-invite works cleanly.
        await request(app)
            .post(`/api/rooms/${roomId}/moderators/decline`)
            .set("Cookie", mod.cookie)
            .expect(200);
        await request(app)
            .post(`/api/rooms/${roomId}/moderators/invite`)
            .set("Cookie", host.cookie)
            .send({ username: "mc_assist" })
            .expect(201);

        // Accept invite.
        const acceptRes = await request(app)
            .post(`/api/rooms/${roomId}/moderators/accept`)
            .set("Cookie", mod.cookie)
            .expect(200);
        expect(acceptRes.body).toMatchObject({ roomCode, roomId });

        const acceptedDetails = await request(app)
            .get(`/api/rooms/${roomCode}`)
            .set("Cookie", mod.cookie)
            .expect(200);
        expect(acceptedDetails.body.roomDetails.viewerRole).toBe("moderator");

        // Accepted moderator CAN manage requests (play, undo, played, delete).
        await request(app)
            .put(`/api/requests/${req1}/mark-playing`)
            .set("Cookie", mod.cookie)
            .expect(200);
        await request(app)
            .put(`/api/requests/${req1}/undo-playing`)
            .set("Cookie", mod.cookie)
            .expect(200);
        await request(app)
            .put(`/api/requests/${req1}/mark-playing`)
            .set("Cookie", mod.cookie)
            .expect(200);
        await request(app)
            .put(`/api/requests/${req1}/mark-played`)
            .set("Cookie", mod.cookie)
            .expect(200);
        await request(app)
            .delete(`/api/requests/${req2}/delete`)
            .set("Cookie", mod.cookie)
            .expect(200);

        // Accepted moderator CANNOT edit, end, delete the room, or invite other moderators.
        await request(app)
            .put(`/api/rooms/${roomId}`)
            .set("Cookie", mod.cookie)
            .send({ roomName: "Hijacked" })
            .expect(403);
        await request(app)
            .put("/api/rooms/end")
            .set("Cookie", mod.cookie)
            .send({ roomId })
            .expect(403);
        await request(app)
            .delete(`/api/rooms/${roomId}`)
            .set("Cookie", mod.cookie)
            .expect(403);
        await request(app)
            .post(`/api/rooms/${roomId}/moderators/invite`)
            .set("Cookie", mod.cookie)
            .send({ username: bystander.username })
            .expect(403);

        // Revoking moderator access immediately cuts off access and kicks from mod channel.
        emitSpy.mockClear();
        socketsLeaveSpy.mockClear();
        await request(app)
            .delete(`/api/rooms/${roomId}/moderators/${mod.id}`)
            .set("Cookie", host.cookie)
            .expect(200);
        expect(socketsLeaveSpy).toHaveBeenCalledWith(`user-${mod.id}`, `room-mod-${roomId}`);
        expect(emitSpy).toHaveBeenCalledWith(`user-${mod.id}`, "moderator:revoked", { roomId });

        const req3 = await createSongRequest(roomId, "trk3");
        await request(app)
            .put(`/api/requests/${req3}/mark-playing`)
            .set("Cookie", mod.cookie)
            .expect(403);
    });

    it("supports private moderator chat and cleans up moderator records on room delete", async () => {
        const host = await registerWithUsername("chat-host@example.com", "chat_host");
        const mod = await registerWithUsername("chat-mod@example.com", "chat_mod", "moderator");
        const outsider = await registerWithUsername("outsider@example.com", "outsider_user");

        const { roomId } = await createRoomFor(host, "Booth Chat Room");
        await request(app)
            .post(`/api/rooms/${roomId}/moderators/invite`)
            .set("Cookie", host.cookie)
            .send({ username: mod.username })
            .expect(201);
        await request(app)
            .post(`/api/rooms/${roomId}/moderators/accept`)
            .set("Cookie", mod.cookie)
            .expect(200);

        emitSpy.mockClear();

        // Host sends a message.
        const hostMsg = await request(app)
            .post(`/api/rooms/${roomId}/messages`)
            .set("Cookie", host.cookie)
            .send({ body: "Taking a 5-min break after this song" })
            .expect(201);
        expect(hostMsg.body.chatMessage).toMatchObject({
            senderUsername: "chat_host",
            senderRole: "owner",
            body: "Taking a 5-min break after this song",
        });

        // Message was emitted ONLY to the private moderator channel, never to public room-${roomId}.
        expect(emitSpy).toHaveBeenCalledWith(
            `room-mod-${roomId}`,
            "room:chat-message",
            expect.objectContaining({ body: "Taking a 5-min break after this song" }),
        );
        expect(emitSpy.mock.calls.some(([room]) => room === `room-${roomId}`)).toBe(false);

        // Moderator replies.
        await request(app)
            .post(`/api/rooms/${roomId}/messages`)
            .set("Cookie", mod.cookie)
            .send({ body: "Got it, lining up the next track!" })
            .expect(201);

        // Both can read full chronological history.
        const history = await request(app)
            .get(`/api/rooms/${roomId}/messages`)
            .set("Cookie", mod.cookie)
            .expect(200);
        expect(history.body.messages.map((m: { body: string }) => m.body)).toEqual([
            "Taking a 5-min break after this song",
            "Got it, lining up the next track!",
        ]);

        // Outsider and anonymous cannot read or send.
        await request(app).get(`/api/rooms/${roomId}/messages`).set("Cookie", outsider.cookie).expect(403);
        await request(app)
            .post(`/api/rooms/${roomId}/messages`)
            .set("Cookie", outsider.cookie)
            .send({ body: "Sneaking in" })
            .expect(403);
        await request(app).get(`/api/rooms/${roomId}/messages`).expect(401);

        // Ending the room makes chat read-only and moves room to moderator's pastRooms.
        await request(app).put("/api/rooms/end").set("Cookie", host.cookie).send({ roomId }).expect(200);
        await request(app)
            .post(`/api/rooms/${roomId}/messages`)
            .set("Cookie", host.cookie)
            .send({ body: "After hours" })
            .expect(409);
        await request(app).get(`/api/rooms/${roomId}/messages`).set("Cookie", mod.cookie).expect(200);

        const modRooms = await request(app)
            .get("/api/rooms/moderated")
            .set("Cookie", mod.cookie)
            .expect(200);
        expect(modRooms.body.activeRooms).toHaveLength(0);
        expect(modRooms.body.pastRooms).toHaveLength(1);

        // Deleting the room cleans up moderator rows and messages.
        await request(app).delete(`/api/rooms/${roomId}`).set("Cookie", host.cookie).expect(200);
        expect(await RoomModerator.countDocuments({ roomId })).toBe(0);
        expect(await ModeratorMessage.countDocuments({ roomId })).toBe(0);
        expect(await Room.findById(roomId)).toBeNull();
    });

    it("supports private booth notes and priority flags visible only to host and accepted moderators", async () => {
        const host = await registerWithUsername("note-host@example.com", "note_host");
        const mod = await registerWithUsername("note-mod@example.com", "note_mod", "moderator");
        const outsider = await registerWithUsername("note-out@example.com", "note_out");

        const { roomId } = await createRoomFor(host, "Notes Room");
        const reqId = await createSongRequest(roomId, "trk-note");

        await request(app)
            .post(`/api/rooms/${roomId}/moderators/invite`)
            .set("Cookie", host.cookie)
            .send({ username: mod.username })
            .expect(201);

        // Pending invitee cannot set a booth note yet.
        await request(app)
            .put(`/api/requests/${reqId}/booth-note`)
            .set("Cookie", mod.cookie)
            .send({ boothNote: "Too early", boothFlagged: true })
            .expect(403);

        await request(app)
            .post(`/api/rooms/${roomId}/moderators/accept`)
            .set("Cookie", mod.cookie)
            .expect(200);

        emitSpy.mockClear();

        // Accepted moderator flags request and adds a private cue note.
        const updated = await request(app)
            .put(`/api/requests/${reqId}/booth-note`)
            .set("Cookie", mod.cookie)
            .send({ boothNote: "  Birthday table VIP shoutout  ", boothFlagged: true })
            .expect(200);
        expect(updated.body.boothMeta).toEqual({
            roomId,
            requestId: reqId,
            boothNote: "Birthday table VIP shoutout",
            boothNoteBy: "note_mod",
            boothFlagged: true,
        });

        // Emitted ONLY to private moderator channel.
        expect(emitSpy).toHaveBeenCalledWith(
            `room-mod-${roomId}`,
            "request:booth-meta",
            expect.objectContaining({
                requestId: reqId,
                boothNote: "Birthday table VIP shoutout",
                boothFlagged: true,
            }),
        );
        expect(emitSpy.mock.calls.some(([room]) => room === `room-${roomId}`)).toBe(false);

        // Host and moderator see private booth fields on GET /api/requests/:roomId/requests.
        const hostList = await request(app)
            .get(`/api/requests/${roomId}/requests`)
            .set("Cookie", host.cookie)
            .expect(200);
        expect(hostList.body.requests[0]).toMatchObject({
            _id: reqId,
            boothNote: "Birthday table VIP shoutout",
            boothNoteBy: "note_mod",
            boothFlagged: true,
        });

        // Anonymous guests and uninvited users NEVER see private booth notes or flags.
        const guestList = await request(app).get(`/api/requests/${roomId}/requests`).expect(200);
        expect(guestList.body.requests[0].boothNote).toBeUndefined();
        expect(guestList.body.requests[0].boothNoteBy).toBeUndefined();
        expect(guestList.body.requests[0].boothFlagged).toBeUndefined();

        const outsiderList = await request(app)
            .get(`/api/requests/${roomId}/requests`)
            .set("Cookie", outsider.cookie)
            .expect(200);
        expect(outsiderList.body.requests[0].boothNote).toBeUndefined();
        expect(outsiderList.body.requests[0].boothFlagged).toBeUndefined();

        // Outsider cannot update booth metadata.
        await request(app)
            .put(`/api/requests/${reqId}/booth-note`)
            .set("Cookie", outsider.cookie)
            .send({ boothFlagged: false })
            .expect(403);

        // Clearing the note clears boothNote and boothNoteBy while keeping flag intact.
        const cleared = await request(app)
            .put(`/api/requests/${reqId}/booth-note`)
            .set("Cookie", host.cookie)
            .send({ boothNote: "" })
            .expect(200);
        expect(cleared.body.boothMeta).toMatchObject({
            boothNote: null,
            boothNoteBy: null,
            boothFlagged: true,
        });
    });
});

describe("Moderator realtime socket channel isolation", () => {
    let httpServer: Server;
    let ioServer: ReturnType<typeof initSocket>;
    let baseUrl: string;
    const sockets: ClientSocket[] = [];

    const connectClient = (cookie?: string) =>
        new Promise<ClientSocket>((resolve, reject) => {
            const client = createClient(baseUrl, {
                transports: ["websocket"],
                extraHeaders: cookie ? { Cookie: cookie } : undefined,
            });
            sockets.push(client);
            client.once("connect", () => resolve(client));
            client.once("connect_error", reject);
        });

    beforeAll(async () => {
        httpServer = await new Promise<Server>((resolve) => {
            const server = app.listen(0, "127.0.0.1", () => resolve(server));
        });
        ioServer = initSocket(httpServer, { presenceThrottleMs: 0 });
        const { port } = httpServer.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${port}`;
    });

    afterAll(async () => {
        for (const s of sockets) s.disconnect();
        await new Promise<void>((resolve) => ioServer.close(() => resolve()));
        await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    });

    it("delivers moderator chat only to authorized booth sockets and revokes live sockets on removal", async () => {
        const host = await registerWithUsername("rt-host@example.com", "rt_host");
        const mod = await registerWithUsername("rt-mod@example.com", "rt_mod", "moderator");
        const { roomId } = await createRoomFor(host, "Realtime Booth");

        const modSocket = await connectClient(mod.cookie);
        const guestSocket = await connectClient();

        // Wait briefly for user-${id} auto-join on connect.
        await new Promise((r) => setTimeout(r, 80));

        const inviteReceived = new Promise<any>((resolve) => {
            modSocket.once("moderator:invite-received", resolve);
        });

        await request(app)
            .post(`/api/rooms/${roomId}/moderators/invite`)
            .set("Cookie", host.cookie)
            .send({ username: mod.username })
            .expect(201);

        const invitePayload = await inviteReceived;
        expect(invitePayload).toMatchObject({ roomId, roomName: "Realtime Booth" });

        // Accept invite and join moderator channel.
        await request(app)
            .post(`/api/rooms/${roomId}/moderators/accept`)
            .set("Cookie", mod.cookie)
            .expect(200);

        modSocket.emit("join-moderator-channel", roomId);
        // Guest attempts to spoof join-moderator-channel and also joins public room.
        guestSocket.emit("join-room", { roomId, role: "guest" });
        guestSocket.emit("join-moderator-channel", roomId);
        await new Promise((r) => setTimeout(r, 100));

        const guestReceivedChat = vi.fn();
        guestSocket.on("room:chat-message", guestReceivedChat);

        const modReceivedChat = new Promise<any>((resolve) => {
            modSocket.once("room:chat-message", resolve);
        });

        await request(app)
            .post(`/api/rooms/${roomId}/messages`)
            .set("Cookie", host.cookie)
            .send({ body: "VIP birthday shoutout next" })
            .expect(201);

        const msg = await modReceivedChat;
        expect(msg.body).toBe("VIP birthday shoutout next");

        // Now revoke moderator: they receive moderator:revoked and stop receiving chat.
        const revoked = new Promise<any>((resolve) => {
            modSocket.once("moderator:revoked", resolve);
        });
        await request(app)
            .delete(`/api/rooms/${roomId}/moderators/${mod.id}`)
            .set("Cookie", host.cookie)
            .expect(200);
        expect(await revoked).toMatchObject({ roomId });

        const modChatAfterRevoke = vi.fn();
        modSocket.on("room:chat-message", modChatAfterRevoke);

        await request(app)
            .post(`/api/rooms/${roomId}/messages`)
            .set("Cookie", host.cookie)
            .send({ body: "Private after revoke" })
            .expect(201);

        await new Promise((r) => setTimeout(r, 100));
        expect(guestReceivedChat).not.toHaveBeenCalled();
        expect(modChatAfterRevoke).not.toHaveBeenCalled();
    });

    it("broadcasts live booth team presence and status updates only to authorized booth sockets", async () => {
        const host = await registerWithUsername("bp-host@example.com", "bp_host");
        const mod = await registerWithUsername("bp-mod@example.com", "bp_mod", "moderator");
        const { roomId } = await createRoomFor(host, "Decks Handoff Room");

        await request(app)
            .post(`/api/rooms/${roomId}/moderators/invite`)
            .set("Cookie", host.cookie)
            .send({ username: mod.username })
            .expect(201);
        await request(app)
            .post(`/api/rooms/${roomId}/moderators/accept`)
            .set("Cookie", mod.cookie)
            .expect(200);

        const hostSocket = await connectClient(host.cookie);
        const modSocket = await connectClient(mod.cookie);
        const guestSocket = await connectClient();

        const guestSawPresence = vi.fn();
        guestSocket.on("room:booth-presence", guestSawPresence);
        guestSocket.emit("join-room", { roomId, role: "guest" });
        guestSocket.emit("join-moderator-channel", roomId);

        let latestMembers: Array<{ userId: string; username: string; status: string }> = [];
        hostSocket.on("room:booth-presence", (payload: { roomId: string; members: typeof latestMembers }) => {
            if (payload.roomId === roomId) {
                latestMembers = payload.members;
            }
        });

        hostSocket.emit("join-moderator-channel", roomId);
        modSocket.emit("join-moderator-channel", roomId);

        // Wait until both host and moderator appear in booth presence.
        await vi.waitFor(() => {
            expect(latestMembers).toHaveLength(2);
        });
        expect(latestMembers).toEqual(
            expect.arrayContaining([
                expect.objectContaining({ username: "bp_host", status: "on_decks" }),
                expect.objectContaining({ username: "bp_mod", status: "assisting" }),
            ]),
        );

        // Host steps away on break and moderator takes the decks.
        hostSocket.emit("set-booth-status", { roomId, status: "on_break" });
        modSocket.emit("set-booth-status", { roomId, status: "on_decks" });

        await vi.waitFor(() => {
            expect(latestMembers).toEqual(
                expect.arrayContaining([
                    expect.objectContaining({ username: "bp_host", status: "on_break" }),
                    expect.objectContaining({ username: "bp_mod", status: "on_decks" }),
                ]),
            );
        });

        // Revoking moderator immediately removes them from live booth presence.
        await request(app)
            .delete(`/api/rooms/${roomId}/moderators/${mod.id}`)
            .set("Cookie", host.cookie)
            .expect(200);

        await vi.waitFor(() => {
            expect(latestMembers).toHaveLength(1);
            expect(latestMembers[0]?.username).toBe("bp_host");
        });

        expect(guestSawPresence).not.toHaveBeenCalled();
    });
});

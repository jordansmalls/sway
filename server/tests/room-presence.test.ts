import { randomUUID } from "node:crypto";
import { createServer, type Server as HttpServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { io as connect, type Socket } from "socket.io-client";
import type { Server } from "socket.io";
import { app } from "../src/app";
import { initSocket } from "../src/socket";
import Room from "../src/models/room.model";
import RoomVisit from "../src/models/room-visit.model";
import SongRequest from "../src/models/request.model";
import Vote from "../src/models/vote.model";
import type { RoomPresencePayload, RoomRole } from "../src/services/room-presence";

let httpServer: HttpServer;
let io: Server;
let socketUrl: string;
const openClients: Socket[] = [];

let ownerId: string;
let ownerCookie: string;
let otherUserId: string;
let otherUserCookie: string;
let roomId: string;
let roomCode: string;

const guestCookie = () => `sway_guest=${randomUUID()}`;

async function startSocketServer(presenceThrottleMs = 20) {
    httpServer = createServer();
    io = initSocket(httpServer, { presenceThrottleMs });
    await new Promise<void>((resolve) => httpServer.listen(0, "127.0.0.1", resolve));
    socketUrl = `http://127.0.0.1:${(httpServer.address() as AddressInfo).port}`;
}

async function stopSocketServer() {
    while (openClients.length > 0) {
        openClients.pop()?.disconnect();
    }
    if (io) {
        await new Promise<void>((resolve) => io.close(() => resolve()));
    }
}

async function connectClient(cookie?: string): Promise<Socket> {
    const client = connect(socketUrl, {
        transports: ["websocket"],
        reconnection: false,
        ...(cookie ? { extraHeaders: { Cookie: cookie } } : {}),
    });
    openClients.push(client);
    await new Promise<void>((resolve, reject) => {
        client.on("connect", resolve);
        client.on("connect_error", reject);
    });
    return client;
}

function waitForPresence(
    socket: Socket,
    predicate: (payload: RoomPresencePayload) => boolean = () => true,
    timeoutMs = 2000,
): Promise<RoomPresencePayload> {
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
            socket.off("room:presence", handler);
            reject(new Error("Timed out waiting for room:presence event"));
        }, timeoutMs);
        const handler = (payload: RoomPresencePayload) => {
            if (predicate(payload)) {
                clearTimeout(timer);
                socket.off("room:presence", handler);
                resolve(payload);
            }
        };
        socket.on("room:presence", handler);
    });
}

async function joinAs(socket: Socket, targetRoomId: string, role?: RoomRole) {
    const nextPresence = waitForPresence(socket, (p) => p.roomId === targetRoomId);
    if (role) {
        socket.emit("join-room", { roomId: targetRoomId, role });
    } else {
        socket.emit("join-room", targetRoomId);
    }
    return nextPresence;
}

async function signup(email: string) {
    const auth = await request(app).post("/api/auth").send({ email, password: "password123" }).expect(201);
    const cookies = auth.headers["set-cookie"];
    const cookie = String(Array.isArray(cookies) ? cookies[0] : cookies).split(";")[0]!;
    return { userId: String(auth.body.user._id), cookie };
}

beforeEach(async () => {
    await Room.init();
    await RoomVisit.init();
    await SongRequest.init();
    await Vote.init();

    const owner = await signup("presence-dj@example.com");
    ownerId = owner.userId;
    ownerCookie = owner.cookie;

    const other = await signup("presence-other@example.com");
    otherUserId = other.userId;
    otherUserCookie = other.cookie;

    const room = await Room.create({
        roomName: "Saturday Rooftop",
        roomDescription: "Live presence test room",
        roomCode: "LIVE1",
        roomCreator: ownerId,
        active: true,
    });
    roomId = String(room._id);
    roomCode = room.roomCode;

    await startSocketServer(20);
});

afterEach(async () => {
    await stopSocketServer();
});

describe("Room presence & attendance analytics", () => {
    it("counts distinct guests live, excludes DJ/display/owner sockets, and deduplicates multiple tabs", async () => {
        const djSocket = await connectClient(`${ownerCookie}; ${guestCookie()}`);
        const displaySocket = await connectClient(guestCookie());
        const ownerAsGuestSocket = await connectClient(`${ownerCookie}; ${guestCookie()}`);

        expect(await joinAs(djSocket, roomId, "dj")).toEqual({
            roomId,
            liveGuests: 0,
            uniqueGuests: 0,
            peakConcurrentGuests: 0,
        });
        expect(await joinAs(displaySocket, roomId, "display")).toEqual({
            roomId,
            liveGuests: 0,
            uniqueGuests: 0,
            peakConcurrentGuests: 0,
        });
        // Even if the room owner opens the guest view ("View Room"), their JWT excludes them.
        expect(await joinAs(ownerAsGuestSocket, roomId, "guest")).toEqual({
            roomId,
            liveGuests: 0,
            uniqueGuests: 0,
            peakConcurrentGuests: 0,
        });
        expect(await RoomVisit.countDocuments({ roomId })).toBe(0);

        // Guest 1 opens two tabs sharing the same sway_guest cookie.
        const aliceCookie = guestCookie();
        const aliceTab1 = await connectClient(aliceCookie);
        const djSeesOne = waitForPresence(djSocket, (p) => p.liveGuests === 1);
        const displaySeesOne = waitForPresence(displaySocket, (p) => p.liveGuests === 1);

        expect(await joinAs(aliceTab1, roomId, "guest")).toEqual({
            roomId,
            liveGuests: 1,
            uniqueGuests: 1,
            peakConcurrentGuests: 1,
        });
        expect(await djSeesOne).toMatchObject({ liveGuests: 1, uniqueGuests: 1, peakConcurrentGuests: 1 });
        expect(await displaySeesOne).toMatchObject({ liveGuests: 1, uniqueGuests: 1, peakConcurrentGuests: 1 });

        const aliceTab2 = await connectClient(aliceCookie);
        expect(await joinAs(aliceTab2, roomId, "guest")).toEqual({
            roomId,
            liveGuests: 1,
            uniqueGuests: 1,
            peakConcurrentGuests: 1,
        });

        // A different signed-in DJ visiting this room as a guest IS counted as a guest.
        const bobSocket = await connectClient(`${otherUserCookie}; ${guestCookie()}`);
        const djSeesTwo = waitForPresence(djSocket, (p) => p.liveGuests === 2);
        expect(await joinAs(bobSocket, roomId, "guest")).toEqual({
            roomId,
            liveGuests: 2,
            uniqueGuests: 2,
            peakConcurrentGuests: 2,
        });
        expect(await djSeesTwo).toEqual({
            roomId,
            liveGuests: 2,
            uniqueGuests: 2,
            peakConcurrentGuests: 2,
        });

        // Closing one of Alice's two tabs leaves live count at 2.
        aliceTab1.disconnect();
        await new Promise((resolve) => setTimeout(resolve, 50));
        const detailsMid = await request(app).get(`/api/rooms/${roomCode}`).expect(200);
        expect(detailsMid.body.roomDetails).toMatchObject({
            liveGuests: 2,
            uniqueGuests: 2,
            peakConcurrentGuests: 2,
        });

        // Closing Alice's second tab drops live count to 1 while preserving unique & peak.
        const djDropsToOne = waitForPresence(djSocket, (p) => p.liveGuests === 1);
        aliceTab2.disconnect();
        expect(await djDropsToOne).toEqual({
            roomId,
            liveGuests: 1,
            uniqueGuests: 2,
            peakConcurrentGuests: 2,
        });

        // Bob leaves via leave-room -> drops to 0.
        const djDropsToZero = waitForPresence(djSocket, (p) => p.liveGuests === 0);
        bobSocket.emit("leave-room", roomId);
        expect(await djDropsToZero).toEqual({
            roomId,
            liveGuests: 0,
            uniqueGuests: 2,
            peakConcurrentGuests: 2,
        });

        // Alice returning later (page refresh / revisit) does not inflate uniqueGuests.
        const aliceRevisit = await connectClient(aliceCookie);
        expect(await joinAs(aliceRevisit, roomId, "guest")).toEqual({
            roomId,
            liveGuests: 1,
            uniqueGuests: 2,
            peakConcurrentGuests: 2,
        });
        expect(await RoomVisit.countDocuments({ roomId })).toBe(2);

        const storedRoom = await Room.findById(roomId).lean();
        expect(storedRoom?.uniqueGuests).toBe(2);
        expect(storedRoom?.peakConcurrentGuests).toBe(2);
    });

    it("throttles burst presence broadcasts and avoids flicker on quick refreshes", async () => {
        await stopSocketServer();
        await startSocketServer(180);

        const djSocket = await connectClient(ownerCookie);
        await joinAs(djSocket, roomId, "dj");

        const receivedByDj: RoomPresencePayload[] = [];
        djSocket.on("room:presence", (payload: RoomPresencePayload) => {
            receivedByDj.push(payload);
        });

        // Four guests join in quick succession inside one throttle window.
        const guests = await Promise.all(
            Array.from({ length: 4 }, () => connectClient(guestCookie())),
        );
        await Promise.all(guests.map((socket) => joinAs(socket, roomId, "guest")));

        await vi.waitFor(() => {
            expect(receivedByDj.at(-1)?.liveGuests).toBe(4);
        });
        // Leading + trailing throttle emits fewer events than the 4 individual joins.
        expect(receivedByDj.length).toBeLessThan(4);
        expect(receivedByDj.at(-1)).toMatchObject({
            liveGuests: 4,
            uniqueGuests: 4,
            peakConcurrentGuests: 4,
        });

        // A quick refresh inside the throttle window cancels the transient dip.
        receivedByDj.length = 0;
        const refreshingCookie = guestCookie();
        const firstTab = await connectClient(refreshingCookie);
        await joinAs(firstTab, roomId, "guest");
        await vi.waitFor(() => expect(receivedByDj.at(-1)?.liveGuests).toBe(5));

        const countBeforeRefresh = receivedByDj.length;
        firstTab.disconnect();
        const reloadedTab = await connectClient(refreshingCookie);
        await joinAs(reloadedTab, roomId, "guest");
        await new Promise((resolve) => setTimeout(resolve, 240));
        expect(receivedByDj.slice(countBeforeRefresh).some((p) => p.liveGuests === 4)).toBe(false);
        expect(await RoomVisit.countDocuments({ roomId })).toBe(5);
    });

    it("counts cookie-less guests live without inflating persisted RoomVisit records", async () => {
        const cookieless = await connectClient();
        const snapshot = await joinAs(cookieless, roomId, "guest");
        expect(snapshot).toMatchObject({
            roomId,
            liveGuests: 1,
            peakConcurrentGuests: 1,
        });
        expect(await RoomVisit.countDocuments({ roomId })).toBe(0);
        const stored = await Room.findById(roomId).lean();
        expect(stored?.uniqueGuests).toBe(0);
        expect(stored?.peakConcurrentGuests).toBe(1);
    });

    it("sets sway_guest cookie on room details & join, reports live counts, and clears presence when room ends", async () => {
        const guest = await connectClient(guestCookie());
        await joinAs(guest, roomId, "guest");

        const details = await request(app).get(`/api/rooms/${roomCode}`).expect(200);
        expect(String(details.headers["set-cookie"]?.[0] ?? "")).toMatch(/sway_guest=[\da-f-]{36};/);
        expect(details.body.roomDetails).toMatchObject({
            liveGuests: 1,
            uniqueGuests: 1,
            peakConcurrentGuests: 1,
        });

        const joined = await request(app).post("/api/rooms/join").send({ roomCode }).expect(200);
        expect(String(joined.headers["set-cookie"]?.[0] ?? "")).toMatch(/sway_guest=[\da-f-]{36};/);
        expect(joined.body.roomDetails.liveGuests).toBe(1);

        const summary = await request(app)
            .get("/api/rooms/active/summary")
            .set("Cookie", ownerCookie)
            .expect(200);
        expect(summary.body.activeRoom).toMatchObject({
            liveGuests: 1,
            uniqueGuests: 1,
            peakConcurrentGuests: 1,
        });

        // Ending the room clears live presence while preserving historical totals.
        await request(app).put("/api/rooms/end").set("Cookie", ownerCookie).send({ roomId }).expect(200);

        const afterEnd = await request(app).get(`/api/rooms/${roomCode}`).expect(200);
        expect(afterEnd.body.roomDetails).toMatchObject({
            active: false,
            liveGuests: 0,
            uniqueGuests: 1,
            peakConcurrentGuests: 1,
        });

        // New guests joining an ended room do not increment unique or peak counts.
        const lateGuest = await connectClient(guestCookie());
        expect(await joinAs(lateGuest, roomId, "guest")).toEqual({
            roomId,
            liveGuests: 0,
            uniqueGuests: 1,
            peakConcurrentGuests: 1,
        });
        expect(await RoomVisit.countDocuments({ roomId })).toBe(1);

        const inactive = await request(app)
            .get(`/api/users/${ownerId}/inactive`)
            .set("Cookie", ownerCookie)
            .expect(200);
        expect(inactive.body.inactiveRooms[0]).toMatchObject({
            roomCode,
            uniqueGuests: 1,
            peakConcurrentGuests: 1,
        });
    });

    it("computes attendance vs request engagement analytics and enforces authorization", async () => {
        // Unauthenticated and non-owner callers are rejected.
        await request(app).get(`/api/analytics/${ownerId}/attendance`).expect(401);
        await request(app)
            .get(`/api/analytics/${ownerId}/attendance`)
            .set("Cookie", otherUserCookie)
            .expect(403);

        // Two guests join the active room; one of them submits a request (automatically casts a Vote).
        const aliceCookie = guestCookie();
        const bobCookie = guestCookie();
        const alice = await connectClient(aliceCookie);
        const bob = await connectClient(bobCookie);
        await joinAs(alice, roomId, "guest");
        await joinAs(bob, roomId, "guest");

        await request(app)
            .post("/api/requests")
            .set("Cookie", aliceCookie)
            .send({
                roomId,
                track: { id: "track123", name: "Energy", artist: "DJ Test" },
            })
            .expect(201);

        // Add a legacy untracked room (uniqueGuests = 0) and a past tracked room.
        await Room.create({
            roomName: "Legacy Room",
            roomDescription: "Before presence tracking",
            roomCode: "LEG01",
            roomCreator: ownerId,
            active: false,
            uniqueGuests: 0,
            peakConcurrentGuests: 0,
            createdAt: new Date(Date.now() - 86_400_000 * 5),
        });
        const pastTracked = await Room.create({
            roomName: "Friday Lounge",
            roomDescription: "Tracked past set",
            roomCode: "FRI01",
            roomCreator: ownerId,
            active: false,
            uniqueGuests: 4,
            peakConcurrentGuests: 3,
            createdAt: new Date(Date.now() - 86_400_000 * 2),
        });
        const pastReq = await SongRequest.create({
            roomId: pastTracked._id,
            status: "played",
            votes: 2,
            playedAt: new Date(),
            track: {
                spotifyTrackId: "past1",
                title: "Past Hit",
                artist: "Artist",
                spotifyLink: "https://open.spotify.com/track/past1",
                spotifyURI: "spotify:track:past1",
            },
        });
        await Vote.insertMany([
            { requestId: pastReq._id, roomId: pastTracked._id, guestId: randomUUID() },
            { requestId: pastReq._id, roomId: pastTracked._id, guestId: randomUUID() },
        ]);

        const res = await request(app)
            .get(`/api/analytics/${ownerId}/attendance`)
            .set("Cookie", ownerCookie)
            .expect(200);

        expect(res.body.summary).toEqual({
            totalUniqueGuests: 6, // 2 in active + 4 in past tracked
            averageGuestsPerRoom: 3, // 6 / 2 tracked rooms (legacy untracked excluded)
            highestPeakConcurrent: 3,
            engagementRate: 50, // (1 engaged + 2 engaged) / 6 unique = 50%
            requestsPerGuest: 0.33, // 2 requests / 6 unique
            trackedRooms: 2,
        });

        const activeEntry = res.body.rooms.find((r: { roomCode: string }) => r.roomCode === roomCode);
        expect(activeEntry).toMatchObject({
            liveGuests: 2,
            uniqueGuests: 2,
            peakConcurrentGuests: 2,
            requestsReceived: 1,
            engagedGuests: 1,
            requestsPerGuest: 0.5,
        });
    });

    it.each(["room", "account"])("cleans RoomVisit documents on %s deletion", async (target) => {
        const guest = await connectClient(guestCookie());
        await joinAs(guest, roomId, "guest");
        expect(await RoomVisit.countDocuments({ roomId })).toBe(1);

        const path = target === "room" ? `/api/rooms/${roomId}` : "/api/users/profile";
        await request(app).delete(path).set("Cookie", ownerCookie).expect(200);
        expect(await RoomVisit.countDocuments({ roomId })).toBe(0);
    });
});

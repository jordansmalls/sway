import type { Server, Socket } from "socket.io";
import Room from "../models/room.model.js";
import RoomModerator from "../models/room-moderator.model.js";
import RoomVisit from "../models/room-visit.model.js";
import { enrichLog, logger } from "../config/logger.js";

const OBJECT_ID_REGEX = /^[a-fA-F0-9]{24}$/;

export type RoomRole = "guest" | "dj" | "display";

export type RoomPresencePayload = {
    roomId: string;
    liveGuests: number;
    uniqueGuests: number;
    peakConcurrentGuests: number;
};

export type SocketIdentity = {
    guestId: string | null;
    getUserId: () => Promise<string | null>;
};

export type RoomPresenceTracker = {
    handleJoin: (socket: Socket, payload: unknown, identity: SocketIdentity) => Promise<void>;
    handleLeave: (socket: Socket, roomId: unknown) => Promise<void>;
    handleDisconnect: (socket: Socket) => void;
    getLiveGuestCount: (roomId: string) => number;
    clearRoom: (roomId: string) => void;
    dispose: () => void;
};

type RoomPresenceState = {
    guests: Map<string, Set<string>>;
    uniqueGuests: number;
    peakConcurrentGuests: number;
    lastEmittedAt: number;
    lastEmittedKey: string;
    timer?: ReturnType<typeof setTimeout>;
};

const VALID_ROLES = new Set<RoomRole>(["guest", "dj", "display"]);

export function parseRoomJoinPayload(payload: unknown): { roomId: string; role: RoomRole } | null {
    if (typeof payload === "string") {
        return OBJECT_ID_REGEX.test(payload) ? { roomId: payload, role: "guest" } : null;
    }

    if (payload && typeof payload === "object") {
        const { roomId, role } = payload as { roomId?: unknown; role?: unknown };
        if (typeof roomId !== "string" || !OBJECT_ID_REGEX.test(roomId)) {
            return null;
        }
        const normalizedRole: RoomRole =
            typeof role === "string" && VALID_ROLES.has(role as RoomRole)
                ? (role as RoomRole)
                : "guest";
        return { roomId, role: normalizedRole };
    }

    return null;
}

export function createRoomPresenceTracker({
    io,
    throttleMs = 500,
}: {
    io: Pick<Server, "to">;
    throttleMs?: number;
}): RoomPresenceTracker {
    const rooms = new Map<string, RoomPresenceState>();
    // Track per-socket room memberships so disconnects are always deterministic.
    const socketRooms = new Map<string, Map<string, string>>();
    // Sequence numbers per socket + room prevent stale async joins from mutating state after leave/disconnect.
    const socketSeq = new Map<string, Map<string, number>>();

    const bumpSeq = (socketId: string, roomId: string): number => {
        let perRoom = socketSeq.get(socketId);
        if (!perRoom) {
            perRoom = new Map();
            socketSeq.set(socketId, perRoom);
        }
        const next = (perRoom.get(roomId) ?? 0) + 1;
        perRoom.set(roomId, next);
        return next;
    };

    const isCurrentOp = (socketId: string, roomId: string, seq: number): boolean =>
        socketSeq.get(socketId)?.get(roomId) === seq;

    const buildSnapshot = (roomId: string, state?: RoomPresenceState): RoomPresencePayload => {
        const liveGuests = state?.guests.size ?? 0;
        const peakConcurrentGuests = Math.max(state?.peakConcurrentGuests ?? 0, liveGuests);
        const uniqueGuests = Math.max(state?.uniqueGuests ?? 0, liveGuests);
        return { roomId, liveGuests, uniqueGuests, peakConcurrentGuests };
    };

    const snapshotKey = (snapshot: RoomPresencePayload) =>
        `${snapshot.liveGuests}:${snapshot.uniqueGuests}:${snapshot.peakConcurrentGuests}`;

    const maybePruneRoom = (roomId: string) => {
        const state = rooms.get(roomId);
        if (state && state.guests.size === 0 && !state.timer) {
            rooms.delete(roomId);
        }
    };

    const emitRoomSnapshot = (roomId: string, state: RoomPresenceState) => {
        const snapshot = buildSnapshot(roomId, state);
        const key = snapshotKey(snapshot);
        state.lastEmittedAt = Date.now();
        state.lastEmittedKey = key;
        io.to(`room-${roomId}`).emit("room:presence", snapshot);
        maybePruneRoom(roomId);
    };

    const scheduleBroadcast = (roomId: string) => {
        const state = rooms.get(roomId);
        if (!state) return;

        const snapshot = buildSnapshot(roomId, state);
        const key = snapshotKey(snapshot);

        // If a transient change (like a quick refresh) reverted within the throttle window, cancel the pending flush.
        if (key === state.lastEmittedKey) {
            if (state.timer) {
                clearTimeout(state.timer);
                state.timer = undefined;
            }
            maybePruneRoom(roomId);
            return;
        }

        const elapsed = Date.now() - state.lastEmittedAt;
        if (throttleMs <= 0 || state.lastEmittedAt === 0 || elapsed >= throttleMs) {
            if (state.timer) {
                clearTimeout(state.timer);
                state.timer = undefined;
            }
            emitRoomSnapshot(roomId, state);
            return;
        }

        if (!state.timer) {
            state.timer = setTimeout(() => {
                const current = rooms.get(roomId);
                if (!current) return;
                current.timer = undefined;
                const latest = buildSnapshot(roomId, current);
                if (snapshotKey(latest) !== current.lastEmittedKey) {
                    emitRoomSnapshot(roomId, current);
                } else {
                    maybePruneRoom(roomId);
                }
            }, throttleMs - elapsed);
            state.timer.unref?.();
        }
    };

    const removeSocketFromRoom = (socketId: string, roomId: string): boolean => {
        const perSocket = socketRooms.get(socketId);
        const presenceKey = perSocket?.get(roomId);
        if (!presenceKey) return false;

        perSocket!.delete(roomId);
        if (perSocket!.size === 0) {
            socketRooms.delete(socketId);
        }

        const state = rooms.get(roomId);
        if (!state) return false;

        const socketsForGuest = state.guests.get(presenceKey);
        if (!socketsForGuest) return false;

        socketsForGuest.delete(socketId);
        if (socketsForGuest.size === 0) {
            state.guests.delete(presenceKey);
            return true;
        }
        return false;
    };

    const recordGuestPresence = async (
        roomId: string,
        guestId: string | null,
        liveGuests: number,
        previousPeak: number,
        state: RoomPresenceState,
    ) => {
        const peakIncreased = liveGuests > previousPeak;
        let isNewVisit = false;

        if (guestId) {
            const now = new Date();
            try {
                const result = await RoomVisit.updateOne(
                    { roomId, guestId },
                    { $setOnInsert: { roomId, guestId, firstJoinedAt: now }, $set: { lastSeenAt: now } },
                    { upsert: true },
                );
                isNewVisit = (result.upsertedCount ?? 0) > 0;
            } catch (err: any) {
                if (err?.code !== 11000) throw err;
                isNewVisit = false;
            }
        }

        if (!isNewVisit && !peakIncreased) return;

        const update: { $inc?: { uniqueGuests: number }; $max?: { peakConcurrentGuests: number } } = {};
        if (isNewVisit) update.$inc = { uniqueGuests: 1 };
        if (isNewVisit || peakIncreased) update.$max = { peakConcurrentGuests: liveGuests };

        const updated = await Room.findOneAndUpdate({ _id: roomId, active: true }, update, {
            returnDocument: "after",
            projection: { uniqueGuests: 1, peakConcurrentGuests: 1 },
        }).lean();

        if (updated) {
            state.uniqueGuests = Math.max(state.uniqueGuests, updated.uniqueGuests ?? 0);
            state.peakConcurrentGuests = Math.max(
                state.peakConcurrentGuests,
                updated.peakConcurrentGuests ?? 0,
            );
        }
    };

    const handleJoin = async (socket: Socket, payload: unknown, identity: SocketIdentity) => {
        const parsed = parseRoomJoinPayload(payload);
        if (!parsed) return;

        const { roomId, role } = parsed;
        const seq = bumpSeq(socket.id, roomId);

        try {
            await socket.join(`room-${roomId}`);
        } catch {
            socket.emit("room:error", { message: "Unable to change room subscription." });
            return;
        }

        if (!isCurrentOp(socket.id, roomId, seq) || !socket.connected) return;

        let room: {
            _id: unknown;
            roomCreator: unknown;
            active: boolean;
            uniqueGuests?: number;
            peakConcurrentGuests?: number;
        } | null = null;
        let userId: string | null = null;

        try {
            [room, userId] = await Promise.all([
                Room.findById(roomId)
                    .select("roomCreator active uniqueGuests peakConcurrentGuests")
                    .lean(),
                role === "guest" ? identity.getUserId() : Promise.resolve(null),
            ]);
        } catch (err) {
            logger.error({ err, roomId, socketId: socket.id }, "Failed to resolve room presence on join");
            return;
        }

        if (!isCurrentOp(socket.id, roomId, seq) || !socket.connected) return;
        if (!room) return;
        enrichLog({ roomId, ...(userId ? { userId } : {}) });

        const isRoomOwner = Boolean(userId && userId === String(room.roomCreator));
        let isRoomModerator = false;
        if (!isRoomOwner && userId) {
            try {
                isRoomModerator = Boolean(
                    await RoomModerator.exists({
                        roomId,
                        userId,
                        status: "accepted",
                    }),
                );
            } catch (err) {
                logger.error({ err, roomId, socketId: socket.id }, "Failed to check moderator presence on join");
            }
            if (!isCurrentOp(socket.id, roomId, seq) || !socket.connected) return;
        }
        const isCountedGuest = room.active && role === "guest" && !isRoomOwner && !isRoomModerator;

        let state = rooms.get(roomId);
        if (!state) {
            state = {
                guests: new Map(),
                uniqueGuests: room.uniqueGuests ?? 0,
                peakConcurrentGuests: room.peakConcurrentGuests ?? 0,
                lastEmittedAt: 0,
                lastEmittedKey: "",
            };
            rooms.set(roomId, state);
        } else {
            state.uniqueGuests = Math.max(state.uniqueGuests, room.uniqueGuests ?? 0);
            state.peakConcurrentGuests = Math.max(
                state.peakConcurrentGuests,
                room.peakConcurrentGuests ?? 0,
            );
        }

        let presenceChanged = false;

        if (!isCountedGuest) {
            // If this socket was previously counted as a guest in this room (e.g. switched role), remove it.
            if (removeSocketFromRoom(socket.id, roomId)) {
                presenceChanged = true;
            }
            const snapshot = room.active
                ? buildSnapshot(roomId, state)
                : {
                      roomId,
                      liveGuests: 0,
                      uniqueGuests: room.uniqueGuests ?? 0,
                      peakConcurrentGuests: room.peakConcurrentGuests ?? 0,
                  };
            socket.emit("room:presence", snapshot);
            if (presenceChanged) {
                scheduleBroadcast(roomId);
            } else {
                maybePruneRoom(roomId);
            }
            return;
        }

        const presenceKey = identity.guestId ? `guest:${identity.guestId}` : `socket:${socket.id}`;
        const existingKey = socketRooms.get(socket.id)?.get(roomId);
        if (existingKey && existingKey !== presenceKey) {
            if (removeSocketFromRoom(socket.id, roomId)) {
                presenceChanged = true;
            }
        }

        let socketsForGuest = state.guests.get(presenceKey);
        if (!socketsForGuest) {
            socketsForGuest = new Set();
            state.guests.set(presenceKey, socketsForGuest);
            presenceChanged = true;
        }
        socketsForGuest.add(socket.id);

        let perSocket = socketRooms.get(socket.id);
        if (!perSocket) {
            perSocket = new Map();
            socketRooms.set(socket.id, perSocket);
        }
        perSocket.set(roomId, presenceKey);

        const liveGuests = state.guests.size;
        const previousPeak = state.peakConcurrentGuests;
        if (liveGuests > state.peakConcurrentGuests) {
            state.peakConcurrentGuests = liveGuests;
            presenceChanged = true;
        }

        try {
            await recordGuestPresence(roomId, identity.guestId, liveGuests, previousPeak, state);
        } catch (err) {
            logger.error({ err, roomId, socketId: socket.id }, "Failed to persist room attendance");
        }

        if (!isCurrentOp(socket.id, roomId, seq) || !socket.connected) {
            // Leave/disconnect already handled membership removal; broadcast if persisted totals changed.
            scheduleBroadcast(roomId);
            return;
        }

        const snapshot = buildSnapshot(roomId, state);
        socket.emit("room:presence", snapshot);
        if (presenceChanged || snapshotKey(snapshot) !== state.lastEmittedKey) {
            scheduleBroadcast(roomId);
        }
    };

    const handleLeave = async (socket: Socket, roomId: unknown) => {
        if (typeof roomId !== "string" || !OBJECT_ID_REGEX.test(roomId)) return;

        bumpSeq(socket.id, roomId);

        try {
            await socket.leave(`room-${roomId}`);
        } catch {
            socket.emit("room:error", { message: "Unable to change room subscription." });
        }

        if (removeSocketFromRoom(socket.id, roomId)) {
            scheduleBroadcast(roomId);
        }
    };

    const handleDisconnect = (socket: Socket) => {
        socketSeq.delete(socket.id);
        const perSocket = socketRooms.get(socket.id);
        if (!perSocket) return;

        const affectedRoomIds = [...perSocket.keys()];
        for (const roomId of affectedRoomIds) {
            if (removeSocketFromRoom(socket.id, roomId)) {
                scheduleBroadcast(roomId);
            }
        }
    };

    const getLiveGuestCount = (roomId: string): number => rooms.get(roomId)?.guests.size ?? 0;

    const clearRoom = (roomId: string) => {
        const state = rooms.get(roomId);
        if (state?.timer) {
            clearTimeout(state.timer);
            state.timer = undefined;
        }
        rooms.delete(roomId);

        for (const [socketId, perSocket] of socketRooms.entries()) {
            perSocket.delete(roomId);
            if (perSocket.size === 0) {
                socketRooms.delete(socketId);
            }
        }
    };

    const dispose = () => {
        for (const state of rooms.values()) {
            if (state.timer) {
                clearTimeout(state.timer);
                state.timer = undefined;
            }
        }
        rooms.clear();
        socketRooms.clear();
        socketSeq.clear();
    };

    return {
        handleJoin,
        handleLeave,
        handleDisconnect,
        getLiveGuestCount,
        clearRoom,
        dispose,
    };
}

let activeTracker: RoomPresenceTracker | undefined;

export const setActivePresenceTracker = (tracker: RoomPresenceTracker | undefined) => {
    activeTracker = tracker;
};

export const getLiveGuestCount = (roomId: string): number =>
    activeTracker?.getLiveGuestCount(roomId) ?? 0;

export const clearRoomPresence = (roomId: string) => {
    activeTracker?.clearRoom(roomId);
};

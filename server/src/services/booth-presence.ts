import type { Server, Socket } from "socket.io";
import { moderatorChannelName } from "./moderator-socket.js";
import type { RoomModeratorRole } from "./room-access.js";

export type BoothMemberStatus = "on_decks" | "mcing" | "assisting" | "on_break";

export type BoothMemberSnapshot = {
    userId: string;
    username: string;
    role: RoomModeratorRole;
    status: BoothMemberStatus;
    updatedAt: string;
};

export type BoothPresencePayload = {
    roomId: string;
    members: BoothMemberSnapshot[];
};

const VALID_STATUSES = new Set<BoothMemberStatus>([
    "on_decks",
    "mcing",
    "assisting",
    "on_break",
]);

export function isValidBoothStatus(value: unknown): value is BoothMemberStatus {
    return typeof value === "string" && VALID_STATUSES.has(value as BoothMemberStatus);
}

type BoothMemberState = {
    userId: string;
    username: string;
    role: RoomModeratorRole;
    status: BoothMemberStatus;
    updatedAt: string;
    sockets: Set<string>;
};

export type BoothPresenceTracker = {
    handleJoin: (
        socket: Socket,
        roomId: string,
        member: { userId: string; username: string; role: RoomModeratorRole },
    ) => void;
    handleSetStatus: (
        roomId: string,
        userId: string,
        status: BoothMemberStatus,
    ) => boolean;
    handleLeave: (socket: Socket, roomId: string) => void;
    handleDisconnect: (socket: Socket) => void;
    removeMember: (roomId: string, userId: string) => void;
    clearRoom: (roomId: string) => void;
    getMembers: (roomId: string) => BoothMemberSnapshot[];
    dispose: () => void;
};

const statusSortWeight: Record<BoothMemberStatus, number> = {
    on_decks: 0,
    mcing: 1,
    assisting: 2,
    on_break: 3,
};

export function createBoothPresenceTracker(io: Pick<Server, "to">): BoothPresenceTracker {
    // roomId -> (userId -> member state)
    const rooms = new Map<string, Map<string, BoothMemberState>>();
    // socketId -> (roomId -> userId)
    const socketMembership = new Map<string, Map<string, string>>();

    const buildSnapshot = (roomId: string): BoothPresencePayload => {
        const roomMembers = rooms.get(roomId);
        if (!roomMembers) return { roomId, members: [] };

        const members: BoothMemberSnapshot[] = [...roomMembers.values()]
            .map(({ userId, username, role, status, updatedAt }) => ({
                userId,
                username,
                role,
                status,
                updatedAt,
            }))
            .sort((a, b) => {
                if (a.role !== b.role) return a.role === "owner" ? -1 : 1;
                if (a.status !== b.status) {
                    return statusSortWeight[a.status] - statusSortWeight[b.status];
                }
                return a.username.localeCompare(b.username);
            });

        return { roomId, members };
    };

    const emitSnapshot = (roomId: string) => {
        io.to(moderatorChannelName(roomId)).emit("room:booth-presence", buildSnapshot(roomId));
    };

    const removeSocketFromRoom = (socketId: string, roomId: string): boolean => {
        const perSocket = socketMembership.get(socketId);
        const userId = perSocket?.get(roomId);
        if (!userId) return false;

        perSocket!.delete(roomId);
        if (perSocket!.size === 0) {
            socketMembership.delete(socketId);
        }

        const roomMembers = rooms.get(roomId);
        const state = roomMembers?.get(userId);
        if (!state) return false;

        state.sockets.delete(socketId);
        if (state.sockets.size === 0) {
            roomMembers!.delete(userId);
            if (roomMembers!.size === 0) {
                rooms.delete(roomId);
            }
            return true;
        }
        return false;
    };

    const handleJoin: BoothPresenceTracker["handleJoin"] = (socket, roomId, member) => {
        let roomMembers = rooms.get(roomId);
        if (!roomMembers) {
            roomMembers = new Map();
            rooms.set(roomId, roomMembers);
        }

        let state = roomMembers.get(member.userId);
        if (!state) {
            state = {
                userId: member.userId,
                username: member.username,
                role: member.role,
                status: member.role === "owner" ? "on_decks" : "assisting",
                updatedAt: new Date().toISOString(),
                sockets: new Set(),
            };
            roomMembers.set(member.userId, state);
        } else {
            state.username = member.username;
            state.role = member.role;
        }
        state.sockets.add(socket.id);

        let perSocket = socketMembership.get(socket.id);
        if (!perSocket) {
            perSocket = new Map();
            socketMembership.set(socket.id, perSocket);
        }
        perSocket.set(roomId, member.userId);

        emitSnapshot(roomId);
    };

    const handleSetStatus: BoothPresenceTracker["handleSetStatus"] = (roomId, userId, status) => {
        const roomMembers = rooms.get(roomId);
        const state = roomMembers?.get(userId);
        if (!state) return false;

        if (state.status !== status) {
            state.status = status;
            state.updatedAt = new Date().toISOString();
            emitSnapshot(roomId);
        }
        return true;
    };

    const handleLeave: BoothPresenceTracker["handleLeave"] = (socket, roomId) => {
        if (removeSocketFromRoom(socket.id, roomId)) {
            emitSnapshot(roomId);
        }
    };

    const handleDisconnect: BoothPresenceTracker["handleDisconnect"] = (socket) => {
        const perSocket = socketMembership.get(socket.id);
        if (!perSocket) return;
        const affectedRoomIds = [...perSocket.keys()];
        for (const roomId of affectedRoomIds) {
            if (removeSocketFromRoom(socket.id, roomId)) {
                emitSnapshot(roomId);
            }
        }
    };

    const removeMember: BoothPresenceTracker["removeMember"] = (roomId, userId) => {
        const roomMembers = rooms.get(roomId);
        const state = roomMembers?.get(userId);
        if (!state) return;

        for (const socketId of state.sockets) {
            const perSocket = socketMembership.get(socketId);
            perSocket?.delete(roomId);
            if (perSocket && perSocket.size === 0) {
                socketMembership.delete(socketId);
            }
        }
        roomMembers!.delete(userId);
        if (roomMembers!.size === 0) {
            rooms.delete(roomId);
        }
        emitSnapshot(roomId);
    };

    const clearRoom: BoothPresenceTracker["clearRoom"] = (roomId) => {
        const roomMembers = rooms.get(roomId);
        if (!roomMembers) return;
        for (const state of roomMembers.values()) {
            for (const socketId of state.sockets) {
                const perSocket = socketMembership.get(socketId);
                perSocket?.delete(roomId);
                if (perSocket && perSocket.size === 0) {
                    socketMembership.delete(socketId);
                }
            }
        }
        rooms.delete(roomId);
    };

    const getMembers = (roomId: string) => buildSnapshot(roomId).members;

    const dispose = () => {
        rooms.clear();
        socketMembership.clear();
    };

    return {
        handleJoin,
        handleSetStatus,
        handleLeave,
        handleDisconnect,
        removeMember,
        clearRoom,
        getMembers,
        dispose,
    };
}

let activeBoothTracker: BoothPresenceTracker | undefined;

export const setActiveBoothPresenceTracker = (tracker: BoothPresenceTracker | undefined) => {
    activeBoothTracker = tracker;
};

export const removeBoothMemberPresence = (roomId: string, userId: string) => {
    activeBoothTracker?.removeMember(roomId, userId);
};

export const clearBoothPresence = (roomId: string) => {
    activeBoothTracker?.clearRoom(roomId);
};

import type { Types } from "mongoose";
import { removeBoothMemberPresence } from "./booth-presence.js";

type ModeratorSocketServer = {
    to(room: string): { emit(event: string, data: unknown): unknown };
    in?(room: string): { socketsLeave?(room: string): unknown };
};

let io: ModeratorSocketServer | undefined;

export const initModeratorSocketIO = (socketIO: ModeratorSocketServer | undefined) => {
    io = socketIO;
};

type IdLike = Types.ObjectId | string;

export const moderatorChannelName = (roomId: IdLike) => `room-mod-${String(roomId)}`;
export const userChannelName = (userId: IdLike) => `user-${String(userId)}`;

export const emitModeratorsUpdated = (roomId: IdLike) => {
    io?.to(moderatorChannelName(roomId)).emit("room:moderators-updated", {
        roomId: String(roomId),
    });
};

export const emitModeratorInviteReceived = (
    targetUserId: IdLike,
    payload: {
        roomId: string;
        roomName: string;
        roomCode: string;
        hostUsername: string | null;
    },
) => {
    io?.to(userChannelName(targetUserId)).emit("moderator:invite-received", payload);
};

export const emitModeratorRevoked = (roomId: IdLike, targetUserId: IdLike) => {
    const userRoom = userChannelName(targetUserId);
    const modRoom = moderatorChannelName(roomId);
    io?.in?.(userRoom).socketsLeave?.(modRoom);
    removeBoothMemberPresence(String(roomId), String(targetUserId));
    io?.to(userRoom).emit("moderator:revoked", {
        roomId: String(roomId),
    });
};

export const emitModeratorChatMessage = (roomId: IdLike, message: unknown) => {
    io?.to(moderatorChannelName(roomId)).emit("room:chat-message", message);
};

export const emitRequestBoothMeta = (
    roomId: IdLike,
    payload: {
        roomId: string;
        requestId: string;
        boothNote: string | null;
        boothNoteBy: string | null;
        boothFlagged: boolean;
    },
) => {
    io?.to(moderatorChannelName(roomId)).emit("request:booth-meta", payload);
};

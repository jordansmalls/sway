import { Types } from "mongoose";
import Room from "../models/room.model.js";
import RoomModerator from "../models/room-moderator.model.js";

export type RoomViewerRole = "owner" | "moderator" | "pending_moderator" | null;
export type RoomModeratorRole = "owner" | "moderator";

type IdLike = Types.ObjectId | string;

export async function getRoomViewerRole(
    roomId: IdLike,
    userId: IdLike,
    knownCreatorId?: IdLike,
): Promise<RoomViewerRole> {
    const userIdStr = String(userId);
    if (knownCreatorId !== undefined) {
        if (String(knownCreatorId) === userIdStr) return "owner";
    } else {
        const room = await Room.findById(roomId).select("roomCreator").lean();
        if (!room) return null;
        if (String(room.roomCreator) === userIdStr) return "owner";
    }

    const membership = await RoomModerator.findOne({ roomId, userId })
        .select("status")
        .lean();
    if (!membership) return null;
    return membership.status === "accepted" ? "moderator" : "pending_moderator";
}

export async function canModerateRoom(roomId: IdLike, userId: IdLike): Promise<{
    room: { _id: Types.ObjectId; roomCreator: Types.ObjectId; active: boolean; roomCode: string; roomName: string } | null;
    role: RoomModeratorRole | null;
}> {
    if (!Types.ObjectId.isValid(String(roomId))) {
        return { room: null, role: null };
    }

    const room = await Room.findById(roomId)
        .select("roomCreator active roomCode roomName")
        .lean();
    if (!room) {
        return { room: null, role: null };
    }

    if (String(room.roomCreator) === String(userId)) {
        return { room, role: "owner" };
    }

    const accepted = await RoomModerator.exists({
        roomId: room._id,
        userId,
        status: "accepted",
    });

    return { room, role: accepted ? "moderator" : null };
}

export async function isAcceptedModeratorOrOwner(roomId: IdLike, userId: IdLike): Promise<boolean> {
    const { role } = await canModerateRoom(roomId, userId);
    return role !== null;
}

import type { Request as ExpressRequest, Response } from "express";
import { Types } from "mongoose";
import Room from "../models/room.model.js";
import User from "../models/user.model.js";
import RoomModerator from "../models/room-moderator.model.js";
import ModeratorMessage from "../models/moderator-message.model.js";
import { canModerateRoom } from "../services/room-access.js";
import { getLiveGuestCount } from "../services/room-presence.js";
import {
    emitModeratorChatMessage,
    emitModeratorInviteReceived,
    emitModeratorRevoked,
    emitModeratorsUpdated,
} from "../services/moderator-socket.js";
import { trackEvent } from "../config/logger.js";
import { isDuplicateKeyError } from "../utils/is.duplicate.key.error.js";

const MAX_MODERATORS_PER_ROOM = 10;
const MAX_CHAT_HISTORY = 100;
const MAX_CHAT_MESSAGE_LENGTH = 500;

const normalizeUsername = (raw: unknown): string | null => {
    if (typeof raw !== "string") return null;
    const trimmed = raw.trim().replace(/^@+/, "").toLowerCase();
    if (trimmed.length < 3 || trimmed.length > 20) return null;
    if (!/^[a-z0-9_]+$/.test(trimmed)) return null;
    return trimmed;
};

/**
 * @desc    Fetch authenticated user's moderator invites and moderated rooms
 * @route   GET /api/rooms/moderated
 * @access  PRIVATE
 */
export const fetchModeratedRooms = async (req: ExpressRequest, res: Response) => {
    try {
        const userId = req.user!._id;
        const memberships = await RoomModerator.find({ userId })
            .sort({ updatedAt: -1 })
            .lean();

        if (memberships.length === 0) {
            return res.status(200).json({
                success: true,
                invites: [],
                activeRooms: [],
                pastRooms: [],
            });
        }

        const roomIds = memberships.map((m) => m.roomId);
        const rooms = await Room.find({ _id: { $in: roomIds } })
            .select("roomName roomDescription roomCode roomCreator active allowExplicit uniqueGuests peakConcurrentGuests endedAt createdAt updatedAt")
            .lean();
        const roomsById = new Map(rooms.map((r) => [String(r._id), r]));

        const creatorIds = [...new Set(rooms.map((r) => String(r.roomCreator)))];
        const creators = await User.find({ _id: { $in: creatorIds } })
            .select("username")
            .lean();
        const creatorNameById = new Map(creators.map((c) => [String(c._id), c.username ?? null]));

        const invites: Array<{
            _id: string;
            roomId: string;
            roomName: string;
            roomDescription: string;
            roomCode: string;
            hostUsername: string | null;
            liveGuests: number;
            invitedAt: Date;
        }> = [];

        const activeRooms: Array<{
            _id: string;
            roomName: string;
            roomDescription: string;
            roomCode: string;
            active: boolean;
            allowExplicit: boolean;
            hostUsername: string | null;
            liveGuests: number;
            uniqueGuests: number;
            peakConcurrentGuests: number;
            acceptedAt: Date | null;
            createdAt: Date;
        }> = [];

        const pastRooms: Array<{
            _id: string;
            roomName: string;
            roomDescription: string;
            roomCode: string;
            active: boolean;
            hostUsername: string | null;
            endedAt: Date | null;
            createdAt: Date;
        }> = [];

        for (const membership of memberships) {
            const room = roomsById.get(String(membership.roomId));
            if (!room) continue;
            const hostUsername = creatorNameById.get(String(room.roomCreator)) ?? null;
            const roomIdStr = String(room._id);

            if (membership.status === "pending") {
                if (!room.active) continue;
                invites.push({
                    _id: String(membership._id),
                    roomId: roomIdStr,
                    roomName: room.roomName,
                    roomDescription: room.roomDescription,
                    roomCode: room.roomCode,
                    hostUsername,
                    liveGuests: getLiveGuestCount(roomIdStr),
                    invitedAt: membership.createdAt,
                });
            } else if (room.active) {
                const liveGuests = getLiveGuestCount(roomIdStr);
                activeRooms.push({
                    _id: roomIdStr,
                    roomName: room.roomName,
                    roomDescription: room.roomDescription,
                    roomCode: room.roomCode,
                    active: true,
                    allowExplicit: room.allowExplicit ?? true,
                    hostUsername,
                    liveGuests,
                    uniqueGuests: Math.max(room.uniqueGuests ?? 0, liveGuests),
                    peakConcurrentGuests: Math.max(room.peakConcurrentGuests ?? 0, liveGuests),
                    acceptedAt: membership.acceptedAt ?? null,
                    createdAt: room.createdAt,
                });
            } else {
                pastRooms.push({
                    _id: roomIdStr,
                    roomName: room.roomName,
                    roomDescription: room.roomDescription,
                    roomCode: room.roomCode,
                    active: false,
                    hostUsername,
                    endedAt: room.endedAt ?? null,
                    createdAt: room.createdAt,
                });
            }
        }

        return res.status(200).json({
            success: true,
            invites,
            activeRooms,
            pastRooms,
        });
    } catch (err) {
        req.log.error({ err }, "There was an error fetching moderated rooms");
        return res.status(500).json({
            success: false,
            error: "Internal Server Error",
            message: "We're having trouble loading your moderated rooms.",
        });
    }
};

/**
 * @desc    List a room's host and moderators
 * @route   GET /api/rooms/:roomId/moderators
 * @access  PRIVATE (room owner or accepted moderator)
 */
export const listRoomModerators = async (
    req: ExpressRequest<{ roomId: string }>,
    res: Response,
) => {
    const { roomId } = req.params;
    const userId = req.user!._id;

    try {
        const { room, role } = await canModerateRoom(roomId, userId);
        if (!room) {
            return res.status(404).json({
                success: false,
                error: "Resource not found",
                message: "Room not found.",
            });
        }
        if (!role) {
            return res.status(403).json({
                success: false,
                error: "Forbidden: not authorized",
                message: "You are not authorized to view moderators for this room.",
            });
        }

        const [host, memberships] = await Promise.all([
            User.findById(room.roomCreator).select("_id username").lean(),
            RoomModerator.find({ roomId: room._id }).sort({ status: 1, createdAt: 1 }).lean(),
        ]);

        const modUserIds = memberships.map((m) => m.userId);
        const modUsers = modUserIds.length
            ? await User.find({ _id: { $in: modUserIds } }).select("_id username accountRole").lean()
            : [];
        const userMap = new Map(modUsers.map((u) => [String(u._id), u]));

        const moderators = memberships
            .map((m) => {
                const modUser = userMap.get(String(m.userId));
                if (!modUser) return null;
                return {
                    _id: String(m._id),
                    userId: String(m.userId),
                    username: modUser.username ?? "unknown",
                    accountRole: modUser.accountRole ?? "dj",
                    status: m.status,
                    invitedAt: m.createdAt,
                    acceptedAt: m.acceptedAt ?? null,
                };
            })
            .filter((entry): entry is NonNullable<typeof entry> => entry !== null);

        return res.status(200).json({
            success: true,
            viewerRole: role,
            host: {
                userId: String(room.roomCreator),
                username: host?.username ?? null,
            },
            moderators,
        });
    } catch (err) {
        req.log.error({ err }, "There was an error listing room moderators");
        return res.status(500).json({
            success: false,
            error: "Internal Server Error",
            message: "We're having trouble loading room moderators.",
        });
    }
};

/**
 * @desc    Invite a user by username to moderate an active room
 * @route   POST /api/rooms/:roomId/moderators/invite
 * @access  PRIVATE (room owner only)
 */
export const inviteRoomModerator = async (
    req: ExpressRequest<{ roomId: string }>,
    res: Response,
) => {
    const { roomId } = req.params;
    const ownerId = req.user!._id;
    const username = normalizeUsername(req.body?.username);

    try {
        if (!Types.ObjectId.isValid(roomId)) {
            return res.status(400).json({
                success: false,
                error: "Invalid Credentials: invalid room id",
                message: "Invalid room ID.",
            });
        }

        if (!username) {
            return res.status(400).json({
                success: false,
                error: "Invalid Credentials: invalid username",
                message: "Enter a valid username (3-20 letters, numbers, or underscores).",
            });
        }

        const room = await Room.findById(roomId).select("roomCreator roomName roomCode active").lean();
        if (!room) {
            return res.status(404).json({
                success: false,
                error: "Resource not found",
                message: "Room not found.",
            });
        }

        if (String(room.roomCreator) !== String(ownerId)) {
            return res.status(403).json({
                success: false,
                error: "Forbidden: not authorized",
                message: "Only the room host can invite moderators.",
            });
        }

        if (!room.active) {
            return res.status(409).json({
                success: false,
                error: "Conflict: room ended",
                message: "You can only invite moderators to an active room.",
            });
        }

        const targetUser = await User.findOne({ username, active: true })
            .select("_id username accountRole")
            .lean();
        if (!targetUser) {
            return res.status(404).json({
                success: false,
                error: "Resource not found",
                message: `No user found with username "@${username}".`,
            });
        }

        if (String(targetUser._id) === String(ownerId)) {
            return res.status(400).json({
                success: false,
                error: "Invalid Credentials: self invite",
                message: "You are already the host of this room.",
            });
        }

        const existing = await RoomModerator.findOne({
            roomId: room._id,
            userId: targetUser._id,
        }).lean();
        if (existing) {
            return res.status(409).json({
                success: false,
                error: "Conflict: already invited",
                message:
                    existing.status === "accepted"
                        ? `@${username} is already a moderator for this room.`
                        : `@${username} already has a pending invite for this room.`,
            });
        }

        const currentCount = await RoomModerator.countDocuments({ roomId: room._id });
        if (currentCount >= MAX_MODERATORS_PER_ROOM) {
            return res.status(400).json({
                success: false,
                error: "Limit reached",
                message: `A room can have at most ${MAX_MODERATORS_PER_ROOM} moderators.`,
            });
        }

        const membership = await RoomModerator.create({
            roomId: room._id,
            userId: targetUser._id,
            invitedBy: ownerId,
            status: "pending",
        });

        res.locals.roomId = String(room._id);
        emitModeratorsUpdated(room._id);
        emitModeratorInviteReceived(targetUser._id, {
            roomId: String(room._id),
            roomName: room.roomName,
            roomCode: room.roomCode,
            hostUsername: req.user?.username ?? null,
        });
        trackEvent("room_moderator_invited", undefined, { roomId: String(room._id) });

        return res.status(201).json({
            success: true,
            message: `Invited @${targetUser.username} to moderate ${room.roomName}.`,
            moderator: {
                _id: String(membership._id),
                userId: String(targetUser._id),
                username: targetUser.username ?? username,
                accountRole: targetUser.accountRole ?? "dj",
                status: membership.status,
                invitedAt: membership.createdAt,
                acceptedAt: null,
            },
        });
    } catch (err) {
        if (isDuplicateKeyError(err)) {
            return res.status(409).json({
                success: false,
                error: "Conflict: already invited",
                message: "This user has already been invited to this room.",
            });
        }
        req.log.error({ err }, "There was an error inviting a room moderator");
        return res.status(500).json({
            success: false,
            error: "Internal Server Error",
            message: "We couldn't send that invite. Please try again.",
        });
    }
};

/**
 * @desc    Accept a pending moderator invite for a room
 * @route   POST /api/rooms/:roomId/moderators/accept
 * @access  PRIVATE
 */
export const acceptRoomModeratorInvite = async (
    req: ExpressRequest<{ roomId: string }>,
    res: Response,
) => {
    const { roomId } = req.params;
    const userId = req.user!._id;

    try {
        if (!Types.ObjectId.isValid(roomId)) {
            return res.status(400).json({
                success: false,
                error: "Invalid Credentials: invalid room id",
                message: "Invalid room ID.",
            });
        }

        const [room, invite] = await Promise.all([
            Room.findById(roomId).select("roomCode roomName active").lean(),
            RoomModerator.findOne({ roomId, userId }),
        ]);

        if (!invite) {
            return res.status(404).json({
                success: false,
                error: "Resource not found",
                message: "No pending invite found for this room.",
            });
        }

        if (!room || !room.active) {
            if (invite.status === "pending") {
                await RoomModerator.deleteOne({ _id: invite._id });
            }
            return res.status(409).json({
                success: false,
                error: "Conflict: room ended",
                message: "This room is no longer active.",
            });
        }

        if (invite.status !== "accepted") {
            invite.status = "accepted";
            invite.acceptedAt = new Date();
            await invite.save();
            emitModeratorsUpdated(room._id);
            trackEvent("room_moderator_accepted", undefined, { roomId: String(room._id) });
        }

        res.locals.roomId = String(room._id);

        return res.status(200).json({
            success: true,
            message: `You're now moderating ${room.roomName}.`,
            roomCode: room.roomCode,
            roomId: String(room._id),
        });
    } catch (err) {
        req.log.error({ err }, "There was an error accepting a moderator invite");
        return res.status(500).json({
            success: false,
            error: "Internal Server Error",
            message: "We couldn't accept this invite. Please try again.",
        });
    }
};

/**
 * @desc    Decline a pending moderator invite for a room
 * @route   POST /api/rooms/:roomId/moderators/decline
 * @access  PRIVATE
 */
export const declineRoomModeratorInvite = async (
    req: ExpressRequest<{ roomId: string }>,
    res: Response,
) => {
    const { roomId } = req.params;
    const userId = req.user!._id;

    try {
        if (!Types.ObjectId.isValid(roomId)) {
            return res.status(400).json({
                success: false,
                error: "Invalid Credentials: invalid room id",
                message: "Invalid room ID.",
            });
        }

        const deleted = await RoomModerator.findOneAndDelete({
            roomId,
            userId,
            status: "pending",
        });

        if (!deleted) {
            return res.status(404).json({
                success: false,
                error: "Resource not found",
                message: "No pending invite found for this room.",
            });
        }

        res.locals.roomId = String(roomId);
        emitModeratorsUpdated(roomId);

        return res.status(200).json({
            success: true,
            message: "Invite declined.",
        });
    } catch (err) {
        req.log.error({ err }, "There was an error declining a moderator invite");
        return res.status(500).json({
            success: false,
            error: "Internal Server Error",
            message: "We couldn't decline this invite. Please try again.",
        });
    }
};

/**
 * @desc    Remove a moderator (owner) or leave moderation (self)
 * @route   DELETE /api/rooms/:roomId/moderators/:moderatorUserId
 * @access  PRIVATE
 */
export const removeRoomModerator = async (
    req: ExpressRequest<{ roomId: string; moderatorUserId: string }>,
    res: Response,
) => {
    const { roomId, moderatorUserId } = req.params;
    const actorId = String(req.user!._id);

    try {
        if (!Types.ObjectId.isValid(roomId) || !Types.ObjectId.isValid(moderatorUserId)) {
            return res.status(400).json({
                success: false,
                error: "Invalid Credentials: invalid id",
                message: "Invalid room or user ID.",
            });
        }

        const room = await Room.findById(roomId).select("roomCreator").lean();
        if (!room) {
            return res.status(404).json({
                success: false,
                error: "Resource not found",
                message: "Room not found.",
            });
        }

        const isOwner = String(room.roomCreator) === actorId;
        const isSelf = moderatorUserId === actorId;
        if (!isOwner && !isSelf) {
            return res.status(403).json({
                success: false,
                error: "Forbidden: not authorized",
                message: "You are not authorized to remove this moderator.",
            });
        }

        const deleted = await RoomModerator.findOneAndDelete({
            roomId: room._id,
            userId: moderatorUserId,
        });

        if (!deleted) {
            return res.status(404).json({
                success: false,
                error: "Resource not found",
                message: "Moderator not found for this room.",
            });
        }

        res.locals.roomId = String(room._id);
        emitModeratorsUpdated(room._id);
        emitModeratorRevoked(room._id, moderatorUserId);
        trackEvent("room_moderator_removed", { selfLeft: isSelf && !isOwner }, { roomId: String(room._id) });

        return res.status(200).json({
            success: true,
            message: isSelf && !isOwner ? "You left the room's moderator team." : "Moderator removed.",
        });
    } catch (err) {
        req.log.error({ err }, "There was an error removing a room moderator");
        return res.status(500).json({
            success: false,
            error: "Internal Server Error",
            message: "We couldn't update moderator access. Please try again.",
        });
    }
};

/**
 * @desc    Fetch moderator chat messages for a room
 * @route   GET /api/rooms/:roomId/messages
 * @access  PRIVATE (room owner or accepted moderator)
 */
export const fetchModeratorMessages = async (
    req: ExpressRequest<{ roomId: string }>,
    res: Response,
) => {
    const { roomId } = req.params;
    const userId = req.user!._id;

    try {
        const { room, role } = await canModerateRoom(roomId, userId);
        if (!room) {
            return res.status(404).json({
                success: false,
                error: "Resource not found",
                message: "Room not found.",
            });
        }
        if (!role) {
            return res.status(403).json({
                success: false,
                error: "Forbidden: not authorized",
                message: "You are not authorized to view moderator chat for this room.",
            });
        }

        // Fetch most recent N messages, then return them chronologically.
        const newestFirst = await ModeratorMessage.find({ roomId: room._id })
            .sort({ createdAt: -1 })
            .limit(MAX_CHAT_HISTORY)
            .lean();

        const messages = newestFirst.reverse().map((m) => ({
            _id: String(m._id),
            roomId: String(m.roomId),
            senderId: String(m.senderId),
            senderUsername: m.senderUsername,
            senderRole: m.senderRole,
            body: m.body,
            createdAt: m.createdAt,
        }));

        return res.status(200).json({
            success: true,
            messages,
        });
    } catch (err) {
        req.log.error({ err }, "There was an error fetching moderator chat messages");
        return res.status(500).json({
            success: false,
            error: "Internal Server Error",
            message: "We couldn't load moderator chat right now.",
        });
    }
};

/**
 * @desc    Send a moderator chat message in an active room
 * @route   POST /api/rooms/:roomId/messages
 * @access  PRIVATE (room owner or accepted moderator)
 */
export const sendModeratorMessage = async (
    req: ExpressRequest<{ roomId: string }>,
    res: Response,
) => {
    const { roomId } = req.params;
    const user = req.user!;
    const rawBody = req.body?.body;

    try {
        if (typeof rawBody !== "string") {
            return res.status(400).json({
                success: false,
                error: "Invalid Credentials: message body required",
                message: "Message cannot be empty.",
            });
        }

        const body = rawBody.trim();
        if (!body) {
            return res.status(400).json({
                success: false,
                error: "Invalid Credentials: message body required",
                message: "Message cannot be empty.",
            });
        }

        if (body.length > MAX_CHAT_MESSAGE_LENGTH) {
            return res.status(400).json({
                success: false,
                error: "Invalid Credentials: message too long",
                message: `Messages cannot exceed ${MAX_CHAT_MESSAGE_LENGTH} characters.`,
            });
        }

        const { room, role } = await canModerateRoom(roomId, user._id);
        if (!room) {
            return res.status(404).json({
                success: false,
                error: "Resource not found",
                message: "Room not found.",
            });
        }
        if (!role) {
            return res.status(403).json({
                success: false,
                error: "Forbidden: not authorized",
                message: "You are not authorized to message in this room's moderator chat.",
            });
        }
        if (!room.active) {
            return res.status(409).json({
                success: false,
                error: "Conflict: room ended",
                message: "This room has ended. Moderator chat is now read-only.",
            });
        }

        const created = await ModeratorMessage.create({
            roomId: room._id,
            senderId: user._id,
            senderUsername: user.username || (role === "owner" ? "Host" : "Moderator"),
            senderRole: role,
            body,
        });

        const chatMessage = {
            _id: String(created._id),
            roomId: String(created.roomId),
            senderId: String(created.senderId),
            senderUsername: created.senderUsername,
            senderRole: created.senderRole,
            body: created.body,
            createdAt: created.createdAt,
        };

        res.locals.roomId = String(room._id);
        emitModeratorChatMessage(room._id, chatMessage);

        return res.status(201).json({
            success: true,
            chatMessage,
        });
    } catch (err) {
        req.log.error({ err }, "There was an error sending a moderator chat message");
        return res.status(500).json({
            success: false,
            error: "Internal Server Error",
            message: "We couldn't send your message. Please try again.",
        });
    }
};

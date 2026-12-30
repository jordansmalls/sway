import Vote from "../models/vote.model";
import Room from "../models/room.model";
import User from "../models/user.model";
import RoomRecap from "../models/room-recap.model";
import RoomVisit from "../models/room-visit.model";
import RoomModerator from "../models/room-moderator.model";
import ModeratorMessage from "../models/moderator-message.model";
import { getUniqueRoomCode } from "../utils/generate.room.code";
import mongoose, { isObjectIdOrHexString } from "mongoose";
import { emitRequestDeleted, emitRoomEnded, emitRoomUpdated, parsePaginationQuery } from "./request.controller";
import Request from "../models/request.model";
import { createSpotifyLink, createSpotifyUriLink } from "../utils/formatters/format.spotify";
import { generateRoomQr, generateRoomQrBuffer } from "../utils/room.qr";
import { DEFAULT_MAX_PENDING_PER_GUEST, MAX_ROOM_PENDING, withQueueAdmission } from "../services/guest-votes";
import { assertRoomModerationAccess } from "../services/request-transitions";
import {
    ensureRoomRecap,
    formatRoomRecapResponse,
    requestRoomRecapAiInsight,
    triggerRoomRecapGeneration,
} from "../services/room-recap.service";
import { isRecapAiConfigured } from "../services/recap-ai.service";
import {
    checkAiFeatureAllowance,
    checkRoomCreationAllowance,
    recordUsageEvent,
} from "../services/usage.service";
import { clearRoomPresence, getLiveGuestCount } from "../services/room-presence";
import { clearBoothPresence } from "../services/booth-presence";
import { getRoomViewerRole } from "../services/room-access";
import {
    mergeDoNotPlayLists,
    sanitizeDoNotPlayInput,
    serializeDoNotPlay,
    type SerializedDoNotPlayList,
} from "../services/room-guardrails";
import { hasModeratorsFlag } from "../middlewares/feature-flag.middleware";
import { trackEvent } from "../config/logger";
import type { NextFunction, Request as ExpressRequest, Response } from "express";

/**
 * @desc    Fetch the authenticated user's five most recently created rooms
 * @route   GET /api/rooms/recent
 * @access  PRIVATE
 */
export const fetchUserLatestRooms = async (req: ExpressRequest, res: Response) => {
    try {
        const latestRooms = await Room.find({ roomCreator: req.user!._id })
            .select("roomName roomCode active createdAt updatedAt")
            .sort({ active: -1, createdAt: -1 })
            .limit(5)
            .lean();

        return res.status(200).json({
            success: true,
            latestRooms,
        });
    } catch (err) {
        req.log.error({ err }, "There was an error fetching the user's latest rooms");
        return res.status(500).json({
            success: false,
            error: "Internal Server Error",
            message: "We're having trouble loading your recent rooms, please try again soon.",
        });
    }
};

/**
 * @desc    Fetch the authenticated user's active room and live summary
 * @route   GET /api/rooms/active/summary
 * @access  PRIVATE
 */
export const fetchActiveRoomSummary = async (req: ExpressRequest, res: Response) => {
    try {
        const activeRoom = await Room.findOne({
            roomCreator: req.user!._id,
            active: true,
        })
            .select(
                "roomName roomDescription roomCode roomCreator active allowExplicit acceptingRequests maxPendingPerGuest preEventMode crateOnlyMode doNotPlay uniqueGuests peakConcurrentGuests scheduledAt createdAt updatedAt",
            )
            .lean();

        if (!activeRoom) {
            return res.status(200).json({
                success: true,
                activeRoom: null,
            });
        }

        const [metricsResult, recentRequests] = await Promise.all([
            Request.aggregate([
                { $match: { roomId: activeRoom._id } },
                {
                    $group: {
                        _id: null,
                        requestsReceived: { $sum: 1 },
                        requestsPlayed: {
                            $sum: { $cond: [{ $eq: ["$status", "played"] }, 1, 0] },
                        },
                        requestsWaiting: {
                            $sum: {
                                $cond: [{ $in: ["$status", ["pending", "playing"]] }, 1, 0],
                            },
                        },
                        totalVotes: { $sum: "$votes" },
                    },
                },
            ]),
            Request.find({ roomId: activeRoom._id })
                .select("track status votes createdAt")
                .sort({ createdAt: -1 })
                .limit(4)
                .lean(),
        ]);
        const metrics = metricsResult[0];

        const liveGuests = getLiveGuestCount(String(activeRoom._id));

        return res.status(200).json({
            success: true,
            activeRoom: {
                ...activeRoom,
                allowExplicit: activeRoom.allowExplicit ?? true,
                acceptingRequests: activeRoom.acceptingRequests ?? true,
                maxPendingPerGuest: activeRoom.maxPendingPerGuest ?? DEFAULT_MAX_PENDING_PER_GUEST,
                preEventMode: Boolean(activeRoom.preEventMode),
                scheduledAt: activeRoom.scheduledAt ?? null,
                crateOnlyMode: Boolean(activeRoom.crateOnlyMode),
                doNotPlay: serializeDoNotPlay(activeRoom.doNotPlay),
                liveGuests,
                uniqueGuests: Math.max(activeRoom.uniqueGuests ?? 0, liveGuests),
                peakConcurrentGuests: Math.max(activeRoom.peakConcurrentGuests ?? 0, liveGuests),
                requestsReceived: metrics?.requestsReceived ?? 0,
                requestsPlayed: metrics?.requestsPlayed ?? 0,
                requestsWaiting: metrics?.requestsWaiting ?? 0,
                totalVotes: metrics?.totalVotes ?? 0,
                recentRequests,
            },
        });
    } catch (err) {
        req.log.error({ err }, "There was an error fetching the active room summary");
        return res.status(500).json({
            success: false,
            error: "Internal Server Error",
            message: "We're having trouble loading your active room, please try again soon.",
        });
    }
};

const isActiveRoomConflict = (err: any) =>
    err?.code === 11000 && (err.keyPattern?.roomCreator || String(err.message).includes("one_active_room_per_creator"));

const isRoomCodeConflict = (err: any) =>
    err?.code === 11000 &&
    !isActiveRoomConflict(err) &&
    Boolean(err.keyPattern?.roomCode || err.keyValue?.roomCode || String(err.message).includes("roomCode"));

const invalidAllowExplicit = (res: Response) =>
    res.status(400).json({
        success: false,
        error: "Invalid Credentials: allowExplicit must be a boolean",
        message: "The explicit songs setting must be on or off.",
    });

function parseScheduledAtInput(
    raw: unknown,
): { provided: false } | { provided: true; value: Date | null } | { error: string } {
    if (raw === undefined) {
        return { provided: false };
    }
    if (raw === null || raw === "") {
        return { provided: true, value: null };
    }
    if (typeof raw !== "string") {
        return { error: "Scheduled date must be a valid ISO date string or null." };
    }
    const parsed = new Date(raw.trim());
    if (Number.isNaN(parsed.getTime())) {
        return { error: "Scheduled date must be a valid ISO date string or null." };
    }
    return { provided: true, value: parsed };
}

function serializeRoomPayload(room: { toObject(): Record<string, unknown> }) {
    const raw = room.toObject();
    return {
        ...raw,
        allowExplicit: typeof raw.allowExplicit === "boolean" ? raw.allowExplicit : true,
        acceptingRequests: typeof raw.acceptingRequests === "boolean" ? raw.acceptingRequests : true,
        maxPendingPerGuest:
            typeof raw.maxPendingPerGuest === "number" ? raw.maxPendingPerGuest : DEFAULT_MAX_PENDING_PER_GUEST,
        preEventMode: Boolean(raw.preEventMode),
        scheduledAt: raw.scheduledAt ?? null,
        crateOnlyMode: Boolean(raw.crateOnlyMode),
        doNotPlay: serializeDoNotPlay(raw.doNotPlay),
    };
}

/**
 * @desc    Create a Room
 * @route   POST /api/rooms
 * @access  PRIVATE
 */

export const createRoom = async (req: ExpressRequest, res: Response) => {
    const {
        roomName,
        roomDescription,
        allowExplicit,
        preEventMode,
        scheduledAt,
        crateOnlyMode,
        acceptingRequests,
        maxPendingPerGuest,
        doNotPlay,
        useDefaultDoNotPlay,
    } = req.body ?? {};

    try {
        if (hasModeratorsFlag(req.user) && req.user!.accountRole === "moderator") {
            return res.status(403).json({
                success: false,
                error: "Forbidden: moderator account",
                message:
                    "Moderator accounts cannot create rooms. Switch to a DJ account in Settings to host rooms.",
            });
        }

        if (
            typeof roomName !== "string" ||
            typeof roomDescription !== "string" ||
            !roomName.trim() ||
            !roomDescription.trim()
        ) {
            return res.status(400).json({
                success: false,
                error: "Invalid Credentials: room name/description missing",
                message: "Both a room name and description are required.",
            });
        }

        if (allowExplicit !== undefined && typeof allowExplicit !== "boolean") {
            return invalidAllowExplicit(res);
        }

        if (preEventMode !== undefined && typeof preEventMode !== "boolean") {
            return res.status(400).json({
                success: false,
                error: "Invalid Credentials: preEventMode must be a boolean",
                message: "Pre-event mode must be on or off.",
            });
        }

        if (crateOnlyMode !== undefined && typeof crateOnlyMode !== "boolean") {
            return res.status(400).json({
                success: false,
                error: "Invalid Credentials: crateOnlyMode must be a boolean",
                message: "Crate-only mode must be on or off.",
            });
        }

        if (acceptingRequests !== undefined && typeof acceptingRequests !== "boolean") {
            return res.status(400).json({
                success: false,
                error: "Invalid Credentials: acceptingRequests must be a boolean",
                message: "The accepting requests setting must be on or off.",
            });
        }

        if (
            maxPendingPerGuest !== undefined &&
            (typeof maxPendingPerGuest !== "number" ||
                !Number.isInteger(maxPendingPerGuest) ||
                maxPendingPerGuest < 1 ||
                maxPendingPerGuest > 50)
        ) {
            return res.status(400).json({
                success: false,
                error: "Invalid Credentials: maxPendingPerGuest must be an integer between 1 and 50",
                message: "Max pending requests per guest must be a whole number between 1 and 50.",
            });
        }

        if (useDefaultDoNotPlay !== undefined && typeof useDefaultDoNotPlay !== "boolean") {
            return res.status(400).json({
                success: false,
                error: "Invalid Credentials: useDefaultDoNotPlay must be a boolean",
                message: "useDefaultDoNotPlay must be true or false.",
            });
        }

        const parsedScheduledAt = parseScheduledAtInput(scheduledAt);
        if ("error" in parsedScheduledAt) {
            return res.status(400).json({
                success: false,
                error: "Invalid Credentials: invalid scheduledAt",
                message: parsedScheduledAt.error,
            });
        }

        let explicitDoNotPlay: SerializedDoNotPlayList | undefined;
        if (doNotPlay !== undefined) {
            const parsedDoNotPlay = sanitizeDoNotPlayInput(doNotPlay);
            if ("error" in parsedDoNotPlay) {
                return res.status(400).json({
                    success: false,
                    error: "Invalid Credentials: invalid doNotPlay",
                    message: parsedDoNotPlay.error,
                });
            }
            explicitDoNotPlay = parsedDoNotPlay.value;
        }

        let resolvedDoNotPlay: SerializedDoNotPlayList = { tracks: [], artists: [] };
        if (useDefaultDoNotPlay === true) {
            const userDefault = serializeDoNotPlay(req.user!.defaultDoNotPlay);
            resolvedDoNotPlay = explicitDoNotPlay
                ? mergeDoNotPlayLists(userDefault, explicitDoNotPlay)
                : userDefault;
        } else if (explicitDoNotPlay) {
            resolvedDoNotPlay = explicitDoNotPlay;
        }

        const roomAllowance = await checkRoomCreationAllowance(req.user!._id);
        if (!roomAllowance.allowed) {
            // Preserve 409 semantics if the DJ also already has an active room open.
            const alreadyActive = await Room.exists({ roomCreator: req.user!._id, active: true });
            if (alreadyActive) {
                return res.status(409).json({
                    success: false,
                    error: "Conflict: user has active room",
                    message: "You already have an active room.",
                });
            }
            return res.status(403).json({
                success: false,
                code: "ROOM_LIMIT_REACHED",
                error: "Plan limit reached: room quota exceeded",
                message:
                    roomAllowance.message ??
                    "You've reached your room limit for this billing cycle.",
                usage: {
                    used: roomAllowance.used,
                    limit: roomAllowance.limit,
                    remaining: roomAllowance.remaining,
                    plan: roomAllowance.plan,
                    resetAt: roomAllowance.resetAt,
                },
            });
        }

        // Retry a few times if a concurrently created room claimed the generated room code.
        let newRoom;
        for (let attempt = 0; attempt < 5; attempt += 1) {
            const roomCode = await getUniqueRoomCode();
            try {
                // The one_active_room_per_creator index rejects a second active room, even under concurrent creates.
                newRoom = await Room.create({
                    roomName,
                    roomDescription,
                    roomCode,
                    roomCreator: req.user!._id,
                    active: true,
                    allowExplicit,
                    ...(preEventMode !== undefined ? { preEventMode } : {}),
                    ...(parsedScheduledAt.provided ? { scheduledAt: parsedScheduledAt.value } : {}),
                    ...(crateOnlyMode !== undefined ? { crateOnlyMode } : {}),
                    ...(acceptingRequests !== undefined ? { acceptingRequests } : {}),
                    ...(maxPendingPerGuest !== undefined ? { maxPendingPerGuest } : {}),
                    doNotPlay: resolvedDoNotPlay,
                });
                break;
            } catch (err) {
                if (isRoomCodeConflict(err) && attempt < 4) continue;
                throw err;
            }
        }

        if (!newRoom) {
            throw new Error("Unable to generate a unique room code.");
        }

        // The new room has no ID in the URL or body; expose it to the request log.
        res.locals.roomId = String(newRoom._id);

        //  generate room QR code
        await Room.generateRoomQr(newRoom._id);
        await recordUsageEvent({
            userId: req.user!._id,
            type: "room_created",
            category: "rooms",
            credits: 0,
            resourceId: String(newRoom._id),
            resourceLabel: newRoom.roomName,
            status: "completed",
            planAtEvent: roomAllowance.plan,
        }).catch((usageErr) => {
            req.log.warn({ err: usageErr, roomId: String(newRoom._id) }, "Failed to record room_created usage event");
        });
        trackEvent(
            "room_created",
            {
                allowExplicit: newRoom.allowExplicit,
                preEventMode: Boolean(newRoom.preEventMode),
                crateOnlyMode: Boolean(newRoom.crateOnlyMode),
            },
            { roomId: String(newRoom._id) },
        );

        return res.status(201).json({
            success: true,
            message: `Success! ${newRoom.roomName} has been created and is now active.`,
            newRoom: serializeRoomPayload(newRoom),
        });
    } catch (err) {
        if (isActiveRoomConflict(err)) {
            return res.status(409).json({
                success: false,
                error: "Conflict: user has active room",
                message: "You already have an active room.",
            });
        }

        req.log.error({ err }, "There was an error attempting to create a room");
        return res.status(500).json({
            success: false,
            error: "Internal Server Error",
            message: "We're having trouble creating the room, please try again soon.",
        });
    }
};

/**
 * @desc    Update Room Details
 * @route   PUT /api/rooms/:roomId
 * @access  PRIVATE
 * @feats   Update room name, room description, explicit songs setting, and guardrails
 */

export const updateRoom = async (req: ExpressRequest<{ roomId: string }>, res: Response) => {
    const {
        roomName,
        roomDescription,
        allowExplicit,
        acceptingRequests,
        maxPendingPerGuest,
        preEventMode,
        scheduledAt,
        crateOnlyMode,
        doNotPlay,
    } = req.body ?? {};
    const userId = req.user!._id;
    const { roomId } = req.params;

    try {
        // Validate roomId
        if (!mongoose.Types.ObjectId.isValid(roomId)) {
            return res.status(400).json({
                success: false,
                error: "Invalid Credentials: invalid room id",
                message: "Oops! Invalid room ID.",
            });
        }

        if (roomName !== undefined && typeof roomName !== "string") {
            return res.status(400).json({
                success: false,
                error: "Invalid Credentials: invalid room name",
                message: "Room name must be a string.",
            });
        }

        if (roomDescription !== undefined && typeof roomDescription !== "string") {
            return res.status(400).json({
                success: false,
                error: "Invalid Credentials: invalid room description",
                message: "Room description must be a string.",
            });
        }

        if (allowExplicit !== undefined && typeof allowExplicit !== "boolean") {
            return invalidAllowExplicit(res);
        }

        if (acceptingRequests !== undefined && typeof acceptingRequests !== "boolean") {
            return res.status(400).json({
                success: false,
                error: "Invalid Credentials: acceptingRequests must be a boolean",
                message: "The accepting requests setting must be on or off.",
            });
        }

        if (
            maxPendingPerGuest !== undefined
            && (typeof maxPendingPerGuest !== "number"
                || !Number.isInteger(maxPendingPerGuest)
                || maxPendingPerGuest < 1
                || maxPendingPerGuest > 50)
        ) {
            return res.status(400).json({
                success: false,
                error: "Invalid Credentials: maxPendingPerGuest must be an integer between 1 and 50",
                message: "Max pending requests per guest must be a whole number between 1 and 50.",
            });
        }

        if (preEventMode !== undefined && typeof preEventMode !== "boolean") {
            return res.status(400).json({
                success: false,
                error: "Invalid Credentials: preEventMode must be a boolean",
                message: "Pre-event mode must be on or off.",
            });
        }

        if (crateOnlyMode !== undefined && typeof crateOnlyMode !== "boolean") {
            return res.status(400).json({
                success: false,
                error: "Invalid Credentials: crateOnlyMode must be a boolean",
                message: "Crate-only mode must be on or off.",
            });
        }

        const parsedScheduledAt = parseScheduledAtInput(scheduledAt);
        if ("error" in parsedScheduledAt) {
            return res.status(400).json({
                success: false,
                error: "Invalid Credentials: invalid scheduledAt",
                message: parsedScheduledAt.error,
            });
        }

        let sanitizedDoNotPlay: SerializedDoNotPlayList | undefined;
        if (doNotPlay !== undefined) {
            const parsedDoNotPlay = sanitizeDoNotPlayInput(doNotPlay);
            if ("error" in parsedDoNotPlay) {
                return res.status(400).json({
                    success: false,
                    error: "Invalid Credentials: invalid doNotPlay",
                    message: parsedDoNotPlay.error,
                });
            }
            sanitizedDoNotPlay = parsedDoNotPlay.value;
        }

        // Find room and validate authorization
        const room = await Room.findById(roomId).select("-roomQr");

        if (!room) {
            return res.status(404).json({
                success: false,
                error: "Resource not found",
                message: "Room not found.",
            });
        }

        if (room.roomCreator.toString() !== userId.toString()) {
            return res.status(403).json({
                success: false,
                error: "Forbidden: not authorized",
                message: "Unauthorized to update this room.",
            });
        }

        // update only the fields that were sent
        const update: {
            roomName?: string;
            roomDescription?: string;
            allowExplicit?: boolean;
            acceptingRequests?: boolean;
            maxPendingPerGuest?: number;
            preEventMode?: boolean;
            scheduledAt?: Date | null;
            crateOnlyMode?: boolean;
            doNotPlay?: SerializedDoNotPlayList;
        } = {};
        if (roomName !== undefined) update.roomName = roomName;
        if (roomDescription !== undefined) update.roomDescription = roomDescription;
        if (allowExplicit !== undefined) update.allowExplicit = allowExplicit;
        if (acceptingRequests !== undefined) update.acceptingRequests = acceptingRequests;
        if (maxPendingPerGuest !== undefined) update.maxPendingPerGuest = maxPendingPerGuest;
        if (preEventMode !== undefined) update.preEventMode = preEventMode;
        if (parsedScheduledAt.provided) update.scheduledAt = parsedScheduledAt.value;
        if (crateOnlyMode !== undefined) update.crateOnlyMode = crateOnlyMode;
        if (sanitizedDoNotPlay !== undefined) update.doNotPlay = sanitizedDoNotPlay;

        const canonicalRoomId = String(room._id);
        const write = () => Room.findByIdAndUpdate(room._id, update, { returnDocument: "after", runValidators: true }).select("-roomQr");
        // Wait for in-flight admissions, so no request checked against the old settings is written after this saves.
        const needsQueueLock =
            allowExplicit !== undefined ||
            acceptingRequests !== undefined ||
            maxPendingPerGuest !== undefined ||
            preEventMode !== undefined ||
            parsedScheduledAt.provided ||
            crateOnlyMode !== undefined ||
            sanitizedDoNotPlay !== undefined;
        const updatedRoom = needsQueueLock ? await withQueueAdmission(canonicalRoomId, write) : await write();

        if (!updatedRoom) {
            return res.status(500).json({
                success: false,
                error: "Internal Server Error",
                message: "Failed to update room. Please try again.",
            });
        }

        const serializedUpdatedRoom = serializeRoomPayload(updatedRoom);
        const hasDoNotPlay =
            serializedUpdatedRoom.doNotPlay.tracks.length > 0 ||
            serializedUpdatedRoom.doNotPlay.artists.length > 0;

        try {
            // emit the live event update to all connected clients in the room
            emitRoomUpdated(canonicalRoomId, {
                roomName: updatedRoom.roomName,
                roomDescription: updatedRoom.roomDescription,
                allowExplicit: updatedRoom.allowExplicit,
                ...(acceptingRequests !== undefined || updatedRoom.acceptingRequests === false
                    ? { acceptingRequests: updatedRoom.acceptingRequests }
                    : {}),
                ...(maxPendingPerGuest !== undefined || updatedRoom.maxPendingPerGuest !== DEFAULT_MAX_PENDING_PER_GUEST
                    ? { maxPendingPerGuest: updatedRoom.maxPendingPerGuest }
                    : {}),
                ...(preEventMode !== undefined || serializedUpdatedRoom.preEventMode === true
                    ? { preEventMode: serializedUpdatedRoom.preEventMode }
                    : {}),
                ...(parsedScheduledAt.provided || serializedUpdatedRoom.scheduledAt !== null
                    ? { scheduledAt: serializedUpdatedRoom.scheduledAt as Date | null }
                    : {}),
                ...(crateOnlyMode !== undefined || serializedUpdatedRoom.crateOnlyMode === true
                    ? { crateOnlyMode: serializedUpdatedRoom.crateOnlyMode }
                    : {}),
                ...(sanitizedDoNotPlay !== undefined || hasDoNotPlay
                    ? { doNotPlay: serializedUpdatedRoom.doNotPlay }
                    : {}),
            });
        } catch (err) {
            req.log.error({ err }, "There was an error: Failed to emit room updated event");
        }

        return res.status(200).json({
            success: true,
            message: "Room updated successfully.",
            updatedRoom: serializedUpdatedRoom,
        });
    } catch (err) {
        req.log.error({ err }, "There was an error attempting to update the details of a room");
        return res.status(500).json({
            success: false,
            error: "Internal Server Error",
            message: "We're having trouble, please try again.",
        });
    }
};

/**
 * @desc    Transition a pre-event room to live mode
 * @route   POST /api/rooms/:roomId/go-live
 * @access  PRIVATE (owner only)
 */
export const goLive = async (req: ExpressRequest<{ roomId: string }>, res: Response) => {
    const { roomId } = req.params;
    const userId = req.user!._id;

    try {
        if (!mongoose.Types.ObjectId.isValid(roomId)) {
            return res.status(400).json({
                success: false,
                error: "Invalid Credentials: invalid room id",
                message: "Oops! Invalid room ID.",
            });
        }

        const existingRoom = await Room.findById(roomId).select("roomCreator active").lean();
        if (!existingRoom) {
            return res.status(404).json({
                success: false,
                error: "Resource not found",
                message: "Room not found.",
            });
        }

        if (existingRoom.roomCreator.toString() !== userId.toString()) {
            return res.status(403).json({
                success: false,
                error: "Forbidden: not authorized",
                message: "Only the room owner can take this room live.",
            });
        }

        if (!existingRoom.active) {
            return res.status(409).json({
                success: false,
                code: "ROOM_ENDED",
                error: "Conflict - room has ended",
                message: "This room has ended.",
            });
        }

        const canonicalRoomId = String(existingRoom._id);
        res.locals.roomId = canonicalRoomId;

        const outcome = await withQueueAdmission(canonicalRoomId, async () => {
            const latestRoom = await Room.findById(existingRoom._id).select("active").lean();
            if (!latestRoom) return { status: 404 as const };
            if (!latestRoom.active) return { status: 409 as const };

            const updatedRoom = await Room.findByIdAndUpdate(
                existingRoom._id,
                { preEventMode: false },
                { returnDocument: "after", runValidators: true },
            ).select("-roomQr");

            if (!updatedRoom) return { status: 404 as const };
            return { status: 200 as const, updatedRoom };
        });

        if (outcome.status === 404) {
            return res.status(404).json({
                success: false,
                error: "Resource not found",
                message: "Room not found.",
            });
        }
        if (outcome.status === 409) {
            return res.status(409).json({
                success: false,
                code: "ROOM_ENDED",
                error: "Conflict - room has ended",
                message: "This room has ended.",
            });
        }

        const serializedRoom = serializeRoomPayload(outcome.updatedRoom);

        try {
            emitRoomUpdated(canonicalRoomId, {
                roomName: outcome.updatedRoom.roomName,
                roomDescription: outcome.updatedRoom.roomDescription,
                allowExplicit: outcome.updatedRoom.allowExplicit,
                acceptingRequests: serializedRoom.acceptingRequests,
                maxPendingPerGuest: serializedRoom.maxPendingPerGuest,
                preEventMode: false,
                scheduledAt: serializedRoom.scheduledAt as Date | null,
                crateOnlyMode: serializedRoom.crateOnlyMode,
                doNotPlay: serializedRoom.doNotPlay,
            });
        } catch (err) {
            req.log.error({ err }, "There was an error: Failed to emit room updated event on go-live");
        }

        trackEvent("room_went_live", undefined, { roomId: canonicalRoomId });

        return res.status(200).json({
            success: true,
            message: "Room is now live!",
            room: serializedRoom,
        });
    } catch (err) {
        req.log.error({ err }, "There was an error transitioning room to live mode");
        return res.status(500).json({
            success: false,
            error: "Internal Server Error",
            message: "We're having trouble taking your room live, please try again.",
        });
    }
};

/**
 * @desc    Join a Room
 * @route   POST /api/rooms/join
 * @access  PUBLIC
 */

export const joinRoom = async (req: ExpressRequest, res: Response) => {
    const { roomCode } = req.body ?? {};

    try {
        // check if room code is provided
        if (typeof roomCode !== "string" || !roomCode.trim()) {
            return res.status(400).json({
                success: false,
                error: "Invalid Credentials: roomCode missing",
                message: "Room code is required.",
            });
        }

        // trim and transform to uppercase for consistency with DB
        const formattedRoomCode = roomCode.trim().toUpperCase();

        // find room with associated with requested roomCode
        const room = await Room.findOne({ roomCode: formattedRoomCode }).select("-roomQr");

        if (!room) {
            return res.status(404).json({
                success: false,
                error: "Resource not found",
                message: "Room not found.",
            });
        }

        // check if room is active
        if (!room.active) {
            return res.status(400).json({
                success: false,
                error: "Invalid Credentials: inactive room",
                message: "This room is no longer active.",
            });
        }

        // return only room details that are needed for joining

        const roomDetails = {
            _id: room._id,
            roomName: room.roomName,
            roomDescription: room.roomDescription,
            roomCode: room.roomCode,
            allowExplicit: room.allowExplicit,
            acceptingRequests: room.acceptingRequests ?? true,
            maxPendingPerGuest: room.maxPendingPerGuest ?? DEFAULT_MAX_PENDING_PER_GUEST,
            preEventMode: Boolean(room.preEventMode),
            scheduledAt: room.scheduledAt ?? null,
            crateOnlyMode: Boolean(room.crateOnlyMode),
            doNotPlay: serializeDoNotPlay(room.doNotPlay),
            liveGuests: getLiveGuestCount(String(room._id)),
            createdAt: room.createdAt,
        };

        return res.status(200).json({
            success: true,
            roomDetails,
        });
    } catch (err) {
        req.log.error({ err }, "There was an error attempting to connect a user to a room");
        return res.status(500).json({
            success: false,
            error: "Internal Server Error",
            message: "Oops! We're having trouble connecting you to the room, please try again.",
        });
    }
};

/**
 * @desc    End a Room/Make a Room Inactive
 * @route   PUT /api/rooms/end
 * @access  PRIVATE
 */

export const endRoom = async (req: ExpressRequest, res: Response, next: NextFunction) => {

    const { roomId } = req.body ?? {};
    const userId = req.user!._id;

    try {
        if (!isObjectIdOrHexString(roomId)) {
            throw Object.assign(new Error("Room ID is invalid."), { status: 400, expose: true });
        }

        const canonicalRoomId = String(roomId).toLowerCase();
        const ended = await withQueueAdmission(canonicalRoomId, async () => {
            const now = new Date();

            // One conditional write: only the owner can end it, and only once.
            const room = await Room.findOneAndUpdate(
                { _id: roomId, roomCreator: userId, active: true },
                { active: false, endedAt: now },
                { returnDocument: "after" },
            ).select("-roomQr");

            if (!room) {
                // Explain the rejection without changing anything.
                const existingRoom = await Room.findById(roomId).select("roomCreator active").lean();
                if (!existingRoom) {
                    throw Object.assign(new Error("Room not found."), { status: 404, expose: true });
                }
                if (existingRoom.roomCreator.toString() !== userId.toString()) {
                    throw Object.assign(new Error("You are not authorized to end this room."), { status: 403, expose: true });
                }
                throw Object.assign(new Error("Room has already ended."), { status: 409, expose: true });
            }

            // Finalize any track currently marked as playing when the room closes.
            await Request.updateMany(
                { roomId: room._id, status: "playing", playedAt: null },
                { $set: { status: "played", completedAt: now, playedAt: now }, $unset: { demotedRequestId: "" } },
            );
            await Request.updateMany(
                { roomId: room._id, status: "playing" },
                { $set: { status: "played", completedAt: now }, $unset: { demotedRequestId: "" } },
            );

            return room;
        });

        clearRoomPresence(String(ended._id));
        clearBoothPresence(String(ended._id));
        emitRoomEnded(String(ended._id));
        trackEvent("room_ended", undefined, { roomId: String(ended._id) });

        void triggerRoomRecapGeneration(ended._id).catch((err) => {
            req.log.warn({ err, roomId: String(ended._id) }, "Background room recap generation failed");
        });

        return res.status(200).json({
            success: true,
            message: "The room is now over.",
        });
    } catch (err) {
        return next(err);
    }
};

/**
 * @desc    Delete a room
 * @route   DELETE /api/rooms/:roomId
 * @access  PRIVATE
 * @feats   Deletes a room and its requests.
 */

export const deleteRoom = async (req: ExpressRequest<{ roomId: string }>, res: Response) => {
    try {
        // get room ID from URL params
        const { roomId } = req.params;

        // Use the authenticated identity, never a client-supplied owner ID.
        const userId = req.user!._id;

        if (typeof roomId !== "string" || !mongoose.Types.ObjectId.isValid(roomId)) {
            return res.status(400).json({
                success: false,
                error: "Invalid Credentials: invalid room id",
                message: "Oops! Invalid room ID.",
            });
        }

        if (!userId) {
            return res.status(400).json({
                success: false,
                error: "Invalid Credentials: user ID is required",
                message: "Oops! We're having trouble, try again.",
            });
        }

        const room = await Room.findById(roomId);

        if (!room) {
            return res.status(404).json({
                success: false,
                error: "Resource not found",
                message: "Room not found.",
            });
        }

        // check if user is authorized (is the roomCreator)
        const roomCreator = room.roomCreator;

        if (roomCreator.toString() !== userId.toString()) {
            return res.status(403).json({
                success: false,
                error: "Forbidden: not authorized",
                message: "Not Authorized! You are not the creator of this room.",
            });
        }

        // delete room
        const deletedRoom = await Room.findOneAndDelete({ _id: room._id, roomCreator: userId });
        if (!deletedRoom) {
            return res.status(404).json({ success: false, message: "Room not found." });
        }

        // delete the requests that were created in the room
        await Request.deleteMany({ roomId: room._id });
        await Vote.deleteMany({ roomId: room._id });
        await RoomRecap.deleteOne({ roomId: room._id });
        await RoomVisit.deleteMany({ roomId: room._id });
        await RoomModerator.deleteMany({ roomId: room._id });
        await ModeratorMessage.deleteMany({ roomId: room._id });
        clearRoomPresence(String(room._id));
        clearBoothPresence(String(room._id));
        trackEvent("room_deleted", undefined, { roomId: String(room._id) });

        // return success response
        return res.status(200).json({
            success: true,
            message: `The ${room.roomName} room has been successfully deleted.`,
            room,
        });
    } catch (err) {
        req.log.error({ err }, "There was an error attempting to delete a room");
        return res.status(500).json({
            success: false,
            error: "Internal Server Error",
            message: "We're currently having trouble deleting this room, please try again soon.",
        });
    }
};

/**
 * @desc    Fetch Room Details
 * @route   GET /api/rooms/:roomCode
 * @access  PUBLIC
 * @feats   Finds and returns a room's details based on roomCode
 */

export const fetchRoomDetails = async (req: ExpressRequest<{ roomCode: string }>, res: Response) => {
    const roomCode = req.params.roomCode?.trim().toUpperCase();

    try {
        const room = await Room.findOne({ roomCode }).select("-roomQr");

        if (!room) {
            return res.status(404).json({
                success: false,
                error: "Resource not found",
                message: "Room not found!",
            });
        } else {
            const modsEnabled = hasModeratorsFlag(req.user);
            const [dj, viewerRole] = await Promise.all([
                User.findById(room.roomCreator).select("username").lean(),
                req.user && modsEnabled
                    ? getRoomViewerRole(room._id, req.user._id, room.roomCreator)
                    : Promise.resolve(null),
            ]);
            const liveGuests = room.active ? getLiveGuestCount(String(room._id)) : 0;
            const includeQr = String(req.query.includeQr ?? "").toLowerCase() !== "false";
            const roomDetails = {
                _id: room._id,
                roomName: room.roomName,
                roomDescription: room.roomDescription,
                roomCode: room.roomCode,
                roomCreator: room.roomCreator,
                djUsername: dj?.username ?? null,
                ...(modsEnabled ? { viewerRole } : {}),
                // Stored images may still encode an old localhost URL.
                ...(includeQr ? { roomQr: await generateRoomQr(room.roomCode) } : {}),
                createdAt: room.createdAt,
                updatedAt: room.updatedAt,
                endedAt: room.endedAt ?? null,
                active: room.active,
                allowExplicit: room.allowExplicit,
                acceptingRequests: room.acceptingRequests ?? true,
                maxPendingPerGuest: room.maxPendingPerGuest ?? DEFAULT_MAX_PENDING_PER_GUEST,
                preEventMode: Boolean(room.preEventMode),
                scheduledAt: room.scheduledAt ?? null,
                crateOnlyMode: Boolean(room.crateOnlyMode),
                doNotPlay: serializeDoNotPlay(room.doNotPlay),
                liveGuests,
                uniqueGuests: Math.max(room.uniqueGuests ?? 0, liveGuests),
                peakConcurrentGuests: Math.max(room.peakConcurrentGuests ?? 0, liveGuests),
            };

            return res.status(200).json({
                success: true,
                message: `Success! Here's ${room.roomName}'s details.`,
                roomDetails,
            });
        }
    } catch (err) {
        req.log.error({ err }, "There was an error fetching a room's details");
        return res.status(500).json({
            success: false,
            error: "Internal Server Error",
            message: "We're having trouble, please try again.",
        });
    }
};

/**
 * @desc    Fetch Room Recap
 * @route   GET /api/rooms/:roomCode/recap
 * @access  PUBLIC
 */
export const fetchRoomRecap = async (req: ExpressRequest<{ roomCode: string }>, res: Response) => {
    const roomCode = req.params.roomCode?.trim().toUpperCase();

    if (!roomCode) {
        return res.status(400).json({
            success: false,
            error: "Invalid Credentials: room code missing",
            message: "Room code is required.",
        });
    }

    try {
        const room = await Room.findOne({ roomCode }).select("-roomQr").lean();

        if (!room) {
            return res.status(404).json({
                success: false,
                error: "Resource not found",
                message: "Room not found.",
            });
        }

        if (room.active) {
            return res.status(409).json({
                success: false,
                error: "Conflict: room still active",
                message: "This room is still live. The recap will be available once the room ends.",
            });
        }

        const [recap, dj] = await Promise.all([
            ensureRoomRecap(room._id),
            User.findById(room.roomCreator).select("username").lean(),
        ]);

        if (!recap) {
            return res.status(404).json({
                success: false,
                error: "Resource not found",
                message: "Room not found.",
            });
        }

        if (!room.active && (recap.aiStatus === "ready" || recap.aiStatus === "disabled")) {
            res.setHeader("Cache-Control", "public, max-age=300, stale-while-revalidate=600");
        }

        return res.status(200).json({
            success: true,
            recap: formatRoomRecapResponse(room, recap, dj?.username ?? null),
        });
    } catch (err) {
        req.log.error({ err }, "There was an error fetching a room's recap");
        return res.status(500).json({
            success: false,
            error: "Internal Server Error",
            message: "We're having trouble loading this room's recap, please try again soon.",
        });
    }
};

/**
 * @desc    Generate or retry AI insight for an ended room recap (enforces account AI quota)
 * @route   POST /api/rooms/:roomCode/recap/ai
 * @access  PRIVATE
 */
export const generateRoomRecapAi = async (req: ExpressRequest<{ roomCode: string }>, res: Response) => {
    const roomCode = req.params.roomCode?.trim().toUpperCase();

    if (!roomCode) {
        return res.status(400).json({
            success: false,
            error: "Invalid Credentials: room code missing",
            message: "Room code is required.",
        });
    }

    try {
        const room = await Room.findOne({ roomCode }).select("-roomQr").lean();

        if (!room) {
            return res.status(404).json({
                success: false,
                error: "Resource not found",
                message: "Room not found.",
            });
        }

        if (room.roomCreator.toString() !== req.user!._id.toString()) {
            return res.status(403).json({
                success: false,
                error: "Forbidden: not authorized",
                message: "Only the room host can generate AI insights for this recap.",
            });
        }

        if (room.active) {
            return res.status(409).json({
                success: false,
                error: "Conflict: room still active",
                message: "End this room first to generate its AI recap insight.",
            });
        }

        if (!isRecapAiConfigured()) {
            return res.status(503).json({
                success: false,
                error: "Service Unavailable: AI not configured",
                message: "AI recap insights are not currently configured on this server.",
            });
        }

        const existingRecap = await RoomRecap.findOne({ roomId: room._id }).lean();
        if (existingRecap?.aiStatus === "ready") {
            const dj = await User.findById(room.roomCreator).select("username").lean();
            return res.status(200).json({
                success: true,
                recap: formatRoomRecapResponse(room, existingRecap, dj?.username ?? null),
            });
        }

        const allowance = await checkAiFeatureAllowance(req.user!._id, "recap_ai_insight");
        if (!allowance.allowed) {
            return res.status(403).json({
                success: false,
                code: "AI_LIMIT_REACHED",
                error: "Plan limit reached: AI allowance exceeded",
                message:
                    allowance.reason ??
                    "You've reached your AI insight usage limit for the current window.",
                usage: allowance,
            });
        }

        const [recap, dj] = await Promise.all([
            requestRoomRecapAiInsight(room._id),
            User.findById(room.roomCreator).select("username").lean(),
        ]);

        if (!recap) {
            return res.status(404).json({
                success: false,
                error: "Resource not found",
                message: "Room not found.",
            });
        }

        return res.status(202).json({
            success: true,
            recap: formatRoomRecapResponse(room, recap, dj?.username ?? null),
        });
    } catch (err) {
        req.log.error({ err }, "There was an error triggering room recap AI generation");
        return res.status(500).json({
            success: false,
            error: "Internal Server Error",
            message: "We're having trouble generating your AI recap insight right now.",
        });
    }
};

/**
 * @desc    Fetch a Room's QR code as a PNG image
 * @route   GET /api/rooms/:roomCode/qr.png
 * @access  PUBLIC
 */
export const fetchRoomQrPng = async (req: ExpressRequest<{ roomCode: string }>, res: Response) => {
    const roomCode = req.params.roomCode?.trim().toUpperCase();

    try {
        if (!roomCode) {
            return res.status(400).json({
                success: false,
                error: "Invalid Credentials: missing room code",
                message: "Room Code is required.",
            });
        }

        const room = await Room.findOne({ roomCode }).select("roomCode");

        if (!room) {
            return res.status(404).json({
                success: false,
                error: "Resource not found",
                message: "Room not found!",
            });
        }

        const qrPng = await generateRoomQrBuffer(room.roomCode);

        res.setHeader("Content-Type", "image/png");
        res.setHeader("Cache-Control", "public, max-age=86400");
        return res.status(200).send(qrPng);
    } catch (err) {
        req.log.error({ err }, "There was an error fetching a room's QR code");
        return res.status(500).json({
            success: false,
            error: "Internal Server Error",
            message: "We're having trouble, please try again.",
        });
    }
};

const sanitizePublicRequest = (doc: Record<string, unknown>) => {
    const {
        guestId: _guestId,
        demotedRequestId: _demotedRequestId,
        boothNote: _boothNote,
        boothNoteBy: _boothNoteBy,
        boothFlagged: _boothFlagged,
        ...safe
    } = doc;
    return {
        playedAt: null,
        completedAt: null,
        dedication: null,
        rejectedReason: null,
        rejectedAt: null,
        ...safe,
    };
};

/**
 * @desc    Fetch single-payload Venue Display data for a room
 * @route   GET /api/rooms/:roomCode/display
 * @access  PUBLIC
 */
export const fetchRoomDisplay = async (req: ExpressRequest<{ roomCode: string }>, res: Response) => {
    const roomCode = req.params.roomCode?.trim().toUpperCase();

    if (!roomCode) {
        return res.status(400).json({
            success: false,
            error: "Invalid Credentials: room code missing",
            message: "Room code is required.",
        });
    }

    try {
        const room = await Room.findOne({ roomCode }).select("-roomQr").lean();

        if (!room) {
            return res.status(404).json({
                success: false,
                error: "Resource not found",
                message: "Room not found.",
            });
        }

        const [dj, nowPlaying, upNext, recentlyPlayed, statsResult, qrDataUrl] = await Promise.all([
            User.findById(room.roomCreator).select("username").lean(),
            Request.findOne({ roomId: room._id, status: "playing" }).lean(),
            Request.find({ roomId: room._id, status: "pending" })
                .sort({ votes: -1, createdAt: 1, _id: 1 })
                .limit(5)
                .lean(),
            Request.find({ roomId: room._id, status: "played" })
                .sort({ playedAt: -1, _id: -1 })
                .limit(5)
                .lean(),
            Request.aggregate([
                { $match: { roomId: room._id } },
                {
                    $group: {
                        _id: null,
                        totalRequests: { $sum: 1 },
                        pendingCount: { $sum: { $cond: [{ $eq: ["$status", "pending"] }, 1, 0] } },
                        playedCount: { $sum: { $cond: [{ $eq: ["$status", "played"] }, 1, 0] } },
                        totalVotes: { $sum: "$votes" },
                    },
                },
            ]),
            generateRoomQr(room.roomCode),
        ]);

        const liveGuests = room.active ? getLiveGuestCount(String(room._id)) : 0;
        const statsRow = statsResult[0];

        return res.status(200).json({
            success: true,
            room: {
                _id: room._id,
                roomName: room.roomName,
                roomDescription: room.roomDescription,
                roomCode: room.roomCode,
                active: room.active,
                allowExplicit: room.allowExplicit ?? true,
                acceptingRequests: room.acceptingRequests ?? true,
                maxPendingPerGuest: room.maxPendingPerGuest ?? DEFAULT_MAX_PENDING_PER_GUEST,
                preEventMode: Boolean(room.preEventMode),
                scheduledAt: room.scheduledAt ?? null,
                crateOnlyMode: Boolean(room.crateOnlyMode),
                doNotPlay: serializeDoNotPlay(room.doNotPlay),
                endedAt: room.endedAt ?? null,
                djUsername: dj?.username ?? null,
                liveGuests,
                uniqueGuests: Math.max(room.uniqueGuests ?? 0, liveGuests),
                peakConcurrentGuests: Math.max(room.peakConcurrentGuests ?? 0, liveGuests),
            },
            nowPlaying: nowPlaying ? sanitizePublicRequest(nowPlaying as unknown as Record<string, unknown>) : null,
            upNext: upNext.map((item) => sanitizePublicRequest(item as unknown as Record<string, unknown>)),
            recentlyPlayed: recentlyPlayed.map((item) => sanitizePublicRequest(item as unknown as Record<string, unknown>)),
            stats: {
                totalRequests: statsRow?.totalRequests ?? 0,
                pendingCount: statsRow?.pendingCount ?? 0,
                playedCount: statsRow?.playedCount ?? 0,
                totalVotes: statsRow?.totalVotes ?? 0,
            },
            qrDataUrl,
        });
    } catch (err) {
        req.log.error({ err }, "There was an error fetching room display data");
        return res.status(500).json({
            success: false,
            error: "Internal Server Error",
            message: "We're having trouble loading this room's display, please try again.",
        });
    }
};

/**
 * @desc    Purge all pending explicit song requests from an active room
 * @route   POST /api/rooms/:roomId/purge-explicit
 * @access  PRIVATE (host or accepted moderator)
 */
export const purgeExplicitRequests = async (
    req: ExpressRequest<{ roomId: string }>,
    res: Response,
    next: NextFunction,
) => {
    const { roomId } = req.params;

    try {
        const room = await assertRoomModerationAccess(roomId, req.user!.id);
        if (!room.active) {
            return res.status(409).json({
                success: false,
                code: "ROOM_ENDED",
                error: "Conflict - room has ended",
                message: "This room has ended.",
            });
        }

        const canonicalRoomId = String(room._id);
        res.locals.roomId = canonicalRoomId;

        const outcome = await withQueueAdmission(canonicalRoomId, async () => {
            const latestRoom = await Room.findById(room._id).select("active").lean();
            if (!latestRoom) {
                return { status: 404 as const };
            }
            if (!latestRoom.active) {
                return { status: 409 as const };
            }

            const targets = await Request.find({
                roomId: room._id,
                status: "pending",
                "track.explicit": true,
            })
                .select("_id")
                .lean();

            const objectIds = targets.map((doc) => doc._id);
            const purgedIds = objectIds.map((id) => String(id));

            if (objectIds.length > 0) {
                await Request.deleteMany({ _id: { $in: objectIds }, roomId: room._id, status: "pending" });
                await Vote.deleteMany({ requestId: { $in: objectIds } });
            }

            return { status: 200 as const, purgedIds };
        });

        if (outcome.status === 404) {
            return res.status(404).json({
                success: false,
                error: "Resource not found",
                message: "Room not found.",
            });
        }
        if (outcome.status === 409) {
            return res.status(409).json({
                success: false,
                code: "ROOM_ENDED",
                error: "Conflict - room has ended",
                message: "This room has ended.",
            });
        }

        for (const purgedId of outcome.purgedIds) {
            emitRequestDeleted(room._id, purgedId);
        }

        if (outcome.purgedIds.length > 0) {
            trackEvent("room_explicit_purged", { count: outcome.purgedIds.length }, { roomId: canonicalRoomId });
        }

        return res.status(200).json({
            success: true,
            purgedCount: outcome.purgedIds.length,
            purgedIds: outcome.purgedIds,
        });
    } catch (err) {
        return next(err);
    }
};

/**
 * @desc    Fetch Room's Requests (with spotify links + URIs)
 * @route   GET /api/rooms/:roomCode/fetch/requests
 * @access  PUBLIC
 */

export const fetchRoomRequests = async (req: ExpressRequest<{ roomCode: string }>, res: Response) => {
    const roomCode = req.params.roomCode?.trim().toUpperCase();

    if (!roomCode) {
        return res.status(400).json({
            success: false,
            error: "Invalid Credentials: missing room code",
            message: "Room Code is required.",
        });
    }

    const pagination = parsePaginationQuery(req.query.cursor, req.query.limit);
    if ("error" in pagination) {
        return res.status(400).json({
            success: false,
            error: pagination.error,
            message: pagination.message,
        });
    }

    try {
        const room = await Room.findOne({ roomCode }).select("_id maxPendingPerGuest").lean();

        if (!room) {
            return res.status(404).json({
                success: false,
                error: "Resource not found",
                message: "Room does not exist.",
            });
        }

        const viewerGuestId = req.cookies.sway_guest;
        const requestQuery = Request.find({ roomId: room._id })
            .select("+guestId")
            .sort({ votes: -1, createdAt: 1, _id: 1 });
        if (pagination.enabled) {
            requestQuery.skip(pagination.offset).limit(pagination.limit + 1);
        }

        const [rawRequests, votes, roomPendingCount, guestPendingCount] = await Promise.all([
            requestQuery.lean(),
            Vote.find({ roomId: room._id, guestId: viewerGuestId }).select("requestId").lean(),
            Request.countDocuments({ roomId: room._id, status: "pending" }),
            viewerGuestId
                ? Request.countDocuments({ roomId: room._id, guestId: viewerGuestId, status: "pending" })
                : Promise.resolve(0),
        ]);

        let rows = rawRequests;
        let pageMeta: { limit: number; hasMore: boolean; nextCursor: string | null } | undefined;
        if (pagination.enabled) {
            const hasMore = rawRequests.length > pagination.limit;
            rows = hasMore ? rawRequests.slice(0, pagination.limit) : rawRequests;
            pageMeta = {
                limit: pagination.limit,
                hasMore,
                nextCursor: hasMore ? String(pagination.offset + rows.length) : null,
            };
        }

        const voted = new Set(votes.map((vote) => String(vote.requestId)));

        const data = rows.map((item) => {
            const track = item.track;
            return {
                id: item._id,
                title: track.title,
                artist: track.artist,
                albumArtUrl: track.albumArtUrl,
                previewUrl: track.previewUrl ?? null,
                spotifyUri: createSpotifyUriLink(track.spotifyTrackId),
                spotifyLink: createSpotifyLink(track.spotifyTrackId),
                explicit: track.explicit,
                status: item.status,
                votes: item.votes,
                hasVoted: voted.has(String(item._id)),
                isMine: Boolean(viewerGuestId && item.guestId && item.guestId === viewerGuestId),
                requestedAt: item.createdAt,
                requestedBy: item.requestedBy,
                dedication: item.dedication ?? null,
                rejectedReason: item.rejectedReason ?? null,
                rejectedAt: item.rejectedAt ?? null,
                playedAt: item.playedAt ?? null,
            };
        });

        return res.status(200).json({
            success: true,
            message: "Requests loaded.",
            data,
            meta: {
                guestPendingCount,
                maxPendingPerGuest: room.maxPendingPerGuest ?? DEFAULT_MAX_PENDING_PER_GUEST,
                roomPendingCount,
                maxRoomPending: MAX_ROOM_PENDING,
            },
            ...(pageMeta ? { pagination: pageMeta } : {}),
        });
    } catch (err) {
        req.log.error({ err }, "There was an error fetching a room's requests");
        return res.status(500).json({
            success: false,
            error: "Internal Server Error",
            message: "We're having trouble, please try again. Thank you.",
        });
    }
};

/**
 * @desc	Fetch a Room's Played Requests (with Spotify Links + URIs)
 * @route	GET /api/rooms/:roomCode/fetch/spotify/played
 * @access	PUBLIC
 */

export const fetchRoomPlayedRequests = async (req: ExpressRequest<{ roomCode: string }>, res: Response) => {
    const roomCode = req.params.roomCode?.trim().toUpperCase();

    if (!roomCode) {
        return res.status(400).json({
            success: false,
            error: "Invalid Credentials: room code missing",
            message: "Room code is required.",
        });
    }

    try {
        const room = await Room.findOne({ roomCode }).select("_id active").lean();

        if (!room) {
            return res.status(404).json({
                success: false,
                error: "Resource not found",
                message: "Room does not exist.",
            });
        }

        // find only played requests, in play order
        const requests = await Request.find({ roomId: room._id, status: "played" }).sort({ playedAt: 1 });

        const data = requests.map((req) => {
            const track = req.track;
            return {
                id: req._id,
                title: track.title,
                artist: track.artist,
                albumArtUrl: track.albumArtUrl,
                spotifyUri: createSpotifyUriLink(track.spotifyTrackId),
                spotifyLink: createSpotifyLink(track.spotifyTrackId),
                explicit: track.explicit,
                status: req.status,
                votes: req.votes,
                // ISO timestamps; the client formats them in the viewer's time zone
                requestedAt: req.createdAt,
                requestedBy: req.requestedBy,
                playedAt: req.playedAt,
            };
        });

        if (!room.active) {
            res.setHeader("Cache-Control", "public, max-age=300, stale-while-revalidate=600");
        }

        return res.status(200).json({
            success: true,
            data
        });
    } catch (err) {
        req.log.error({ err }, "There was an error fetching a room's played requests with spotify information");
        return res.status(500).json({
            success: false,
            error: "Internal Server Error",
            message: "We're having trouble, please try again. Thank you.",
        });
    }
};

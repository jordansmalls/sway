import type { NextFunction, Request as ExpressRequest, Response } from "express";
import mongoose, { type Types } from "mongoose";
import Vote from "../models/vote.model.js";
import {
    castVote,
    checkQueueCapacity,
    DEFAULT_MAX_PENDING_PER_GUEST,
    MAX_ROOM_PENDING,
    removeVote,
    withQueueAdmission,
} from "../services/guest-votes.js";
import {
    assertRoomModerationAccess,
    ownedRequestFilter,
    rejectRequest,
    restoreRequest,
    transitionRequestStatus,
    undoRequestPlaying as undoPlaying,
} from "../services/request-transitions.js";
import Room from "../models/room.model.js";
import Request from "../models/request.model.js";
import { resolveRequestTrack } from "../services/request-track.js";
import { isAcceptedModeratorOrOwner } from "../services/room-access.js";
import {
    isTrackBlockedByDoNotPlay,
    isTrackInDjLibrary,
    type DoNotPlayList,
} from "../services/room-guardrails.js";
import { emitRequestBoothMeta } from "../services/moderator-socket.js";
import { hasModeratorsFlag } from "../middlewares/feature-flag.middleware.js";
import { logger, trackEvent } from "../config/logger.js";

/** The slice of the socket.io server the controllers emit through; tests pass a stub. */
type RoomEmitter = { to(room: string): { emit(event: string, data: unknown): unknown } };

// Socket.io instance - to be initalized in index.js and passed here
let io: RoomEmitter | undefined;

// Initialize socket.io
export const initSocketIO = (socketIO: RoomEmitter | undefined) => {
    io = socketIO;
};

type RoomId = Types.ObjectId | string;

// Emit event to room
const emitToRoom = (roomId: RoomId, event: string, data: unknown) => {
    if (io) {
        io.to(`room-${roomId}`).emit(event, data);
    } else {
        logger.warn({ roomId: String(roomId), event }, "emitToRoom called but io is not initialized");
    }
};

// Emit room ended event
export const emitRoomEnded = (roomId: RoomId) => {
    emitToRoom(roomId, "room:ended", { roomId });
};

//? Emit room update event
// export const emitRoomUpdated = (roomId, updatedData) => {
// 	emitToRoom(roomId, "room:updated", updatedData)
// }

export const emitRoomUpdated = (
    roomId: RoomId,
    updatedData: {
        roomName: string;
        roomDescription: string;
        allowExplicit: boolean;
        acceptingRequests?: boolean;
        maxPendingPerGuest?: number;
        preEventMode?: boolean;
        scheduledAt?: Date | string | null;
        crateOnlyMode?: boolean;
        doNotPlay?: DoNotPlayList;
    },
) => {
    // normalize payload: include roomId as `roomId` so client can check easily
    const payload = {
        roomId,
        roomName: updatedData.roomName,
        roomDescription: updatedData.roomDescription,
        allowExplicit: updatedData.allowExplicit,
        ...(updatedData.acceptingRequests !== undefined ? { acceptingRequests: updatedData.acceptingRequests } : {}),
        ...(updatedData.maxPendingPerGuest !== undefined ? { maxPendingPerGuest: updatedData.maxPendingPerGuest } : {}),
        ...(updatedData.preEventMode !== undefined ? { preEventMode: updatedData.preEventMode } : {}),
        ...(updatedData.scheduledAt !== undefined ? { scheduledAt: updatedData.scheduledAt } : {}),
        ...(updatedData.crateOnlyMode !== undefined ? { crateOnlyMode: updatedData.crateOnlyMode } : {}),
        ...(updatedData.doNotPlay !== undefined ? { doNotPlay: updatedData.doNotPlay } : {}),
    };
    emitToRoom(roomId, "room:updated", payload);
};

export const emitRequestDeleted = (roomId: RoomId, requestId: string) => {
    emitToRoom(roomId, "request:deleted", { roomId: String(roomId), requestId });
};

/**
 * @desc    Create a Song Request
 * @route   POST /api/requests
 * @access  PUBLIC
 */
export const createRequest = async (req: ExpressRequest, res: Response, next: NextFunction) => {
    const { track, roomId, requestedBy, dedication } = req.body ?? {};

    // Validate required fields
    if (!track || typeof roomId !== "string" || !roomId) {
        return res.status(400).json({
            success: false,
            error: "Invalid Credentials: missing fields",
            message: "Please provide all required fields.",
        });
    }

    let normalizedRequestedBy: string | null = null;
    if (requestedBy !== undefined && requestedBy !== null) {
        if (typeof requestedBy !== "string") {
            return res.status(400).json({
                success: false,
                error: "Invalid requester name",
                message: "Name must be 50 characters or fewer.",
            });
        }
        const trimmed = requestedBy.trim();
        if (trimmed.length > 50) {
            return res.status(400).json({
                success: false,
                error: "Invalid requester name",
                message: "Name must be 50 characters or fewer.",
            });
        }
        normalizedRequestedBy = trimmed.length > 0 ? trimmed : null;
    }

    let normalizedDedication: string | null = null;
    if (dedication !== undefined && dedication !== null) {
        if (typeof dedication !== "string") {
            return res.status(400).json({
                success: false,
                error: "Invalid dedication",
                message: "Dedication must be 140 characters or fewer.",
            });
        }
        const trimmed = dedication.trim();
        if (trimmed.length > 140) {
            return res.status(400).json({
                success: false,
                error: "Invalid dedication",
                message: "Dedication must be 140 characters or fewer.",
            });
        }
        normalizedDedication = trimmed.length > 0 ? trimmed : null;
    }

    const { id: spotifyTrackId } = track;

    // Validate track details
    if (typeof spotifyTrackId !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(spotifyTrackId)) {
        return res.status(400).json({
            success: false,
            error: "Invalid Credentials: missing required track details",
            message: "Please provide all required track details.",
        });
    }

    // Check if room exists without loading the base64 QR payload.
    const room = await Room.findById(roomId)
        .select("roomCreator active allowExplicit acceptingRequests maxPendingPerGuest crateOnlyMode doNotPlay")
        .lean();
    if (!room) {
        return res.status(404).json({
            success: false,
            error: "Resource not found",
            message: "Room does not exist!",
        });
    }

    const roomEndedResponse = () => res.status(409).json({
        success: false,
        code: "ROOM_ENDED",
        error: "Conflict - room has ended",
        message: "This room has ended and is no longer accepting requests.",
    });

    const requestsPausedResponse = () => res.status(409).json({
        success: false,
        code: "REQUESTS_PAUSED",
        error: "Requests are paused",
        message: "The DJ has paused new song requests.",
    });

    const trackRejectedResponse = () => res.status(409).json({
        success: false,
        code: "TRACK_REJECTED",
        error: "Track was rejected",
        message: "This song was declined by the DJ for this room.",
    });

    const trackBlockedResponse = () => res.status(409).json({
        success: false,
        code: "TRACK_BLOCKED",
        error: "Not available for this event",
        message: "Not available for this event.",
    });

    const crateOnlyBlockedResponse = () => res.status(409).json({
        success: false,
        code: "CRATE_ONLY_BLOCKED",
        error: "Crate-only mode",
        message: "Only tracks from the DJ's library can be requested in this room.",
    });

    // Ended rooms are history; neither new requests nor duplicate upvotes may change them.
    if (!room.active) {
        return roomEndedResponse();
    }

    try {
        const canonicalRoomId = String(room._id);
        const guestId = req.cookies.sway_guest;
        const isRoomStaff = Boolean(res.locals.roomOwner);
        const filter = { roomId: room._id, "track.spotifyTrackId": spotifyTrackId, status: { $in: ["pending", "playing"] as const } };
        let metadata: Awaited<ReturnType<typeof resolveRequestTrack>> | undefined;
        // When the room blocks explicit songs, only a track Spotify confirmed clean gets in (D4).
        // Rejections return before any write, vote, or emit; checkQueueCapacity only reads counts.
        let blocksExplicit = room.allowExplicit === false;
        const rejectExplicit = (explicit: boolean | undefined) => {
            if (!blocksExplicit || explicit === false) return undefined;
            return explicit
                ? res.status(422).json({ success: false, code: "EXPLICIT_BLOCKED", error: "Unprocessable Entity: explicit track", message: "This room isn't accepting explicit songs." })
                : res.status(503).json({ success: false, error: "Service Unavailable", message: "We couldn't check this song right now, please try again shortly." });
        };
        const existing = await Request.findOne(filter).select("track");
        if (!existing) {
            if (!isRoomStaff && room.acceptingRequests === false) {
                return requestsPausedResponse();
            }
            if (!isRoomStaff) {
                const previouslyRejected = await Request.exists({
                    roomId: room._id,
                    "track.spotifyTrackId": spotifyTrackId,
                    status: "rejected",
                });
                if (previouslyRejected) {
                    return trackRejectedResponse();
                }
            }
            await checkQueueCapacity(canonicalRoomId, guestId, {
                roomOwner: isRoomStaff,
                maxPendingPerGuest: room.maxPendingPerGuest ?? DEFAULT_MAX_PENDING_PER_GUEST,
            });
            metadata = await resolveRequestTrack(track);
            const rejected = rejectExplicit(metadata.explicit);
            if (rejected) return rejected;
        } else if (blocksExplicit) {
            let explicit: boolean | undefined = typeof existing.track.explicit === "boolean" ? existing.track.explicit : undefined;
            if (explicit === undefined) {
                metadata = await resolveRequestTrack({ id: spotifyTrackId, name: existing.track.title, artist: existing.track.artist });
                explicit = metadata.explicit;
            }
            const rejected = rejectExplicit(explicit);
            if (rejected) return rejected;
        }
        type AdmissionOutcome =
            | { response: Response }
            | {
                  resolveInput: {
                      id: string;
                      name?: unknown;
                      artist?: unknown;
                      albumImage?: unknown;
                      duration_ms?: unknown;
                      releaseYear?: unknown;
                      previewUrl?: unknown;
                  };
              };

        // Never await Spotify inside the per-room lock: if state changed before acquiring the lock
        // and we still need metadata, exit the lock, resolve once outside it, and re-enter.
        for (let attempt = 0; attempt < 2; attempt++) {
            const outcome = await withQueueAdmission<AdmissionOutcome>(canonicalRoomId, async () => {
                // updateRoom changes allowExplicit/acceptingRequests/maxPendingPerGuest/doNotPlay/crateOnlyMode under this lock.
                const latestRoom = await Room.findById(room._id)
                    .select("roomCreator active allowExplicit acceptingRequests maxPendingPerGuest crateOnlyMode doNotPlay")
                    .lean();
                if (!latestRoom) {
                    return {
                        response: res.status(404).json({
                            success: false,
                            error: "Resource not found",
                            message: "Room does not exist!",
                        }),
                    };
                }
                if (!latestRoom.active) {
                    return { response: roomEndedResponse() };
                }
                blocksExplicit = latestRoom.allowExplicit === false;
                const queued = await Request.findOne(filter);
                // Re-check explicit inside the lock before capacity checks, writes, votes, or emits.
                if (blocksExplicit) {
                    if (queued) {
                        if (typeof queued.track.explicit === "boolean") {
                            const rejected = rejectExplicit(queued.track.explicit);
                            if (rejected) return { response: rejected };
                        } else if (!metadata) {
                            return { resolveInput: { id: spotifyTrackId, name: queued.track.title, artist: queued.track.artist } };
                        } else {
                            const rejected = rejectExplicit(metadata.explicit);
                            if (rejected) return { response: rejected };
                        }
                    } else {
                        if (!isRoomStaff && latestRoom.acceptingRequests === false) {
                            return { response: requestsPausedResponse() };
                        }
                        if (!metadata) return { resolveInput: track };
                        const rejected = rejectExplicit(metadata.explicit);
                        if (rejected) return { response: rejected };
                    }
                }
                if (!queued) {
                    if (!isRoomStaff && latestRoom.acceptingRequests === false) {
                        return { response: requestsPausedResponse() };
                    }
                    if (!isRoomStaff) {
                        const previouslyRejected = await Request.exists({
                            roomId: room._id,
                            "track.spotifyTrackId": spotifyTrackId,
                            status: "rejected",
                        });
                        if (previouslyRejected) {
                            return { response: trackRejectedResponse() };
                        }
                    }
                    if (!metadata) return { resolveInput: track };
                    if (!isRoomStaff) {
                        const dnpCheck = isTrackBlockedByDoNotPlay(metadata, latestRoom.doNotPlay);
                        if (dnpCheck.blocked) {
                            return { response: trackBlockedResponse() };
                        }
                        if (latestRoom.crateOnlyMode === true) {
                            const { inLibrary } = await isTrackInDjLibrary(latestRoom.roomCreator, metadata);
                            if (!inLibrary) {
                                return { response: crateOnlyBlockedResponse() };
                            }
                        }
                    }
                    await checkQueueCapacity(canonicalRoomId, guestId, {
                        roomOwner: isRoomStaff,
                        maxPendingPerGuest: latestRoom.maxPendingPerGuest ?? DEFAULT_MAX_PENDING_PER_GUEST,
                    });
                }
                let request = queued;
                let alreadyQueued = Boolean(queued);
                if (!request) {
                    try {
                        const result = await Request.findOneAndUpdate(filter, { $setOnInsert: {
                            roomId: room._id,
                            guestId,
                            status: "pending",
                            votes: 0,
                            playedAt: null,
                            completedAt: null,
                            rejectedReason: null,
                            rejectedAt: null,
                            requestedBy: normalizedRequestedBy,
                            dedication: normalizedDedication,
                            track: metadata,
                        } }, { upsert: true, returnDocument: "after", includeResultMetadata: true, setDefaultsOnInsert: false, runValidators: true });
                        request = result.value;
                        alreadyQueued = Boolean(result.lastErrorObject?.updatedExisting);
                    } catch (error) {
                        if ((error as { code?: number }).code !== 11000) throw error;
                        request = await Request.findOne(filter);
                        alreadyQueued = true;
                    }
                }
                if (!request) throw Object.assign(new Error("The queue changed. Please try again."), { status: 409, expose: true });
                const result = await castVote(String(request._id), guestId);
                if (!result.alreadyVoted) emitToRoom(canonicalRoomId, alreadyQueued ? "request:updated" : "request:created", result.request);
                if (!alreadyQueued) {
                    trackEvent("request_submitted", { roomOwner: isRoomStaff }, { roomId: canonicalRoomId });
                } else if (!result.alreadyVoted) {
                    trackEvent("request_upvoted", { source: "duplicate_submit" }, { roomId: canonicalRoomId });
                }
                return {
                    response: res.status(alreadyQueued ? 200 : 201).json({
                        success: true, alreadyQueued, alreadyVoted: result.alreadyVoted,
                        message: result.alreadyVoted ? "You already voted for this request." : `Success! Your vote for ${result.request.track.title} has been counted.`,
                        request: { ...result.request.toObject(), hasVoted: true },
                    }),
                };
            });
            if ("response" in outcome) return outcome.response;
            if (attempt === 0) metadata ??= await resolveRequestTrack(outcome.resolveInput);
        }
        throw new Error("Queue admission retry exhausted");
    } catch (err) {
        next(err);
    }
};

/**
 * @desc    Upvote a song
 * @route   PUT /api/requests/vote
 * @access  PUBLIC
 */
export const upvoteRequest = async (req: ExpressRequest, res: Response, next: NextFunction) => {
    try {
        const { requestId } = req.body ?? {};
        const result = await castVote(requestId, req.cookies.sway_guest);
        // The route only carries a request ID; expose the room to the request log.
        res.locals.roomId = String(result.request.roomId);
        if (!result.alreadyVoted) {
            emitToRoom(result.request.roomId, "request:updated", result.request);
            trackEvent("request_upvoted", { source: "vote" }, { roomId: String(result.request.roomId) });
        }
        return res.status(200).json({
            success: true, alreadyVoted: result.alreadyVoted,
            message: result.alreadyVoted ? "You already voted for this request." : `Your upvote on ${result.request.track.title} has been counted!`,
            request: { ...result.request.toObject(), hasVoted: true },
        });
    } catch (err) {
        next(err);
    }
};

/**
 * @desc    Mark Song Request as Playing
 * @route   PUT /api/requests/:requestId/mark-playing
 * @access  PRIVATE
 */
const markRequestStatus = (to: "playing" | "played") => async (req: ExpressRequest<{ requestId: string }>, res: Response, next: NextFunction) => {
    try {
        const result = await transitionRequestStatus(req.params.requestId, req.user!.id, to);
        res.locals.roomId = String(result.request.roomId);
        for (const previous of result.demoted) emitToRoom(previous.roomId, "request:played", previous);
        if (result.changed) {
            emitToRoom(result.request.roomId, `request:${to}`, result.request);
            trackEvent(
                to === "playing" ? "request_marked_playing" : "request_marked_played",
                { demotedCount: result.demoted.length },
                { roomId: String(result.request.roomId) },
            );
        }
        return res.status(200).json({
            success: true,
            changed: result.changed,
            message: `Request marked as ${to}.`,
            request: result.request,
            demoted: result.demoted,
        });
    } catch (err) {
        next(err);
    }
};

export const markRequestPlaying = markRequestStatus("playing");
export const markRequestPlayed = markRequestStatus("played");

/**
 * @desc    Undo Mark Song Request as Playing
 * @route   PUT /api/requests/:requestId/undo-playing
 * @access  PRIVATE
 */
export const undoRequestPlaying = async (req: ExpressRequest<{ requestId: string }>, res: Response, next: NextFunction) => {
    try {
        const result = await undoPlaying(req.params.requestId, req.user!.id);
        res.locals.roomId = String(result.roomId);
        if (result.deleted && result.removedRequestId) {
            emitToRoom(result.roomId, "request:deleted", {
                roomId: String(result.roomId),
                requestId: result.removedRequestId,
            });
        } else if (result.changed && result.request) emitToRoom(result.roomId, "request:updated", result.request);
        if (result.restored) emitToRoom(result.roomId, "request:playing", result.restored);
        if (result.changed) {
            trackEvent(
                "request_playback_undone",
                { deletedReplay: result.deleted, restoredPrevious: Boolean(result.restored) },
                { roomId: String(result.roomId) },
            );
        }
        return res.status(200).json({
            success: true,
            changed: result.changed,
            deleted: result.deleted,
            message: result.deleted ? "Playback undone and replay removed." : "Playback undone.",
            request: result.request,
            ...(result.removedRequestId ? { removedRequestId: result.removedRequestId } : {}),
            restored: result.restored,
        });
    } catch (err) {
        next(err);
    }
};

/**
 * @desc    Remove a Song Request
 * @route   DELETE /api/requests/:requestId/delete
 * @access  PRIVATE
 */
export const deleteRequest = async (req: ExpressRequest<{ requestId: string }>, res: Response, next: NextFunction) => {
    const { requestId } = req.params;

    try {
        const filter = await ownedRequestFilter(requestId, req.user!.id);
        const request = await Request.findOneAndDelete(filter);
        if (!request) return res.status(404).json({ success: false, error: "Resource not found", message: "Request not found." });

        await Vote.deleteMany({ requestId });
        const roomId = request.roomId; // Store roomId before deletion
        res.locals.roomId = String(roomId);

        // Emit socket event for deletion
        emitToRoom(roomId, "request:deleted", { roomId: String(roomId), requestId });
        trackEvent("request_deleted", undefined, { roomId: String(roomId) });

        return res.status(200).json({
            success: true,
            message: "Request has been removed.",
        });
    } catch (err) {
        next(err);
    }
};

const MAX_REJECT_REASON_LENGTH = 200;
const MAX_BATCH_IDS = 100;

function parseRejectionReason(raw: unknown): { value: string | null } | { error: string } {
    if (raw === undefined || raw === null) return { value: null };
    if (typeof raw !== "string") return { error: "Rejection reason must be text." };
    const trimmed = raw.trim();
    if (trimmed.length > MAX_REJECT_REASON_LENGTH) {
        return { error: `Rejection reason must be ${MAX_REJECT_REASON_LENGTH} characters or fewer.` };
    }
    return { value: trimmed.length > 0 ? trimmed : null };
}

/**
 * @desc    Reject a pending Song Request with an optional reason
 * @route   PUT /api/requests/:requestId/reject
 * @access  PRIVATE (host or accepted moderator)
 */
export const rejectSongRequest = async (req: ExpressRequest<{ requestId: string }>, res: Response, next: NextFunction) => {
    const parsedReason = parseRejectionReason(req.body?.reason);
    if ("error" in parsedReason) {
        return res.status(400).json({
            success: false,
            error: "Invalid rejection reason",
            message: parsedReason.error,
        });
    }

    try {
        const result = await rejectRequest(req.params.requestId, req.user!.id, parsedReason.value);
        res.locals.roomId = String(result.request.roomId);
        if (result.changed) {
            emitToRoom(result.request.roomId, "request:updated", result.request);
            trackEvent("request_rejected", { hasReason: Boolean(parsedReason.value) }, { roomId: String(result.request.roomId) });
        }
        return res.status(200).json({
            success: true,
            changed: result.changed,
            message: "Request rejected.",
            request: result.request,
        });
    } catch (err) {
        next(err);
    }
};

/**
 * @desc    Restore a rejected Song Request back to pending
 * @route   PUT /api/requests/:requestId/restore
 * @access  PRIVATE (host or accepted moderator)
 */
export const restoreSongRequest = async (req: ExpressRequest<{ requestId: string }>, res: Response, next: NextFunction) => {
    try {
        const result = await restoreRequest(req.params.requestId, req.user!.id);
        res.locals.roomId = String(result.request.roomId);
        if (result.changed) {
            emitToRoom(result.request.roomId, "request:updated", result.request);
            trackEvent("request_restored", undefined, { roomId: String(result.request.roomId) });
        }
        return res.status(200).json({
            success: true,
            changed: result.changed,
            message: "Request restored to queue.",
            request: result.request,
        });
    } catch (err) {
        next(err);
    }
};

/**
 * @desc    Batch delete or reject pending Song Requests in a room
 * @route   PUT /api/requests/batch
 * @access  PRIVATE (host or accepted moderator)
 */
export const batchModerateRequests = async (req: ExpressRequest, res: Response, next: NextFunction) => {
    const { roomId, requestIds, action, reason } = req.body ?? {};

    if (typeof roomId !== "string" || !mongoose.Types.ObjectId.isValid(roomId)) {
        return res.status(400).json({
            success: false,
            error: "Invalid Credentials: invalid room id",
            message: "A valid room ID is required.",
        });
    }

    if (action !== "delete" && action !== "reject") {
        return res.status(400).json({
            success: false,
            error: "Invalid Credentials: invalid action",
            message: "Batch action must be 'delete' or 'reject'.",
        });
    }

    if (
        !Array.isArray(requestIds)
        || requestIds.length === 0
        || requestIds.length > MAX_BATCH_IDS
        || !requestIds.every((id) => typeof id === "string" && mongoose.Types.ObjectId.isValid(id))
    ) {
        return res.status(400).json({
            success: false,
            error: "Invalid Credentials: invalid requestIds",
            message: `Provide between 1 and ${MAX_BATCH_IDS} valid request IDs.`,
        });
    }

    const parsedReason = parseRejectionReason(reason);
    if ("error" in parsedReason) {
        return res.status(400).json({
            success: false,
            error: "Invalid rejection reason",
            message: parsedReason.error,
        });
    }

    try {
        const room = await assertRoomModerationAccess(roomId, req.user!.id);
        const canonicalRoomId = String(room._id);
        res.locals.roomId = canonicalRoomId;

        const uniqueObjectIds = [...new Set(requestIds)].map((id) => new mongoose.Types.ObjectId(id));

        const result = await withQueueAdmission(canonicalRoomId, async () => {
            const matched = await Request.find({
                _id: { $in: uniqueObjectIds },
                roomId: room._id,
                status: "pending",
            })
                .select("_id")
                .lean();

            const matchedObjectIds = matched.map((doc) => doc._id);
            const affectedIds = matchedObjectIds.map((id) => String(id));

            if (matchedObjectIds.length === 0) {
                return { affectedIds, updatedDocs: [] as Awaited<ReturnType<typeof Request.find>> };
            }

            if (action === "delete") {
                await Request.deleteMany({ _id: { $in: matchedObjectIds }, roomId: room._id, status: "pending" });
                await Vote.deleteMany({ requestId: { $in: matchedObjectIds } });
                return { affectedIds, updatedDocs: [] as Awaited<ReturnType<typeof Request.find>> };
            }

            const now = new Date();
            await Request.updateMany(
                { _id: { $in: matchedObjectIds }, roomId: room._id, status: "pending" },
                {
                    $set: {
                        status: "rejected",
                        rejectedReason: parsedReason.value,
                        rejectedAt: now,
                    },
                    $unset: { demotedRequestId: 1 },
                },
            );
            const updatedDocs = await Request.find({ _id: { $in: matchedObjectIds } });
            return { affectedIds, updatedDocs };
        });

        if (action === "delete") {
            for (const id of result.affectedIds) {
                emitToRoom(room._id, "request:deleted", { roomId: canonicalRoomId, requestId: id });
            }
        } else {
            for (const doc of result.updatedDocs) {
                emitToRoom(room._id, "request:updated", doc);
            }
        }

        if (result.affectedIds.length > 0) {
            trackEvent("requests_batch_moderated", { action, count: result.affectedIds.length }, { roomId: canonicalRoomId });
        }

        return res.status(200).json({
            success: true,
            action,
            affectedCount: result.affectedIds.length,
            affectedIds: result.affectedIds,
        });
    } catch (err) {
        next(err);
    }
};

/**
 * @desc    Remove the guest's vote from a pending Song Request
 * @route   DELETE /api/requests/:requestId/vote
 * @access  PUBLIC
 */
export const unvoteSongRequest = async (req: ExpressRequest<{ requestId: string }>, res: Response, next: NextFunction) => {
    try {
        const result = await removeVote(req.params.requestId, req.cookies.sway_guest);
        if (result.voteNotFound) {
            return res.status(404).json({
                success: false,
                error: "Vote not found",
                message: "You have not voted for this song.",
            });
        }
        res.locals.roomId = String(result.request.roomId);
        emitToRoom(result.request.roomId, "request:updated", result.request);
        trackEvent("request_unvoted", undefined, { roomId: String(result.request.roomId) });
        return res.status(200).json({
            success: true,
            request: { ...result.request.toObject(), hasVoted: false },
            hasVoted: false,
        });
    } catch (err) {
        next(err);
    }
};

/**
 * @desc    Guest withdraws their own pending Song Request
 * @route   DELETE /api/requests/:requestId/withdraw
 * @access  PUBLIC
 */
export const withdrawSongRequest = async (req: ExpressRequest<{ requestId: string }>, res: Response, next: NextFunction) => {
    const { requestId } = req.params;

    if (!mongoose.Types.ObjectId.isValid(requestId)) {
        return res.status(404).json({
            success: false,
            error: "Resource not found",
            message: "Request not found.",
        });
    }

    try {
        const existing = await Request.findById(requestId).select("roomId").lean();
        if (!existing) {
            return res.status(404).json({
                success: false,
                error: "Resource not found",
                message: "Request not found.",
            });
        }

        const canonicalRoomId = String(existing.roomId);
        const guestId = req.cookies.sway_guest;

        const outcome = await withQueueAdmission(canonicalRoomId, async () => {
            const target = await Request.findById(requestId).select("+guestId");
            if (!target) {
                return { status: 404 as const, body: { success: false, error: "Resource not found", message: "Request not found." } };
            }
            const room = await Room.findById(target.roomId).select("active").lean();
            if (!room) {
                return { status: 404 as const, body: { success: false, error: "Resource not found", message: "Room not found." } };
            }
            if (!room.active) {
                return {
                    status: 409 as const,
                    body: {
                        success: false,
                        code: "ROOM_ENDED",
                        error: "Conflict - room has ended",
                        message: "This room has ended.",
                    },
                };
            }
            if (!guestId || !target.guestId || target.guestId !== guestId) {
                return {
                    status: 403 as const,
                    body: {
                        success: false,
                        error: "Forbidden",
                        message: "You can only withdraw your own pending requests.",
                    },
                };
            }
            if (target.status !== "pending") {
                return {
                    status: 409 as const,
                    body: {
                        success: false,
                        error: "Conflict",
                        message: "Only pending requests can be withdrawn.",
                    },
                };
            }

            await Request.findOneAndDelete({ _id: target._id, status: "pending", guestId });
            await Vote.deleteMany({ requestId: target._id });

            return { status: 200 as const, withdrawnId: String(target._id), roomId: String(target.roomId) };
        });

        if (outcome.status !== 200) {
            return res.status(outcome.status).json(outcome.body);
        }

        res.locals.roomId = outcome.roomId;
        emitToRoom(outcome.roomId, "request:deleted", { requestId: outcome.withdrawnId, roomId: outcome.roomId });
        trackEvent("request_withdrawn", undefined, { roomId: outcome.roomId });

        return res.status(200).json({
            success: true,
            withdrawnId: outcome.withdrawnId,
        });
    } catch (err) {
        next(err);
    }
};

const MAX_BOOTH_NOTE_LENGTH = 200;

/**
 * @desc    Update private booth note and/or priority flag on a song request
 * @route   PUT /api/requests/:requestId/booth-note
 * @access  PRIVATE (room host or accepted moderator)
 */
export const updateRequestBoothMeta = async (
    req: ExpressRequest<{ requestId: string }>,
    res: Response,
    next: NextFunction,
) => {
    const { requestId } = req.params;
    const { boothNote, boothFlagged } = req.body ?? {};

    try {
        if (boothNote === undefined && boothFlagged === undefined) {
            return res.status(400).json({
                success: false,
                error: "Invalid Credentials: missing booth metadata",
                message: "Provide a booth note or priority flag to update.",
            });
        }

        if (boothFlagged !== undefined && typeof boothFlagged !== "boolean") {
            return res.status(400).json({
                success: false,
                error: "Invalid Credentials: invalid boothFlagged",
                message: "Priority flag must be true or false.",
            });
        }

        let normalizedNote: string | null | undefined;
        if (boothNote !== undefined) {
            if (boothNote === null) {
                normalizedNote = null;
            } else if (typeof boothNote === "string") {
                const trimmed = boothNote.trim();
                if (trimmed.length > MAX_BOOTH_NOTE_LENGTH) {
                    return res.status(400).json({
                        success: false,
                        error: "Invalid Credentials: booth note too long",
                        message: `Booth notes cannot exceed ${MAX_BOOTH_NOTE_LENGTH} characters.`,
                    });
                }
                normalizedNote = trimmed.length > 0 ? trimmed : null;
            } else {
                return res.status(400).json({
                    success: false,
                    error: "Invalid Credentials: invalid boothNote",
                    message: "Booth note must be text.",
                });
            }
        }

        const filter = await ownedRequestFilter(requestId, req.user!.id);
        const update: {
            boothNote?: string | null;
            boothNoteBy?: string | null;
            boothFlagged?: boolean;
        } = {};
        if (normalizedNote !== undefined) {
            update.boothNote = normalizedNote;
            update.boothNoteBy = normalizedNote
                ? req.user!.username || "Booth"
                : null;
        }
        if (boothFlagged !== undefined) {
            update.boothFlagged = boothFlagged;
        }

        const updated = await Request.findOneAndUpdate(
            filter,
            { $set: update },
            { returnDocument: "after" },
        )
            .select("_id roomId +boothNote +boothNoteBy +boothFlagged")
            .lean();

        if (!updated) {
            return res.status(404).json({
                success: false,
                error: "Resource not found",
                message: "Request not found.",
            });
        }

        const boothMeta = {
            roomId: String(updated.roomId),
            requestId: String(updated._id),
            boothNote: updated.boothNote ?? null,
            boothNoteBy: updated.boothNoteBy ?? null,
            boothFlagged: Boolean(updated.boothFlagged),
        };

        res.locals.roomId = boothMeta.roomId;
        emitRequestBoothMeta(updated.roomId, boothMeta);

        return res.status(200).json({
            success: true,
            boothMeta,
        });
    } catch (err) {
        next(err);
    }
};

/**
 * @desc    Fetch Room Requests
 * @route   GET /api/requests/:roomId/requests
 * @access  PUBLIC
 */
export const fetchRoomRequests = async (req: ExpressRequest<{ roomId: string }>, res: Response) => {
    const { roomId } = req.params;
    const { scope, cursor, limit } = req.query;

    if (!mongoose.Types.ObjectId.isValid(roomId)) {
        return res.status(404).json({
            success: false,
            error: "Resource not found",
            message: "Room not found.",
        });
    }

    const pagination = parsePaginationQuery(cursor, limit);
    if ("error" in pagination) {
        return res.status(400).json({
            success: false,
            error: pagination.error,
            message: pagination.message,
        });
    }

    try {
        const filter: RoomRequestsFilter = scope === "active"
            ? { roomId, status: { $in: ["pending", "playing"] } }
            : { roomId };
        const includeBoothMeta =
            req.user && hasModeratorsFlag(req.user)
                ? await isAcceptedModeratorOrOwner(roomId, req.user._id)
                : false;
        const result = await listRoomRequests(filter, req.cookies.sway_guest, includeBoothMeta, pagination);
        if (!result) {
            return res.status(404).json({
                success: false,
                error: "Resource not found",
                message: "Room not found.",
            });
        }

        return res.status(200).json({
            success: true,
            requests: result.requests,
            meta: result.meta,
            ...(result.pagination ? { pagination: result.pagination } : {}),
        });
    } catch (err) {
        req.log.error({ err }, "There was an error while fetching the requests for a room");
        return res.status(500).json({
            success: false,
            error: "Internal Server Error",
            message: "We're having trouble, please try again.",
        });
    }
};

/**
 * @desc    Fetch Request details
 * @route   GET /api/requests/:requestId
 * @access  PUBLIC
 */
export const fetchRequestDetails = async (req: ExpressRequest<{ requestId: string }>, res: Response) => {
    const { requestId } = req.params;

    if (!mongoose.Types.ObjectId.isValid(requestId)) {
        return res.status(404).json({
            success: false,
            error: "Resource not found",
            message: "Request not found",
        });
    }

    try {
        const request = await Request.findById(requestId);

        if (!request) {
            return res.status(404).json({
                success: false,
                error: "Resource not found",
                message: "Request not found",
            });
        }
        return res.status(200).json({
            success: true,
            request,
        });
    } catch (err) {
        req.log.error({ err }, "There was an error attempting to fetch request details");
        return res.status(500).json({
            success: false,
            error: "Internal Server Error",
            message: "We're having trouble, please try again.",
        });
    }
};

/**
 * @desc    Filter Requests
 * @route   GET /api/requests/:roomId/filter
 * @access  PUBLIC
 */
export const filterRequests = async (req: ExpressRequest<{ roomId: string }>, res: Response) => {
    const { roomId } = req.params;
    const { status, cursor, limit } = req.query;

    try {
        // Validate status
        if (status && !isRequestStatus(status)) {
            return res.status(400).json({
                success: false,
                error: "Invalid Credentials: missing status parameter",
                message: "Invalid status parameter.",
            });
        }

        if (!mongoose.Types.ObjectId.isValid(roomId)) {
            return res.status(404).json({
                success: false,
                error: "Resource not found",
                message: "Room not found.",
            });
        }

        const pagination = parsePaginationQuery(cursor, limit);
        if ("error" in pagination) {
            return res.status(400).json({
                success: false,
                error: pagination.error,
                message: pagination.message,
            });
        }

        const includeBoothMeta =
            req.user && hasModeratorsFlag(req.user)
                ? await isAcceptedModeratorOrOwner(roomId, req.user._id)
                : false;
        const result = await listRoomRequests(
            isRequestStatus(status) ? { roomId, status } : { roomId },
            req.cookies.sway_guest,
            includeBoothMeta,
            pagination,
        );
        if (!result) {
            return res.status(404).json({
                success: false,
                error: "Resource not found",
                message: "Room not found.",
            });
        }

        return res.status(200).json({
            success: true,
            requests: result.requests,
            meta: result.meta,
            ...(result.pagination ? { pagination: result.pagination } : {}),
        });
    } catch (err) {
        req.log.error({ err }, "There was an error attempting to filter requests");
        return res.status(500).json({
            success: false,
            error: "Internal Server Error",
            message: "We're having trouble, please try again.",
        });
    }
};

type RequestStatus = "pending" | "playing" | "played" | "rejected";
type RoomRequestsFilter = {
    roomId: string;
    status?: RequestStatus | { $in: RequestStatus[] };
};

export type ParsedPagination =
    | { enabled: false }
    | { enabled: true; limit: number; offset: number };

const DEFAULT_PAGINATION_LIMIT = 50;
const MAX_PAGINATION_LIMIT = 100;

export function parsePaginationQuery(
    rawCursor: unknown,
    rawLimit: unknown,
): ParsedPagination | { error: string; message: string } {
    const hasLimit = rawLimit !== undefined && rawLimit !== "";
    const hasCursor = rawCursor !== undefined && rawCursor !== "";
    if (!hasLimit && !hasCursor) {
        return { enabled: false };
    }

    let limit = DEFAULT_PAGINATION_LIMIT;
    if (hasLimit) {
        const str = typeof rawLimit === "string" ? rawLimit.trim() : "";
        if (!/^\d+$/.test(str)) {
            return {
                error: "Invalid pagination limit",
                message: `Limit must be an integer between 1 and ${MAX_PAGINATION_LIMIT}.`,
            };
        }
        limit = Number(str);
        if (!Number.isInteger(limit) || limit < 1 || limit > MAX_PAGINATION_LIMIT) {
            return {
                error: "Invalid pagination limit",
                message: `Limit must be an integer between 1 and ${MAX_PAGINATION_LIMIT}.`,
            };
        }
    }

    let offset = 0;
    if (hasCursor) {
        const str = typeof rawCursor === "string" ? rawCursor.trim() : "";
        if (!/^\d+$/.test(str)) {
            return {
                error: "Invalid pagination cursor",
                message: "Cursor must be a valid pagination token.",
            };
        }
        offset = Number(str);
        if (!Number.isSafeInteger(offset) || offset < 0) {
            return {
                error: "Invalid pagination cursor",
                message: "Cursor must be a valid pagination token.",
            };
        }
    }

    return { enabled: true, limit, offset };
}

const validStatuses: readonly unknown[] = ["pending", "playing", "played", "rejected"] satisfies RequestStatus[];
const isRequestStatus = (value: unknown): value is RequestStatus => validStatuses.includes(value);

/**
 * A room's requests, sorted by votes, with the guest's `hasVoted` and `isMine` on each
 * (never leaking `guestId`), plus additive queue `meta` counts and optional cursor pagination.
 */
async function listRoomRequests(
    filter: RoomRequestsFilter,
    guestId: string,
    includeBoothMeta = false,
    pagination: ParsedPagination = { enabled: false },
) {
    const requestQuery = Request.find(filter)
        .sort({ votes: -1, createdAt: 1, _id: 1 })
        .select(includeBoothMeta ? "+guestId +boothNote +boothNoteBy +boothFlagged" : "+guestId");

    if (pagination.enabled) {
        requestQuery.skip(pagination.offset).limit(pagination.limit + 1);
    }

    const [room, rawRequests, votes, roomPendingCount, guestPendingCount] = await Promise.all([
        Room.findById(filter.roomId).select("maxPendingPerGuest").lean(),
        requestQuery.lean(),
        Vote.find({ roomId: filter.roomId, guestId }).select("requestId").lean(),
        Request.countDocuments({ roomId: filter.roomId, status: "pending" }),
        guestId ? Request.countDocuments({ roomId: filter.roomId, guestId, status: "pending" }) : Promise.resolve(0),
    ]);
    if (!room) return null;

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
    // Plain objects skip schema defaults, so older rows missing these fields still match the client's types.
    const requests = rows.map((request) => {
        const {
            guestId: rowGuestId,
            demotedRequestId: _demotedRequestId,
            boothNote,
            boothNoteBy,
            boothFlagged,
            ...safeRequest
        } = request;
        return {
            playedAt: null,
            completedAt: null,
            dedication: null,
            rejectedReason: null,
            rejectedAt: null,
            ...safeRequest,
            ...(includeBoothMeta
                ? {
                      boothNote: boothNote ?? null,
                      boothNoteBy: boothNoteBy ?? null,
                      boothFlagged: Boolean(boothFlagged),
                  }
                : {}),
            hasVoted: voted.has(String(request._id)),
            isMine: Boolean(guestId && rowGuestId && rowGuestId === guestId),
        };
    });

    return {
        requests,
        meta: {
            guestPendingCount,
            maxPendingPerGuest: room.maxPendingPerGuest ?? DEFAULT_MAX_PENDING_PER_GUEST,
            roomPendingCount,
            maxRoomPending: MAX_ROOM_PENDING,
        },
        ...(pageMeta ? { pagination: pageMeta } : {}),
    };
}

import type { NextFunction, Request as ExpressRequest, Response } from "express";
import mongoose, { type Types } from "mongoose";
import Vote from "../models/vote.model.js";
import { castVote, checkQueueCapacity, withQueueAdmission } from "../services/guest-votes.js";
import { ownedRequestFilter, transitionRequestStatus, undoRequestPlaying as undoPlaying } from "../services/request-transitions.js";
import Room from "../models/room.model.js";
import Request from "../models/request.model.js";
import { resolveRequestTrack } from "../services/request-track.js";
import { isAcceptedModeratorOrOwner } from "../services/room-access.js";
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
    updatedData: { roomName: string; roomDescription: string; allowExplicit: boolean },
) => {
    // normalize payload: include roomId as `roomId` so client can check easily
    const payload = {
        roomId,
        roomName: updatedData.roomName,
        roomDescription: updatedData.roomDescription,
        allowExplicit: updatedData.allowExplicit,
    };
    emitToRoom(roomId, "room:updated", payload);
};

/**
 * @desc    Create a Song Request
 * @route   POST /api/requests
 * @access  PUBLIC
 */
export const createRequest = async (req: ExpressRequest, res: Response, next: NextFunction) => {
    const { track, roomId, requestedBy } = req.body ?? {};

    // Validate required fields
    if (!track || typeof roomId !== "string" || !roomId) {
        return res.status(400).json({
            success: false,
            error: "Invalid Credentials: missing fields",
            message: "Please provide all required fields.",
        });
    }

    if (requestedBy !== undefined && requestedBy !== null && typeof requestedBy !== "string") {
        return res.status(400).json({
            success: false,
            error: "Invalid Credentials: invalid requestedBy",
            message: "Requested by must be text.",
        });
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
    const room = await Room.findById(roomId).select("active allowExplicit").lean();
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

    // Ended rooms are history; neither new requests nor duplicate upvotes may change them.
    if (!room.active) {
        return roomEndedResponse();
    }

    try {
        const canonicalRoomId = String(room._id);
        const guestId = req.cookies.sway_guest;
        const capacity = { roomOwner: Boolean(res.locals.roomOwner) };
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
            await checkQueueCapacity(canonicalRoomId, guestId, capacity);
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
            | { resolveInput: { id: string; name?: unknown; artist?: unknown; albumImage?: unknown } };

        // Never await Spotify inside the per-room lock: if state changed before acquiring the lock
        // and we still need metadata, exit the lock, resolve once outside it, and re-enter.
        for (let attempt = 0; attempt < 2; attempt++) {
            const outcome = await withQueueAdmission<AdmissionOutcome>(canonicalRoomId, async () => {
                // updateRoom changes allowExplicit under this lock, so this read holds until the write below.
                const latestRoom = await Room.findById(room._id).select("active allowExplicit").lean();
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
                        if (!metadata) return { resolveInput: track };
                        const rejected = rejectExplicit(metadata.explicit);
                        if (rejected) return { response: rejected };
                    }
                }
                if (!queued) {
                    if (!metadata) return { resolveInput: track };
                    await checkQueueCapacity(canonicalRoomId, guestId, capacity);
                }
                let request = queued;
                let alreadyQueued = Boolean(queued);
                if (!request) {
                    try {
                        const result = await Request.findOneAndUpdate(filter, { $setOnInsert: {
                            roomId: room._id, guestId, status: "pending", votes: 0, playedAt: null, completedAt: null,
                            requestedBy: requestedBy || null,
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
                    trackEvent("request_submitted", { roomOwner: capacity.roomOwner }, { roomId: canonicalRoomId });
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
    const { scope } = req.query;

    if (!mongoose.Types.ObjectId.isValid(roomId)) {
        return res.status(404).json({
            success: false,
            error: "Resource not found",
            message: "Room not found.",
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
        const requests = await listRoomRequests(filter, req.cookies.sway_guest, includeBoothMeta);
        if (!requests) {
            return res.status(404).json({
                success: false,
                error: "Resource not found",
                message: "Room not found.",
            });
        }

        return res.status(200).json({ success: true, requests });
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
    const { status } = req.query;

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

        const includeBoothMeta =
            req.user && hasModeratorsFlag(req.user)
                ? await isAcceptedModeratorOrOwner(roomId, req.user._id)
                : false;
        const requests = await listRoomRequests(
            isRequestStatus(status) ? { roomId, status } : { roomId },
            req.cookies.sway_guest,
            includeBoothMeta,
        );
        if (!requests) {
            return res.status(404).json({
                success: false,
                error: "Resource not found",
                message: "Room not found.",
            });
        }

        return res.status(200).json({ success: true, requests });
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

const validStatuses: readonly unknown[] = ["pending", "playing", "played", "rejected"] satisfies RequestStatus[];
const isRequestStatus = (value: unknown): value is RequestStatus => validStatuses.includes(value);

/**
 * A room's requests, sorted by votes, with the guest's `hasVoted` on each, or null if the room doesn't exist.
 * Guests poll this, so the three reads run in parallel (one database round trip of latency instead of three),
 * the room check skips the stored QR image, and rows come back as plain objects instead of Mongoose documents.
 */
async function listRoomRequests(
    filter: RoomRequestsFilter,
    guestId: string,
    includeBoothMeta = false,
) {
    const requestQuery = Request.find(filter).sort({ votes: -1, createdAt: 1, _id: 1 });
    if (includeBoothMeta) {
        requestQuery.select("+boothNote +boothNoteBy +boothFlagged");
    }
    const [room, requests, votes] = await Promise.all([
        Room.exists({ _id: filter.roomId }),
        requestQuery.lean(),
        Vote.find({ roomId: filter.roomId, guestId }).select("requestId").lean(),
    ]);
    if (!room) return null;
    const voted = new Set(votes.map((vote) => String(vote.requestId)));
    // Plain objects skip schema defaults, so older rows missing these fields still match the client's types.
    return requests.map((request) => ({
        playedAt: null,
        completedAt: null,
        ...request,
        ...(includeBoothMeta
            ? {
                  boothNote: request.boothNote ?? null,
                  boothNoteBy: request.boothNoteBy ?? null,
                  boothFlagged: Boolean(request.boothFlagged),
              }
            : {}),
        hasVoted: voted.has(String(request._id)),
    }));
}

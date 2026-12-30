import { Types } from "mongoose";
import Request from "../models/request.model.js";
import Room from "../models/room.model.js";
import RoomModerator from "../models/room-moderator.model.js";
import User from "../models/user.model.js";
import Vote from "../models/vote.model.js";
import { withQueueAdmission } from "./guest-votes.js";

type Status = "pending" | "playing" | "played" | "rejected";
const transitions: Record<Status, Status[]> = {
    pending: ["playing", "rejected"], playing: ["played"], played: ["playing"], rejected: [],
};

type RequestDocument = NonNullable<Awaited<ReturnType<typeof Request.findOne>>>;

function failure(status: number, message: string, code?: string): never {
    throw Object.assign(new Error(message), { status, expose: true, ...(code ? { code } : {}) });
}

export async function assertRoomModerationAccess(roomId: string, actorId: string) {
    if (!Types.ObjectId.isValid(roomId)) failure(400, "Invalid room ID.");
    const room = await Room.findById(roomId).select("_id roomCreator active").lean();
    if (!room) failure(404, "Room not found.");
    const isOwner = String(room.roomCreator) === String(actorId);
    if (!isOwner) {
        const [flagEnabled, isModerator] = await Promise.all([
            User.exists({ _id: actorId, "featureFlags.moderators": true }),
            RoomModerator.exists({
                roomId: room._id,
                userId: actorId,
                status: "accepted",
            }),
        ]);
        if (!flagEnabled || !isModerator) failure(403, "Not authorized to moderate this room.");
    }
    return room;
}

export async function ownedRequestFilter(requestId: string, actorId: string) {
    if (!Types.ObjectId.isValid(requestId)) failure(404, "Request not found.");
    const request = await Request.findById(requestId).select("roomId");
    if (!request) failure(404, "Request not found.");
    const room = await Room.findById(request.roomId).select("_id roomCreator").lean();
    if (!room) failure(404, "Room not found.");
    const isOwner = String(room.roomCreator) === String(actorId);
    if (!isOwner) {
        const [flagEnabled, isModerator] = await Promise.all([
            User.exists({ _id: actorId, "featureFlags.moderators": true }),
            RoomModerator.exists({
                roomId: room._id,
                userId: actorId,
                status: "accepted",
            }),
        ]);
        if (!flagEnabled || !isModerator) failure(403, "Not authorized to update this request.");
    }
    return { _id: request._id, roomId: room._id };
}

export async function transitionRequestStatus(requestId: string, ownerId: string, to: Status) {
    const filter = await ownedRequestFilter(requestId, ownerId);
    return withQueueAdmission(String(filter.roomId), async () => {
        const original = await Request.findOne(filter);
        if (!original) failure(404, "Request not found.");
        const unchanged = (request: typeof original) => ({ request, changed: false, demoted: [] });
        if (original.status === to) return unchanged(original);
        if (!transitions[original.status as Status]?.includes(to)) failure(409, "Invalid request status transition.");

        if (to !== "playing") {
            const request = await Request.findOneAndUpdate({ ...filter, status: original.status }, {
                $set: { status: to, ...(to === "played" ? { completedAt: new Date() } : {}) },
                $unset: { demotedRequestId: 1 },
            }, { returnDocument: "after" });
            if (request) return { request, changed: true, demoted: [] };
            const current = await Request.findOne(filter);
            if (current?.status === to) return unchanged(current);
            failure(409, "Request changed. Please try again.");
        }

        const demoted: (typeof original)[] = [];
        for (let attempt = 0; attempt <= 2; attempt++) {
            // A replay uses a pending re-request, or a new row, never the played original.
            const target = original.status === "played"
                ? await Request.findOne({ roomId: filter.roomId, "track.spotifyTrackId": original.track.spotifyTrackId, status: { $in: ["pending", "playing"] } })
                : await Request.findOne(filter);
            if (target?.status === "playing") return { request: target, changed: false, demoted };
            if (target && target.status !== "pending") failure(409, "Request changed. Please try again.");
            const changedAt = new Date();
            const previous = await Request.find({ roomId: filter.roomId, status: "playing", ...(target ? { _id: { $ne: target._id } } : {}) });
            if (previous.length) {
                await Request.updateMany({ _id: { $in: previous.map((row) => row._id) }, roomId: filter.roomId, status: "playing" }, {
                    $set: { status: "played", completedAt: changedAt },
                    $unset: { demotedRequestId: 1 },
                });
                demoted.push(...await Request.find({ _id: { $in: previous.map((row) => row._id) }, status: "played", completedAt: changedAt }));
            }
            const demotedRequestId = demoted.length === 1 ? demoted[0]!._id : null;
            try {
                const request = target
                    ? await Request.findOneAndUpdate({ _id: target._id, roomId: filter.roomId, status: "pending" }, {
                        $set: { status: "playing", playedAt: changedAt, completedAt: null, ...(demotedRequestId ? { demotedRequestId } : {}) },
                        ...(!demotedRequestId ? { $unset: { demotedRequestId: 1 } } : {}),
                    }, { returnDocument: "after" })
                    : await Request.create({
                        roomId: filter.roomId,
                        track: original.toObject().track,
                        status: "playing",
                        playedAt: changedAt,
                        votes: 0,
                        requestedBy: null,
                        replayOf: original._id,
                        ...(demotedRequestId ? { demotedRequestId } : {}),
                    });
                if (request) return { request, changed: true, demoted };
            } catch (error) {
                // Either another playback won or a guest re-requested the replayed track.
                if ((error as { code?: number }).code !== 11000) throw error;
            }
        }
        failure(409, "The queue changed. Please try again.");
    });
}

export type UndoPlayingResult = {
    roomId: Types.ObjectId;
    request: RequestDocument | null;
    removedRequestId?: string;
    changed: boolean;
    deleted: boolean;
    restored: RequestDocument | null;
};

/**
 * Undo "Mark as Playing": reverts a playing request back to pending (or removes a
 * synthetic replay row along with its votes), and restores the track that mark-playing
 * demoted if it has not changed or been re-queued in the meantime.
 */
export async function undoRequestPlaying(requestId: string, ownerId: string): Promise<UndoPlayingResult> {
    const filter = await ownedRequestFilter(requestId, ownerId);
    return withQueueAdmission(String(filter.roomId), async () => {
        const target = await Request.findOne(filter).select("+demotedRequestId");
        if (!target) failure(404, "Request not found.");
        if (target.status === "pending") {
            return { roomId: filter.roomId, request: target, changed: false, deleted: false, restored: null };
        }
        if (target.status !== "playing") failure(409, "Only a playing request can be undone.");

        const demotedId = target.demotedRequestId;
        let previous: RequestDocument | null = null;
        if (demotedId) {
            const candidate = await Request.findOne({ _id: demotedId, roomId: filter.roomId });
            const demotedAt = target.playedAt?.getTime();
            if (
                !candidate
                || candidate.status !== "played"
                || demotedAt === undefined
                || candidate.completedAt?.getTime() !== demotedAt
            ) {
                failure(409, "The previous request can no longer be restored.");
            }
            const conflicting = await Request.exists({
                roomId: filter.roomId,
                "track.spotifyTrackId": candidate.track.spotifyTrackId,
                status: { $in: ["pending", "playing"] },
                _id: { $nin: [target._id, candidate._id] },
            });
            if (conflicting) failure(409, "Can't undo because the previous song is queued again.");
            previous = candidate;
        }

        const isReplay = Boolean(target.replayOf);
        const targetState = isReplay
            ? await Request.findOneAndUpdate(
                { _id: target._id, roomId: filter.roomId, status: "playing" },
                // Park the synthetic replay out of active slots before restoring `previous`,
                // so a failed restore can still put it back to playing without losing it.
                { $set: { status: "played", completedAt: new Date() } },
                { returnDocument: "after" },
            )
            : await Request.findOneAndUpdate(
                { _id: target._id, roomId: filter.roomId, status: "playing" },
                { $set: { status: "pending", playedAt: null, completedAt: null }, $unset: { demotedRequestId: 1 } },
                { returnDocument: "after" },
            );

        if (!targetState) {
            const current = await Request.findOne(filter);
            if (!current) failure(404, "Request not found.");
            if (current.status === "pending") {
                return { roomId: filter.roomId, request: current, changed: false, deleted: false, restored: null };
            }
            failure(409, "Only a playing request can be undone.");
        }

        const compensateTarget = async () => {
            await Request.updateOne(
                { _id: target._id, roomId: filter.roomId },
                {
                    $set: {
                        status: "playing",
                        playedAt: target.playedAt,
                        completedAt: null,
                        ...(demotedId ? { demotedRequestId: demotedId } : {}),
                    },
                },
            );
        };

        let restored: RequestDocument | null = null;
        if (previous) {
            try {
                restored = await Request.findOneAndUpdate(
                    { _id: previous._id, roomId: filter.roomId, status: "played", completedAt: previous.completedAt },
                    { $set: { status: "playing", completedAt: null } },
                    { returnDocument: "after" },
                );
                if (!restored) {
                    await compensateTarget();
                    failure(409, "The previous request can no longer be restored.");
                }
            } catch (error) {
                if ((error as { status?: number }).status !== 409) await compensateTarget();
                if ((error as { code?: number }).code === 11000) failure(409, "The queue changed. Please try again.");
                throw error;
            }
        }

        if (isReplay) {
            const deleted = await Request.findOneAndDelete({ _id: target._id, roomId: filter.roomId, status: "played" });
            if (!deleted) {
                if (restored && previous) {
                    await Request.updateOne(
                        { _id: restored._id, roomId: filter.roomId, status: "playing" },
                        { $set: { status: "played", completedAt: previous.completedAt } },
                    );
                }
                await compensateTarget();
                failure(409, "Request changed. Please try again.");
            }
            await Vote.deleteMany({ requestId: target._id });
            return {
                roomId: filter.roomId,
                request: null,
                removedRequestId: String(target._id),
                changed: true,
                deleted: true,
                restored,
            };
        }

        return { roomId: filter.roomId, request: targetState, changed: true, deleted: false, restored };
    });
}

/**
 * Reject a pending request with an optional reason. Releases the active-track slot
 * while keeping the rejected record so guest re-request spam can be blocked.
 */
export async function rejectRequest(requestId: string, actorId: string, reason: string | null = null) {
    const filter = await ownedRequestFilter(requestId, actorId);
    return withQueueAdmission(String(filter.roomId), async () => {
        const original = await Request.findOne(filter);
        if (!original) failure(404, "Request not found.");
        if (original.status === "rejected") {
            return { request: original, changed: false };
        }
        if (original.status !== "pending") {
            failure(409, "Only pending requests can be rejected.");
        }

        const now = new Date();
        const updated = await Request.findOneAndUpdate(
            { ...filter, status: "pending" },
            {
                $set: {
                    status: "rejected",
                    rejectedReason: reason,
                    rejectedAt: now,
                },
                $unset: { demotedRequestId: 1 },
            },
            { returnDocument: "after" },
        );
        if (updated) return { request: updated, changed: true };
        const current = await Request.findOne(filter);
        if (current?.status === "rejected") return { request: current, changed: false };
        failure(409, "Request changed. Please try again.");
    });
}

/**
 * Restore a rejected request back to pending if the room is still active
 * and no duplicate active track exists in the queue.
 */
export async function restoreRequest(requestId: string, actorId: string) {
    const filter = await ownedRequestFilter(requestId, actorId);
    return withQueueAdmission(String(filter.roomId), async () => {
        const room = await Room.findById(filter.roomId).select("active").lean();
        if (!room) failure(404, "Room not found.");
        if (!room.active) failure(409, "This room has ended and cannot restore requests.", "ROOM_ENDED");

        const original = await Request.findOne(filter);
        if (!original) failure(404, "Request not found.");
        if (original.status === "pending") {
            return { request: original, changed: false };
        }
        if (original.status !== "rejected") {
            failure(409, "Only rejected requests can be restored.");
        }

        const conflict = await Request.exists({
            roomId: filter.roomId,
            "track.spotifyTrackId": original.track.spotifyTrackId,
            status: { $in: ["pending", "playing"] },
            _id: { $ne: original._id },
        });
        if (conflict) failure(409, "This song is already in the active queue.", "TRACK_ALREADY_QUEUED");

        try {
            const updated = await Request.findOneAndUpdate(
                { ...filter, status: "rejected" },
                {
                    $set: {
                        status: "pending",
                        rejectedReason: null,
                        rejectedAt: null,
                    },
                },
                { returnDocument: "after" },
            );
            if (updated) return { request: updated, changed: true };
        } catch (error) {
            if ((error as { code?: number }).code === 11000) {
                failure(409, "This song is already in the active queue.", "TRACK_ALREADY_QUEUED");
            }
            throw error;
        }
        const current = await Request.findOne(filter);
        if (current?.status === "pending") return { request: current, changed: false };
        failure(409, "Request changed. Please try again.");
    });
}

import { Types } from "mongoose";
import Request from "../models/request.model.js";
import Room from "../models/room.model.js";
import Vote from "../models/vote.model.js";

export const MAX_ROOM_PENDING = 200;
export const DEFAULT_MAX_PENDING_PER_GUEST = 5;

function failure(status: number, message: string, code?: string): never {
    throw Object.assign(new Error(message), { status, expose: true, ...(code ? { code } : {}) });
}

export async function castVote(requestId: string, guestId: string) {
    const existing = await Request.findById(requestId);
    if (!existing) failure(404, "Request not found.");
    const room = await Room.findById(existing.roomId).select("active");
    if (!room) failure(404, "Room not found.");
    if (!room.active) failure(409, "This room has ended and is no longer accepting votes.", "ROOM_ENDED");
    if (!["pending", "playing"].includes(existing.status)) failure(409, "This request is no longer in the queue.");
    try {
        await Vote.create({ requestId, roomId: existing.roomId, guestId });
    } catch (error) {
        if ((error as { code?: number }).code !== 11000) throw error;
        return { request: await Request.findById(requestId) ?? existing, alreadyVoted: true };
    }
    const request = await Request.findOneAndUpdate({ _id: requestId, status: { $in: ["pending", "playing"] } }, { $inc: { votes: 1 } }, { returnDocument: "after" });
    if (!request) {
        await Vote.deleteOne({ requestId, guestId });
        failure(409, "The queue changed. Please try again.");
    }
    return { request, alreadyVoted: false };
}

export async function removeVote(requestId: string, guestId: string) {
    if (!Types.ObjectId.isValid(requestId)) failure(404, "Request not found.");
    const existing = await Request.findById(requestId).select("roomId");
    if (!existing) failure(404, "Request not found.");

    return withQueueAdmission(String(existing.roomId), async () => {
        const current = await Request.findById(requestId);
        if (!current) failure(404, "Request not found.");
        const room = await Room.findById(current.roomId).select("active").lean();
        if (!room) failure(404, "Room not found.");
        if (!room.active) failure(409, "This room has ended and is no longer accepting votes.", "ROOM_ENDED");
        if (current.status !== "pending") failure(409, "Votes can only be removed from pending requests.");

        const deletedVote = await Vote.findOneAndDelete({ requestId: current._id, guestId });
        if (!deletedVote) {
            return { request: null, voteNotFound: true as const };
        }

        let updated = await Request.findOneAndUpdate(
            { _id: current._id, status: "pending", votes: { $gt: 0 } },
            { $inc: { votes: -1 } },
            { returnDocument: "after" },
        );
        if (!updated) {
            updated = await Request.findOne({ _id: current._id, status: "pending" });
        }
        if (!updated) {
            failure(409, "The queue changed. Please try again.");
        }
        return { request: updated, voteNotFound: false as const };
    });
}

// Sway runs one server instance. Serialize admissions so concurrent count checks
// cannot overfill a room or a guest's pending submissions. Votes need no lock.
const admissions = new Map<string, Promise<void>>();
export async function withQueueAdmission<T>(roomId: string, write: () => Promise<T>): Promise<T> {
    const previous = admissions.get(roomId) ?? Promise.resolve();
    let release!: () => void;
    const current = new Promise<void>((resolve) => { release = resolve; });
    admissions.set(roomId, current);
    await previous;
    try { return await write(); }
    finally {
        release();
        if (admissions.get(roomId) === current) admissions.delete(roomId);
    }
}

// The room cap applies to everyone; the per-guest cap does not apply to the room's DJ.
export async function checkQueueCapacity(
    roomId: string,
    guestId: string,
    { roomOwner = false, maxPendingPerGuest }: { roomOwner?: boolean; maxPendingPerGuest?: number } = {},
) {
    if (await Request.countDocuments({ roomId, status: "pending" }) >= MAX_ROOM_PENDING) {
        failure(409, "This room's queue is full. Please try again after a track is played.", "ROOM_QUEUE_FULL");
    }
    if (!roomOwner) {
        let limit = maxPendingPerGuest;
        if (limit === undefined) {
            const room = await Room.findById(roomId).select("maxPendingPerGuest").lean();
            limit = room?.maxPendingPerGuest ?? DEFAULT_MAX_PENDING_PER_GUEST;
        }
        if (await Request.countDocuments({ roomId, guestId, status: "pending" }) >= limit) {
            failure(
                409,
                limit === 5
                    ? "You already have five pending requests in this room."
                    : `You already have ${limit} pending requests in this room.`,
                "GUEST_QUEUE_LIMIT",
            );
        }
    }
}

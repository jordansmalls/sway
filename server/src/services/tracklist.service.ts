import mongoose, { type Types } from "mongoose";
import Crate from "../models/crate.model";
import CrateTrack from "../models/crate-track.model";
import Request from "../models/request.model";
import Room from "../models/room.model";
import Tracklist from "../models/tracklist.model";
import User from "../models/user.model";

export class TracklistValidationError extends Error {
    constructor(message: string) {
        super(message);
        this.name = "TracklistValidationError";
    }
}

export class TracklistNotFoundError extends Error {
    constructor(message = "Tracklist not found.") {
        super(message);
        this.name = "TracklistNotFoundError";
    }
}

export class TracklistForbiddenError extends Error {
    constructor(message = "You are not authorized to modify this tracklist.") {
        super(message);
        this.name = "TracklistForbiddenError";
    }
}

const MAX_TRACKLIST_TRACKS = 300;

type TrackInput = {
    title: string;
    artist: string;
    bpm: number | null;
    key: string | null;
    note: string | null;
    spotifyTrackId: string | null;
    spotifyLink: string | null;
    albumArtUrl: string | null;
};

type TracklistInput = {
    title?: string;
    description?: string;
    visibility?: "private" | "public";
    tracks?: TrackInput[];
};

const OBJECT_ID_PATTERN = /^[a-fA-F0-9]{24}$/;
const isValidObjectId = (value: unknown): value is string =>
    typeof value === "string" && OBJECT_ID_PATTERN.test(value);

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === "object" && value !== null && !Array.isArray(value);

const optionalString = (value: unknown, field: string, maxLength?: number): string | null => {
    if (value === undefined || value === null) return null;
    if (typeof value !== "string") throw new TracklistValidationError(`${field} must be a string or null.`);
    const trimmed = value.trim();
    if (maxLength !== undefined && trimmed.length > maxLength) {
        throw new TracklistValidationError(`${field} cannot exceed ${maxLength} characters.`);
    }
    return trimmed || null;
};

const optionalHttpUrl = (value: unknown, field: string, maxLength = 2048): string | null => {
    const trimmed = optionalString(value, field, maxLength);
    if (!trimmed) return null;
    try {
        const parsed = new URL(trimmed);
        if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
            throw new TracklistValidationError(`${field} must be an http or https URL.`);
        }
        return trimmed;
    } catch (err) {
        if (err instanceof TracklistValidationError) throw err;
        throw new TracklistValidationError(`${field} must be a valid http or https URL.`);
    }
};

const normalizeTracks = (value: unknown): TrackInput[] => {
    if (!Array.isArray(value)) throw new TracklistValidationError("Tracks must be an array.");
    if (value.length > 300) throw new TracklistValidationError("A tracklist can contain at most 300 tracks.");
    return value.map((entry, index) => {
        if (!isRecord(entry)) throw new TracklistValidationError(`Track ${index + 1} must be an object.`);
        const title = typeof entry.title === "string" ? entry.title.trim() : "";
        const artist = typeof entry.artist === "string" ? entry.artist.trim() : "";
        if (!title || title.length > 200) throw new TracklistValidationError(`Track ${index + 1} needs a title of 1 to 200 characters.`);
        if (!artist || artist.length > 200) throw new TracklistValidationError(`Track ${index + 1} needs an artist of 1 to 200 characters.`);

        let bpm: number | null = null;
        if (entry.bpm !== undefined && entry.bpm !== null) {
            if (typeof entry.bpm !== "number" || !Number.isFinite(entry.bpm) || entry.bpm < 1 || entry.bpm > 400) {
                throw new TracklistValidationError(`Track ${index + 1} BPM must be a finite number between 1 and 400.`);
            }
            bpm = entry.bpm;
        }

        return {
            title,
            artist,
            bpm,
            key: optionalString(entry.key, `Track ${index + 1} key`, 16),
            note: optionalString(entry.note, `Track ${index + 1} note`, 500),
            spotifyTrackId: optionalString(entry.spotifyTrackId, `Track ${index + 1} Spotify track ID`, 64),
            spotifyLink: optionalHttpUrl(entry.spotifyLink, `Track ${index + 1} Spotify link`),
            albumArtUrl: optionalHttpUrl(entry.albumArtUrl, `Track ${index + 1} album art URL`),
        };
    });
};

const normalizeInput = (value: unknown, partial: boolean): TracklistInput => {
    if (!isRecord(value)) throw new TracklistValidationError("The request body must be an object.");
    const result: TracklistInput = {};

    if (!partial || Object.hasOwn(value, "title")) {
        const title = typeof value.title === "string" ? value.title.trim() : "";
        if (!title || title.length > 120) throw new TracklistValidationError("Title is required and must be 1 to 120 characters.");
        result.title = title;
    }
    if (Object.hasOwn(value, "description")) {
        if (typeof value.description !== "string") throw new TracklistValidationError("Description must be a string.");
        const description = value.description.trim();
        if (description.length > 1000) throw new TracklistValidationError("Description cannot exceed 1000 characters.");
        result.description = description;
    }
    if (Object.hasOwn(value, "visibility")) {
        if (value.visibility !== "private" && value.visibility !== "public") {
            throw new TracklistValidationError('Visibility must be "private" or "public".');
        }
        result.visibility = value.visibility;
    } else if (!partial) {
        result.visibility = "private";
    }
    if (Object.hasOwn(value, "tracks")) result.tracks = normalizeTracks(value.tracks);
    else if (!partial) result.tracks = [];
    return result;
};

type TracklistVisibility = "private" | "public";

type TracklistSummary = {
    _id: string;
    title: string;
    description: string;
    visibility: TracklistVisibility;
    trackCount: number;
    coverArtUrl: string | null;
    createdAt: Date;
    updatedAt: Date;
};

type PublicTracklistSummary = TracklistSummary & {
    owner: { _id: string; username: string | null };
};

export type RoomTracklistSummary = {
    _id: string;
    roomId: string;
    roomCode: string;
    title: string;
    description: string;
    trackCount: number;
    totalVotes: number;
    coverArtUrl: string | null;
    createdAt: Date;
    updatedAt: Date;
};

const objectIdString = (value: unknown): string => String(value ?? "");
const ownerFrom = (user: any) => ({
    _id: objectIdString(user?._id ?? user),
    username: typeof user?.username === "string" ? user.username : null,
});
const trackRows = (tracks: any[]) => tracks.map((track, index) => ({
    title: String(track.title),
    artist: String(track.artist),
    bpm: typeof track.bpm === "number" ? track.bpm : null,
    key: typeof track.key === "string" ? track.key : null,
    note: typeof track.note === "string" ? track.note : null,
    spotifyTrackId: typeof track.spotifyTrackId === "string" ? track.spotifyTrackId : null,
    spotifyLink: typeof track.spotifyLink === "string" ? track.spotifyLink : null,
    albumArtUrl: typeof track.albumArtUrl === "string" ? track.albumArtUrl : null,
    position: index + 1,
}));
const summary = (tracklist: any): TracklistSummary => {
    const tracks = tracklist.tracks ?? [];
    return {
        _id: objectIdString(tracklist._id),
        title: String(tracklist.title),
        description: String(tracklist.description ?? ""),
        visibility: tracklist.visibility === "public" ? "public" : "private",
        trackCount: tracks.length,
        coverArtUrl: tracks.find((track: any) => typeof track.albumArtUrl === "string" && track.albumArtUrl)?.albumArtUrl ?? null,
        createdAt: tracklist.createdAt,
        updatedAt: tracklist.updatedAt,
    };
};
const publicSummary = (tracklist: any): PublicTracklistSummary => ({
    ...summary(tracklist),
    owner: ownerFrom(tracklist.userId),
});

export const serializeTracklist = (tracklist: any, viewerId?: string) => {
    const owner = ownerFrom(tracklist.userId);
    return {
        ...summary(tracklist),
        owner,
        tracks: trackRows(tracklist.tracks ?? []),
        isOwner: Boolean(viewerId && viewerId === owner._id),
    };
};

const populateOwner = { path: "userId", select: "username" };
const summaryProjection = "title description visibility userId createdAt updatedAt tracks.albumArtUrl";

const safeOptionalHttpUrl = (value: unknown, maxLength = 2048): string | null => {
    if (typeof value !== "string") return null;
    const trimmed = value.trim();
    if (!trimmed || trimmed.length > maxLength) return null;
    try {
        const parsed = new URL(trimmed);
        if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
        return trimmed;
    } catch {
        return null;
    }
};

const normalizeMetadataOverrides = (
    body: unknown,
    defaults: { title: string; description: string },
): { title: string; description: string; visibility: TracklistVisibility } => {
    let payload: Record<string, unknown> = {};
    if (body !== undefined && body !== null) {
        if (!isRecord(body)) {
            throw new TracklistValidationError("The request body must be an object.");
        }
        payload = body;
    }

    let title = defaults.title.trim().slice(0, 120);
    if (Object.hasOwn(payload, "title") && payload.title !== undefined) {
        const raw = typeof payload.title === "string" ? payload.title.trim() : "";
        if (!raw || raw.length > 120) {
            throw new TracklistValidationError("Title is required and must be 1 to 120 characters.");
        }
        title = raw;
    }
    if (!title) {
        title = "Untitled Tracklist";
    }

    let description = defaults.description.trim().slice(0, 1000);
    if (Object.hasOwn(payload, "description") && payload.description !== undefined) {
        if (typeof payload.description !== "string") {
            throw new TracklistValidationError("Description must be a string.");
        }
        const trimmed = payload.description.trim();
        if (trimmed.length > 1000) {
            throw new TracklistValidationError("Description cannot exceed 1000 characters.");
        }
        description = trimmed;
    }

    let visibility: TracklistVisibility = "private";
    if (Object.hasOwn(payload, "visibility") && payload.visibility !== undefined) {
        if (payload.visibility !== "private" && payload.visibility !== "public") {
            throw new TracklistValidationError('Visibility must be "private" or "public".');
        }
        visibility = payload.visibility;
    } else if (Object.hasOwn(payload, "isPublic") && payload.isPublic !== undefined) {
        if (typeof payload.isPublic !== "boolean") {
            throw new TracklistValidationError("isPublic must be a boolean.");
        }
        visibility = payload.isPublic ? "public" : "private";
    }

    return { title, description, visibility };
};

const parsePublicLimit = (value: unknown): number => {
    let parsed = Number.NaN;
    if (typeof value === "number") parsed = value;
    else if (typeof value === "string" && /^\d+$/.test(value.trim())) parsed = Number(value.trim());
    if (!Number.isInteger(parsed) || parsed < 1) return 50;
    return Math.min(parsed, 50);
};

const parsePublicCursorCondition = async (
    rawCursor: unknown,
): Promise<Record<string, unknown> | null> => {
    if (typeof rawCursor !== "string") return null;
    const trimmed = rawCursor.trim();
    if (!trimmed) return null;

    const pipeIndex = trimmed.indexOf("|");
    if (pipeIndex > 0) {
        const datePart = trimmed.slice(0, pipeIndex);
        const idPart = trimmed.slice(pipeIndex + 1);
        const parsedMs = Date.parse(datePart);
        if (!Number.isNaN(parsedMs) && isValidObjectId(idPart)) {
            const cursorDate = new Date(parsedMs);
            const cursorId = new mongoose.Types.ObjectId(idPart);
            return {
                $or: [
                    { updatedAt: { $lt: cursorDate } },
                    { updatedAt: cursorDate, _id: { $lt: cursorId } },
                ],
            };
        }
        throw new TracklistValidationError("Invalid cursor parameter.");
    }

    if (isValidObjectId(trimmed)) {
        const cursorId = new mongoose.Types.ObjectId(trimmed);
        const anchor = await Tracklist.findById(cursorId).select("updatedAt").lean();
        if (anchor?.updatedAt) {
            return {
                $or: [
                    { updatedAt: { $lt: anchor.updatedAt } },
                    { updatedAt: anchor.updatedAt, _id: { $lt: cursorId } },
                ],
            };
        }
        return { _id: { $lt: cursorId } };
    }

    const parsedMs = Date.parse(trimmed);
    if (!Number.isNaN(parsedMs)) {
        return { updatedAt: { $lt: new Date(parsedMs) } };
    }

    throw new TracklistValidationError("Invalid cursor parameter.");
};

export const createTracklist = async (user: { _id: Types.ObjectId | string; username?: string | null }, body: unknown) => {
    const input = normalizeInput(body, false);
    const tracklist = await Tracklist.create({ ...input, userId: user._id });
    return serializeTracklist({ ...tracklist.toObject(), userId: user }, String(user._id));
};

export const createTracklistFromRoom = async (
    user: { _id: Types.ObjectId | string; username?: string | null },
    roomId: string,
    body?: unknown,
) => {
    if (!isValidObjectId(roomId)) {
        throw new TracklistValidationError("Room ID is invalid.");
    }

    const room = await Room.findById(roomId).select("roomCreator roomName roomDescription").lean();
    if (!room) {
        throw new TracklistNotFoundError("Room not found.");
    }
    if (String(room.roomCreator) !== String(user._id)) {
        throw new TracklistForbiddenError("You are not authorized to create a tracklist from this room.");
    }

    const metadata = normalizeMetadataOverrides(body, {
        title: `${room.roomName} Tracklist`,
        description: String(room.roomDescription ?? ""),
    });

    const playedRequests = await Request.find({ roomId: room._id, status: "played" })
        .sort({ playedAt: 1, createdAt: 1, _id: 1 })
        .limit(MAX_TRACKLIST_TRACKS)
        .lean();

    const tracks: TrackInput[] = playedRequests.map((entry) => ({
        title: String(entry.track.title ?? "").trim().slice(0, 200) || "Untitled",
        artist: String(entry.track.artist ?? "").trim().slice(0, 200) || "Unknown Artist",
        bpm: null,
        key: null,
        note: null,
        spotifyTrackId:
            typeof entry.track.spotifyTrackId === "string" && entry.track.spotifyTrackId.trim()
                ? entry.track.spotifyTrackId.trim().slice(0, 64)
                : null,
        spotifyLink: safeOptionalHttpUrl(entry.track.spotifyLink),
        albumArtUrl: safeOptionalHttpUrl(entry.track.albumArtUrl),
    }));

    const tracklist = await Tracklist.create({
        userId: user._id,
        title: metadata.title,
        description: metadata.description,
        visibility: metadata.visibility,
        tracks,
    });

    return serializeTracklist({ ...tracklist.toObject(), userId: user }, String(user._id));
};

export const createTracklistFromCrate = async (
    user: { _id: Types.ObjectId | string; username?: string | null },
    crateId: string,
    body?: unknown,
) => {
    if (!isValidObjectId(crateId)) {
        throw new TracklistValidationError("Crate ID is invalid.");
    }

    const crate = await Crate.findById(crateId).select("userId name").lean();
    if (!crate) {
        throw new TracklistNotFoundError("Crate not found.");
    }
    if (String(crate.userId) !== String(user._id)) {
        throw new TracklistForbiddenError("You are not authorized to create a tracklist from this crate.");
    }

    const metadata = normalizeMetadataOverrides(body, {
        title: String(crate.name ?? "").trim() || "Crate Tracklist",
        description: "",
    });

    const crateTracks = await CrateTrack.find({ crateId: crate._id, userId: user._id })
        .sort({ position: 1, _id: 1 })
        .limit(MAX_TRACKLIST_TRACKS)
        .lean();

    const tracks: TrackInput[] = crateTracks.map((entry) => {
        const rawKey =
            (typeof entry.camelotKey === "string" && entry.camelotKey.trim()) ||
            (typeof entry.musicalKey === "string" && entry.musicalKey.trim()) ||
            "";
        const spotifyTrackId =
            typeof entry.spotifyTrackId === "string" && entry.spotifyTrackId.trim()
                ? entry.spotifyTrackId.trim().slice(0, 64)
                : null;
        return {
            title: String(entry.title ?? "").trim().slice(0, 200) || "Untitled",
            artist: String(entry.artist ?? "").trim().slice(0, 200) || "Unknown Artist",
            bpm:
                typeof entry.bpm === "number" &&
                Number.isFinite(entry.bpm) &&
                entry.bpm >= 1 &&
                entry.bpm <= 400
                    ? entry.bpm
                    : null,
            key: rawKey ? rawKey.slice(0, 16) : null,
            note:
                typeof entry.comment === "string" && entry.comment.trim()
                    ? entry.comment.trim().slice(0, 500)
                    : null,
            spotifyTrackId,
            spotifyLink: spotifyTrackId
                ? `https://open.spotify.com/track/${encodeURIComponent(spotifyTrackId)}`
                : null,
            albumArtUrl: null,
        };
    });

    const tracklist = await Tracklist.create({
        userId: user._id,
        title: metadata.title,
        description: metadata.description,
        visibility: metadata.visibility,
        tracks,
    });

    return serializeTracklist({ ...tracklist.toObject(), userId: user }, String(user._id));
};

export const listOwnTracklists = async (userId: Types.ObjectId | string) => {
    const rows = await Tracklist.find({ userId }).select(summaryProjection).sort({ updatedAt: -1, _id: -1 }).lean();
    return rows.map((row) => summary(row));
};

export const listOwnRoomTracklists = async (userId: Types.ObjectId | string): Promise<RoomTracklistSummary[]> => {
    const rooms = await Room.find({ roomCreator: userId, active: false })
        .select("roomName roomDescription roomCode createdAt updatedAt")
        .sort({ updatedAt: -1, _id: -1 })
        .lean();
    if (rooms.length === 0) return [];

    const playedStats = await Request.aggregate<{
        _id: Types.ObjectId;
        trackCount: number;
        totalVotes: number;
        coverArtUrls: (string | null | undefined)[];
    }>([
        {
            $match: {
                roomId: { $in: rooms.map((room) => room._id) },
                status: "played",
            },
        },
        {
            $addFields: {
                hasPlayedAt: { $cond: [{ $ne: ["$playedAt", null] }, 1, 0] },
            },
        },
        { $sort: { hasPlayedAt: -1, playedAt: 1, createdAt: 1, _id: 1 } },
        {
            $group: {
                _id: "$roomId",
                trackCount: { $sum: 1 },
                totalVotes: { $sum: "$votes" },
                coverArtUrls: { $push: "$track.albumArtUrl" },
            },
        },
    ]);

    const statsByRoom = new Map(
        playedStats.map((entry) => [
            objectIdString(entry._id),
            {
                trackCount: entry.trackCount,
                totalVotes: entry.totalVotes,
                coverArtUrl:
                    entry.coverArtUrls.find((url): url is string => typeof url === "string" && url.trim().length > 0) ??
                    null,
            },
        ]),
    );

    return rooms.map((room) => {
        const id = objectIdString(room._id);
        const stats = statsByRoom.get(id);
        return {
            _id: id,
            roomId: id,
            roomCode: String(room.roomCode),
            title: String(room.roomName),
            description: String(room.roomDescription ?? ""),
            trackCount: stats?.trackCount ?? 0,
            totalVotes: stats?.totalVotes ?? 0,
            coverArtUrl: stats?.coverArtUrl ?? null,
            createdAt: room.createdAt,
            updatedAt: room.updatedAt,
        };
    });
};

export const listPublicTracklists = async (
    options: { q?: unknown; username?: unknown; limit?: unknown; cursor?: unknown } = {},
): Promise<{
    tracklists: PublicTracklistSummary[];
    nextCursor: string | null;
    hasMore: boolean;
}> => {
    const cursorCondition = await parsePublicCursorCondition(options.cursor);

    const filter: Record<string, unknown> = { visibility: "public" };
    if (typeof options.username === "string" && options.username.trim()) {
        const user = await User.findOne({ username: options.username.trim().toLowerCase() }).select("_id").lean();
        if (!user) return { tracklists: [], nextCursor: null, hasMore: false };
        filter.userId = user._id;
    }

    const andConditions: Record<string, unknown>[] = [];
    if (typeof options.q === "string") {
        const trimmed = options.q.trim().slice(0, 100);
        if (trimmed) {
            const escaped = trimmed.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
            const regex = new RegExp(escaped, "i");
            andConditions.push({
                $or: [
                    { title: regex },
                    { description: regex },
                    { "tracks.title": regex },
                    { "tracks.artist": regex },
                ],
            });
        }
    }
    if (cursorCondition) {
        andConditions.push(cursorCondition);
    }
    if (andConditions.length > 0) {
        filter.$and = andConditions;
    }

    const limit = parsePublicLimit(options.limit);
    const rows = await Tracklist.find(filter)
        .select(summaryProjection)
        .populate(populateOwner)
        .sort({ updatedAt: -1, _id: -1 })
        .limit(limit + 1)
        .lean();

    const hasMore = rows.length > limit;
    const pageRows = hasMore ? rows.slice(0, limit) : rows;
    const lastRow = pageRows[pageRows.length - 1];
    const nextCursor =
        hasMore && lastRow
            ? `${new Date(lastRow.updatedAt).toISOString()}|${String(lastRow._id)}`
            : null;

    return {
        tracklists: pageRows.map((row) => publicSummary(row)),
        nextCursor,
        hasMore,
    };
};

export const getTracklist = async (id: string, viewerId?: string) => {
    if (!isValidObjectId(id)) return null;
    const row = await Tracklist.findById(id).populate(populateOwner).lean();
    if (!row) return null;
    const owner = ownerFrom(row.userId);
    if (row.visibility !== "public" && (!viewerId || owner._id !== viewerId)) return null;
    return serializeTracklist(row, viewerId);
};

export const updateTracklist = async (id: string, viewerId: Types.ObjectId | string, body: unknown) => {
    if (!isValidObjectId(id)) throw new TracklistNotFoundError();
    const row = await Tracklist.findById(id);
    if (!row) throw new TracklistNotFoundError();
    if (String(row.userId) !== String(viewerId)) throw new TracklistForbiddenError();
    const input = normalizeInput(body, true);
    if (input.title !== undefined) row.title = input.title;
    if (input.description !== undefined) row.description = input.description;
    if (input.visibility !== undefined) row.visibility = input.visibility;
    if (input.tracks !== undefined) row.tracks = input.tracks as typeof row.tracks;
    await row.save();
    await row.populate(populateOwner);
    return serializeTracklist(row, String(viewerId));
};

export const deleteTracklist = async (id: string, viewerId: Types.ObjectId | string) => {
    if (!isValidObjectId(id)) throw new TracklistNotFoundError();
    const row = await Tracklist.findById(id);
    if (!row) throw new TracklistNotFoundError();
    if (String(row.userId) !== String(viewerId)) throw new TracklistForbiddenError();
    await row.deleteOne();
    return String(row._id);
};

import mongoose from "mongoose";
import User from "../models/user.model";
import Room from "../models/room.model";
import Request from "../models/request.model";
import Vote from "../models/vote.model";
import { getLiveGuestCount } from "../services/room-presence";
import { fetchMostPlayedTracks } from "./global.controller";
import { popularTracks } from "../utils/popular.tracks";

const validateAnalyticsUser = async (userId: string, authenticatedUser?: any): Promise<any> => {
    if (!userId || !mongoose.Types.ObjectId.isValid(userId)) {
        return {
            status: 400,
            body: {
                success: false,
                error: "Invalid Credentials: invalid user ID",
                message: "We're having trouble, please try again.",
            },
        };
    }

    if (authenticatedUser?._id && String(authenticatedUser._id) === userId) {
        return { user: { _id: authenticatedUser._id } };
    }

    const user = await User.findById(userId).select("_id").lean();

    if (!user) {
        return {
            status: 404,
            body: {
                success: false,
                error: "Resource not found",
                message: "User not found.",
            },
        };
    }

    return { user };
};

const fetchUserRoomIds = async (userId: any): Promise<any[]> => {
    const rooms = await Room.find({ roomCreator: userId }).select("_id").lean();
    return rooms.map((room) => room._id);
};

const requestActivityRanges = {
    "7d": { days: 7, interval: "day" },
    "30d": { days: 30, interval: "day" },
    "90d": { days: 90, interval: "day" },
    "6m": { days: 182, interval: "week" },
    "1y": { days: 365, interval: "month" },
} as const;

const startOfUtcBucket = (date: Date, interval: "day" | "week" | "month") => {
    const bucket = new Date(date);
    bucket.setUTCHours(0, 0, 0, 0);

    if (interval === "week") {
        bucket.setUTCDate(bucket.getUTCDate() - bucket.getUTCDay());
    } else if (interval === "month") {
        bucket.setUTCDate(1);
    }

    return bucket;
};

const nextUtcBucket = (date: Date, interval: "day" | "week" | "month") => {
    const next = new Date(date);

    if (interval === "day") next.setUTCDate(next.getUTCDate() + 1);
    if (interval === "week") next.setUTCDate(next.getUTCDate() + 7);
    if (interval === "month") next.setUTCMonth(next.getUTCMonth() + 1);

    return next;
};

/**
 * @desc    Request activity over time for one user's rooms
 * @route   GET /api/analytics/:userId/request-activity?range=7d
 * @access  PRIVATE
 */
export const requestActivity = async (req: any, res: any) => {
    const { userId } = req.params;
    const range = String(req.query.range ?? "30d") as keyof typeof requestActivityRanges | "all";

    try {
        let targetUserId = req.user._id;

        if (req.user._id.toString() !== userId) {
            const validation = await validateAnalyticsUser(userId, req.user);

            if (validation.status) {
                return res.status(validation.status).json(validation.body);
            }

            if (!req.user.admin) {
                return res.status(403).json({
                    success: false,
                    error: "Forbidden: not authorized",
                    message: "You are not authorized to view these analytics.",
                });
            }

            targetUserId = validation.user._id;
        }

        const fixedRangeConfig = range === "all" ? null : requestActivityRanges[range];

        if (range !== "all" && !fixedRangeConfig) {
            return res.status(400).json({
                success: false,
                error: "Invalid range",
                message: "Range must be one of: 7d, 30d, 90d, 6m, 1y, or all.",
            });
        }

        const roomIds = await fetchUserRoomIds(targetUserId);
        const endDate = new Date();
        let interval: "day" | "week" | "month";
        let rawStartDate: Date;

        if (range === "all") {
            const earliestRequest = roomIds.length
                ? await Request.findOne({ roomId: { $in: roomIds } })
                    .select("createdAt")
                    .sort({ createdAt: 1 })
                    .lean()
                : null;
            rawStartDate = earliestRequest?.createdAt
                ? new Date(earliestRequest.createdAt)
                : new Date(endDate);
            const historyDays = Math.max(
                1,
                Math.ceil((endDate.getTime() - rawStartDate.getTime()) / 86_400_000),
            );
            interval = historyDays <= 90 ? "day" : historyDays <= 730 ? "week" : "month";
        } else {
            interval = fixedRangeConfig!.interval;
            rawStartDate = new Date(endDate);
            rawStartDate.setUTCDate(rawStartDate.getUTCDate() - (fixedRangeConfig!.days - 1));
        }

        const startDate = startOfUtcBucket(rawStartDate, interval);

        const activity = roomIds.length
            ? await Request.aggregate([
                {
                    $match: {
                        roomId: { $in: roomIds },
                        $or: [
                            { createdAt: { $gte: startDate } },
                            { playedAt: { $gte: startDate } },
                        ],
                    },
                },
                {
                    $facet: {
                        received: [
                            { $match: { createdAt: { $gte: startDate } } },
                            {
                                $group: {
                                    _id: {
                                        $dateTrunc: {
                                            date: "$createdAt",
                                            unit: interval,
                                            timezone: "UTC",
                                            ...(interval === "week" ? { startOfWeek: "sunday" } : {}),
                                        },
                                    },
                                    count: { $sum: 1 },
                                },
                            },
                        ],
                        played: [
                            { $match: { status: "played", playedAt: { $gte: startDate } } },
                            {
                                $group: {
                                    _id: {
                                        $dateTrunc: {
                                            date: "$playedAt",
                                            unit: interval,
                                            timezone: "UTC",
                                            ...(interval === "week" ? { startOfWeek: "sunday" } : {}),
                                        },
                                    },
                                    count: { $sum: 1 },
                                },
                            },
                        ],
                    },
                },
            ])
            : [{ received: [], played: [] }];

        const receivedByDate = new Map(
            activity[0].received.map((item: any) => [new Date(item._id).toISOString().slice(0, 10), item.count]),
        );
        const playedByDate = new Map(
            activity[0].played.map((item: any) => [new Date(item._id).toISOString().slice(0, 10), item.count]),
        );
        const data: Array<{ date: string; requestsReceived: number; requestsPlayed: number }> = [];

        for (
            let bucket = new Date(startDate);
            bucket <= endDate;
            bucket = nextUtcBucket(bucket, interval)
        ) {
            const date = bucket.toISOString().slice(0, 10);
            data.push({
                date,
                requestsReceived: Number(receivedByDate.get(date) ?? 0),
                requestsPlayed: Number(playedByDate.get(date) ?? 0),
            });
        }

        return res.status(200).json({
            success: true,
            range,
            interval,
            data,
        });
    } catch (err) {
        req.log.error({ err }, "There was an error fetching request activity");
        return res.status(500).json({
            success: false,
            error: "Internal Server Error",
            message: "We're having trouble loading request activity, please try again soon.",
        });
    }
};

const songGroupStage = {
    $group: {
        _id: "$track.spotifyTrackId",
        title: { $first: "$track.title" },
        artist: { $first: "$track.artist" },
        albumArtUrl: { $first: "$track.albumArtUrl" },
        spotifyLink: { $first: "$track.spotifyLink" },
        spotifyURI: { $first: "$track.spotifyURI" },
        // Latest known flag: ignore missing/non-bool values so an outage row doesn't erase an earlier flag.
        // $max compares `at` first and works on MongoDB 5.0, unlike $top.
        explicit: {
            $max: {
                $cond: [
                    { $eq: [{ $type: "$track.explicit" }, "bool"] },
                    { at: "$createdAt", value: "$track.explicit" },
                    null,
                ],
            },
        },
        requestCount: { $sum: 1 },
        playCount: {
            $sum: { $cond: [{ $eq: ["$status", "played"] }, 1, 0] },
        },
        totalVotes: { $sum: "$votes" },
        latestRequestedAt: { $max: "$createdAt" },
        latestPlayedAt: { $max: "$playedAt" },
    },
};

const songProjectStage = {
    $project: {
        _id: 0,
        spotifyTrackId: "$_id",
        title: 1,
        artist: 1,
        albumArtUrl: 1,
        spotifyLink: 1,
        spotifyURI: 1,
        // Unknown (legacy rows) is left off rather than sent as null
        explicit: { $ifNull: ["$explicit.value", "$$REMOVE"] },
        requestCount: 1,
        playCount: 1,
        totalVotes: 1,
        latestRequestedAt: 1,
        latestPlayedAt: 1,
    },
};

const aggregateSongsForUser = async (userId: any, match: any, sort: any, limit = 10): Promise<any[]> => {
    const roomIds = await fetchUserRoomIds(userId);

    if (!roomIds.length) {
        return [];
    }

    return Request.aggregate([
        {
            $match: {
                roomId: { $in: roomIds },
                ...match,
            },
        },
        songGroupStage,
        { $sort: sort },
        { $limit: limit },
        songProjectStage,
    ]);
};

export interface AnalyticsSummaryData {
    totals: {
        roomsHosted: number;
        requestsReceived: number;
        requestsPlayed: number;
    };
    mostPlayedArtists: Array<{ artist: string; playCount: number }>;
    mostRequestedSongs: any[];
    mostPlayedSongs: any[];
    mostUpvotedSongs: any[];
}

export const fetchAnalyticsSummaryForUser = async (
    userId: mongoose.Types.ObjectId | string,
    options: { includeArtists?: boolean } = {},
): Promise<AnalyticsSummaryData> => {
    const { includeArtists = true } = options;
    const roomIds = await fetchUserRoomIds(userId);
    const roomsHosted = roomIds.length;

    if (!roomsHosted) {
        return {
            totals: {
                roomsHosted: 0,
                requestsReceived: 0,
                requestsPlayed: 0,
            },
            mostPlayedArtists: [],
            mostRequestedSongs: [],
            mostPlayedSongs: [],
            mostUpvotedSongs: [],
        };
    }

    const facetStages: Record<string, any[]> = {
        totals: [
            {
                $group: {
                    _id: null,
                    requestsReceived: { $sum: 1 },
                    requestsPlayed: {
                        $sum: { $cond: [{ $eq: ["$status", "played"] }, 1, 0] },
                    },
                },
            },
        ],
        mostRequestedSongs: [
            songGroupStage,
            { $sort: { requestCount: -1, totalVotes: -1, title: 1 } },
            { $limit: 10 },
            songProjectStage,
        ],
        mostPlayedSongs: [
            { $match: { status: "played" } },
            songGroupStage,
            { $sort: { playCount: -1, totalVotes: -1, title: 1 } },
            { $limit: 10 },
            songProjectStage,
        ],
        mostUpvotedSongs: [
            songGroupStage,
            { $sort: { totalVotes: -1, requestCount: -1, title: 1 } },
            { $limit: 10 },
            songProjectStage,
        ],
    };

    if (includeArtists) {
        facetStages.mostPlayedArtists = [
            { $match: { status: "played" } },
            {
                $group: {
                    _id: "$track.artist",
                    playCount: { $sum: 1 },
                },
            },
            { $sort: { playCount: -1, _id: 1 } },
            { $limit: 5 },
            {
                $project: {
                    _id: 0,
                    artist: "$_id",
                    playCount: 1,
                },
            },
        ];
    }

    const [result] = await Request.aggregate([
        { $match: { roomId: { $in: roomIds } } },
        { $facet: facetStages },
    ]);

    const totalsRow = result?.totals?.[0];

    return {
        totals: {
            roomsHosted,
            requestsReceived: totalsRow?.requestsReceived ?? 0,
            requestsPlayed: totalsRow?.requestsPlayed ?? 0,
        },
        mostPlayedArtists: result?.mostPlayedArtists ?? [],
        mostRequestedSongs: result?.mostRequestedSongs ?? [],
        mostPlayedSongs: result?.mostPlayedSongs ?? [],
        mostUpvotedSongs: result?.mostUpvotedSongs ?? [],
    };
};

/**
 * @desc    Consolidated analytics summary for a user (totals, top artists, top songs)
 * @route   GET /api/analytics/:userId/summary
 * @access  PUBLIC
 */

export const analyticsSummary = async (req: any, res: any) => {
    const { userId } = req.params;

    try {
        const validation = await validateAnalyticsUser(userId, req.user);

        if (validation.status) {
            return res.status(validation.status).json(validation.body);
        }

        const summary = await fetchAnalyticsSummaryForUser(validation.user._id);

        return res.status(200).json({
            success: true,
            ...summary,
        });
    } catch (err) {
        req.log.error({ err }, "There was an error fetching analytics summary");
        return res.status(500).json({
            success: false,
            error: "Internal Server Error",
            message: "We're having trouble, please try again soon.",
        });
    }
};

/**
 * @desc    10 Most Requested Songs
 * @route   GET /api/analytics/:userId/most-requested-songs
 * @access  PUBLIC
 */

export const mostRequestedSongs = async (req: any, res: any) => {
    const { userId } = req.params;

    try {
        const validation = await validateAnalyticsUser(userId, req.user);

        if (validation.status) {
            return res.status(validation.status).json(validation.body);
        }

        const songs = await aggregateSongsForUser(
            validation.user._id,
            {},
            { requestCount: -1, totalVotes: -1, title: 1 },
        );

        return res.status(200).json({
            success: true,
            songs,
        });
    } catch (err) {
        req.log.error({ err }, "There was an error attempting to fetch a user's most requested songs");
        return res.status(500).json({
            success: false,
            error: "Internal Server Error",
            message: "We're having trouble, please try again soon.",
        });
    }
};

/**
 * @desc    10 Most Played Songs
 * @route   GET /api/analytics/:userId/most-played-songs
 * @access  PUBLIC
 */

export const mostPlayedSongs = async (req: any, res: any) => {
    const { userId } = req.params;

    try {
        const validation = await validateAnalyticsUser(userId, req.user);

        if (validation.status) {
            return res.status(validation.status).json(validation.body);
        }

        const songs = await aggregateSongsForUser(
            validation.user._id,
            { status: "played" },
            { playCount: -1, totalVotes: -1, title: 1 },
        );

        return res.status(200).json({
            success: true,
            songs,
        });
    } catch (err) {
        req.log.error({ err }, "There was an error attempting to fetch a user's most played songs");
        return res.status(500).json({
            success: false,
            error: "Internal Server Error",
            message: "We're having trouble, please try again soon.",
        });
    }
};

/**
 * @desc    10 Most Upvoted Songs
 * @route   GET /api/analytics/:userId/most-upvoted-songs
 * @access  PUBLIC
 */

export const mostUpvotedSongs = async (req: any, res: any) => {
    const { userId } = req.params;

    try {
        const validation = await validateAnalyticsUser(userId, req.user);

        if (validation.status) {
            return res.status(validation.status).json(validation.body);
        }

        const songs = await aggregateSongsForUser(
            validation.user._id,
            {},
            { totalVotes: -1, requestCount: -1, title: 1 },
        );

        return res.status(200).json({
            success: true,
            songs,
        });
    } catch (err) {
        req.log.error({ err }, "There was an error attempting to fetch a user's most upvoted songs");
        return res.status(500).json({
            success: false,
            error: "Internal Server Error",
            message: "We're having trouble, please try again soon.",
        });
    }
};

const RECOMMENDED_TRACK_COUNT = 20;
const MIN_UNIQUE_PLAYED_FOR_PERSONAL = 20;

/**
 * @desc    20 Recommended Tracks: the DJ's most played songs once they have 20+ unique plays,
 *          otherwise Sway's most played songs, topped up with a curated pop list
 * @route   GET /api/analytics/:userId/recommended-tracks
 * @access  PUBLIC
 */

export const recommendedTracks = async (req: any, res: any) => {
    const { userId } = req.params;

    try {
        const validation = await validateAnalyticsUser(userId, req.user);

        if (validation.status) {
            return res.status(validation.status).json(validation.body);
        }

        const personalSongs = await aggregateSongsForUser(
            validation.user._id,
            { status: "played" },
            { playCount: -1, latestPlayedAt: -1, title: 1 },
            RECOMMENDED_TRACK_COUNT,
        );

        if (personalSongs.length >= MIN_UNIQUE_PLAYED_FOR_PERSONAL) {
            return res.status(200).json({ success: true, source: "personal", tracks: personalSongs });
        }

        const globalTracks = (await fetchMostPlayedTracks()).map(({ _id, ...track }) => track);
        const seen = new Set(globalTracks.map((track) => track.spotifyTrackId));
        const tracks = [
            ...globalTracks,
            ...popularTracks.filter((track) => !seen.has(track.spotifyTrackId)),
        ].slice(0, RECOMMENDED_TRACK_COUNT);

        return res.status(200).json({
            success: true,
            source: globalTracks.length ? "global" : "popular",
            tracks,
        });
    } catch (err) {
        req.log.error({ err }, "There was an error attempting to fetch a user's recommended tracks");
        return res.status(500).json({
            success: false,
            error: "Internal Server Error",
            message: "We're having trouble, please try again soon.",
        });
    }
};

/**
 * @desc    Room attendance (turnout, peak concurrent) vs request engagement across a DJ's rooms
 * @route   GET /api/analytics/:userId/attendance
 * @access  PRIVATE
 */
export const roomAttendance = async (req: any, res: any) => {
    const { userId } = req.params;

    try {
        const validation = await validateAnalyticsUser(userId, req.user);

        if (validation.status) {
            return res.status(validation.status).json(validation.body);
        }

        if (req.user._id.toString() !== userId && !req.user.admin) {
            return res.status(403).json({
                success: false,
                error: "Forbidden: not authorized",
                message: "You are not authorized to view these analytics.",
            });
        }

        const rooms = await Room.find({ roomCreator: validation.user._id })
            .select("roomName roomCode active uniqueGuests peakConcurrentGuests createdAt")
            .sort({ createdAt: -1 })
            .lean();

        if (!rooms.length) {
            return res.status(200).json({
                success: true,
                summary: {
                    totalUniqueGuests: 0,
                    averageGuestsPerRoom: 0,
                    highestPeakConcurrent: 0,
                    engagementRate: 0,
                    requestsPerGuest: 0,
                    trackedRooms: 0,
                },
                rooms: [],
            });
        }

        const roomIds = rooms.map((room) => room._id);
        const [requestMetrics, voteEngagement] = await Promise.all([
            Request.aggregate([
                { $match: { roomId: { $in: roomIds } } },
                {
                    $group: {
                        _id: "$roomId",
                        requestsReceived: { $sum: 1 },
                        requestsPlayed: {
                            $sum: { $cond: [{ $eq: ["$status", "played"] }, 1, 0] },
                        },
                        totalVotes: { $sum: "$votes" },
                    },
                },
            ]),
            Vote.aggregate([
                { $match: { roomId: { $in: roomIds } } },
                { $group: { _id: { roomId: "$roomId", guestId: "$guestId" } } },
                { $group: { _id: "$_id.roomId", engagedGuests: { $sum: 1 } } },
            ]),
        ]);

        const requestsByRoom = new Map(
            requestMetrics.map((item: any) => [String(item._id), item]),
        );
        const engagedByRoom = new Map(
            voteEngagement.map((item: any) => [String(item._id), Number(item.engagedGuests ?? 0)]),
        );

        let totalUniqueGuests = 0;
        let highestPeakConcurrent = 0;
        let trackedRooms = 0;
        let trackedRequests = 0;
        let trackedEngaged = 0;

        const roomStats = rooms.map((room) => {
            const roomId = String(room._id);
            const liveGuests = room.active ? getLiveGuestCount(roomId) : 0;
            const uniqueGuests = Math.max(room.uniqueGuests ?? 0, liveGuests);
            const peakConcurrentGuests = Math.max(room.peakConcurrentGuests ?? 0, liveGuests);
            const reqStats = requestsByRoom.get(roomId);
            const requestsReceived = Number(reqStats?.requestsReceived ?? 0);
            const requestsPlayed = Number(reqStats?.requestsPlayed ?? 0);
            const totalVotes = Number(reqStats?.totalVotes ?? 0);
            const engagedGuests = engagedByRoom.get(roomId) ?? 0;

            totalUniqueGuests += uniqueGuests;
            if (peakConcurrentGuests > highestPeakConcurrent) {
                highestPeakConcurrent = peakConcurrentGuests;
            }
            if (uniqueGuests > 0) {
                trackedRooms += 1;
                trackedRequests += requestsReceived;
                trackedEngaged += Math.min(engagedGuests, uniqueGuests);
            }

            return {
                _id: roomId,
                roomName: room.roomName,
                roomCode: room.roomCode,
                active: room.active,
                createdAt: room.createdAt,
                liveGuests,
                uniqueGuests,
                peakConcurrentGuests,
                requestsReceived,
                requestsPlayed,
                totalVotes,
                engagedGuests,
                requestsPerGuest:
                    uniqueGuests > 0 ? Number((requestsReceived / uniqueGuests).toFixed(2)) : 0,
            };
        });

        const recentRooms = roomStats.slice(0, 12).reverse();

        return res.status(200).json({
            success: true,
            summary: {
                totalUniqueGuests,
                averageGuestsPerRoom:
                    trackedRooms > 0 ? Number((totalUniqueGuests / trackedRooms).toFixed(1)) : 0,
                highestPeakConcurrent,
                engagementRate:
                    totalUniqueGuests > 0
                        ? Math.min(100, Math.round((trackedEngaged / totalUniqueGuests) * 100))
                        : 0,
                requestsPerGuest:
                    totalUniqueGuests > 0
                        ? Number((trackedRequests / totalUniqueGuests).toFixed(2))
                        : 0,
                trackedRooms,
            },
            rooms: recentRooms,
        });
    } catch (err) {
        req.log.error({ err }, "There was an error fetching room attendance analytics");
        return res.status(500).json({
            success: false,
            error: "Internal Server Error",
            message: "We're having trouble loading room attendance analytics, please try again soon.",
        });
    }
};

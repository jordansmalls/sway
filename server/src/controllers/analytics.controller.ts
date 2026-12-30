import mongoose from "mongoose";
import User from "../models/user.model";
import Room from "../models/room.model";
import Request from "../models/request.model";
import Vote from "../models/vote.model";
import CrateTrack from "../models/crate-track.model";
import { getLiveGuestCount } from "../services/room-presence";
import {
    computeCrateOverlapForPlayedTracks,
    filterTracksMissingFromLibrary,
    type CrateOverlapSummary,
} from "../services/library-import.service";
import { TtlCache } from "../utils/ttl-cache";
import { fetchMostPlayedTracks } from "./global.controller";
import { popularTracks } from "../utils/popular.tracks";

const ANALYTICS_SUMMARY_CACHE_TTL_MS = 60_000;
const ANALYTICS_SUMMARY_CACHE_MAX_ENTRIES = 500;
const ANALYTICS_OVERVIEW_CACHE_TTL_MS = 60_000;
const ANALYTICS_OVERVIEW_CACHE_MAX_ENTRIES = 500;

const analyticsSummaryCache = new TtlCache<string, AnalyticsSummaryData>({
    maxEntries: ANALYTICS_SUMMARY_CACHE_MAX_ENTRIES,
    ttlMs: ANALYTICS_SUMMARY_CACHE_TTL_MS,
    bypassInTest: true,
});

const analyticsOverviewCache = new TtlCache<string, AnalyticsOverviewData>({
    maxEntries: ANALYTICS_OVERVIEW_CACHE_MAX_ENTRIES,
    ttlMs: ANALYTICS_OVERVIEW_CACHE_TTL_MS,
    bypassInTest: true,
});

export const invalidateAnalyticsSummaryCache = (userId: mongoose.Types.ObjectId | string) => {
    const prefix = `${String(userId)}:`;
    analyticsSummaryCache.deleteByPrefix(prefix);
    analyticsOverviewCache.deleteByPrefix(prefix);
};

export const clearAnalyticsSummaryCache = () => {
    analyticsSummaryCache.clear();
    analyticsOverviewCache.clear();
};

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

export interface AnalyticsSummaryTotals {
    roomsHosted: number;
    requestsReceived: number;
    requestsPlayed: number;
    totalDurationMs: number;
    totalMinutesPlayed: number;
    trackedPlayedCount: number;
    crateOverlap?: CrateOverlapSummary;
}

export interface AnalyticsSummaryData {
    totals: AnalyticsSummaryTotals;
    mostPlayedArtists: Array<{ artist: string; playCount: number }>;
    mostRequestedSongs: any[];
    mostPlayedSongs: any[];
    mostUpvotedSongs: any[];
}

export const fetchAnalyticsSummaryForUser = async (
    userId: mongoose.Types.ObjectId | string,
    options: { includeArtists?: boolean; includeCrateOverlap?: boolean } = {},
): Promise<AnalyticsSummaryData> => {
    const { includeArtists = true, includeCrateOverlap = includeArtists } = options;
    const cacheKey = `${String(userId)}:${includeArtists ? "1" : "0"}${
        includeCrateOverlap !== includeArtists ? `:${includeCrateOverlap ? "1" : "0"}` : ""
    }`;

    return analyticsSummaryCache.getOrLoad(cacheKey, () =>
        computeAnalyticsSummaryForUser(userId, { includeArtists, includeCrateOverlap }),
    );
};

const computeAnalyticsSummaryForUser = async (
    userId: mongoose.Types.ObjectId | string,
    options: { includeArtists: boolean; includeCrateOverlap: boolean },
): Promise<AnalyticsSummaryData> => {
    const { includeArtists, includeCrateOverlap } = options;
    const roomIds = await fetchUserRoomIds(userId);
    const roomsHosted = roomIds.length;

    if (!roomsHosted) {
        const crateOverlap = includeCrateOverlap
            ? {
                  hasLibrary: Boolean(await CrateTrack.exists({ userId })),
                  matchedPlayedCount: 0,
                  totalPlayedCount: 0,
                  percentage: null,
              }
            : undefined;

        return {
            totals: {
                roomsHosted: 0,
                requestsReceived: 0,
                requestsPlayed: 0,
                totalDurationMs: 0,
                totalMinutesPlayed: 0,
                trackedPlayedCount: 0,
                ...(crateOverlap ? { crateOverlap } : {}),
            },
            mostPlayedArtists: [],
            mostRequestedSongs: [],
            mostPlayedSongs: [],
            mostUpvotedSongs: [],
        };
    }

    const validPlayedDurationCondition = {
        $and: [
            { $eq: ["$status", "played"] },
            { $isNumber: "$track.durationMs" },
            { $gt: ["$track.durationMs", 0] },
        ],
    };

    const facetStages: Record<string, any[]> = {
        totals: [
            {
                $group: {
                    _id: null,
                    requestsReceived: { $sum: 1 },
                    requestsPlayed: {
                        $sum: { $cond: [{ $eq: ["$status", "played"] }, 1, 0] },
                    },
                    totalDurationMs: {
                        $sum: {
                            $cond: [validPlayedDurationCondition, "$track.durationMs", 0],
                        },
                    },
                    trackedPlayedCount: {
                        $sum: {
                            $cond: [validPlayedDurationCondition, 1, 0],
                        },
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

    if (includeCrateOverlap) {
        facetStages.playedTrackPairs = [
            { $match: { status: "played" } },
            {
                $group: {
                    _id: {
                        title: "$track.title",
                        artist: "$track.artist",
                    },
                    playCount: { $sum: 1 },
                },
            },
            {
                $project: {
                    _id: 0,
                    title: "$_id.title",
                    artist: "$_id.artist",
                    playCount: 1,
                },
            },
        ];
    }

    const [aggregateRows, hasLibraryDoc] = await Promise.all([
        Request.aggregate([
            { $match: { roomId: { $in: roomIds } } },
            { $facet: facetStages },
        ]),
        includeCrateOverlap ? CrateTrack.exists({ userId }) : Promise.resolve(null),
    ]);

    const result = aggregateRows[0];
    const totalsRow = result?.totals?.[0];
    const totalDurationMs = Math.round(Number(totalsRow?.totalDurationMs ?? 0));
    const totalMinutesPlayed = Math.round(totalDurationMs / 60_000);
    const trackedPlayedCount = Number(totalsRow?.trackedPlayedCount ?? 0);

    const crateOverlap = includeCrateOverlap
        ? await computeCrateOverlapForPlayedTracks(
              userId,
              result?.playedTrackPairs ?? [],
              { precheckedHasLibrary: Boolean(hasLibraryDoc) },
          )
        : undefined;

    return {
        totals: {
            roomsHosted,
            requestsReceived: totalsRow?.requestsReceived ?? 0,
            requestsPlayed: totalsRow?.requestsPlayed ?? 0,
            totalDurationMs,
            totalMinutesPlayed,
            trackedPlayedCount,
            ...(crateOverlap ? { crateOverlap } : {}),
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

export type AnalyticsOverviewRange = "7d" | "30d" | "90d" | "all";

export interface AnalyticsOverviewMetrics {
    totalRooms: number;
    totalRequests: number;
    totalPlayedRequests: number;
    totalVotes: number;
    playRate: number;
    totalMinutesPlayed: number;
}

export interface AnalyticsMetricDelta {
    current: number;
    previous: number;
    change: number;
    percentChange: number | null;
}

export interface AnalyticsOverviewDeltas {
    rooms: AnalyticsMetricDelta;
    requests: AnalyticsMetricDelta;
    playedRequests: AnalyticsMetricDelta;
    votes: AnalyticsMetricDelta;
    minutesPlayed: AnalyticsMetricDelta;
}

export interface AnalyticsOverviewData {
    range: AnalyticsOverviewRange;
    period: {
        start: string | null;
        end: string;
        previousStart: string | null;
        previousEnd: string | null;
    };
    current: AnalyticsOverviewMetrics;
    previous: AnalyticsOverviewMetrics | null;
    deltas: AnalyticsOverviewDeltas | null;
}

const OVERVIEW_RANGE_DAYS: Record<Exclude<AnalyticsOverviewRange, "all">, number> = {
    "7d": 7,
    "30d": 30,
    "90d": 90,
};

const VALID_OVERVIEW_RANGES = new Set<AnalyticsOverviewRange>(["7d", "30d", "90d", "all"]);
const CRATE_GAPS_LIMIT = 50;

const authorizePrivateAnalyticsUser = async (
    req: any,
    userId: string,
): Promise<{ status?: number; body?: any; user?: { _id: any } }> => {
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

    if (req.user._id.toString() === userId) {
        return { user: { _id: req.user._id } };
    }

    if (!req.user.admin) {
        return {
            status: 403,
            body: {
                success: false,
                error: "Forbidden: not authorized",
                message: "You are not authorized to view these analytics.",
            },
        };
    }

    return validateAnalyticsUser(userId, req.user);
};

const buildOverviewMetrics = (
    totalRooms: number,
    row?: {
        totalRequests?: number;
        totalPlayedRequests?: number;
        totalVotes?: number;
        totalDurationMs?: number;
    },
): AnalyticsOverviewMetrics => {
    const totalRequests = Number(row?.totalRequests ?? 0);
    const totalPlayedRequests = Number(row?.totalPlayedRequests ?? 0);
    const totalVotes = Number(row?.totalVotes ?? 0);
    const totalDurationMs = Math.round(Number(row?.totalDurationMs ?? 0));
    const totalMinutesPlayed = Math.round(totalDurationMs / 60_000);
    const playRate =
        totalRequests > 0 ? Math.round((totalPlayedRequests / totalRequests) * 1000) / 10 : 0;

    return {
        totalRooms,
        totalRequests,
        totalPlayedRequests,
        totalVotes,
        playRate,
        totalMinutesPlayed,
    };
};

const buildMetricDelta = (current: number, previous: number): AnalyticsMetricDelta => {
    const change = current - previous;
    const percentChange =
        previous > 0 ? Math.round((change / previous) * 1000) / 10 : null;
    return {
        current,
        previous,
        change,
        percentChange,
    };
};

const computeAnalyticsOverviewForUser = async (
    userId: mongoose.Types.ObjectId | string,
    range: AnalyticsOverviewRange,
): Promise<AnalyticsOverviewData> => {
    const now = new Date();
    const rooms = await Room.find({ roomCreator: userId }).select("_id createdAt").lean();
    const roomIds = rooms.map((room) => room._id);

    const validPlayedDurationCondition = {
        $and: [
            { $eq: ["$status", "played"] },
            { $isNumber: "$track.durationMs" },
            { $gt: ["$track.durationMs", 0] },
        ],
    };

    const overviewGroupStage = {
        $group: {
            _id: null,
            totalRequests: { $sum: 1 },
            totalPlayedRequests: {
                $sum: { $cond: [{ $eq: ["$status", "played"] }, 1, 0] },
            },
            totalVotes: { $sum: { $ifNull: ["$votes", 0] } },
            totalDurationMs: {
                $sum: { $cond: [validPlayedDurationCondition, "$track.durationMs", 0] },
            },
        },
    };

    if (range === "all") {
        const rows = roomIds.length
            ? await Request.aggregate([
                  { $match: { roomId: { $in: roomIds } } },
                  overviewGroupStage,
              ])
            : [];

        return {
            range,
            period: {
                start: null,
                end: now.toISOString(),
                previousStart: null,
                previousEnd: null,
            },
            current: buildOverviewMetrics(rooms.length, rows[0]),
            previous: null,
            deltas: null,
        };
    }

    const periodMs = OVERVIEW_RANGE_DAYS[range] * 86_400_000;
    const currentEnd = now;
    const currentStart = new Date(currentEnd.getTime() - periodMs);
    const previousStart = new Date(currentStart.getTime() - periodMs);
    const previousEnd = currentStart;

    let currentRooms = 0;
    let previousRooms = 0;
    for (const room of rooms) {
        const createdMs = new Date(room.createdAt).getTime();
        if (createdMs >= currentStart.getTime() && createdMs <= currentEnd.getTime()) {
            currentRooms += 1;
        } else if (createdMs >= previousStart.getTime() && createdMs < currentStart.getTime()) {
            previousRooms += 1;
        }
    }

    let currentRow: any;
    let previousRow: any;

    if (roomIds.length > 0) {
        const faceted = await Request.aggregate([
            {
                $match: {
                    roomId: { $in: roomIds },
                    createdAt: { $gte: previousStart, $lte: currentEnd },
                },
            },
            {
                $facet: {
                    current: [
                        { $match: { createdAt: { $gte: currentStart } } },
                        overviewGroupStage,
                    ],
                    previous: [
                        { $match: { createdAt: { $lt: currentStart } } },
                        overviewGroupStage,
                    ],
                },
            },
        ]);
        currentRow = faceted[0]?.current?.[0];
        previousRow = faceted[0]?.previous?.[0];
    }

    const current = buildOverviewMetrics(currentRooms, currentRow);
    const previous = buildOverviewMetrics(previousRooms, previousRow);

    return {
        range,
        period: {
            start: currentStart.toISOString(),
            end: currentEnd.toISOString(),
            previousStart: previousStart.toISOString(),
            previousEnd: previousEnd.toISOString(),
        },
        current,
        previous,
        deltas: {
            rooms: buildMetricDelta(current.totalRooms, previous.totalRooms),
            requests: buildMetricDelta(current.totalRequests, previous.totalRequests),
            playedRequests: buildMetricDelta(
                current.totalPlayedRequests,
                previous.totalPlayedRequests,
            ),
            votes: buildMetricDelta(current.totalVotes, previous.totalVotes),
            minutesPlayed: buildMetricDelta(
                current.totalMinutesPlayed,
                previous.totalMinutesPlayed,
            ),
        },
    };
};

/**
 * @desc    Unified analytics overview with period-over-period deltas
 * @route   GET /api/analytics/:userId/overview?range=7d|30d|90d|all
 * @access  PRIVATE
 */
export const analyticsOverview = async (req: any, res: any) => {
    const { userId } = req.params;

    try {
        const auth = await authorizePrivateAnalyticsUser(req, userId);
        if (auth.status) {
            return res.status(auth.status).json(auth.body);
        }

        const rawRange = req.query.range;
        let range: AnalyticsOverviewRange;
        if (rawRange === undefined || rawRange === "") {
            range = "30d";
        } else if (
            typeof rawRange === "string" &&
            VALID_OVERVIEW_RANGES.has(rawRange as AnalyticsOverviewRange)
        ) {
            range = rawRange as AnalyticsOverviewRange;
        } else {
            return res.status(400).json({
                success: false,
                error: "Invalid range",
                message: "Range must be one of: 7d, 30d, 90d, or all.",
            });
        }

        const targetUserId = auth.user!._id;
        const cacheKey = `${String(targetUserId)}:${range}`;
        const overview = await analyticsOverviewCache.getOrLoad(cacheKey, () =>
            computeAnalyticsOverviewForUser(targetUserId, range),
        );

        return res.status(200).json({
            success: true,
            ...overview,
        });
    } catch (err) {
        req.log.error({ err }, "There was an error fetching analytics overview");
        return res.status(500).json({
            success: false,
            error: "Internal Server Error",
            message: "We're having trouble loading analytics overview, please try again soon.",
        });
    }
};

/**
 * @desc    Top requested/played tracks across a DJ's rooms missing from their imported library
 * @route   GET /api/analytics/:userId/crate-gaps
 * @access  PRIVATE
 */
export const crateGaps = async (req: any, res: any) => {
    const { userId } = req.params;

    try {
        const auth = await authorizePrivateAnalyticsUser(req, userId);
        if (auth.status) {
            return res.status(auth.status).json(auth.body);
        }

        const targetUserId = auth.user!._id;
        const [roomIds, hasLibraryDoc] = await Promise.all([
            fetchUserRoomIds(targetUserId),
            CrateTrack.exists({ userId: targetUserId }),
        ]);

        const hasLibrary = Boolean(hasLibraryDoc);

        if (!roomIds.length) {
            return res.status(200).json({
                success: true,
                hasLibrary,
                totalUniqueTracks: 0,
                missingCount: 0,
                gaps: [],
            });
        }

        const aggregatedTracks = await Request.aggregate<{
            spotifyTrackId: string;
            title: string;
            artist: string;
            albumImage: string | null;
            requestCount: number;
            playedCount: number;
            totalVotes: number;
            lastRequestedAt: Date;
        }>([
            { $match: { roomId: { $in: roomIds } } },
            {
                $group: {
                    _id: "$track.spotifyTrackId",
                    title: { $first: "$track.title" },
                    artist: { $first: "$track.artist" },
                    albumImage: { $first: "$track.albumArtUrl" },
                    requestCount: { $sum: 1 },
                    playedCount: {
                        $sum: { $cond: [{ $eq: ["$status", "played"] }, 1, 0] },
                    },
                    totalVotes: { $sum: { $ifNull: ["$votes", 0] } },
                    lastRequestedAt: { $max: "$createdAt" },
                },
            },
            { $sort: { requestCount: -1, totalVotes: -1, lastRequestedAt: -1, title: 1 } },
            {
                $project: {
                    _id: 0,
                    spotifyTrackId: "$_id",
                    title: 1,
                    artist: 1,
                    albumImage: { $ifNull: ["$albumImage", null] },
                    requestCount: 1,
                    playedCount: 1,
                    totalVotes: 1,
                    lastRequestedAt: 1,
                },
            },
        ]);

        const result = await filterTracksMissingFromLibrary(targetUserId, aggregatedTracks, {
            precheckedHasLibrary: hasLibrary,
        });

        return res.status(200).json({
            success: true,
            hasLibrary: result.hasLibrary,
            totalUniqueTracks: aggregatedTracks.length,
            missingCount: result.missing.length,
            gaps: result.missing.slice(0, CRATE_GAPS_LIMIT),
        });
    } catch (err) {
        req.log.error({ err }, "There was an error fetching crate gaps");
        return res.status(500).json({
            success: false,
            error: "Internal Server Error",
            message: "We're having trouble loading crate gaps, please try again soon.",
        });
    }
};

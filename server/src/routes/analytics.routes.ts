import express from "express";
import { publicReadLimiter } from "../middlewares/rate-limiters/public-read.limiter";
import { protect } from "../middlewares/auth.middleware";
import { djLimiter } from "../middlewares/rate-limiters/dj.limiter";
import {
    mostPlayedArtists,
    totalRequestsPlayed,
    totalRequestsReceived,
    totalRoomsHosted,
} from "../controllers/profile.controller";
import {
    analyticsOverview,
    analyticsSummary,
    crateGaps,
    mostPlayedSongs,
    mostRequestedSongs,
    mostUpvotedSongs,
    recommendedTracks,
    requestActivity,
    roomAttendance,
} from "../controllers/analytics.controller";
import {
    generateDeepInsights,
    getDeepInsights,
    getDeepInsightsById,
} from "../controllers/deep-insights.controller";

const router = express.Router();

router.get("/:userId/overview", protect, djLimiter, analyticsOverview);
router.get("/:userId/crate-gaps", protect, djLimiter, crateGaps);
router.get("/:userId/request-activity", protect, djLimiter, requestActivity);
router.get("/:userId/attendance", protect, djLimiter, roomAttendance);
router.get("/:userId/deep-insights", protect, djLimiter, getDeepInsights);
router.post("/:userId/deep-insights/generate", protect, djLimiter, generateDeepInsights);
router.get("/:userId/deep-insights/:reportId", protect, djLimiter, getDeepInsightsById);

// The public profile page reads these, so they stay public but rate limited per IP.
router.use(publicReadLimiter);

/**
 * @desc    Consolidated analytics summary (totals, top artists, top songs)
 * @route   GET /api/analytics/:userId/summary
 * @access  PUBLIC
 */
router.get("/:userId/summary", analyticsSummary);

/**
 * @desc    Total Rooms/Events Hosted
 * @route   GET /api/analytics/:userId/total-rooms-hosted
 * @access  PUBLIC
 */
router.get("/:userId/total-rooms-hosted", totalRoomsHosted);

/**
 * @desc    Total Requests Received
 * @route   GET /api/analytics/:userId/total-requests-received
 * @access  PUBLIC
 */
router.get("/:userId/total-requests-received", totalRequestsReceived);

/**
 * @desc    Total Requests Played
 * @route   GET /api/analytics/:userId/total-requests-played
 * @access  PUBLIC
 */
router.get("/:userId/total-requests-played", totalRequestsPlayed);

/**
 * @desc    5 Most Played Artists
 * @route   GET /api/analytics/:userId/most-played-artists
 * @access  PUBLIC
 */
router.get("/:userId/most-played-artists", mostPlayedArtists);

/**
 * @desc    10 Most Requested Songs
 * @route   GET /api/analytics/:userId/most-requested-songs
 * @access  PUBLIC
 */
router.get("/:userId/most-requested-songs", mostRequestedSongs);

/**
 * @desc    10 Most Played Songs
 * @route   GET /api/analytics/:userId/most-played-songs
 * @access  PUBLIC
 */
router.get("/:userId/most-played-songs", mostPlayedSongs);

/**
 * @desc    10 Most Upvoted Songs
 * @route   GET /api/analytics/:userId/most-upvoted-songs
 * @access  PUBLIC
 */
router.get("/:userId/most-upvoted-songs", mostUpvotedSongs);

/**
 * @desc    20 Recommended Tracks (personal once a DJ has 20+ unique plays, global/pop otherwise)
 * @route   GET /api/analytics/:userId/recommended-tracks
 * @access  PUBLIC
 */
router.get("/:userId/recommended-tracks", recommendedTracks);

export default router;

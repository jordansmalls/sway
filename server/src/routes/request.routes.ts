import {
    createRequest,
    upvoteRequest,
    unvoteSongRequest,
    withdrawSongRequest,
    markRequestPlaying,
    markRequestPlayed,
    undoRequestPlaying,
    rejectSongRequest,
    restoreSongRequest,
    batchModerateRequests,
    deleteRequest,
    updateRequestBoothMeta,
    fetchRequestDetails,
    fetchRoomRequests,
    filterRequests,
} from "../controllers/request.controller.js";
import express, { type RequestHandler } from "express";
import { identifyRoomOwner, optionalProtect, protect } from "../middlewares/auth.middleware.js";
import { requireModeratorsFlag } from "../middlewares/feature-flag.middleware.js";
import { ensureGuestId } from "../middlewares/guest.middleware.js";
import { guestIpLimiter, voteLimiter } from "../middlewares/rate-limiters/vote.limiter.js";
import { djLimiter } from "../middlewares/rate-limiters/dj.limiter.js";
import { roomReadLimiter } from "../middlewares/rate-limiters/room-read.limiter.js";
const router = express.Router();

// The room's DJ gets the DJ budget instead of the guest limits, which skip them.
const roomOwnerLimiter: RequestHandler = (req, res, next) => (res.locals.roomOwner ? djLimiter(req, res, next) : next());

// === Private Routes === //

/**
 * @desc    Batch delete or reject pending Song Requests in a room
 * @route   PUT /api/requests/batch
 * @access  PRIVATE (host or accepted moderator)
 */
router.put("/batch", protect, djLimiter, batchModerateRequests);

/**
 * @desc    Mark Song Request as Playing
 * @route   PUT /api/requests/:requestId/mark-playing
 * @access  PRIVATE
 */
router.put("/:requestId/mark-playing", protect, djLimiter, markRequestPlaying);

/**
 * @desc    Mark Song Request as Played
 * @route   PUT /api/requests/:requestId/mark-played
 * @access  PRIVATE
 */
router.put("/:requestId/mark-played", protect, djLimiter, markRequestPlayed);

/**
 * @desc    Undo Mark Song Request as Playing
 * @route   PUT /api/requests/:requestId/undo-playing
 * @access  PRIVATE
 */
router.put("/:requestId/undo-playing", protect, djLimiter, undoRequestPlaying);

/**
 * @desc    Reject a pending Song Request with an optional reason
 * @route   PUT /api/requests/:requestId/reject
 * @access  PRIVATE (host or accepted moderator)
 */
router.put("/:requestId/reject", protect, djLimiter, rejectSongRequest);

/**
 * @desc    Restore a rejected Song Request back to pending
 * @route   PUT /api/requests/:requestId/restore
 * @access  PRIVATE (host or accepted moderator)
 */
router.put("/:requestId/restore", protect, djLimiter, restoreSongRequest);

/**
 * @desc    Remove a Song Request
 * @route   DELETE /api/requests/:requestId/delete
 * @access  PRIVATE
 */
router.delete("/:requestId/delete", protect, djLimiter, deleteRequest);

/**
 * @desc    Update private booth note / priority flag on a Song Request
 * @route   PUT /api/requests/:requestId/booth-note
 * @access  PRIVATE (host or accepted moderator)
 */
router.put("/:requestId/booth-note", protect, requireModeratorsFlag, djLimiter, updateRequestBoothMeta);

// === Public Routes === //

/**
 * @desc    Create a Song Request
 * @route   POST /api/requests
 * @access  PUBLIC (the room's DJ skips guest limits and the per-guest pending cap)
 */
router.post("/", ensureGuestId, identifyRoomOwner, guestIpLimiter, voteLimiter, roomOwnerLimiter, createRequest);

/**
 * @desc    Upvote a song
 * @route   PUT /api/requests/vote
 * @access  PUBLIC
 */
router.put("/vote", guestIpLimiter, ensureGuestId, voteLimiter, upvoteRequest);

/**
 * @desc    Remove guest's vote from a pending song
 * @route   DELETE /api/requests/:requestId/vote
 * @access  PUBLIC
 */
router.delete("/:requestId/vote", guestIpLimiter, ensureGuestId, voteLimiter, unvoteSongRequest);

/**
 * @desc    Guest withdraws their own pending song request
 * @route   DELETE /api/requests/:requestId/withdraw
 * @access  PUBLIC
 */
router.delete("/:requestId/withdraw", guestIpLimiter, ensureGuestId, voteLimiter, withdrawSongRequest);

/**
 * @desc    Get Room Requests
 * @route   GET /api/requests/:roomId/requests
 * @access  PUBLIC (includes private booth notes only for host/accepted moderators)
 */
router.get("/:roomId/requests", optionalProtect, ensureGuestId, fetchRoomRequests);

/**
 * @desc    Get Request details
 * @route   GET /api/requests/:requestId
 * @access  PUBLIC
 */
router.get("/:requestId", roomReadLimiter, fetchRequestDetails);

/**
 * @desc    Filter Requests
 * @route   GET /api/requests/:roomId/filter
 * @access  PUBLIC (includes private booth notes only for host/accepted moderators)
 */
router.get("/:roomId/filter", optionalProtect, ensureGuestId, filterRequests);

export default router;

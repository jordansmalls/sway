import { ensureGuestId } from "../middlewares/guest.middleware";
import express from "express";
import { optionalProtect, protect } from "../middlewares/auth.middleware";
import { requireModeratorsFlag } from "../middlewares/feature-flag.middleware";
import {
    createRoom,
    updateRoom,
    goLive,
    joinRoom,
    endRoom,
    deleteRoom,
    fetchRoomRecap,
    generateRoomRecapAi,
    fetchRoomDetails,
    fetchRoomDisplay,
    fetchRoomQrPng,
    fetchRoomRequests,
    fetchRoomPlayedRequests,
    fetchUserLatestRooms,
    fetchActiveRoomSummary,
    purgeExplicitRequests,
} from "../controllers/room.controller";
import {
    acceptRoomModeratorInvite,
    declineRoomModeratorInvite,
    fetchModeratedRooms,
    fetchModeratorMessages,
    inviteRoomModerator,
    listRoomModerators,
    removeRoomModerator,
    sendModeratorMessage,
} from "../controllers/moderator.controller";
import { djLimiter } from "../middlewares/rate-limiters/dj.limiter";
import { publicReadLimiter } from "../middlewares/rate-limiters/public-read.limiter";
import { roomReadLimiter } from "../middlewares/rate-limiters/room-read.limiter";

const router = express.Router();

/**
 * @desc    Create a Room
 * @route   POST /api/rooms
 * @access  PRIVATE
 */
router.post("/", protect, djLimiter, createRoom);

/**
 * @desc    Join a Room
 * @route   POST /api/rooms/join
 * @access  PUBLIC
 */
router.post("/join", roomReadLimiter, ensureGuestId, joinRoom);

/**
 * @desc    End a Room/Make a Room Inactive
 * @route   PUT /api/rooms/end
 * @access  PRIVATE
 */
router.put("/end", protect, djLimiter, endRoom);

/**
 * @desc    Fetch authenticated user's five latest rooms
 * @route   GET /api/rooms/recent
 * @access  PRIVATE
 */
router.get("/recent", protect, djLimiter, fetchUserLatestRooms);

/**
 * @desc    Fetch authenticated user's active room summary
 * @route   GET /api/rooms/active/summary
 * @access  PRIVATE
 */
router.get("/active/summary", protect, djLimiter, fetchActiveRoomSummary);

/**
 * @desc    Fetch authenticated user's moderator invites and moderated rooms
 * @route   GET /api/rooms/moderated
 * @access  PRIVATE (feature-flagged)
 */
router.get("/moderated", protect, requireModeratorsFlag, djLimiter, fetchModeratedRooms);

/**
 * @desc    List a room's host and moderators
 * @route   GET /api/rooms/:roomId/moderators
 * @access  PRIVATE (feature-flagged)
 */
router.get("/:roomId/moderators", protect, requireModeratorsFlag, djLimiter, listRoomModerators);

/**
 * @desc    Invite a user by username to moderate an active room
 * @route   POST /api/rooms/:roomId/moderators/invite
 * @access  PRIVATE (feature-flagged)
 */
router.post("/:roomId/moderators/invite", protect, requireModeratorsFlag, djLimiter, inviteRoomModerator);

/**
 * @desc    Accept a pending moderator invite
 * @route   POST /api/rooms/:roomId/moderators/accept
 * @access  PRIVATE (feature-flagged)
 */
router.post("/:roomId/moderators/accept", protect, requireModeratorsFlag, djLimiter, acceptRoomModeratorInvite);

/**
 * @desc    Decline a pending moderator invite
 * @route   POST /api/rooms/:roomId/moderators/decline
 * @access  PRIVATE (feature-flagged)
 */
router.post("/:roomId/moderators/decline", protect, requireModeratorsFlag, djLimiter, declineRoomModeratorInvite);

/**
 * @desc    Remove a moderator or leave a room's moderator team
 * @route   DELETE /api/rooms/:roomId/moderators/:moderatorUserId
 * @access  PRIVATE (feature-flagged)
 */
router.delete("/:roomId/moderators/:moderatorUserId", protect, requireModeratorsFlag, djLimiter, removeRoomModerator);

/**
 * @desc    Fetch moderator chat messages for a room
 * @route   GET /api/rooms/:roomId/messages
 * @access  PRIVATE (feature-flagged)
 */
router.get("/:roomId/messages", protect, requireModeratorsFlag, djLimiter, fetchModeratorMessages);

/**
 * @desc    Send a moderator chat message in an active room
 * @route   POST /api/rooms/:roomId/messages
 * @access  PRIVATE (feature-flagged)
 */
router.post("/:roomId/messages", protect, requireModeratorsFlag, djLimiter, sendModeratorMessage);

/**
 * @desc    Purge all pending explicit requests from an active room
 * @route   POST /api/rooms/:roomId/purge-explicit
 * @access  PRIVATE (host or accepted moderator)
 */
router.post("/:roomId/purge-explicit", protect, djLimiter, purgeExplicitRequests);

/**
 * @desc    Transition a pre-event room to live mode
 * @route   POST /api/rooms/:roomId/go-live
 * @access  PRIVATE (owner only)
 */
router.post("/:roomId/go-live", protect, djLimiter, goLive);

/**
 * @desc    Update Room Details
 * @route   PUT /api/rooms/:roomId
 * @access  PRIVATE
 */
router.put("/:roomId", protect, djLimiter, updateRoom);

/**
 * @desc    Delete a room
 * @route   DELETE /api/rooms/:roomId
 * @access  PRIVATE
 */
router.delete("/:roomId", protect, djLimiter, deleteRoom);

/**
 * @desc    Fetch Room Recap
 * @route   GET /api/rooms/:roomCode/recap
 * @access  PUBLIC
 */
router.get("/:roomCode/recap", publicReadLimiter, fetchRoomRecap);

/**
 * @desc    Generate or retry Room Recap AI Insight
 * @route   POST /api/rooms/:roomCode/recap/ai
 * @access  PRIVATE
 */
router.post("/:roomCode/recap/ai", protect, djLimiter, generateRoomRecapAi);

/**
 * @desc    Fetch a Room's QR code as a PNG image
 * @route   GET /api/rooms/:roomCode/qr.png
 * @access  PUBLIC
 */
router.get("/:roomCode/qr.png", roomReadLimiter, fetchRoomQrPng);

/**
 * @desc    Fetch single-payload Venue Display data for a room
 * @route   GET /api/rooms/:roomCode/display
 * @access  PUBLIC
 */
router.get("/:roomCode/display", roomReadLimiter, fetchRoomDisplay);

/**
 * @desc    Fetch Room Details
 * @route   GET /api/rooms/:roomCode
 * @access  PUBLIC (includes viewerRole when authenticated)
 */
router.get("/:roomCode", roomReadLimiter, optionalProtect, ensureGuestId, fetchRoomDetails);

/**
 * @desc    Fetch Room's Requests (with spotify links + URIs)
 * @route   GET /api/rooms/:roomCode/fetch/requests
 * @access  PUBLIC
 */
router.get("/:roomCode/fetch/requests", roomReadLimiter, ensureGuestId, fetchRoomRequests);

/**
 * @desc	Fetch a Room's Played Requests (with Spotify Links + URIs)
 * @route	GET /api/rooms/:roomCode/fetch/spotify/played
 * @access	PUBLIC
 */
router.get("/:roomCode/fetch/spotify/played", roomReadLimiter, fetchRoomPlayedRequests);

export default router;

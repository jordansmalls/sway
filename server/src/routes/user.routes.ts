import express from "express";
import { protect } from "../middlewares/auth.middleware";
import {
    updateProfile,
    updatePassword,
    getUserProfile,
    getDefaultDoNotPlay,
    updateDefaultDoNotPlay,
    toggleFeatureFlag,
    deleteAccount,
    fetchUserActiveRoom,
    fetchUserHasActiveRoom,
    fetchUserInactiveRooms,
    fetchUserId,
    fetchPublicProfile,
} from "../controllers/user.controller";
import { djLimiter } from "../middlewares/rate-limiters/dj.limiter";
import { publicReadLimiter } from "../middlewares/rate-limiters/public-read.limiter";

const router = express.Router();

/**
 * @desc    Update user profile
 * @route   PUT /api/users/profile
 * @access  PRIVATE
 */

router.put("/profile", protect, djLimiter, updateProfile);

/**
 * @desc    Update user password
 * @route   POST /api/users/password
 * @access  PRIVATE
 */
router.post("/password", protect, djLimiter, updatePassword);

/**
 * @desc    Get current user profile
 * @route   GET /api/users/me
 * @access  PRIVATE
 */
router.get("/me", protect, djLimiter, getUserProfile);

/**
 * @desc    Get DJ default Do Not Play list
 * @route   GET /api/users/do-not-play
 * @access  PRIVATE
 */
router.get("/do-not-play", protect, djLimiter, getDefaultDoNotPlay);

/**
 * @desc    Update DJ default Do Not Play list
 * @route   PUT /api/users/do-not-play
 * @access  PRIVATE
 */
router.put("/do-not-play", protect, djLimiter, updateDefaultDoNotPlay);

/**
 * @desc    Toggle an account feature flag with an access code
 * @route   POST /api/users/feature-flags/toggle
 * @access  PRIVATE
 */
router.post("/feature-flags/toggle", protect, djLimiter, toggleFeatureFlag);

/**
 * @desc    Delete user account (toggle active prop)
 * @route   DELETE /api/users/profile
 * @access  PRIVATE
 */
router.delete("/profile", protect, djLimiter, deleteAccount);

/**
 * @desc    Fetch User's active room
 * @route   GET /api/users/:userId/rooms/active
 * @access  PUBLIC
 */
router.get("/:userId/rooms/active", publicReadLimiter, fetchUserActiveRoom);

/**
 * @desc    Fetch a User's hasActiveRoom value
 * @route   GET /api/users/:userId/has-active-room
 * @access  PRIVATE
 */
router.get("/:userId/has-active-room", protect, djLimiter, fetchUserHasActiveRoom);

/**
 * @desc    Fetch User Inactive Rooms
 * @route   GET /api/users/:userId/inactive
 * @access  PRIVATE
 */
router.get("/:userId/inactive", protect, djLimiter, fetchUserInactiveRooms);


/**
 * @desc    Fetch User ID
 * @route   GET /api/users/:username/id
 * @access  PUBLIC
 */
router.get("/:username/id", publicReadLimiter, fetchUserId);

/**
 * @desc    Fetch Public Profile with totals and top songs
 * @route   GET /api/users/:username/profile
 * @access  PUBLIC
 */
router.get("/:username/profile", publicReadLimiter, fetchPublicProfile);

export default router;

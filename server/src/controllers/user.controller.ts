import crypto from "node:crypto";
import type { Request as ExpressRequest, Response } from "express";
import mongoose from "mongoose";
import config from "../config/config";
import { hasModeratorsFlag, serializeFeatureFlags } from "../middlewares/feature-flag.middleware";
import Vote from "../models/vote.model";
import RoomVisit from "../models/room-visit.model";
import RoomModerator from "../models/room-moderator.model";
import ModeratorMessage from "../models/moderator-message.model";
import RoomRecap from "../models/room-recap.model";
import Crate from "../models/crate.model";
import CrateTrack from "../models/crate-track.model";
import TrackConnection from "../models/track-connection.model";
import LibraryImport from "../models/library-import.model";
import Tracklist from "../models/tracklist.model";
import DeepInsightsReport from "../models/deep-insights-report.model";
import User from "../models/user.model";
import validator from "validator";
import Room from "../models/room.model";
import Request from "../models/request.model";
import { clearRoomPresence } from "../services/room-presence";
import { clearBoothPresence } from "../services/booth-presence";
import { invalidateLibraryTrendsCache } from "../services/library-import.service";
import { DEFAULT_MAX_PENDING_PER_GUEST } from "../services/guest-votes";
import { sanitizeDoNotPlayInput, serializeDoNotPlay } from "../services/room-guardrails";
import { clearAuthToken } from "../utils/generate.jwt";
import { userHasActiveRoom } from "../utils/user.has.active.room";
import { isDuplicateKeyError } from "../utils/is.duplicate.key.error";
import { TtlCache } from "../utils/ttl-cache";
import { emitRoomEnded } from "./request.controller";
import {
    fetchAnalyticsSummaryForUser,
    invalidateAnalyticsSummaryCache,
    type AnalyticsSummaryTotals,
} from "./analytics.controller";

const PUBLIC_PROFILE_CACHE_TTL_MS = 60_000;
const PUBLIC_PROFILE_CACHE_MAX_ENTRIES = 500;

export interface PublicProfileActiveRoom {
    _id: mongoose.Types.ObjectId;
    roomName: string;
    roomCode: string;
    roomDescription: string;
    allowExplicit: boolean;
    createdAt: Date;
}

interface PublicProfilePayload {
    success: true;
    user: {
        _id: mongoose.Types.ObjectId;
        username: string | null | undefined;
        createdAt: Date;
    };
    activeRoom: PublicProfileActiveRoom | null;
    totals: AnalyticsSummaryTotals;
    songs: {
        mostRequested: any[];
        mostPlayed: any[];
        mostUpvoted: any[];
    };
}

const publicProfileCache = new TtlCache<string, PublicProfilePayload | null>({
    maxEntries: PUBLIC_PROFILE_CACHE_MAX_ENTRIES,
    ttlMs: PUBLIC_PROFILE_CACHE_TTL_MS,
    bypassInTest: true,
});

export const invalidatePublicProfileCache = (username?: string | null) => {
    if (!username) return;
    const normalized = username.trim().toLowerCase();
    if (normalized) {
        publicProfileCache.delete(normalized);
    }
};

export const clearPublicProfileCache = () => {
    publicProfileCache.clear();
};

/**
 * @desc    Update user profile
 * @route   PUT /api/users/profile
 * @access  PRIVATE
 */

export const updateProfile = async (req: ExpressRequest, res: Response) => {
    try {
        let user = req.user;

        if (!user || !user._id) {
            return res.status(404).json({
                success: false,
                error: "Resource not found",
                message: "User not found.",
            });
        }

        const { username: rawUsername, email: rawEmail, currentPassword, accountRole } = req.body ?? {};

        if (rawUsername !== undefined && rawUsername !== null && typeof rawUsername !== "string") {
            return res.status(400).json({
                success: false,
                error: "Invalid Credentials: invalid username",
                message: "Username can only contain letters, numbers, and underscores.",
            });
        }

        if (rawEmail !== undefined && rawEmail !== null && typeof rawEmail !== "string") {
            return res.status(400).json({
                success: false,
                error: "Invalid Credentials: invalid email",
                message: "Please enter a valid email.",
            });
        }

        const username = typeof rawUsername === "string" ? rawUsername : undefined;
        const email = typeof rawEmail === "string" ? rawEmail : undefined;

        // Check if at least one field is provided
        if (!username && !email && accountRole === undefined) {
            return res.status(400).json({
                success: false,
                error: "Invalid Credentials: one field required",
                message: "Please provide at least one field to update your account.",
            });
        }

        if (accountRole !== undefined && accountRole !== "dj" && accountRole !== "moderator") {
            return res.status(400).json({
                success: false,
                error: "Invalid Credentials: invalid account role",
                message: "Account type must be either DJ or Moderator.",
            });
        }

        if (accountRole !== undefined && !hasModeratorsFlag(user)) {
            return res.status(403).json({
                success: false,
                error: "Forbidden: feature not enabled",
                message: "This feature is not enabled for your account.",
            });
        }

        // Validate input if provided
        if (email && !validator.isEmail(email)) {
            return res.status(400).json({
                success: false,
                error: "Invalid Credentials: invalid email",
                message: "Please enter a valid email.",
            });
        }

        if (username && (username.length < 3 || username.length > 20)) {
            return res.status(400).json({
                success: false,
                error: "Invalid Credentials: invalid username length",
                message: "Username must be between 3 and 20 characters.",
            });
        }

        if (username && !/^[a-zA-Z0-9_]+$/.test(username)) {
            return res.status(400).json({
                success: false,
                error: "Invalid Credentials: invalid username",
                message: "Username can only contain letters, numbers, and underscores.",
            });
        }

        // Trim whitespace from inputs
        const trimmedUsername = username?.trim();
        const trimmedEmail = email?.trim();
        const nextUsername = trimmedUsername && trimmedUsername !== user.username ? trimmedUsername : undefined;
        const nextEmail = trimmedEmail && trimmedEmail.toLowerCase() !== user.email ? trimmedEmail.toLowerCase() : undefined;

        // Check for conflicts and update fields
        if (nextUsername) {
            const usernameExists = await User.findOne({
                username: nextUsername,
                _id: { $ne: user._id },
            });

            if (usernameExists) {
                return res.status(400).json({
                    success: false,
                    error: "Invalid Credentials: username is taken",
                    message: "Username is already taken.",
                });
            }
        }

        if (nextEmail) {
            // The email receives password resets, so a stolen session alone must not be able to change it.
            if (typeof currentPassword !== "string" || !currentPassword) {
                return res.status(400).json({
                    success: false,
                    error: "Invalid Credentials: missing current password",
                    message: "Enter your current password to change your email.",
                });
            }

            // Only load the password hash when verification is actually required.
            const userWithPassword = await User.findById(user._id).select("+password");
            if (!userWithPassword) {
                return res.status(404).json({
                    success: false,
                    error: "Resource not found",
                    message: "User not found.",
                });
            }

            if (!(await userWithPassword.comparePassword(currentPassword))) {
                return res.status(400).json({
                    success: false,
                    error: "Invalid Credentials: invalid password",
                    message: "Current password is incorrect.",
                });
            }

            const emailExists = await User.findOne({
                email: nextEmail,
                _id: { $ne: user._id },
            });

            if (emailExists) {
                return res.status(400).json({
                    success: false,
                    error: "Invalid Credentials: email is taken",
                    message: "Email is already associated with another account.",
                });
            }

            user = userWithPassword;
        }

        const previousUsername = user.username;

        if (nextUsername) user.username = nextUsername;
        if (nextEmail) user.email = nextEmail;

        if (accountRole === "dj" || accountRole === "moderator") {
            user.accountRole = accountRole;
        }

        const updatedUser = await user.save();

        if (nextUsername) {
            invalidatePublicProfileCache(previousUsername);
            invalidatePublicProfileCache(updatedUser.username);
        }

        return res.status(200).json({
            success: true,
            message: "Success! Your account has been updated.",
            user: {
                _id: updatedUser._id,
                username: updatedUser.username,
                email: updatedUser.email,
                plan: updatedUser.plan ?? "free",
                hasActiveRoom: await userHasActiveRoom(updatedUser._id),
                hasUsername: updatedUser.hasUsername,
                accountRole: updatedUser.accountRole ?? "dj",
                featureFlags: serializeFeatureFlags(updatedUser),
                createdAt: updatedUser.createdAt,
                updatedAt: updatedUser.updatedAt,
            },
        });
    } catch (err) {
        req.log.error({ err }, "There was an error updating a user's profile");

        if (isDuplicateKeyError(err)) {
            const field = Object.keys(err.keyValue)[0];
            return res.status(400).json({
                success: false,
                error: "Invalid Credentials: username/email is taken",
                message: `${field === "email" ? "Email" : "Username"} already exists with another account.`,
            });
        }

        return res.status(500).json({
            success: false,
            error: "Internal Server Error",
            message: "We had trouble updating your profile. Please try again.",
        });
    }
};

/**
 * @desc    Update user password
 * @route   POST /api/users/password
 * @access  PRIVATE
 */
export const updatePassword = async (req: ExpressRequest, res: Response) => {
    try {
        const { currentPassword, newPassword } = req.body ?? {};

        if (
            typeof currentPassword !== "string" ||
            typeof newPassword !== "string" ||
            !currentPassword ||
            !newPassword
        ) {
            return res.status(400).json({
                success: false,
                error: "Invalid Credentials: missing current or new password",
                message: "Current password and new password are required.",
            });
        }

        if (newPassword.length < 8) {
            return res.status(400).json({
                success: false,
                error: "Invalid Credentials: invalid new password length",
                message: "New password must be at least 8 characters.",
            });
        }

        if (Buffer.byteLength(newPassword, "utf8") > 72) {
            return res.status(400).json({
                success: false,
                error: "Password must be at most 72 bytes.",
                message: "Password must be at most 72 bytes.",
            });
        }

        const user = await User.findById(req.user!._id).select("+password");

        if (!user) {
            return res.status(404).json({
                success: false,
                error: "Resource not found",
                message: "User not found.",
            });
        }

        // Check current password
        const isCurrentPasswordValid = await user.comparePassword(currentPassword);

        if (!isCurrentPasswordValid) {
            return res.status(400).json({
                success: false,
                error: "Invalid Credentials: invalid password",
                message: "Current password is incorrect.",
            });
        }

        // Set new password (will be hashed by pre-save middleware)
        user.password = newPassword;
        await user.save();
        clearAuthToken(res);

        return res.status(200).json({
            success: true,
            message: "Password updated successfully.",
        });
    } catch (err) {
        req.log.error({ err }, "There was an error attempting to update a user's password");
        return res.status(500).json({
            success: false,
            error: "Internal Server Error",
            message: "Error changing password, please try again soon.",
        });
    }
};

/**
 * @desc    Get current user profile
 * @route   GET /api/users/me
 * @access  PRIVATE
 */

export const getUserProfile = async (req: ExpressRequest, res: Response) => {
    try {
        const user = req.user!;

        return res.status(200).json({
            success: true,
            user: {
                _id: user._id,
                username: user.username,
                email: user.email,
                plan: user.plan ?? "free",
                hasActiveRoom: await userHasActiveRoom(user._id),
                hasUsername: user.hasUsername,
                accountRole: user.accountRole ?? "dj",
                featureFlags: serializeFeatureFlags(user),
                defaultDoNotPlay: serializeDoNotPlay(user.defaultDoNotPlay),
                createdAt: user.createdAt,
                updatedAt: user.updatedAt,
            },
        });
    } catch (err) {
        req.log.error({ err }, "There was an error fetching a user's profile");
        return res.status(500).json({
            success: false,
            error: "Internal Server Error",
            message: "We're having trouble, please try again.",
        });
    }
};

/**
 * @desc    Fetch the authenticated DJ's reusable default Do Not Play list
 * @route   GET /api/users/do-not-play
 * @access  PRIVATE
 */
export const getDefaultDoNotPlay = async (req: ExpressRequest, res: Response) => {
    try {
        return res.status(200).json({
            success: true,
            doNotPlay: serializeDoNotPlay(req.user!.defaultDoNotPlay),
        });
    } catch (err) {
        req.log.error({ err }, "There was an error fetching the user's default Do Not Play list");
        return res.status(500).json({
            success: false,
            error: "Internal Server Error",
            message: "We're having trouble loading your Do Not Play list, please try again.",
        });
    }
};

/**
 * @desc    Update the authenticated DJ's reusable default Do Not Play list
 * @route   PUT /api/users/do-not-play
 * @access  PRIVATE
 */
export const updateDefaultDoNotPlay = async (req: ExpressRequest, res: Response) => {
    try {
        const parsed = sanitizeDoNotPlayInput(req.body);
        if ("error" in parsed) {
            return res.status(400).json({
                success: false,
                error: "Invalid Credentials: invalid doNotPlay",
                message: parsed.error,
            });
        }

        const user = req.user!;
        user.set("defaultDoNotPlay", parsed.value);
        const updatedUser = await user.save();

        return res.status(200).json({
            success: true,
            message: "Default Do Not Play list updated.",
            doNotPlay: serializeDoNotPlay(updatedUser.defaultDoNotPlay),
        });
    } catch (err) {
        req.log.error({ err }, "There was an error updating the user's default Do Not Play list");
        return res.status(500).json({
            success: false,
            error: "Internal Server Error",
            message: "We're having trouble saving your Do Not Play list, please try again.",
        });
    }
};

const matchesFlagPasscode = (provided: string, expected: string): boolean => {
    const a = Buffer.from(provided, "utf8");
    const b = Buffer.from(expected, "utf8");
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
};

/**
 * @desc    Toggle an account-level feature flag using a passcode
 * @route   POST /api/users/feature-flags/toggle
 * @access  PRIVATE
 */
export const toggleFeatureFlag = async (req: ExpressRequest, res: Response) => {
    const rawCode = req.body?.code;

    if (typeof rawCode !== "string" || !rawCode.trim()) {
        return res.status(400).json({
            success: false,
            error: "Invalid Credentials: missing code",
            message: "Please enter an access code.",
        });
    }

    const trimmedCode = rawCode.trim();
    const flagSpecs = [
        {
            key: "moderators" as const,
            label: "Moderators",
            passcode: config.mods_flag_passcode,
        },
        {
            key: "recapShareCard" as const,
            label: "Recap share card",
            passcode: config.recap_card_flag_passcode,
        },
        {
            key: "demoVibeSearch" as const,
            label: "Demo Vibe Search",
            passcode: config.demo_vibe_search_flag_passcode,
        },
    ];
    const matchedFlag = flagSpecs.find((spec) => matchesFlagPasscode(trimmedCode, spec.passcode));

    if (!matchedFlag) {
        return res.status(403).json({
            success: false,
            error: "Forbidden: invalid code",
            message: "Invalid access code.",
        });
    }

    try {
        const user = req.user;
        if (!user || !user._id) {
            return res.status(404).json({
                success: false,
                error: "Resource not found",
                message: "User not found.",
            });
        }

        const currentFlags = serializeFeatureFlags(user);
        const nextEnabled = !currentFlags[matchedFlag.key];
        user.set(`featureFlags.${matchedFlag.key}`, nextEnabled);
        if (matchedFlag.key === "moderators" && !nextEnabled && user.accountRole === "moderator") {
            user.accountRole = "dj";
        }
        const updatedUser = await user.save();

        return res.status(200).json({
            success: true,
            flag: matchedFlag.key,
            enabled: nextEnabled,
            message: nextEnabled
                ? `${matchedFlag.label} feature enabled for your account.`
                : `${matchedFlag.label} feature disabled for your account.`,
            user: {
                _id: updatedUser._id,
                username: updatedUser.username,
                email: updatedUser.email,
                plan: updatedUser.plan ?? "free",
                hasActiveRoom: await userHasActiveRoom(updatedUser._id),
                hasUsername: updatedUser.hasUsername,
                accountRole: updatedUser.accountRole ?? "dj",
                featureFlags: serializeFeatureFlags(updatedUser),
                createdAt: updatedUser.createdAt,
                updatedAt: updatedUser.updatedAt,
            },
        });
    } catch (err) {
        req.log.error({ err }, "There was an error toggling account feature flag");
        return res.status(500).json({
            success: false,
            error: "Internal Server Error",
            message: "We're having trouble updating your account right now.",
        });
    }
};

/**
 * @desc    Delete user account (toggle active prop)
 * @route   DELETE /api/users/profile
 * @access  PRIVATE
 */
export const deleteAccount = async (req: ExpressRequest, res: Response) => {
    try {
        const user = req.user;

        if (!user || !user._id) {
            return res.status(404).json({
                success: false,
                error: "Resource not found",
                message: "User not found.",
            });
        }

        const ownedRooms = await Room.find({ roomCreator: user._id })
            .select("_id active")
            .lean();
        const ownedRoomIds = ownedRooms.map((room) => room._id);
        const activeRoomIds = ownedRooms.filter((room) => room.active).map((room) => room._id);

        if (activeRoomIds.length > 0) {
            const now = new Date();
            await Room.updateMany(
                { _id: { $in: activeRoomIds }, active: true },
                { $set: { active: false, endedAt: now } },
            );
            await Request.updateMany(
                { roomId: { $in: activeRoomIds }, status: "playing", playedAt: null },
                {
                    $set: { status: "played", completedAt: now, playedAt: now },
                    $unset: { demotedRequestId: "" },
                },
            );
            await Request.updateMany(
                { roomId: { $in: activeRoomIds }, status: "playing" },
                {
                    $set: { status: "played", completedAt: now },
                    $unset: { demotedRequestId: "" },
                },
            );

            for (const activeRoomId of activeRoomIds) {
                const roomIdStr = String(activeRoomId);
                clearRoomPresence(roomIdStr);
                clearBoothPresence(roomIdStr);
                try {
                    emitRoomEnded(roomIdStr);
                } catch (emitErr) {
                    req.log.warn(
                        { err: emitErr, roomId: roomIdStr },
                        "Failed to emit room ended event during account deletion",
                    );
                }
            }
        }

        await Promise.all([
            ...(ownedRoomIds.length > 0
                ? [
                      Vote.deleteMany({ roomId: { $in: ownedRoomIds } }),
                      RoomVisit.deleteMany({ roomId: { $in: ownedRoomIds } }),
                      ModeratorMessage.deleteMany({ roomId: { $in: ownedRoomIds } }),
                      RoomRecap.deleteMany({ roomId: { $in: ownedRoomIds } }),
                  ]
                : []),
            RoomModerator.deleteMany(
                ownedRoomIds.length > 0
                    ? { $or: [{ userId: user._id }, { roomId: { $in: ownedRoomIds } }] }
                    : { userId: user._id },
            ),
            Crate.deleteMany({ userId: user._id }),
            CrateTrack.deleteMany({ userId: user._id }),
            TrackConnection.deleteMany({ userId: user._id }),
            LibraryImport.deleteMany({ userId: user._id }),
            Tracklist.deleteMany({ userId: user._id }),
            DeepInsightsReport.deleteMany({ userId: user._id }),
        ]);

        user.active = false;
        await user.save();

        invalidateLibraryTrendsCache(String(user._id));
        invalidateAnalyticsSummaryCache(String(user._id));
        invalidatePublicProfileCache(user.username);

        // clear JWT cookie
        clearAuthToken(res);

        return res.status(200).json({
            success: true,
            message: "Account deactivated successfully.",
        });
    } catch (err) {
        req.log.error({ err }, "There was an error attempting to deactivate a user's account");
        return res.status(500).json({
            success: false,
            error: "Internal Server Error",
            message: "We're having trouble deleting your account, please try again soon.",
        });
    }
};

/**
 * @desc    Fetch User's active room
 * @route   GET /api/users/:userId/rooms/active
 * @access  PUBLIC
 */

export const fetchUserActiveRoom = async (req: ExpressRequest, res: Response) => {
    const { userId } = req.params;

    if (!userId || typeof userId !== "string" || !mongoose.Types.ObjectId.isValid(userId)) {
        return res.status(400).json({
            success: false,
            error: "Invalid Credentials: invalid user ID",
            message: "We're having trouble, please try again.",
        });
    }

    try {
        const user = await User.findById(userId).select("_id").lean();

        if (!user) {
            return res.status(404).json({
                success: false,
                error: "Resource not found",
                message: "User not found.",
            });
        }

        const activeRoom = await Room.findOne({ roomCreator: user._id, active: true });

        if (!activeRoom) {
            return res.status(404).json({
                success: false,
                error: "Resource not found",
                message: "User does not currently have any active rooms.",
            });
        }

        const activeRoomObj = activeRoom.toObject();
        return res.status(200).json({
            success: true,
            activeRoom: {
                ...activeRoomObj,
                allowExplicit: activeRoomObj.allowExplicit ?? true,
                acceptingRequests: activeRoomObj.acceptingRequests ?? true,
                maxPendingPerGuest: activeRoomObj.maxPendingPerGuest ?? DEFAULT_MAX_PENDING_PER_GUEST,
                preEventMode: Boolean(activeRoomObj.preEventMode),
                scheduledAt: activeRoomObj.scheduledAt ?? null,
                crateOnlyMode: Boolean(activeRoomObj.crateOnlyMode),
                doNotPlay: serializeDoNotPlay(activeRoomObj.doNotPlay),
            },
        });
    } catch (err) {
        req.log.error({ err }, "There was an error fetching a user's active room");

        return res.status(500).json({
            success: false,
            error: "Internal Server Error",
            message: "We're having trouble, please try again.",
        });
    }
};

/**
 * @desc    Fetch a User's hasActiveRoom value
 * @route   GET /api/users/:userId/has-active-room
 * @access  PRIVATE
 */

export const fetchUserHasActiveRoom = async (req: ExpressRequest, res: Response) => {
    const { userId } = req.params;

    if (!userId || typeof userId !== "string" || !mongoose.Types.ObjectId.isValid(userId)) {
        return res.status(400).json({
            success: false,
            error: "Invalid Credentials: invalid user ID",
            message: "We're having trouble, please try again.",
        });
    }

    try {
        let targetUserId = req.user!._id;

        if (req.user!._id.toString() !== userId) {
            const user = await User.findById(userId).select("_id").lean();

            if (!user) {
                return res.status(404).json({
                    success: false,
                    error: "Resource not found",
                    message: "User not found.",
                });
            }

            targetUserId = user._id;
        }

        const hasActiveRoom = await userHasActiveRoom(targetUserId);

        return res.status(200).json({
            success: true,
            hasActiveRoom,
        });
    } catch (err) {
        req.log.error({ err }, "There was an error fetching a user's active room");
        return res.status(500).json({
            success: false,
            error: "Internal Server Error",
            message: "We're having trouble, please try again.",
        });
    }
};

/**
 * @desc    Fetch User Inactive Rooms
 * @route   GET /api/users/:userId/inactive
 * @access  PRIVATE
 * @feats   Get an array of objects of users' inactive rooms
 */

const INACTIVE_ROOMS_DEFAULT_LIMIT = 20;
const INACTIVE_ROOMS_MAX_LIMIT = 100;

const parseInactiveRoomsCursor = async (
    rawCursor: string,
    userId: mongoose.Types.ObjectId,
): Promise<{ createdAt?: Date; id: mongoose.Types.ObjectId } | null> => {
    const trimmed = rawCursor.trim();
    if (!trimmed) return null;

    const separatorIndex = trimmed.lastIndexOf("_");
    if (separatorIndex > 0) {
        const datePart = trimmed.slice(0, separatorIndex);
        const idPart = trimmed.slice(separatorIndex + 1);
        const parsedDate = new Date(datePart);
        if (!Number.isNaN(parsedDate.getTime()) && mongoose.Types.ObjectId.isValid(idPart)) {
            return {
                createdAt: parsedDate,
                id: new mongoose.Types.ObjectId(idPart),
            };
        }
        return null;
    }

    if (mongoose.Types.ObjectId.isValid(trimmed)) {
        const cursorId = new mongoose.Types.ObjectId(trimmed);
        const anchorRoom = await Room.findOne({
            _id: cursorId,
            roomCreator: userId,
            active: false,
        })
            .select("_id createdAt")
            .lean();
        if (anchorRoom?.createdAt) {
            return { createdAt: new Date(anchorRoom.createdAt), id: cursorId };
        }
        return { id: cursorId };
    }

    return null;
};

export const fetchUserInactiveRooms = async (req: ExpressRequest, res: Response) => {
    // Room history is private: only the authenticated user may read their own.
    const userId = req.user!._id;
    if (req.params.userId !== userId.toString()) {
        return res.status(403).json({
            success: false,
            error: "Forbidden - not authorized",
            message: "You can only view your own room history.",
        });
    }

    const rawLimit = req.query.limit;
    const rawCursor = req.query.cursor;
    const hasLimitParam = rawLimit !== undefined && String(rawLimit).trim() !== "";
    const hasCursorParam = rawCursor !== undefined && String(rawCursor).trim() !== "";
    const isPaginated = hasLimitParam || hasCursorParam;

    try {
        let limit = INACTIVE_ROOMS_DEFAULT_LIMIT;
        const filter: Record<string, unknown> = { roomCreator: userId, active: false };

        if (isPaginated) {
            if (hasLimitParam) {
                if (typeof rawLimit !== "string") {
                    return res.status(400).json({
                        success: false,
                        error: "Invalid limit",
                        message: "Limit must be a positive integer.",
                    });
                }
                const parsedLimit = Number(rawLimit.trim());
                if (!Number.isFinite(parsedLimit) || parsedLimit < 1) {
                    return res.status(400).json({
                        success: false,
                        error: "Invalid limit",
                        message: "Limit must be a positive integer.",
                    });
                }
                limit = Math.min(INACTIVE_ROOMS_MAX_LIMIT, Math.floor(parsedLimit));
            }

            if (hasCursorParam) {
                if (typeof rawCursor !== "string") {
                    return res.status(400).json({
                        success: false,
                        error: "Invalid cursor",
                        message: "Cursor is malformed.",
                    });
                }
                const parsedCursor = await parseInactiveRoomsCursor(rawCursor, userId);
                if (!parsedCursor) {
                    return res.status(400).json({
                        success: false,
                        error: "Invalid cursor",
                        message: "Cursor is malformed.",
                    });
                }
                if (parsedCursor.createdAt) {
                    filter.$or = [
                        { createdAt: { $lt: parsedCursor.createdAt } },
                        { createdAt: parsedCursor.createdAt, _id: { $lt: parsedCursor.id } },
                    ];
                } else {
                    filter._id = { $lt: parsedCursor.id };
                }
            }
        }

        const rawRooms = isPaginated
            ? await Room.find(filter)
                  .select("-roomQr")
                  .sort({ createdAt: -1, _id: -1 })
                  .limit(limit + 1)
                  .lean()
            : await Room.find(filter).select("-roomQr").lean();

        const hasMore = isPaginated && rawRooms.length > limit;
        const inactiveRooms = hasMore ? rawRooms.slice(0, limit) : rawRooms;
        const lastRoom = inactiveRooms[inactiveRooms.length - 1];
        const nextCursor =
            hasMore && lastRoom
                ? `${new Date(lastRoom.createdAt).toISOString()}_${lastRoom._id.toString()}`
                : null;

        if (inactiveRooms.length === 0) {
            return res.status(200).json({
                success: true,
                inactiveRooms: [],
                ...(isPaginated
                    ? {
                          pagination: {
                              limit,
                              hasMore: false,
                              nextCursor: null,
                          },
                      }
                    : {}),
            });
        }

        const requestCounts = await Request.aggregate([
            { $match: { roomId: { $in: inactiveRooms.map((room) => room._id) } } },
            {
                $group: {
                    _id: "$roomId",
                    requestsTotal: { $sum: 1 },
                    requestsPlayed: {
                        $sum: { $cond: [{ $eq: ["$status", "played"] }, 1, 0] },
                    },
                },
            },
        ]);
        const countsByRoom = new Map(
            requestCounts.map((counts) => [counts._id.toString(), counts])
        );

        const inactiveRoomsWithPlayRate = inactiveRooms.map((room) => {
            const counts = countsByRoom.get(room._id.toString());

            return {
                ...room,
                allowExplicit: room.allowExplicit ?? true,
                uniqueGuests: room.uniqueGuests ?? 0,
                peakConcurrentGuests: room.peakConcurrentGuests ?? 0,
                requestsPlayed: counts?.requestsPlayed ?? 0,
                requestsTotal: counts?.requestsTotal ?? 0,
            };
        });

        return res.status(200).json({
            success: true,
            inactiveRooms: inactiveRoomsWithPlayRate,
            ...(isPaginated
                ? {
                      pagination: {
                          limit,
                          hasMore,
                          nextCursor,
                      },
                  }
                : {}),
        });
    } catch (err) {
        req.log.error({ err }, "There was an error attempting to fetch a user's inactive rooms");
        return res.status(500).json({
            success: false,
            error: "Internal Server Error",
            message: "We're having trouble, please try again soon.",
        });
    }
};


/**
 * @desc    Fetch User ID
 * @route   GET /api/users/:username/id
 * @access  PUBLIC
 */

export const fetchUserId = async (req: ExpressRequest, res: Response) => {
    const { username } = req.params;

    try {

        const user = await User.findOne({ username });

        if (!user) {
            return res.status(404).json({
                success: false,
                error: "Resource not found",
                message: "User not found.",
            });
        }

        return res.status(200).json({
            success: true,
            userId: user._id,
        });
    } catch (err) {
        req.log.error({ err }, "There was an error attempting to fetch a user's ID");
        return res.status(500).json({
            success: false,
            error: `Internal Server Error`,
            message: "We're having trouble, please try again soon.",
        });
    }
};

/**
 * @desc    Fetch public profile with analytics totals and top songs in one round-trip
 * @route   GET /api/users/:username/profile
 * @access  PUBLIC
 */

export const fetchPublicProfile = async (req: ExpressRequest, res: Response) => {
    const { username } = req.params;
    const normalizedUsername = typeof username === "string" ? username.trim().toLowerCase() : "";

    try {
        const profile = await publicProfileCache.getOrLoad(
            normalizedUsername,
            async () => {
                const user = await User.findOne({ username: normalizedUsername })
                    .select("_id username createdAt")
                    .lean();

                if (!user) {
                    return null;
                }

                const [summary, activeRoomDoc] = await Promise.all([
                    fetchAnalyticsSummaryForUser(user._id, {
                        includeArtists: false,
                        includeCrateOverlap: false,
                    }),
                    Room.findOne({ roomCreator: user._id, active: true })
                        .select("_id roomName roomCode roomDescription allowExplicit createdAt")
                        .lean(),
                ]);

                const activeRoom: PublicProfileActiveRoom | null = activeRoomDoc
                    ? {
                          _id: activeRoomDoc._id,
                          roomName: activeRoomDoc.roomName,
                          roomCode: activeRoomDoc.roomCode,
                          roomDescription: activeRoomDoc.roomDescription,
                          allowExplicit: activeRoomDoc.allowExplicit ?? true,
                          createdAt: activeRoomDoc.createdAt,
                      }
                    : null;

                return {
                    success: true as const,
                    user: {
                        _id: user._id,
                        username: user.username,
                        createdAt: user.createdAt,
                    },
                    activeRoom,
                    totals: summary.totals,
                    songs: {
                        mostRequested: summary.mostRequestedSongs,
                        mostPlayed: summary.mostPlayedSongs,
                        mostUpvoted: summary.mostUpvotedSongs,
                    },
                };
            },
            { shouldCache: (payload) => payload !== null },
        );

        if (!profile) {
            return res.status(404).json({
                success: false,
                error: "Resource not found",
                message: "User not found.",
            });
        }

        return res.status(200).json(profile);
    } catch (err) {
        req.log.error({ err }, "There was an error attempting to fetch a user's public profile");
        return res.status(500).json({
            success: false,
            error: "Internal Server Error",
            message: "We're having trouble, please try again soon.",
        });
    }
};

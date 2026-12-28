import axios from "axios";
import type { Request, Response } from "express";
import mongoose from "mongoose";
import Room from "../models/room.model";
import { sendSpotifyError, SpotifyError } from "../services/spotify-client.js";
import {
    runVibeSearch,
    sendVibeSearchError,
    VIBE_SEARCH_MAX_PROMPT_LENGTH,
    VIBE_SEARCH_MIN_PROMPT_LENGTH,
    VIBE_SEARCH_PUBLIC_GUEST_LIMIT,
    VIBE_SEARCH_PUBLIC_WINDOW_MS,
    VIBE_SEARCH_ROOM_GUEST_LIMIT,
    VIBE_SEARCH_ROOM_WINDOW_MS,
    VibeSearchError,
} from "../services/vibe-search.service";
import { enrichLog, trackEvent } from "../config/logger.js";

function logSpotifyError(req: Request, endpoint: string, error: unknown) {
    const status = error instanceof SpotifyError ? error.upstreamStatus : axios.isAxiosError(error) ? error.response?.status : undefined;
    const code = error instanceof SpotifyError ? error.code : axios.isAxiosError(error) ? error.code : undefined;
    enrichLog({ spotifyEndpoint: endpoint, spotifyStatus: status, spotifyCode: code });
    req.log.error({
        endpoint,
        status,
        code,
    }, "Spotify request failed");
}

/**
 * @desc    Translate a messy vibe/song description into verified Spotify tracks
 * @route   POST /api/spotify/vibe-search
 * @access  PUBLIC
 */
export const vibeSearchTracks = async (req: Request, res: Response) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const rawPrompt = body.prompt;
    if (
        typeof rawPrompt !== "string" ||
        rawPrompt.trim().length < VIBE_SEARCH_MIN_PROMPT_LENGTH ||
        rawPrompt.length > VIBE_SEARCH_MAX_PROMPT_LENGTH
    ) {
        return res.status(400).json({
            success: false,
            error: "Bad Request",
            message: `Describe the song in ${VIBE_SEARCH_MIN_PROMPT_LENGTH} to ${VIBE_SEARCH_MAX_PROMPT_LENGTH} characters.`,
        });
    }

    const rawRoomId = body.roomId;
    if (rawRoomId !== undefined && typeof rawRoomId !== "string") {
        return res.status(400).json({
            success: false,
            error: "Bad Request",
            message: "Invalid room identifier.",
        });
    }

    let allowExplicit = true;
    let roomDescription: string | undefined;
    let scopeKey = "public";
    let limit = VIBE_SEARCH_PUBLIC_GUEST_LIMIT;
    let windowMs = VIBE_SEARCH_PUBLIC_WINDOW_MS;
    let resolvedRoomId: string | undefined;

    if (typeof rawRoomId === "string" && rawRoomId.trim()) {
        const trimmedRoomId = rawRoomId.trim();
        let room = null;
        if (mongoose.Types.ObjectId.isValid(trimmedRoomId)) {
            room = await Room.findById(trimmedRoomId).select("_id allowExplicit roomDescription").lean();
        } else if (/^[A-Za-z0-9]{4,5}$/.test(trimmedRoomId)) {
            room = await Room.findOne({ roomCode: trimmedRoomId.toUpperCase() })
                .select("_id allowExplicit roomDescription")
                .lean();
        } else {
            return res.status(400).json({
                success: false,
                error: "Bad Request",
                message: "Invalid room identifier.",
            });
        }

        if (!room) {
            return res.status(404).json({
                success: false,
                error: "Not Found",
                message: "Room not found.",
            });
        }

        resolvedRoomId = String(room._id);
        allowExplicit = room.allowExplicit !== false;
        roomDescription = room.roomDescription;
        scopeKey = `room:${resolvedRoomId}`;
        limit = VIBE_SEARCH_ROOM_GUEST_LIMIT;
        windowMs = VIBE_SEARCH_ROOM_WINDOW_MS;
    } else if (body.allowExplicit !== undefined) {
        if (typeof body.allowExplicit !== "boolean") {
            return res.status(400).json({
                success: false,
                error: "Bad Request",
                message: "allowExplicit must be a boolean.",
            });
        }
        allowExplicit = body.allowExplicit;
    }

    const guestId = String(req.cookies?.sway_guest || req.ip || "anonymous");

    try {
        const result = await runVibeSearch({
            prompt: rawPrompt,
            allowExplicit,
            roomDescription,
            guestId,
            scopeKey,
            limit,
            windowMs,
        });

        trackEvent(
            "vibe_search_completed",
            {
                scope: resolvedRoomId ? "room" : "public",
                cached: result.cached,
                allowExplicit: result.allowExplicit,
                queryCount: result.queries.length,
                resultCount: result.tracks.length,
                filteredExplicitCount: result.filteredExplicitCount,
            },
            resolvedRoomId ? { roomId: resolvedRoomId } : undefined,
        );

        return res.status(200).json({
            success: true,
            ...result,
        });
    } catch (err) {
        if (err instanceof VibeSearchError) {
            return sendVibeSearchError(err, res);
        }
        logSpotifyError(req, "/v1/search (vibe)", err);
        return sendSpotifyError(err, res);
    }
};

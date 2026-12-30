import type { Request, Response } from "express";
import { enrichLog, trackEvent } from "../config/logger";
import {
    clearUserLibrary,
    computePersonalLibraryTrends,
    deleteUserCrate,
    getUserCrateDetail,
    ingestLibraryMetadata,
    LibraryValidationError,
    listUserCrates,
    matchTracksAgainstLibrary,
    searchUserLibraryTracks,
} from "../services/library-import.service";

function getAuthenticatedUserId(req: Request): string | null {
    const id = req.user?._id;
    return id ? String(id) : null;
}

function handleControllerError(
    req: Request,
    res: Response,
    err: unknown,
    logMessage: string,
): Response {
    if (err instanceof LibraryValidationError) {
        return res.status(400).json({
            success: false,
            error: "Validation Error",
            message: err.message,
        });
    }

    req.log?.error({ err }, logMessage);
    return res.status(500).json({
        success: false,
        error: "Internal Server Error",
        message: "We're having trouble processing your library request, please try again.",
    });
}

function parsePositiveQueryInt(value: unknown, fallback: number): number {
    if (typeof value !== "string" || value.trim() === "") return fallback;
    const parsed = Number(value);
    if (!Number.isFinite(parsed) || parsed < 1) return fallback;
    return Math.floor(parsed);
}

/**
 * @desc    Import parsed DJ crates & library metadata (Serato, Rekordbox, VirtualDJ)
 * @route   POST /api/library/import
 * @access  PRIVATE
 */
export const importLibrary = async (req: Request, res: Response) => {
    const userId = getAuthenticatedUserId(req);
    if (!userId) {
        return res.status(401).json({ success: false, message: "Not authorized, no user" });
    }

    try {
        const result = await ingestLibraryMetadata(userId, req.body);
        enrichLog({
            source: result.import.source,
            crateCount: result.import.crateCount,
            trackCount: result.import.trackCount,
        });
        trackEvent("library_imported", {
            source: result.import.source,
            crateCount: result.import.crateCount,
            trackCount: result.import.trackCount,
        });
        return res.status(201).json({
            success: true,
            import: result.import,
            crates: result.crates,
            trends: result.trends,
        });
    } catch (err) {
        return handleControllerError(req, res, err, "Failed to import DJ library metadata");
    }
};

/**
 * @desc    Get personal DJ library trends & analytics
 * @route   GET /api/library/trends
 * @access  PRIVATE
 */
export const getLibraryTrends = async (req: Request, res: Response) => {
    const userId = getAuthenticatedUserId(req);
    if (!userId) {
        return res.status(401).json({ success: false, message: "Not authorized, no user" });
    }

    try {
        const trends = await computePersonalLibraryTrends(userId);
        return res.status(200).json({
            success: true,
            trends,
        });
    } catch (err) {
        return handleControllerError(req, res, err, "Failed to compute library trends");
    }
};

/**
 * @desc    List imported crates for the authenticated DJ
 * @route   GET /api/library/crates
 * @access  PRIVATE
 */
export const listCrates = async (req: Request, res: Response) => {
    const userId = getAuthenticatedUserId(req);
    if (!userId) {
        return res.status(401).json({ success: false, message: "Not authorized, no user" });
    }

    try {
        const q = typeof req.query.q === "string" ? req.query.q : undefined;
        const crates = await listUserCrates(userId, q);
        return res.status(200).json({
            success: true,
            crates,
        });
    } catch (err) {
        return handleControllerError(req, res, err, "Failed to list imported crates");
    }
};

/**
 * @desc    Get one crate and its paginated tracks
 * @route   GET /api/library/crates/:crateId
 * @access  PRIVATE
 */
export const getCrateDetail = async (req: Request, res: Response) => {
    const userId = getAuthenticatedUserId(req);
    if (!userId) {
        return res.status(401).json({ success: false, message: "Not authorized, no user" });
    }

    try {
        const crateId = String(req.params.crateId ?? "");
        const page = parsePositiveQueryInt(req.query.page, 1);
        const limit = parsePositiveQueryInt(req.query.limit, 50);
        const q = typeof req.query.q === "string" ? req.query.q : undefined;

        const detail = await getUserCrateDetail(userId, crateId, { page, limit, q });
        if (!detail) {
            return res.status(404).json({
                success: false,
                error: "Resource not found",
                message: "Crate not found.",
            });
        }

        return res.status(200).json({
            success: true,
            crate: detail.crate,
            tracks: detail.tracks,
            pagination: detail.pagination,
        });
    } catch (err) {
        return handleControllerError(req, res, err, "Failed to fetch crate detail");
    }
};

function parseOptionalFiniteQueryNumber(value: unknown, label: string): number | undefined {
    if (value === undefined) return undefined;
    if (typeof value !== "string") {
        throw new LibraryValidationError(`${label} must be a finite number.`);
    }
    const trimmed = value.trim();
    if (!trimmed) return undefined;
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed)) {
        throw new LibraryValidationError(`${label} must be a finite number.`);
    }
    return parsed;
}

/**
 * @desc    Search tracks across the authenticated DJ's imported library
 * @route   GET /api/library/tracks
 * @access  PRIVATE
 */
export const searchLibraryTracks = async (req: Request, res: Response) => {
    const userId = getAuthenticatedUserId(req);
    if (!userId) {
        return res.status(401).json({ success: false, message: "Not authorized, no user" });
    }

    try {
        const q = typeof req.query.q === "string" ? req.query.q : undefined;
        const key = typeof req.query.key === "string" ? req.query.key : undefined;
        const genre = typeof req.query.genre === "string" ? req.query.genre : undefined;
        const cursor = typeof req.query.cursor === "string" ? req.query.cursor : undefined;
        const bpmMin = parseOptionalFiniteQueryNumber(req.query.bpmMin, "bpmMin");
        const bpmMax = parseOptionalFiniteQueryNumber(req.query.bpmMax, "bpmMax");
        const limit = parsePositiveQueryInt(req.query.limit, 50);

        const result = await searchUserLibraryTracks(userId, {
            q,
            bpmMin,
            bpmMax,
            key,
            genre,
            cursor,
            limit,
        });

        return res.status(200).json({
            success: true,
            tracks: result.tracks,
            pagination: result.pagination,
        });
    } catch (err) {
        return handleControllerError(req, res, err, "Failed to search library tracks");
    }
};

/**
 * @desc    Match requested/candidate tracks against the DJ's imported crates
 * @route   POST /api/library/match
 * @access  PRIVATE
 */
export const matchTracks = async (req: Request, res: Response) => {
    const userId = getAuthenticatedUserId(req);
    if (!userId) {
        return res.status(401).json({ success: false, message: "Not authorized, no user" });
    }

    try {
        const result = await matchTracksAgainstLibrary(
            userId,
            req.body?.tracks,
            req.body?.anchorTrack,
        );
        return res.status(200).json({
            success: true,
            hasLibrary: result.hasLibrary,
            matches: result.matches,
        });
    } catch (err) {
        return handleControllerError(req, res, err, "Failed to match tracks against library");
    }
};

/**
 * @desc    Delete one crate, its tracks, and clean up its connections
 * @route   DELETE /api/library/crates/:crateId
 * @access  PRIVATE
 */
export const deleteCrate = async (req: Request, res: Response) => {
    const userId = getAuthenticatedUserId(req);
    if (!userId) {
        return res.status(401).json({ success: false, message: "Not authorized, no user" });
    }

    try {
        const crateId = String(req.params.crateId ?? "");
        const deleted = await deleteUserCrate(userId, crateId);
        if (!deleted) {
            return res.status(404).json({
                success: false,
                error: "Resource not found",
                message: "Crate not found.",
            });
        }

        return res.status(200).json({
            success: true,
            deletedCrateId: deleted.deletedCrateId,
        });
    } catch (err) {
        return handleControllerError(req, res, err, "Failed to delete crate");
    }
};

/**
 * @desc    Clear the authenticated DJ's entire imported library
 * @route   DELETE /api/library
 * @access  PRIVATE
 */
export const clearLibrary = async (req: Request, res: Response) => {
    const userId = getAuthenticatedUserId(req);
    if (!userId) {
        return res.status(401).json({ success: false, message: "Not authorized, no user" });
    }

    try {
        const cleared = await clearUserLibrary(userId);
        return res.status(200).json({
            success: true,
            deletedCrates: cleared.deletedCrates,
            deletedTracks: cleared.deletedTracks,
            deletedConnections: cleared.deletedConnections,
        });
    } catch (err) {
        return handleControllerError(req, res, err, "Failed to clear library");
    }
};

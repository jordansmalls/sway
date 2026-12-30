import type { Request as ExpressRequest, Response } from "express";
import {
    createTracklist as create,
    createTracklistFromCrate as createFromCrate,
    createTracklistFromRoom as createFromRoom,
    deleteTracklist as remove,
    getTracklist as get,
    listOwnRoomTracklists,
    listOwnTracklists,
    listPublicTracklists,
    TracklistForbiddenError,
    TracklistNotFoundError,
    TracklistValidationError,
    updateTracklist as update,
} from "../services/tracklist.service";

const errorResponse = (res: Response, status: number, error: string, message: string) =>
    res.status(status).json({ success: false, error, message });

export const createTracklist = async (req: ExpressRequest, res: Response) => {
    try {
        const tracklist = await create(req.user!, req.body);
        return res.status(201).json({ success: true, tracklist });
    } catch (err) {
        if (err instanceof TracklistValidationError) return errorResponse(res, 400, "Invalid Request", err.message);
        req.log.error({ err }, "There was an error creating a tracklist");
        return errorResponse(res, 500, "Internal Server Error", "We're having trouble creating the tracklist, please try again soon.");
    }
};

export const createTracklistFromRoom = async (req: ExpressRequest<{ roomId: string }>, res: Response) => {
    try {
        const tracklist = await createFromRoom(req.user!, req.params.roomId, req.body);
        return res.status(201).json({ success: true, tracklist });
    } catch (err) {
        if (err instanceof TracklistValidationError) return errorResponse(res, 400, "Invalid Request", err.message);
        if (err instanceof TracklistNotFoundError) return errorResponse(res, 404, "Resource not found", err.message);
        if (err instanceof TracklistForbiddenError) return errorResponse(res, 403, "Forbidden: not authorized", err.message);
        req.log.error({ err }, "There was an error creating a tracklist from a room");
        return errorResponse(res, 500, "Internal Server Error", "We're having trouble creating the tracklist from this room, please try again soon.");
    }
};

export const createTracklistFromCrate = async (req: ExpressRequest<{ crateId: string }>, res: Response) => {
    try {
        const tracklist = await createFromCrate(req.user!, req.params.crateId, req.body);
        return res.status(201).json({ success: true, tracklist });
    } catch (err) {
        if (err instanceof TracklistValidationError) return errorResponse(res, 400, "Invalid Request", err.message);
        if (err instanceof TracklistNotFoundError) return errorResponse(res, 404, "Resource not found", err.message);
        if (err instanceof TracklistForbiddenError) return errorResponse(res, 403, "Forbidden: not authorized", err.message);
        req.log.error({ err }, "There was an error creating a tracklist from a crate");
        return errorResponse(res, 500, "Internal Server Error", "We're having trouble creating the tracklist from this crate, please try again soon.");
    }
};

export const getOwnTracklists = async (req: ExpressRequest, res: Response) => {
    try {
        const tracklists = await listOwnTracklists(req.user!._id);
        res.set("Cache-Control", "private, no-store");
        return res.status(200).json({ success: true, tracklists });
    } catch (err) {
        req.log.error({ err }, "There was an error fetching the user's tracklists");
        return errorResponse(res, 500, "Internal Server Error", "We're having trouble loading your tracklists, please try again soon.");
    }
};

export const getOwnRoomTracklists = async (req: ExpressRequest, res: Response) => {
    try {
        const roomTracklists = await listOwnRoomTracklists(req.user!._id);
        res.set("Cache-Control", "private, no-store");
        return res.status(200).json({ success: true, roomTracklists });
    } catch (err) {
        req.log.error({ err }, "There was an error fetching the user's past room tracklists");
        return errorResponse(res, 500, "Internal Server Error", "We're having trouble loading your past room tracklists, please try again soon.");
    }
};

export const getPublicTracklists = async (req: ExpressRequest, res: Response) => {
    try {
        const { tracklists, nextCursor, hasMore } = await listPublicTracklists(req.query);
        return res.status(200).json({ success: true, tracklists, nextCursor, hasMore });
    } catch (err) {
        if (err instanceof TracklistValidationError) return errorResponse(res, 400, "Invalid Request", err.message);
        req.log.error({ err }, "There was an error fetching public tracklists");
        return errorResponse(res, 500, "Internal Server Error", "We're having trouble loading public tracklists, please try again soon.");
    }
};

export const getTracklist = async (req: ExpressRequest<{ tracklistId: string }>, res: Response) => {
    try {
        res.vary("Cookie");
        const tracklist = await get(req.params.tracklistId, req.user?._id ? String(req.user._id) : undefined);
        if (!tracklist) return errorResponse(res, 404, "Resource not found", "Tracklist not found.");
        if (tracklist.visibility !== "public" || tracklist.isOwner) {
            res.set("Cache-Control", "private, no-store");
        }
        return res.status(200).json({ success: true, tracklist });
    } catch (err) {
        req.log.error({ err }, "There was an error fetching a tracklist");
        return errorResponse(res, 500, "Internal Server Error", "We're having trouble loading the tracklist, please try again soon.");
    }
};

export const updateTracklist = async (req: ExpressRequest<{ tracklistId: string }>, res: Response) => {
    try {
        const tracklist = await update(req.params.tracklistId, req.user!._id, req.body);
        return res.status(200).json({ success: true, tracklist });
    } catch (err) {
        if (err instanceof TracklistValidationError) return errorResponse(res, 400, "Invalid Request", err.message);
        if (err instanceof TracklistNotFoundError) return errorResponse(res, 404, "Resource not found", "Tracklist not found.");
        if (err instanceof TracklistForbiddenError) return errorResponse(res, 403, "Forbidden: not authorized", err.message);
        req.log.error({ err }, "There was an error updating a tracklist");
        return errorResponse(res, 500, "Internal Server Error", "We're having trouble updating the tracklist, please try again soon.");
    }
};

export const deleteTracklist = async (req: ExpressRequest<{ tracklistId: string }>, res: Response) => {
    try {
        const deletedTracklistId = await remove(req.params.tracklistId, req.user!._id);
        return res.status(200).json({ success: true, deletedTracklistId });
    } catch (err) {
        if (err instanceof TracklistNotFoundError) return errorResponse(res, 404, "Resource not found", "Tracklist not found.");
        if (err instanceof TracklistForbiddenError) return errorResponse(res, 403, "Forbidden: not authorized", err.message);
        req.log.error({ err }, "There was an error deleting a tracklist");
        return errorResponse(res, 500, "Internal Server Error", "We're having trouble deleting the tracklist, please try again soon.");
    }
};

import Room from "../models/room.model";
import Request from "../models/request.model.js";
import { formatTo12HourTime, formatToFullDate12Hour } from "../utils/formatters/format.times.js";
import { createObjectCsvStringifier } from "csv-writer";
import { pad, truncate } from "../utils/formatters/plaintext-helpers.js";
import { isObjectIdOrHexString } from "mongoose";
import type { Request as ExpressRequest, Response } from "express";

const neutralizeCsvCell = (value: string | null | undefined) => {
    const text = value ?? "";
    // Preserve the cell's text, including whitespace that may conceal a formula.
    return /^[=+\-@\x00-\x1f\x7f]/.test(text) || /^[\s\x00-\x1f\x7f]+[=+\-@]/.test(text)
        ? `'${text}`
        : text;
};

/**
 * @desc    Export Room Tracklist JSON (Played songs only)
 * @route   GET /api/exports/:roomId/tracklist/json
 * @access  PRIVATE
 * @feats   Allows authorized users to export the tracklist for a room, once it's over. (only songs that were played during the room)
 */

export const exportTracklistJson = async (req: ExpressRequest, res: Response) => {
    const { roomId } = req.params;

    try {
        if (!roomId) {
            return res.status(400).json({
                success: false,
                error: "Invalid Credentials: room ID missing",
                message: "Room ID is required.",
            });
        }

        if (!isObjectIdOrHexString(roomId)) {
            return res.status(400).json({
                success: false,
                error: "Invalid Credentials: room ID invalid",
                message: "Room ID is invalid.",
            });
        }

        const room = await Room.findById(roomId).select("roomCreator active").lean();

        if (!room) {
            return res.status(404).json({
                success: false,
                error: "Resource not found",
                message: "Room not found.",
            });
        }

        const user = req.user!._id;

        if (room.roomCreator.toString() !== user.toString()) {
            return res.status(403).json({
                success: false,
                error: "Forbidden - Not authorized",
                message:
                    "You are not authorized to export tracklists for rooms you did not create.",
            });
        }

        if (room.active == true) {
            return res.status(400).json({
                success: false,
                error: "Invalid Credentials: room is active",
                message: "A room must be inactive to export the tracklist.",
            });
        }

        const playedSongs = await Request.find({ roomId, status: "played" });

        const tracklist = playedSongs.map((request) => ({
            title: request.track.title,
            artist: request.track.artist,
            playedAt: request.playedAt ? formatTo12HourTime(request.playedAt) : "",
        }));

        return res.status(200).json({
            success: true,
            message: "Tracklist exported successfully.",
            tracklist,
        });
    } catch (err) {
        req.log.error({ err }, "There was an error attempting to export a tracklist as JSON");
        return res.status(500).json({
            success: false,
            error: "Internal Server Error",
            message: "We're having trouble, please try again.",
        });
    }
};

/**
 * @desc    Export Room Tracklist CSV (Played songs only)
 * @route   GET /api/exports/:roomId/tracklist/csv
 * @access  PRIVATE
 * @feats   Allows authorized users to export the tracklist as CSV for a room, once it's over.
 */
export const exportTracklistCsv = async (req: ExpressRequest, res: Response) => {
    const { roomId } = req.params;


    if (!roomId) {
        return res.status(400).json({
            success: false,
            error: "Invalid Credentials: room ID missing",
            message: "Room ID is required.",
        });
    }

    try {
        if (!isObjectIdOrHexString(roomId)) {
            return res.status(400).json({
                success: false,
                error: "Invalid Credentials: room ID invalid",
                message: "Room ID is invalid.",
            });
        }

        const room = await Room.findById(roomId).select("roomCreator active roomCode").lean();

        if (!room) {
            return res.status(404).json({
                success: false,
                error: "Resource not found",
                message: "Room not found.",
            });
        }

        const user = req.user!._id;
        if (room.roomCreator.toString() !== user.toString()) {
            return res.status(403).json({
                success: false,
                error: "Forbidden - not authorized",
                message:
                    "You are not authorized to export tracklists for rooms you did not create.",
            });
        }

        if (room.active) {
            return res.status(400).json({
                success: false,
                error: "Invalid Credentials: room is active",
                message: "A room must be inactive to export the tracklist.",
            });
        }

        const playedSongs = await Request.find({ roomId, status: "played" });

        if (!playedSongs.length) {
            return res.status(404).json({
                success: false,
                error: "Resource not found",
                message: "Could not find any played songs for this room.",
            });
        }

        // --- Prepare rows --- \\
        const rows = playedSongs.map((request) => ({
            title: neutralizeCsvCell(request.track.title),
            artist: neutralizeCsvCell(request.track.artist),
            playedAt: request.playedAt ? formatTo12HourTime(request.playedAt) : "",
        }));

        // --- CSV writer --- \\
        const csvStringifier = createObjectCsvStringifier({
            // csv-writer otherwise leaves lone carriage returns unquoted.
            alwaysQuote: true,
            header: [
                { id: "title", title: "Title" },
                { id: "artist", title: "Artist" },
                { id: "playedAt", title: "Played At" },
            ],
        });

        const csvHeader = csvStringifier.getHeaderString();
        const csvBody = csvStringifier.stringifyRecords(rows);

        // ----- Stream response ------------------------------------------------
        res.setHeader("Content-Type", "text/csv");
        res.setHeader(
            "Content-Disposition",
            `attachment; filename="tracklist-${room.roomCode || roomId}.csv"`,
        );
        res.write(csvHeader);
        res.write(csvBody);
        res.end();
    } catch (err) {
        req.log.error({ err }, "There was an error attempting to export a tracklist as CSV");
        return res.status(500).json({
            success: false,
            error: "Internal Server Error",
            message: "We're having trouble exporting the CSV, please try again.",
        });
    }
};

/**
 * @desc    Export Room Tracklist Plain text (Played songs only)
 * @route   GET /api/exports/:roomId/tracklist/txt
 * @access  PRIVATE
 * @feats   Allows auth'd users to export the tracklist as txt for a room, once it's over.
 */
export const exportTracklistTxt = async (req: ExpressRequest, res: Response) => {
    const { roomId } = req.params;

    try {
        if (!roomId) {
            return res.status(400).json({
                success: false,
                error: "Invalid Credentials: room ID missing",
                message: "Room ID is required.",
            });
        }

        if (!isObjectIdOrHexString(roomId)) {
            return res.status(400).json({
                success: false,
                error: "Invalid Credentials: room ID invalid",
                message: "Room ID is invalid.",
            });
        }

        const room = await Room.findById(roomId).select("roomCreator active roomCode").lean();

        if (!room) {
            return res.status(404).json({
                success: false,
                error: "Resource not found",
                message: "Room not found.",
            });
        }

        const user = req.user!._id;
        if (room.roomCreator.toString() !== user.toString()) {
            return res.status(403).json({
                success: false,
                error: "Forbidden - not authorized",
                message:
                    "You are not authorized to export tracklists for rooms you did not create.",
            });
        }

        if (room.active) {
            return res.status(400).json({
                success: false,
                error: "Invalid Credentials: room is active",
                message: "A room must be inactive to export the tracklist.",
            });
        }

        const playedSongs = await Request.find({ roomId, status: "played" });

        if (!playedSongs.length) {
            return res.status(404).json({
                success: false,
                error: "Resource not found",
                message: "Could not find any played songs for this room.",
            });
        }

        // --- Build a nice table --- \\
        const header = [pad("Title", 35), pad("Artist", 30), pad("Played At", 12)].join(" | ");

        const separator = "-".repeat(header.length);
        const lines = [header, separator];

        for (const request of playedSongs) {
            const line = [
                pad(truncate(request.track.title, 35), 35),
                pad(truncate(request.track.artist, 30), 30),
                pad(request.playedAt ? formatTo12HourTime(request.playedAt) : "", 12),
            ].join(" | ");
            lines.push(line);
        }

        const txt = lines.join("\n");

        // ----- Stream response ------------------------------------------------
        res.setHeader("Content-Type", "text/plain");
        res.setHeader(
            "Content-Disposition",
            `attachment; filename="tracklist-${room.roomCode || roomId}.txt"`,
        );
        res.send(txt);
    } catch (err) {
        req.log.error({ err }, "There was an error attempting to export a tracklist as plaintext");
        return res.status(500).json({
            success: false,
            error: "Internal Server Error",
            message: "We're having trouble exporting your plaintext file, please try again.",
        });
    }
};

/**
 * @desc    Exporting a Room's Requests as JSON
 * @route   GET /api/exports/:roomCode/export/json
 * @access  PRIVATE
 * @feats   Exports all requests from an inactive room for its owner.
 */

export const exportRoomRequestsJson = async (req: ExpressRequest, res: Response) => {
    const { roomCode: rawRoomCode } = req.params;
    const roomCode = typeof rawRoomCode === "string" ? rawRoomCode.trim().toUpperCase() : "";

    if (!roomCode) {
        return res.status(400).json({
            success: false,
            error: "Invalid Credentials: room code missing",
            message: "Room code is required.",
        });
    }

    try {
        const room = await Room.findOne({ roomCode }).select("roomCreator active").lean();

        // check if room exists
        if (!room) {
            return res.status(404).json({
                success: false,
                error: "Resource not found",
                message: "Room does not exist.",
            });
        }

        if (room.roomCreator.toString() !== req.user!._id.toString()) {
            return res.status(403).json({
                success: false,
                error: "Forbidden - Not authorized",
                message: "You are not authorized to export requests for rooms you did not create.",
            });
        }

        // rooms must inactive before exporting requests
        if (room.active) {
            return res.status(400).json({
                success: false,
                error: "Invalid Credentials: room is active",
                message: "Room must be over before exporting requests.",
            });
        }

        // find requests
        const requests = await Request.find({ roomId: room._id });

        if (!requests.length) {
            return res.status(404).json({
                success: false,
                error: "Resource not found",
                message: "Could not find any requests for this room.",
            });
        }

        const data = requests.map((req) => ({
            title: req.track.title,
            artist: req.track.artist,
            votes: req.votes,
            status: req.status,
            // playedAt: formatTo12HourTime(req.playedAt),
            playedAt: req.playedAt ? formatTo12HourTime(req.playedAt) : "",
            requestedAt: formatToFullDate12Hour(req.createdAt),
            requestedBy: req.requestedBy,
        }));

        return res.status(200).json({
            success: true,
            message: "Requests exported successfully.",
            data,
        });
    } catch (err) {
        req.log.error({ err }, "There was an error exporting a room's requests as JSON");
        return res.status(500).json({
            success: false,
            error: "Internal Server Error",
            message: "We're having trouble exporting the requests of the room, please try again.",
        });
    }
};

/**
 * @desc    Exporting a Room's Requests as CSV
 * @route   GET /api/exports/:roomCode/export/csv
 * @access  PRIVATE
 * @feats   Exports all requests from an inactive room for its owner.
 */

export const exportRoomRequestsCsv = async (req: ExpressRequest, res: Response) => {
    const { roomCode: rawRoomCode } = req.params;
    const roomCode = typeof rawRoomCode === "string" ? rawRoomCode.trim().toUpperCase() : "";

    if (!roomCode) {
        return res.status(400).json({
            success: false,
            error: "Invalid Credentials: room code missing",
            message: "Room code is required.",
        });
    }

    try {
        const room = await Room.findOne({ roomCode }).select("roomCreator active").lean();

        if (!room) {
            return res.status(404).json({
                success: false,
                error: "Resource not found",
                message: "Room does not exist.",
            });
        }

        if (room.roomCreator.toString() !== req.user!._id.toString()) {
            return res.status(403).json({
                success: false,
                error: "Forbidden - Not authorized",
                message: "You are not authorized to export requests for rooms you did not create.",
            });
        }

        if (room.active) {
            return res.status(400).json({
                success: false,
                error: "Invalid Credentials: room is active",
                message: "Room must be over before exporting requests.",
            });
        }

        const requests = await Request.find({ roomId: room._id });

        if (!requests.length) {
            return res.status(404).json({
                success: false,
                error: "Resource not found",
                message: "Could not find any requests for this room.",
            });
        }

        // --- Prepare rows --- \\

        const rows = requests.map((r) => ({
            title: neutralizeCsvCell(r.track.title),
            artist: neutralizeCsvCell(r.track.artist),
            votes: r.votes,
            status: r.status,
            // playedAt: r.playedAt ? formatTo12HourTime(r.playedAt) : '',
            playedAt: r.playedAt ? formatTo12HourTime(r.playedAt) : "",
            requestedAt: formatToFullDate12Hour(r.createdAt),
            requestedBy: neutralizeCsvCell(r.requestedBy),
        }));

        // --- CSV writer --- \\

        const csvStringifier = createObjectCsvStringifier({
            alwaysQuote: true,
            header: [
                { id: "title", title: "Title" },
                { id: "artist", title: "Artist" },
                { id: "votes", title: "Votes" },
                { id: "status", title: "Status" },
                { id: "playedAt", title: "Played At" },
                { id: "requestedAt", title: "Requested At" },
                { id: "requestedBy", title: "Requested By" },
            ],
        });

        const csvHeader = csvStringifier.getHeaderString();
        const csvBody = csvStringifier.stringifyRecords(rows);

        // ----- Stream response ------------------------------------------------
        res.setHeader("Content-Type", "text/csv");
        res.setHeader("Content-Disposition", `attachment; filename="requests-${roomCode}.csv"`);
        res.write(csvHeader);
        res.write(csvBody);
        res.end();
    } catch (err) {
        req.log.error({ err }, "There was an error attempting to export a room's requests as CSV");
        return res.status(500).json({
            success: false,
            error: "Internal Server Error",
            message: "We're having trouble exporting the CSV, please try again.",
        });
    }
};

/**
 * @desc    Exporting a Room's Requests as Plain text
 * @route   GET /api/exports/:roomCode/export/txt
 * @access  PRIVATE
 * @feats   Exports all requests from an inactive room for its owner.
 */

export const exportRoomRequestsTxt = async (req: ExpressRequest, res: Response) => {
    const { roomCode: rawRoomCode } = req.params;
    const roomCode = typeof rawRoomCode === "string" ? rawRoomCode.trim().toUpperCase() : "";

    if (!roomCode) {
        return res.status(400).json({
            success: false,
            error: "Invalid Credentials: room code missing",
            message: "Room code is required.",
        });
    }

    try {
        const room = await Room.findOne({ roomCode }).select("roomCreator active").lean();

        if (!room) {
            return res.status(404).json({
                success: false,
                error: "Resource not found",
                message: "Room does not exist.",
            });
        }

        if (room.roomCreator.toString() !== req.user!._id.toString()) {
            return res.status(403).json({
                success: false,
                error: "Forbidden - Not authorized",
                message: "You are not authorized to export requests for rooms you did not create.",
            });
        }

        if (room.active) {
            return res.status(400).json({
                success: false,
                error: "Invalid Credentials: room is active",
                message: "Room must be over before exporting requests.",
            });
        }

        const requests = await Request.find({ roomId: room._id });

        if (!requests.length) {
            return res.status(404).json({
                success: false,
                error: "Resource not found",
                message: "Could not find any requests for this room.",
            });
        }

        // --- Build a nice table --- \\

        const header = [
            pad("Title", 30),
            pad("Artist", 25),
            pad("Votes", 6),
            pad("Status", 10),
            pad("Played At", 12),
            pad("Requested At", 20),
            pad("Requested By", 20),
        ].join(" | ");

        const separator = "-".repeat(header.length);

        const lines = [header, separator];

        for (const r of requests) {
            const line = [
                pad(truncate(r.track.title, 30), 30),
                pad(truncate(r.track.artist, 25), 25),
                pad(String(r.votes), 6),
                pad(r.status, 10),
                pad(r.playedAt ? formatTo12HourTime(r.playedAt) : "", 12),
                pad(formatToFullDate12Hour(r.createdAt), 20),
                pad(String(r.requestedBy), 20),
            ].join(" | ");
            lines.push(line);
        }

        const txt = lines.join("\n");

        // ----- Stream response ------------------------------------------------
        res.setHeader("Content-Type", "text/plain");
        res.setHeader("Content-Disposition", `attachment; filename="requests-${roomCode}.txt"`);
        res.send(txt);
    } catch (err) {
        req.log.error({ err }, "There was an error exporting requests as plaintext");
        return res.status(500).json({
            success: false,
            error: "Internal Server Error",
            message: "We're having trouble exporting the plain text file, please try again.",
        });
    }
};

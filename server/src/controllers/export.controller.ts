import Room from "../models/room.model";
import Request from "../models/request.model.js";
import Tracklist from "../models/tracklist.model";
import { formatTo12HourTime, formatToFullDate12Hour } from "../utils/formatters/format.times.js";
import { createObjectCsvStringifier } from "csv-writer";
import { pad, truncate } from "../utils/formatters/plaintext-helpers.js";
import { isObjectIdOrHexString, type Types } from "mongoose";
import type { Request as ExpressRequest, Response } from "express";

type ExportMode = "tracklist" | "requests" | "tracklistByCode";

interface AuthorizedExportRoom {
    roomId: Types.ObjectId;
    fileIdentifier: string;
    roomName: string;
}

const OBJECT_ID_HEX_PATTERN = /^[a-fA-F0-9]{24}$/;

const neutralizeCsvCell = (value: string | null | undefined) => {
    const text = value ?? "";
    // Preserve the cell's text, including whitespace that may conceal a formula.
    return /^[=+\-@\x00-\x1f\x7f]/.test(text) || /^[\s\x00-\x1f\x7f]+[=+\-@]/.test(text)
        ? `'${text}`
        : text;
};

const sanitizeM3uLine = (value: string | null | undefined): string =>
    String(value ?? "")
        .replace(/[\r\n]+/g, " ")
        .trim();

const escapeXmlAttr = (value: string | number | null | undefined): string =>
    String(value ?? "")
        .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&apos;");

const sanitizeFilenameIdentifier = (value: string): string =>
    value.replace(/[^a-zA-Z0-9_-]/g, "") || "export";

const resolveInactiveOwnedRoom = async (
    req: ExpressRequest,
    res: Response,
    mode: ExportMode,
): Promise<AuthorizedExportRoom | null> => {
    if (mode === "tracklist") {
        const { roomId } = req.params;
        if (!roomId || typeof roomId !== "string") {
            res.status(400).json({
                success: false,
                error: "Invalid Credentials: room ID missing",
                message: "Room ID is required.",
            });
            return null;
        }

        if (!isObjectIdOrHexString(roomId)) {
            res.status(400).json({
                success: false,
                error: "Invalid Credentials: room ID invalid",
                message: "Room ID is invalid.",
            });
            return null;
        }

        const room = await Room.findById(roomId).select("roomCreator active roomCode roomName").lean();
        if (!room) {
            res.status(404).json({
                success: false,
                error: "Resource not found",
                message: "Room not found.",
            });
            return null;
        }

        if (room.roomCreator.toString() !== req.user!._id.toString()) {
            res.status(403).json({
                success: false,
                error: "Forbidden - Not authorized",
                message:
                    "You are not authorized to export tracklists for rooms you did not create.",
            });
            return null;
        }

        if (room.active) {
            res.status(400).json({
                success: false,
                error: "Invalid Credentials: room is active",
                message: "A room must be inactive to export the tracklist.",
            });
            return null;
        }

        return {
            roomId: room._id,
            fileIdentifier: room.roomCode || roomId,
            roomName: room.roomName || room.roomCode || "Sway Set",
        };
    }

    if (mode === "tracklistByCode") {
        const rawIdentifier = req.params.roomCode ?? req.params.roomId;
        const trimmed = typeof rawIdentifier === "string" ? rawIdentifier.trim() : "";

        if (!trimmed) {
            res.status(400).json({
                success: false,
                error: "Invalid Credentials: room code missing",
                message: "Room code is required.",
            });
            return null;
        }

        const room = OBJECT_ID_HEX_PATTERN.test(trimmed)
            ? await Room.findById(trimmed).select("roomCreator active roomCode roomName").lean()
            : await Room.findOne({ roomCode: trimmed.toUpperCase() })
                  .select("roomCreator active roomCode roomName")
                  .lean();

        if (!room) {
            res.status(404).json({
                success: false,
                error: "Resource not found",
                message: "Room not found.",
            });
            return null;
        }

        if (room.roomCreator.toString() !== req.user!._id.toString()) {
            res.status(403).json({
                success: false,
                error: "Forbidden - Not authorized",
                message:
                    "You are not authorized to export tracklists for rooms you did not create.",
            });
            return null;
        }

        if (room.active) {
            res.status(400).json({
                success: false,
                error: "Invalid Credentials: room is active",
                message: "A room must be inactive to export the tracklist.",
            });
            return null;
        }

        return {
            roomId: room._id,
            fileIdentifier: sanitizeFilenameIdentifier(room.roomCode || trimmed),
            roomName: room.roomName || room.roomCode || "Sway Set",
        };
    }

    const { roomCode: rawRoomCode } = req.params;
    const roomCode = typeof rawRoomCode === "string" ? rawRoomCode.trim().toUpperCase() : "";

    if (!roomCode) {
        res.status(400).json({
            success: false,
            error: "Invalid Credentials: room code missing",
            message: "Room code is required.",
        });
        return null;
    }

    const room = await Room.findOne({ roomCode }).select("roomCreator active roomName").lean();
    if (!room) {
        res.status(404).json({
            success: false,
            error: "Resource not found",
            message: "Room does not exist.",
        });
        return null;
    }

    if (room.roomCreator.toString() !== req.user!._id.toString()) {
        res.status(403).json({
            success: false,
            error: "Forbidden - Not authorized",
            message: "You are not authorized to export requests for rooms you did not create.",
        });
        return null;
    }

    if (room.active) {
        res.status(400).json({
            success: false,
            error: "Invalid Credentials: room is active",
            message: "Room must be over before exporting requests.",
        });
        return null;
    }

    return {
        roomId: room._id,
        fileIdentifier: roomCode,
        roomName: room.roomName || roomCode,
    };
};

const fetchExportRequests = async (
    roomId: Types.ObjectId,
    res: Response,
    options: { playedOnly: boolean; allowEmpty?: boolean; sort?: Record<string, 1 | -1> },
) => {
    const query = options.playedOnly ? { roomId, status: "played" as const } : { roomId };
    const cursor = Request.find(query);
    if (options.sort) cursor.sort(options.sort);
    const requests = await cursor.lean();

    if (!options.allowEmpty && !requests.length) {
        res.status(404).json({
            success: false,
            error: "Resource not found",
            message: options.playedOnly
                ? "Could not find any played songs for this room."
                : "Could not find any requests for this room.",
        });
        return null;
    }

    return requests;
};

const resolveAuthorizedCustomTracklist = async (req: ExpressRequest, res: Response) => {
    const rawId = req.params.id;
    const id = typeof rawId === "string" ? rawId.trim() : "";

    if (!id || !OBJECT_ID_HEX_PATTERN.test(id)) {
        res.status(400).json({
            success: false,
            error: "Invalid Credentials: tracklist ID invalid",
            message: "Tracklist ID is invalid.",
        });
        return null;
    }

    const tracklist = await Tracklist.findById(id).lean();
    if (!tracklist) {
        res.status(404).json({
            success: false,
            error: "Resource not found",
            message: "Tracklist not found.",
        });
        return null;
    }

    const isOwner = tracklist.userId.toString() === req.user!._id.toString();
    const isPublic = tracklist.visibility === "public";

    if (!isOwner && !isPublic) {
        res.status(403).json({
            success: false,
            error: "Forbidden - Not authorized",
            message: "You are not authorized to export this private tracklist.",
        });
        return null;
    }

    if (!isPublic) {
        res.setHeader("Cache-Control", "private, no-store");
    }

    return tracklist;
};

const sendCsvAttachment = <T extends Record<string, unknown>>(
    res: Response,
    filename: string,
    header: Array<{ id: keyof T & string; title: string }>,
    rows: T[],
) => {
    const csvStringifier = createObjectCsvStringifier({
        // csv-writer otherwise leaves lone carriage returns unquoted.
        alwaysQuote: true,
        header,
    });

    const csvHeader = csvStringifier.getHeaderString() ?? "";
    const csvBody = csvStringifier.stringifyRecords(rows);

    res.setHeader("Content-Type", "text/csv");
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
    res.send(`${csvHeader}${csvBody}`);
};

const sendTxtAttachment = (res: Response, filename: string, content: string) => {
    res.setHeader("Content-Type", "text/plain");
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
    res.send(content);
};

/**
 * @desc    Export Room Tracklist JSON (Played songs only)
 * @route   GET /api/exports/:roomId/tracklist/json
 * @access  PRIVATE
 * @feats   Allows authorized users to export the tracklist for a room, once it's over. (only songs that were played during the room)
 */
export const exportTracklistJson = async (req: ExpressRequest, res: Response) => {
    try {
        const resolved = await resolveInactiveOwnedRoom(req, res, "tracklist");
        if (!resolved) return;

        const playedSongs = await fetchExportRequests(resolved.roomId, res, {
            playedOnly: true,
            allowEmpty: true,
        });
        if (!playedSongs) return;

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
    try {
        const resolved = await resolveInactiveOwnedRoom(req, res, "tracklist");
        if (!resolved) return;

        const playedSongs = await fetchExportRequests(resolved.roomId, res, {
            playedOnly: true,
        });
        if (!playedSongs) return;

        const rows = playedSongs.map((request) => ({
            title: neutralizeCsvCell(request.track.title),
            artist: neutralizeCsvCell(request.track.artist),
            playedAt: request.playedAt ? formatTo12HourTime(request.playedAt) : "",
        }));

        sendCsvAttachment(
            res,
            `tracklist-${resolved.fileIdentifier}.csv`,
            [
                { id: "title", title: "Title" },
                { id: "artist", title: "Artist" },
                { id: "playedAt", title: "Played At" },
            ],
            rows,
        );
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
    try {
        const resolved = await resolveInactiveOwnedRoom(req, res, "tracklist");
        if (!resolved) return;

        const playedSongs = await fetchExportRequests(resolved.roomId, res, {
            playedOnly: true,
        });
        if (!playedSongs) return;

        const header = [pad("Title", 35), pad("Artist", 30), pad("Played At", 12)].join(" | ");
        const lines = [header, "-".repeat(header.length)];

        for (const request of playedSongs) {
            lines.push(
                [
                    pad(truncate(request.track.title, 35), 35),
                    pad(truncate(request.track.artist, 30), 30),
                    pad(request.playedAt ? formatTo12HourTime(request.playedAt) : "", 12),
                ].join(" | "),
            );
        }

        sendTxtAttachment(res, `tracklist-${resolved.fileIdentifier}.txt`, lines.join("\n"));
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
 * @desc    Export Room Tracklist M3U (Played songs only)
 * @route   GET /api/exports/:roomCode/tracklist/m3u
 * @access  PRIVATE
 */
export const exportTracklistM3u = async (req: ExpressRequest, res: Response) => {
    try {
        const resolved = await resolveInactiveOwnedRoom(req, res, "tracklistByCode");
        if (!resolved) return;

        const playedSongs = await fetchExportRequests(resolved.roomId, res, {
            playedOnly: true,
            sort: { playedAt: 1, createdAt: 1, _id: 1 },
        });
        if (!playedSongs) return;

        const lines = ["#EXTM3U"];
        for (const request of playedSongs) {
            const durationSeconds =
                typeof request.track.durationMs === "number" &&
                Number.isFinite(request.track.durationMs) &&
                request.track.durationMs >= 0
                    ? Math.round(request.track.durationMs / 1000)
                    : -1;
            const artist = sanitizeM3uLine(request.track.artist);
            const title = sanitizeM3uLine(request.track.title);
            const trackLocation =
                sanitizeM3uLine(request.track.spotifyURI) ||
                sanitizeM3uLine(request.track.spotifyLink) ||
                sanitizeM3uLine(request.track.spotifyTrackId) ||
                `${artist} - ${title}`;

            lines.push(`#EXTINF:${durationSeconds},${artist} - ${title}`);
            lines.push(trackLocation);
        }

        res.setHeader("Content-Type", "audio/x-mpegurl; charset=utf-8");
        res.setHeader(
            "Content-Disposition",
            `attachment; filename="tracklist-${resolved.fileIdentifier}.m3u"`,
        );
        return res.send(lines.join("\n"));
    } catch (err) {
        req.log.error({ err }, "There was an error attempting to export a tracklist as M3U");
        return res.status(500).json({
            success: false,
            error: "Internal Server Error",
            message: "We're having trouble exporting your M3U playlist, please try again.",
        });
    }
};

/**
 * @desc    Export Room Tracklist Rekordbox XML (Played songs only)
 * @route   GET /api/exports/:roomCode/tracklist/rekordbox
 * @access  PRIVATE
 */
export const exportTracklistRekordbox = async (req: ExpressRequest, res: Response) => {
    try {
        const resolved = await resolveInactiveOwnedRoom(req, res, "tracklistByCode");
        if (!resolved) return;

        const playedSongs = await fetchExportRequests(resolved.roomId, res, {
            playedOnly: true,
            sort: { playedAt: 1, createdAt: 1, _id: 1 },
        });
        if (!playedSongs) return;

        const collectionTracks: string[] = [];
        const playlistEntries: string[] = [];

        playedSongs.forEach((request, index) => {
            const trackId = String(index + 1);
            const totalTime =
                typeof request.track.durationMs === "number" &&
                Number.isFinite(request.track.durationMs) &&
                request.track.durationMs >= 0
                    ? String(Math.round(request.track.durationMs / 1000))
                    : "0";
            const commentParts = [
                request.playedAt ? `Played at ${formatTo12HourTime(request.playedAt)}` : "",
                request.requestedBy ? `Requested by ${request.requestedBy}` : "",
            ].filter(Boolean);
            const comments = commentParts.join(" | ");

            collectionTracks.push(
                `    <TRACK TrackID="${escapeXmlAttr(trackId)}" Name="${escapeXmlAttr(request.track.title)}" Artist="${escapeXmlAttr(request.track.artist)}" TotalTime="${escapeXmlAttr(totalTime)}" Comments="${escapeXmlAttr(comments)}"/>`,
            );
            playlistEntries.push(`        <TRACK Key="${escapeXmlAttr(trackId)}"/>`);
        });

        const entries = String(playedSongs.length);
        const xml = [
            '<?xml version="1.0" encoding="UTF-8"?>',
            '<DJ_PLAYLISTS Version="1.0.0">',
            '  <PRODUCT Name="Sway" Version="1.0.0" Company="Sway"/>',
            `  <COLLECTION Entries="${entries}">`,
            ...collectionTracks,
            "  </COLLECTION>",
            "  <PLAYLISTS>",
            '    <NODE Type="0" Name="ROOT" Count="1">',
            `      <NODE Name="${escapeXmlAttr(resolved.roomName)}" Type="1" KeyType="0" Entries="${entries}">`,
            ...playlistEntries,
            "      </NODE>",
            "    </NODE>",
            "  </PLAYLISTS>",
            "</DJ_PLAYLISTS>",
        ].join("\n");

        res.setHeader("Content-Type", "application/xml; charset=utf-8");
        res.setHeader(
            "Content-Disposition",
            `attachment; filename="tracklist-${resolved.fileIdentifier}-rekordbox.xml"`,
        );
        return res.send(xml);
    } catch (err) {
        req.log.error(
            { err },
            "There was an error attempting to export a tracklist as Rekordbox XML",
        );
        return res.status(500).json({
            success: false,
            error: "Internal Server Error",
            message: "We're having trouble exporting your Rekordbox XML, please try again.",
        });
    }
};

/**
 * @desc    Export Custom Tracklist JSON
 * @route   GET /api/exports/tracklists/:id/json
 * @access  PRIVATE
 */
export const exportCustomTracklistJson = async (req: ExpressRequest, res: Response) => {
    try {
        const tracklist = await resolveAuthorizedCustomTracklist(req, res);
        if (!tracklist) return;

        return res.status(200).json({
            success: true,
            message: "Tracklist exported successfully.",
            tracklist: {
                _id: String(tracklist._id),
                title: tracklist.title,
                description: tracklist.description ?? "",
                visibility: tracklist.visibility,
                tracks: (tracklist.tracks ?? []).map((track, index) => ({
                    position: index + 1,
                    title: track.title,
                    artist: track.artist,
                    bpm: track.bpm ?? null,
                    key: track.key ?? null,
                    note: track.note ?? null,
                    spotifyTrackId: track.spotifyTrackId ?? null,
                    spotifyLink: track.spotifyLink ?? null,
                })),
            },
        });
    } catch (err) {
        req.log.error({ err }, "There was an error exporting a custom tracklist as JSON");
        return res.status(500).json({
            success: false,
            error: "Internal Server Error",
            message: "We're having trouble exporting the tracklist, please try again.",
        });
    }
};

/**
 * @desc    Export Custom Tracklist CSV
 * @route   GET /api/exports/tracklists/:id/csv
 * @access  PRIVATE
 */
export const exportCustomTracklistCsv = async (req: ExpressRequest, res: Response) => {
    try {
        const tracklist = await resolveAuthorizedCustomTracklist(req, res);
        if (!tracklist) return;

        const rows = (tracklist.tracks ?? []).map((track, index) => ({
            position: index + 1,
            title: neutralizeCsvCell(track.title),
            artist: neutralizeCsvCell(track.artist),
            bpm: track.bpm != null ? String(track.bpm) : "",
            key: neutralizeCsvCell(track.key),
            note: neutralizeCsvCell(track.note),
            spotifyLink: neutralizeCsvCell(track.spotifyLink),
        }));

        sendCsvAttachment(
            res,
            `tracklist-${sanitizeFilenameIdentifier(String(tracklist._id))}.csv`,
            [
                { id: "position", title: "Position" },
                { id: "title", title: "Title" },
                { id: "artist", title: "Artist" },
                { id: "bpm", title: "BPM" },
                { id: "key", title: "Key" },
                { id: "note", title: "Note" },
                { id: "spotifyLink", title: "Spotify Link" },
            ],
            rows,
        );
    } catch (err) {
        req.log.error({ err }, "There was an error exporting a custom tracklist as CSV");
        return res.status(500).json({
            success: false,
            error: "Internal Server Error",
            message: "We're having trouble exporting the CSV, please try again.",
        });
    }
};

/**
 * @desc    Export Custom Tracklist Plain text
 * @route   GET /api/exports/tracklists/:id/txt
 * @access  PRIVATE
 */
export const exportCustomTracklistTxt = async (req: ExpressRequest, res: Response) => {
    try {
        const tracklist = await resolveAuthorizedCustomTracklist(req, res);
        if (!tracklist) return;

        const header = [
            pad("#", 4),
            pad("Title", 35),
            pad("Artist", 30),
            pad("BPM", 6),
            pad("Key", 8),
            pad("Note", 30),
        ].join(" | ");

        const lines = [
            tracklist.title,
            ...(tracklist.description ? [tracklist.description] : []),
            "",
            header,
            "-".repeat(header.length),
        ];

        for (const [index, track] of (tracklist.tracks ?? []).entries()) {
            lines.push(
                [
                    pad(String(index + 1), 4),
                    pad(truncate(track.title, 35), 35),
                    pad(truncate(track.artist, 30), 30),
                    pad(track.bpm != null ? String(track.bpm) : "", 6),
                    pad(truncate(track.key ?? "", 8), 8),
                    pad(truncate(track.note ?? "", 30), 30),
                ].join(" | "),
            );
        }

        sendTxtAttachment(
            res,
            `tracklist-${sanitizeFilenameIdentifier(String(tracklist._id))}.txt`,
            lines.join("\n"),
        );
    } catch (err) {
        req.log.error({ err }, "There was an error exporting a custom tracklist as plaintext");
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
    try {
        const resolved = await resolveInactiveOwnedRoom(req, res, "requests");
        if (!resolved) return;

        const requests = await fetchExportRequests(resolved.roomId, res, {
            playedOnly: false,
        });
        if (!requests) return;

        const data = requests.map((item) => ({
            title: item.track.title,
            artist: item.track.artist,
            votes: item.votes,
            status: item.status,
            playedAt: item.playedAt ? formatTo12HourTime(item.playedAt) : "",
            requestedAt: formatToFullDate12Hour(item.createdAt),
            requestedBy: item.requestedBy,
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
    try {
        const resolved = await resolveInactiveOwnedRoom(req, res, "requests");
        if (!resolved) return;

        const requests = await fetchExportRequests(resolved.roomId, res, {
            playedOnly: false,
        });
        if (!requests) return;

        const rows = requests.map((r) => ({
            title: neutralizeCsvCell(r.track.title),
            artist: neutralizeCsvCell(r.track.artist),
            votes: r.votes,
            status: r.status,
            playedAt: r.playedAt ? formatTo12HourTime(r.playedAt) : "",
            requestedAt: formatToFullDate12Hour(r.createdAt),
            requestedBy: neutralizeCsvCell(r.requestedBy),
        }));

        sendCsvAttachment(
            res,
            `requests-${resolved.fileIdentifier}.csv`,
            [
                { id: "title", title: "Title" },
                { id: "artist", title: "Artist" },
                { id: "votes", title: "Votes" },
                { id: "status", title: "Status" },
                { id: "playedAt", title: "Played At" },
                { id: "requestedAt", title: "Requested At" },
                { id: "requestedBy", title: "Requested By" },
            ],
            rows,
        );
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
    try {
        const resolved = await resolveInactiveOwnedRoom(req, res, "requests");
        if (!resolved) return;

        const requests = await fetchExportRequests(resolved.roomId, res, {
            playedOnly: false,
        });
        if (!requests) return;

        const header = [
            pad("Title", 30),
            pad("Artist", 25),
            pad("Votes", 6),
            pad("Status", 10),
            pad("Played At", 12),
            pad("Requested At", 20),
            pad("Requested By", 20),
        ].join(" | ");

        const lines = [header, "-".repeat(header.length)];

        for (const r of requests) {
            lines.push(
                [
                    pad(truncate(r.track.title, 30), 30),
                    pad(truncate(r.track.artist, 25), 25),
                    pad(String(r.votes), 6),
                    pad(r.status, 10),
                    pad(r.playedAt ? formatTo12HourTime(r.playedAt) : "", 12),
                    pad(formatToFullDate12Hour(r.createdAt), 20),
                    pad(String(r.requestedBy), 20),
                ].join(" | "),
            );
        }

        sendTxtAttachment(res, `requests-${resolved.fileIdentifier}.txt`, lines.join("\n"));
    } catch (err) {
        req.log.error({ err }, "There was an error exporting requests as plaintext");
        return res.status(500).json({
            success: false,
            error: "Internal Server Error",
            message: "We're having trouble exporting the plain text file, please try again.",
        });
    }
};

import express from "express";
import type { Response } from "express";
import { createHash, randomBytes } from "node:crypto";
import { rateLimit, type Options } from "express-rate-limit";
import { DemoSession, type DemoDocument } from "./demo.model";
import { demoRecommendations, demoRequest, seedDemo } from "./demo.seed";
import { demoDisplayQr } from "./demo.display";
import { DemoSpotifyError, getDemoSpotifyTrack, searchDemoSpotify, sendDemoSpotifyError } from "./demo.spotify";
import {
    runVibeSearch,
    sendVibeSearchError,
    VIBE_SEARCH_MAX_PROMPT_LENGTH,
    VIBE_SEARCH_MIN_PROMPT_LENGTH,
    VIBE_SEARCH_ROOM_GUEST_LIMIT,
    VIBE_SEARCH_ROOM_WINDOW_MS,
    VibeSearchError,
} from "../services/vibe-search.service";
import type { RoomRecapAiInsight } from "../models/room-recap.model";
import { computeRecapStats, formatRoomRecapResponse, pickThemeVariant } from "../services/room-recap.service";
import { enrichLog, trackEvent } from "../config/logger";

export const DEMO_LIFETIME_MS = 30 * 60_000;
export const hashDemoToken = (token: string) => createHash("sha256").update(token).digest("hex");
const fail = (res: Response, status: number, message: string) => res.status(status).json({ success: false, message });
const limiter = (windowMs: number, limit: number, extra: Partial<Options> = {}) => rateLimit({
    windowMs, limit, standardHeaders: "draft-8", legacyHeaders: false,
    message: { success: false, message: "Too many demo requests. Please try again shortly." }, ...extra,
});
export const demoCreationLimiter = limiter(60 * 60_000, 10);
export const demoSpotifyIpLimiter = limiter(60_000, 60, {
    message: { success: false, message: "Too many demo music searches from this network. Please try again in a minute." },
});
export const demoSpotifySessionLimiter = limiter(60_000, 20, {
    keyGenerator: (_req, res) => String(res.locals.demo._id),
    message: { success: false, message: "Demo music search limit reached. Please try again in a minute." },
});
const demoRouter = express.Router();
demoRouter.use(limiter(60_000, 240));
demoRouter.use((_req, res, next) => { res.set("Cache-Control", "no-store"); next(); });

demoRouter.post("/session", demoCreationLimiter, async (_req, res) => {
    const djToken = randomBytes(32).toString("hex");
    const guestToken = randomBytes(32).toString("hex");
    const session = await DemoSession.create({
        djTokenHash: hashDemoToken(djToken), guestTokenHash: hashDemoToken(guestToken),
        expiresAt: new Date(Date.now() + DEMO_LIFETIME_MS), ...seedDemo(),
    });
    trackEvent("demo_started", { demoSessionId: String(session._id) });
    res.status(201).json({ success: true, djToken, guestToken, expiresAt: session.expiresAt,
        room: session.room, user: session.user });
});

demoRouter.use(async (req, res, next) => {
    const token = req.get("X-Demo-Token");
    if (!token || !/^[a-f0-9]{64}$/.test(token)) return fail(res, 401, "Start a demo to continue.");
    const hash = hashDemoToken(token);
    const session = await DemoSession.findOne({ $or: [{ djTokenHash: hash }, { guestTokenHash: hash }] });
    if (!session || session.expiresAt.getTime() <= Date.now()) return fail(res, 410, "Your demo has expired. Start a new demo to keep exploring.");
    res.locals.demo = session;
    res.locals.role = session.djTokenHash === hash ? "dj" : "guest";
    enrichLog({ demoSessionId: String(session._id), demoRole: res.locals.role });
    next();
});
demoRouter.use(limiter(60_000, 180, { keyGenerator: (_req, res) => String(res.locals.demo._id) }));
demoRouter.use(limiter(60_000, 40, { keyGenerator: (_req, res) => String(res.locals.demo._id), skip: (req) => req.method === "GET" }));

// Apply only after authentication/expiry checks, including song submissions that
// may verify a track upstream. Submitting directly cannot bypass search limits.
demoRouter.use("/api/spotify", demoSpotifyIpLimiter, demoSpotifySessionLimiter);
demoRouter.post("/api/requests", demoSpotifyIpLimiter, demoSpotifySessionLimiter);

demoRouter.get("/session", (_req, res) => {
    const session: DemoDocument = res.locals.demo;
    res.json({ success: true, expiresAt: session.expiresAt, room: session.room, user: session.user });
});

// Saving an entire sandbox uses a version check to prevent concurrent lost updates.
async function save(session: DemoDocument, res: Response) {
    session.markModified("room");
    session.markModified("user");
    session.markModified("requests");
    try { await session.save(); return true; }
    catch (error) {
        if (error instanceof Error && error.name === "VersionError") {
            fail(res, 409, "The demo changed in another view. Please try again.");
            return false;
        }
        throw error;
    }
}

demoRouter.post("/reset", async (_req, res) => {
    const session: DemoDocument = res.locals.demo;
    const seed = seedDemo();
    // Keep URLs, role tokens and the fixed expiration stable across resets.
    session.room = { ...seed.room, _id: session.room._id, roomCode: session.room.roomCode, roomCreator: session.user._id };
    session.user = { ...seed.user, _id: session.user._id };
    session.requests = seed.requests.map((request) => ({ ...request, roomId: session.room._id }));
    session.votedIds = [];
    if (await save(session, res)) {
        trackEvent("demo_reset", { demoSessionId: String(session._id) });
        res.json({ success: true, message: "Demo reset." });
    }
});

// Only these API contracts exist in the sandbox. No normal controllers, credentials,
// account integrations, production IDs or production database collections are used.
demoRouter.use("/api", async (req, res) => {
    const session: DemoDocument = res.locals.demo;
    const { room, user } = session;
    const requests = session.requests;
    const path = req.path;
    const body = req.body ?? {};
    const ok = (data = {}) => res.json({ success: true, ...data });
    const ownRoom = (id: unknown) => id === room._id || id === room.roomCode;
    const dj = () => res.locals.role === "dj";
    const notFound = () => fail(res, 404, "That item is not part of your demo.");
    const publicRequest = (request: (typeof requests)[number]) => {
        const { demotedRequestId: _hidden, ...rest } = request;
        return rest;
    };

    if (req.method === "GET") {
        if (path === "/users/me") return ok({ user });
        if (path === "/rooms/recent") return ok({ latestRooms: [room] });
        const recapMatch = path.match(/^\/rooms\/([^/]+)\/recap$/);
        if (recapMatch) {
            if (!ownRoom(recapMatch[1])) return notFound();
            if (room.active) return fail(res, 409, "This demo room is still live. End the room to view its recap.");
            const stats = computeRecapStats(room, requests, []);
            if (stats.uniqueParticipants === 0) {
                stats.uniqueParticipants = Math.max(4, requests.length);
            }
            const leadTrack = stats.topSongs[0];
            const secondTrack = stats.topSongs[1];
            const thirdTrack = stats.topSongs[2];
            const connectionTracks = [leadTrack?.title, secondTrack?.title, thirdTrack?.title]
                .filter((title): title is string => Boolean(title))
                .slice(0, 3);
            const aiInsight: RoomRecapAiInsight = {
                vibeTitle: "Neon Pulse & Velvet Grooves",
                topGenre: "Club Pop & House",
                headline: leadTrack
                    ? `The room rallied early around ${leadTrack.title} and kept the dancefloor locked in from opener to close.`
                    : "The crowd kept the room moving with nonstop groove-heavy requests all night.",
                connection: {
                    tracks: connectionTracks.length >= 2
                        ? connectionTracks
                        : ["DtMF", "The Color Violet", "Free Your Mind"],
                    insight: leadTrack && secondTrack
                        ? `Pairing ${leadTrack.artist} with ${secondTrack.artist} bridged glossy vocal hooks and late-night club bounce without losing momentum.`
                        : "Four-on-the-floor disco warmth met slick nocturnal synths, weaving every request into one cohesive dancefloor arc.",
                },
                crowdNote: "The crowd voted early and often, pushing sing-along favorites straight to the top whenever the energy climbed.",
            };
            const recap = formatRoomRecapResponse(
                room,
                {
                    themeVariant: pickThemeVariant(room.roomCode),
                    stats,
                    aiStatus: "ready",
                    aiInsight,
                    generatedAt: room.endedAt ?? new Date().toISOString(),
                },
                user.username,
            );
            return ok({ recap });
        }
        const roomMatch = path.match(/^\/rooms\/([^/]+)(\/fetch\/(requests|spotify\/played))?$/);
        if (roomMatch) {
            if (!ownRoom(roomMatch[1])) return notFound();
            if (!roomMatch[2]) return ok({ roomDetails: {
                ...room,
                djUsername: user.username,
                liveGuests: room.active ? (room.liveGuests ?? 24) : 0,
                uniqueGuests: room.uniqueGuests ?? 38,
                peakConcurrentGuests: room.peakConcurrentGuests ?? 29,
                roomQr: await demoDisplayQr(),
            } });
            const played = roomMatch[3] === "spotify/played";
            const rows = played
                ? requests.filter((r) => r.status === "played").sort((a, b) => Date.parse(a.playedAt ?? "") - Date.parse(b.playedAt ?? ""))
                : requests;
            return ok({ data: rows.map((r) => ({
                id: r._id, title: r.track.title, artist: r.track.artist, albumArtUrl: r.track.albumArtUrl,
                spotifyUri: r.track.spotifyURI, spotifyLink: r.track.spotifyLink, explicit: r.track.explicit, status: r.status, votes: r.votes,
                requestedAt: r.createdAt, requestedBy: r.requestedBy, playedAt: r.playedAt,
            })) });
        }
        const listMatch = path.match(/^\/requests\/([^/]+)\/(requests|filter)$/);
        if (listMatch) {
            if (!ownRoom(listMatch[1])) return notFound();
            const activeOnly = listMatch[2] === "requests" && req.query.scope === "active";
            return ok({
                requests: requests
                    .filter((r) => activeOnly
                        ? r.status === "pending" || r.status === "playing"
                        : !req.query.status || r.status === req.query.status)
                    .sort((a, b) => b.votes - a.votes || Date.parse(a.createdAt) - Date.parse(b.createdAt) || a._id.localeCompare(b._id))
                    .map(publicRequest),
            });
        }
        const requestMatch = path.match(/^\/requests\/([^/]+)$/);
        if (requestMatch) {
            const item = requests.find((r) => r._id === requestMatch[1]);
            return item ? ok({ request: publicRequest(item) }) : notFound();
        }
        if (path === "/spotify/search") {
            const query = req.query.q;
            if (typeof query !== "string" || query.trim().length < 2 || query.length > 100)
                return fail(res, 400, "Enter a search between 2 and 100 characters.");
            try { return ok({ tracks: await searchDemoSpotify(query) }); }
            catch (error) { return sendDemoSpotifyError(error, res); }
        }
        const trackMatch = path.match(/^\/spotify\/tracks\/([^/]+)$/);
        if (trackMatch) {
            try { return ok({ track: await getDemoSpotifyTrack(trackMatch[1]!) }); }
            catch (error) { return sendDemoSpotifyError(error, res); }
        }
        if (path === `/analytics/${user._id}/recommended-tracks`)
            return ok({ source: "personal", tracks: [...demoRecommendations("personal"), ...demoRecommendations("global")] });
        return fail(res, 403, "This feature is not available in the room demo.");
    }

    if (req.method === "PUT" && path === "/rooms/end") {
        if (!dj()) return fail(res, 403, "Only the DJ can end the demo room.");
        if (!ownRoom(body.roomId)) return notFound();
        const now = new Date().toISOString();
        room.active = false;
        room.liveGuests = 0;
        room.endedAt = now;
        room.updatedAt = now;
        user.hasActiveRoom = false;
        for (const r of requests) {
            if (r.status === "playing") {
                r.status = "played";
                r.completedAt = now;
                r.playedAt ??= now;
                r.updatedAt = now;
                delete (r as Record<string, unknown>).demotedRequestId;
            }
        }
        if (await save(session, res)) return ok({ message: "Demo room ended." });
        return;
    }
    const editRoom = path.match(/^\/rooms\/([^/]+)$/);
    if (req.method === "PUT" && editRoom) {
        if (!dj()) return fail(res, 403, "Only the DJ can edit the demo room.");
        if (!ownRoom(editRoom[1])) return notFound();
        if (body.allowExplicit !== undefined && typeof body.allowExplicit !== "boolean")
            return res.status(400).json({ success: false, error: "Invalid Credentials: allowExplicit must be a boolean", message: "The explicit songs setting must be on or off." });
        if (body.roomName !== undefined && (typeof body.roomName !== "string" || !body.roomName.trim() || body.roomName.length > 100))
            return fail(res, 400, "Enter a room name (up to 100 characters) and description (up to 450 characters).");
        if (body.roomDescription !== undefined && (typeof body.roomDescription !== "string" || !body.roomDescription.trim() || body.roomDescription.length > 450))
            return fail(res, 400, "Enter a room name (up to 100 characters) and description (up to 450 characters).");
        if (body.roomName !== undefined) room.roomName = body.roomName.trim();
        if (body.roomDescription !== undefined) room.roomDescription = body.roomDescription.trim();
        if (body.allowExplicit !== undefined) room.allowExplicit = body.allowExplicit;
        room.updatedAt = new Date().toISOString();
        if (await save(session, res)) return ok({ updatedRoom: room });
        return;
    }
    if (req.method === "POST" && path === "/spotify/vibe-search") {
        const rawPrompt = body.prompt;
        if (
            typeof rawPrompt !== "string" ||
            rawPrompt.trim().length < VIBE_SEARCH_MIN_PROMPT_LENGTH ||
            rawPrompt.length > VIBE_SEARCH_MAX_PROMPT_LENGTH
        ) {
            return fail(res, 400, `Describe the song in ${VIBE_SEARCH_MIN_PROMPT_LENGTH} to ${VIBE_SEARCH_MAX_PROMPT_LENGTH} characters.`);
        }
        try {
            const result = await runVibeSearch(
                {
                    prompt: rawPrompt,
                    allowExplicit: room.allowExplicit !== false,
                    roomDescription: room.roomDescription,
                    guestId: `demo:${String(session._id)}`,
                    scopeKey: `room:${room._id}`,
                    limit: VIBE_SEARCH_ROOM_GUEST_LIMIT,
                    windowMs: VIBE_SEARCH_ROOM_WINDOW_MS,
                },
                { searchFn: searchDemoSpotify },
            );
            return ok(result);
        } catch (error) {
            if (error instanceof VibeSearchError) return sendVibeSearchError(error, res);
            return sendDemoSpotifyError(error, res);
        }
    }
    if (!room.active) return fail(res, 409, "This demo room has ended. Reset it to try again.");
    if (req.method === "POST" && path === "/requests") {
        if (!ownRoom(body.roomId)) return notFound();
        const trackId = body.track?.spotifyTrackId;
        if (typeof trackId !== "string" || !/^[A-Za-z0-9]{22}$/.test(trackId)) return fail(res, 400, "Choose a valid Spotify track.");
        const existing = requests.find((r) => r.track.spotifyTrackId === trackId && ["pending", "playing"].includes(r.status));
        // Mirrors the real app (D4, D5, D7): with the filter on, only a track Spotify confirmed clean gets in,
        // including votes through this route on an already-queued song. Sessions saved before the flag existed allow explicit.
        const blocksExplicit = room.allowExplicit === false;
        const lookup = async () => {
            try { return await getDemoSpotifyTrack(trackId); }
            catch (error) {
                if (!blocksExplicit || !(error instanceof DemoSpotifyError) || ![429, 503].includes(error.status)) { sendDemoSpotifyError(error, res); return undefined; }
                if (error.retryAfter) res.set("Retry-After", String(error.retryAfter));
                res.status(503).json({ success: false, error: "Service Unavailable", message: "We couldn't check this song right now, please try again shortly." });
                return undefined;
            }
        };
        const rejectExplicit = (explicit: boolean | undefined) => {
            if (!blocksExplicit || explicit === false) return undefined;
            return explicit
                ? res.status(422).json({ success: false, error: "Unprocessable Entity: explicit track", message: "This room isn't accepting explicit songs." })
                : res.status(503).json({ success: false, error: "Service Unavailable", message: "We couldn't check this song right now, please try again shortly." });
        };
        if (existing && blocksExplicit) {
            let explicit = existing.track.explicit;
            if (typeof explicit !== "boolean") {
                const canonical = await lookup();
                if (!canonical) return;
                explicit = canonical.explicit;
            }
            if (rejectExplicit(explicit)) return;
        }
        if (existing) {
            if (session.votedIds.includes(existing._id)) return fail(res, 409, "You already voted for this song.");
            session.votedIds.push(existing._id);
            existing.votes += 1;
            existing.updatedAt = new Date().toISOString();
            if (await save(session, res)) return ok({ request: publicRequest(existing), alreadyQueued: true });
            return;
        }
        if (requests.length >= 60) return fail(res, 400, "Demo request limit reached. Reset the demo to try again.");
        const track = await lookup();
        if (!track || rejectExplicit(track.explicit)) return;
        // Slow provider responses must not let a session outlive its fixed expiry.
        if (session.expiresAt.getTime() <= Date.now()) return fail(res, 410, "Your demo has expired. Start a new demo to keep exploring.");
        const item = demoRequest(track, room._id, String(body.requestedBy ?? "Demo guest").trim().slice(0, 40) || "Demo guest");
        requests.push(item);
        if (await save(session, res)) return res.status(201).json({ success: true, request: publicRequest(item) });
        return;
    }
    const action = path.match(/^\/requests\/([^/]+)\/(mark-playing|mark-played|undo-playing|delete)$/);
    const isVote = req.method === "PUT" && path === "/requests/vote";
    if (isVote || (action && ((req.method === "PUT" && action[2] !== "delete") || (req.method === "DELETE" && action[2] === "delete")))) {
        if (!isVote && !dj()) return fail(res, 403, "Only the DJ can manage demo requests.");
        const id = isVote ? body.requestId : action![1];
        const item = requests.find((r) => r._id === id);
        if (!item) return notFound();
        const now = new Date().toISOString();
        if (isVote) {
            if (item.status !== "pending") return fail(res, 409, "Only queued songs can receive votes.");
            if (session.votedIds.includes(id)) return fail(res, 409, "You already voted for this song.");
            session.votedIds.push(id); item.votes += 1;
            item.updatedAt = now;
            if (await save(session, res)) return ok({ request: publicRequest(item), message: "Demo updated." });
            return;
        } else if (action![2] === "delete") {
            session.requests = requests.filter((r) => r._id !== id);
            item.updatedAt = now;
            if (await save(session, res)) return ok({ request: publicRequest(item), message: "Demo updated." });
            return;
        } else if (action![2] === "mark-playing") {
            if (item.status === "playing") return ok({ request: publicRequest(item), changed: false, demoted: [], message: "Demo updated." });
            if (item.status === "rejected") return fail(res, 409, "Invalid request status transition.");
            let target = item;
            if (item.status === "played") {
                const existing = requests.find((r) => r._id !== item._id && r.track.spotifyTrackId === item.track.spotifyTrackId && ["pending", "playing"].includes(r.status));
                if (existing?.status === "playing") return ok({ request: publicRequest(existing), changed: false, demoted: [], message: "Demo updated." });
                if (existing) target = existing;
                else {
                    target = {
                        ...item,
                        _id: `demo-request-${randomBytes(12).toString("hex")}`,
                        status: "playing",
                        votes: 0,
                        playedAt: now,
                        completedAt: null,
                        requestedBy: null,
                        replayOf: item._id,
                        demotedRequestId: undefined,
                        createdAt: now,
                        updatedAt: now,
                        track: { ...item.track },
                    };
                    requests.push(target);
                }
            }
            const demoted = [];
            for (const other of requests) if (other.status === "playing" && other._id !== target._id) {
                other.status = "played"; other.completedAt = now; other.updatedAt = now; delete other.demotedRequestId; demoted.push(other);
            }
            target.status = "playing"; target.playedAt = now; target.completedAt = null; target.updatedAt = now;
            target.demotedRequestId = demoted.length === 1 ? demoted[0]!._id : undefined;
            if (await save(session, res)) return ok({ request: publicRequest(target), changed: true, demoted: demoted.map(publicRequest), message: "Demo updated." });
            return;
        } else if (action![2] === "undo-playing") {
            if (item.status === "pending") {
                return ok({ request: publicRequest(item), changed: false, deleted: false, restored: null, message: "Playback undone." });
            }
            if (item.status !== "playing") return fail(res, 409, "Only a playing request can be undone.");
            let previous: (typeof requests)[number] | undefined;
            if (item.demotedRequestId) {
                const candidate = requests.find((r) => r._id === item.demotedRequestId);
                if (!candidate || candidate.status !== "played" || candidate.completedAt !== item.playedAt) {
                    return fail(res, 409, "The previous request can no longer be restored.");
                }
                const conflicting = requests.some((r) =>
                    r._id !== item._id && r._id !== candidate._id
                    && r.track.spotifyTrackId === candidate.track.spotifyTrackId
                    && ["pending", "playing"].includes(r.status),
                );
                if (conflicting) return fail(res, 409, "Can't undo because the previous song is queued again.");
                previous = candidate;
            }
            if (previous) {
                previous.status = "playing"; previous.completedAt = null; previous.updatedAt = now;
            }
            if (item.replayOf) {
                session.requests = requests.filter((r) => r._id !== item._id);
                session.votedIds = session.votedIds.filter((votedId) => votedId !== item._id);
                if (await save(session, res)) {
                    return ok({
                        request: null,
                        removedRequestId: item._id,
                        changed: true,
                        deleted: true,
                        restored: previous ? publicRequest(previous) : null,
                        message: "Playback undone and replay removed.",
                    });
                }
                return;
            }
            item.status = "pending"; item.playedAt = null; item.completedAt = null; item.updatedAt = now;
            delete item.demotedRequestId;
            if (await save(session, res)) {
                return ok({
                    request: publicRequest(item),
                    changed: true,
                    deleted: false,
                    restored: previous ? publicRequest(previous) : null,
                    message: "Playback undone.",
                });
            }
            return;
        } else {
            item.status = "played"; item.playedAt ??= now; item.completedAt = now;
            delete item.demotedRequestId;
        }
        item.updatedAt = now;
        if (await save(session, res)) return ok({ request: publicRequest(item), changed: true, demoted: [], message: "Demo updated." });
        return;
    }
    return fail(res, 403, "This action is not available in the demo. Real accounts and external connections cannot be changed.");
});

export default demoRouter;

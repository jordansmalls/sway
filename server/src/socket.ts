import config from "./config/config.js";
import { Server as HttpServer } from "http";
import { Server, Socket } from "socket.io";
import { initSocketIO } from "./controllers/request.controller.js";
import { logger, runWithLogContext } from "./config/logger.js";
import { parseCookieHeader } from "./utils/parse-cookies.js";
import { isValidGuestId } from "./middlewares/guest.middleware.js";
import { resolveSession } from "./middlewares/auth.middleware.js";
import { hasModeratorsFlag } from "./middlewares/feature-flag.middleware.js";
import {
    createRoomPresenceTracker,
    setActivePresenceTracker,
} from "./services/room-presence.js";
import { canModerateRoom } from "./services/room-access.js";
import {
    createBoothPresenceTracker,
    isValidBoothStatus,
    setActiveBoothPresenceTracker,
} from "./services/booth-presence.js";
import {
    initModeratorSocketIO,
    moderatorChannelName,
    userChannelName,
} from "./services/moderator-socket.js";

const OBJECT_ID_REGEX = /^[a-fA-F0-9]{24}$/;

const allowedOrigins = [config.frontend_url];

export type InitSocketOptions = {
    presenceThrottleMs?: number;
};

export const initSocket = (httpServer: HttpServer, options: InitSocketOptions = {}): Server => {
    const io = new Server(httpServer, {
        cors: {
            origin: allowedOrigins,
            methods: ["GET", "HEAD", "PUT", "PATCH", "POST", "DELETE"],
            credentials: true,
        },
        transports: ["websocket", "polling"],
        allowEIO3: true,
        pingTimeout: 60000,
        pingInterval: 25000,
    });

    // Attach to legacy controller if needed
    initSocketIO(io);
    initModeratorSocketIO(io);

    const presence = createRoomPresenceTracker({
        io,
        throttleMs: options.presenceThrottleMs,
    });
    setActivePresenceTracker(presence);

    const boothPresence = createBoothPresenceTracker(io);
    setActiveBoothPresenceTracker(boothPresence);

    const originalClose = io.close.bind(io);
    io.close = ((cb?: (err?: Error) => void) => {
        presence.dispose();
        setActivePresenceTracker(undefined);
        boothPresence.dispose();
        setActiveBoothPresenceTracker(undefined);
        initModeratorSocketIO(undefined);
        return originalClose(cb);
    }) as typeof io.close;

    // Connection Handler
    io.on("connection", (socket: Socket) => {
        const cookies = parseCookieHeader(socket.handshake.headers.cookie);
        const guestId = isValidGuestId(cookies.sway_guest)
            ? cookies.sway_guest.toLowerCase()
            : null;
        const jwtToken = typeof cookies.jwt === "string" && cookies.jwt ? cookies.jwt : null;

        let resolvedSessionPromise:
            | Promise<{ userId: string; username: string | null; modsEnabled: boolean } | null>
            | undefined;
        const getSession = (): Promise<{
            userId: string;
            username: string | null;
            modsEnabled: boolean;
        } | null> => {
            if (!jwtToken) return Promise.resolve(null);
            resolvedSessionPromise ??= resolveSession(jwtToken)
                .then(({ user }) =>
                    user
                        ? {
                              userId: String(user._id),
                              username: user.username ?? null,
                              modsEnabled: hasModeratorsFlag(user),
                          }
                        : null,
                )
                .catch(() => null);
            return resolvedSessionPromise;
        };
        const getUserId = (): Promise<string | null> =>
            getSession().then((session) => session?.userId ?? null);

        const identity = { guestId, getUserId };

        if (jwtToken) {
            void getSession().then((session) => {
                if (session?.modsEnabled && socket.connected) {
                    void socket.join(userChannelName(session.userId));
                }
            });
        }

        socket.on("join-room", (payload: unknown) => {
            runWithLogContext(
                { socketId: socket.id, ...(guestId ? { guestId } : {}), action: "socket.join-room" },
                () => {
                    void presence.handleJoin(socket, payload, identity);
                },
            );
        });
        socket.on("leave-room", (roomId: unknown) => {
            runWithLogContext(
                { socketId: socket.id, ...(guestId ? { guestId } : {}), action: "socket.leave-room" },
                () => {
                    void presence.handleLeave(socket, roomId);
                },
            );
        });
        socket.on("join-moderator-channel", (roomId: unknown) => {
            runWithLogContext(
                { socketId: socket.id, action: "socket.join-moderator-channel" },
                () => {
                    if (typeof roomId !== "string" || !OBJECT_ID_REGEX.test(roomId)) return;
                    void (async () => {
                        const session = await getSession();
                        if (!session?.modsEnabled || !socket.connected) return;
                        const { room, role } = await canModerateRoom(roomId, session.userId);
                        if (!room || !role || !socket.connected) return;
                        await socket.join(moderatorChannelName(roomId));
                        if (!socket.connected) return;
                        boothPresence.handleJoin(socket, roomId, {
                            userId: session.userId,
                            username: session.username ?? (role === "owner" ? "Host" : "Moderator"),
                            role,
                        });
                    })().catch((err) => {
                        logger.error({ err, roomId, socketId: socket.id }, "Failed to join moderator channel");
                    });
                },
            );
        });
        socket.on("set-booth-status", (payload: unknown) => {
            runWithLogContext(
                { socketId: socket.id, action: "socket.set-booth-status" },
                () => {
                    if (!payload || typeof payload !== "object") return;
                    const { roomId, status } = payload as { roomId?: unknown; status?: unknown };
                    if (typeof roomId !== "string" || !OBJECT_ID_REGEX.test(roomId)) return;
                    if (!isValidBoothStatus(status)) return;
                    void (async () => {
                        const session = await getSession();
                        if (!session?.modsEnabled || !socket.connected) return;
                        const { room, role } = await canModerateRoom(roomId, session.userId);
                        if (!room || !role || !socket.connected) return;
                        const updated = boothPresence.handleSetStatus(roomId, session.userId, status);
                        if (!updated) {
                            await socket.join(moderatorChannelName(roomId));
                            if (!socket.connected) return;
                            boothPresence.handleJoin(socket, roomId, {
                                userId: session.userId,
                                username: session.username ?? (role === "owner" ? "Host" : "Moderator"),
                                role,
                            });
                            boothPresence.handleSetStatus(roomId, session.userId, status);
                        }
                    })().catch((err) => {
                        logger.error({ err, roomId, socketId: socket.id }, "Failed to update booth status");
                    });
                },
            );
        });
        socket.on("leave-moderator-channel", (roomId: unknown) => {
            runWithLogContext(
                { socketId: socket.id, action: "socket.leave-moderator-channel" },
                () => {
                    if (typeof roomId !== "string" || !OBJECT_ID_REGEX.test(roomId)) return;
                    boothPresence.handleLeave(socket, roomId);
                    void socket.leave(moderatorChannelName(roomId));
                },
            );
        });

        // Room updates are emitted only by server controllers.
        socket.on("disconnect", () => {
            runWithLogContext(
                { socketId: socket.id, ...(guestId ? { guestId } : {}), action: "socket.disconnect" },
                () => {
                    presence.handleDisconnect(socket);
                    boothPresence.handleDisconnect(socket);
                    logger.debug({ socketId: socket.id }, "Socket disconnected");
                },
            );
        });
    });

    return io;
};

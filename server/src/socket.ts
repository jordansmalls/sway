import config from "./config/config.js";
import { Server as HttpServer } from "http";
import { Server, Socket } from "socket.io";
import { initSocketIO } from "./controllers/request.controller.js";
import { logger, runWithLogContext } from "./config/logger.js";
import { parseCookieHeader } from "./utils/parse-cookies.js";
import { isValidGuestId } from "./middlewares/guest.middleware.js";
import { resolveSession } from "./middlewares/auth.middleware.js";
import {
    createRoomPresenceTracker,
    setActivePresenceTracker,
} from "./services/room-presence.js";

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

    const presence = createRoomPresenceTracker({
        io,
        throttleMs: options.presenceThrottleMs,
    });
    setActivePresenceTracker(presence);

    const originalClose = io.close.bind(io);
    io.close = ((cb?: (err?: Error) => void) => {
        presence.dispose();
        setActivePresenceTracker(undefined);
        return originalClose(cb);
    }) as typeof io.close;

    // Connection Handler
    io.on("connection", (socket: Socket) => {
        const cookies = parseCookieHeader(socket.handshake.headers.cookie);
        const guestId = isValidGuestId(cookies.sway_guest)
            ? cookies.sway_guest.toLowerCase()
            : null;
        const jwtToken = typeof cookies.jwt === "string" && cookies.jwt ? cookies.jwt : null;

        let resolvedUserIdPromise: Promise<string | null> | undefined;
        const getUserId = (): Promise<string | null> => {
            if (!jwtToken) return Promise.resolve(null);
            resolvedUserIdPromise ??= resolveSession(jwtToken)
                .then(({ user }) => (user ? String(user._id) : null))
                .catch(() => null);
            return resolvedUserIdPromise;
        };

        const identity = { guestId, getUserId };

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

        // Room updates are emitted only by server controllers.
        socket.on("disconnect", () => {
            runWithLogContext(
                { socketId: socket.id, ...(guestId ? { guestId } : {}), action: "socket.disconnect" },
                () => {
                    presence.handleDisconnect(socket);
                    logger.debug({ socketId: socket.id }, "Socket disconnected");
                },
            );
        });
    });

    return io;
};

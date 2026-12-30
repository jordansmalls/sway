import rateLimit from "express-rate-limit";

/**
 * Venue-safe per-IP limit for public room read and join routes.
 * Venues routinely put hundreds of guests behind a single NAT IP, so this stays
 * separate from `publicReadLimiter` with a generous per-minute burst budget.
 * 600 requests per 1 minute
 */
export const ROOM_READ_LIMIT = 600;

export const roomReadLimiter = rateLimit({
    windowMs: 60 * 1000,
    limit: ROOM_READ_LIMIT,
    message: {
        success: false,
        code: "RATE_LIMITED",
        error: "Too Many Requests",
        message: "Too many requests from this network, please try again shortly.",
    },
    standardHeaders: true,
    legacyHeaders: false,
});

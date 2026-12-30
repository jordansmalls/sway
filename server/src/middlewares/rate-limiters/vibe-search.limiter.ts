import rateLimit from "express-rate-limit";

/**
 * IP safety ceiling for Vibe Search (AI-assisted query translation).
 * Per-guest per-room budgets (5 per guest per room) are enforced in `vibe-search.service.ts`;
 * this ceiling stops cookie-clearing scripts while leaving room for shared venue Wi-Fi.
 * 60 requests per IP per 15 minutes.
 */
export const VIBE_SEARCH_IP_LIMIT = 60;

export const vibeSearchIpLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: VIBE_SEARCH_IP_LIMIT,
    message: {
        success: false,
        code: "RATE_LIMITED",
        error: "Too Many Requests",
        message: "Too many Vibe Searches from this network right now. Try searching by title or artist.",
    },
    standardHeaders: true,
    legacyHeaders: false,
});

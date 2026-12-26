import { randomUUID } from "node:crypto";
import type { RequestHandler } from "express";
import { getAuthCookieOptions } from "../utils/generate.jwt.js";
import { enrichLog } from "../config/logger.js";

const GUEST_ID_REGEX = /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i;

export const isValidGuestId = (value: unknown): value is string =>
    typeof value === "string" && GUEST_ID_REGEX.test(value);

export const ensureGuestId: RequestHandler = (req, res, next) => {
    const existing = req.cookies?.sway_guest;
    const guestId = isValidGuestId(existing) ? existing.toLowerCase() : randomUUID();
    req.cookies ??= {};
    req.cookies.sway_guest = guestId;
    enrichLog({ guestId });
    if (guestId !== existing) res.cookie("sway_guest", guestId, { ...getAuthCookieOptions(), maxAge: 365 * 24 * 60 * 60 * 1000 });
    next();
};

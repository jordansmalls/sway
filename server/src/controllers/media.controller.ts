import type { Request, Response } from "express";

export const ALLOWED_SPOTIFY_IMAGE_HOSTS = new Set<string>([
    "i.scdn.co",
    "mosaic.scdn.co",
    "image-cdn-ak.spotifycdn.com",
    "image-cdn-fa.spotifycdn.com",
]);

export const ALLOWED_IMAGE_CONTENT_TYPES = new Set<string>([
    "image/jpeg",
    "image/png",
    "image/webp",
]);

export const MAX_IMAGE_BYTES = 2 * 1024 * 1024; // 2 MiB
export const FETCH_TIMEOUT_MS = 5000;
const MAX_URL_LENGTH = 2048;
const MAX_CACHE_ENTRIES = 100;
const CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes

interface CachedImage {
    buffer: Buffer;
    contentType: string;
    expiresAt: number;
}

const imageCache = new Map<string, CachedImage>();

function getCachedImage(key: string): CachedImage | null {
    const entry = imageCache.get(key);
    if (!entry) return null;

    if (Date.now() > entry.expiresAt) {
        imageCache.delete(key);
        return null;
    }

    // Refresh recency for LRU eviction
    imageCache.delete(key);
    imageCache.set(key, entry);
    return entry;
}

function setCachedImage(key: string, buffer: Buffer, contentType: string): void {
    if (imageCache.has(key)) {
        imageCache.delete(key);
    }

    imageCache.set(key, {
        buffer,
        contentType,
        expiresAt: Date.now() + CACHE_TTL_MS,
    });

    while (imageCache.size > MAX_CACHE_ENTRIES) {
        const oldestKey = imageCache.keys().next().value;
        if (oldestKey === undefined) break;
        imageCache.delete(oldestKey);
    }
}

export function clearSpotifyImageCache(): void {
    imageCache.clear();
}

export function getSpotifyImageCacheSize(): number {
    return imageCache.size;
}

export function validateSpotifyImageUrl(rawUrl: unknown): { ok: true; url: string } | { ok: false; message: string } {
    if (typeof rawUrl !== "string") {
        return { ok: false, message: "Missing required 'url' query parameter." };
    }

    const trimmed = rawUrl.trim();
    if (!trimmed || trimmed.length > MAX_URL_LENGTH) {
        return { ok: false, message: "Image URL must be a non-empty URL within length limits." };
    }

    let parsed: URL;
    try {
        parsed = new URL(trimmed);
    } catch {
        return { ok: false, message: "Image URL is malformed." };
    }

    if (parsed.protocol !== "https:") {
        return { ok: false, message: "Only HTTPS Spotify image URLs are allowed." };
    }

    if (parsed.username !== "" || parsed.password !== "") {
        return { ok: false, message: "Image URL must not include credentials." };
    }

    // In WHATWG URL, default port 443 for https: normalizes to "". Any non-empty port is non-default.
    if (parsed.port !== "") {
        return { ok: false, message: "Image URL must use the default HTTPS port." };
    }

    const hostname = parsed.hostname.toLowerCase();
    if (!ALLOWED_SPOTIFY_IMAGE_HOSTS.has(hostname)) {
        return { ok: false, message: "Image URL host is not an allowed Spotify CDN domain." };
    }

    return { ok: true, url: parsed.toString() };
}

class ImageTooLargeError extends Error {
    constructor() {
        super("Upstream image exceeds maximum allowed size.");
        this.name = "ImageTooLargeError";
    }
}

async function readBoundedResponseBody(upstream: globalThis.Response, maxBytes: number): Promise<Buffer> {
    const contentLengthHeader = upstream.headers.get("content-length");
    if (contentLengthHeader) {
        const declaredLength = Number(contentLengthHeader);
        if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
            try {
                await upstream.body?.cancel();
            } catch {
                // Ignore cancellation failures
            }
            throw new ImageTooLargeError();
        }
    }

    if (upstream.body && typeof upstream.body.getReader === "function") {
        const reader = upstream.body.getReader();
        const chunks: Uint8Array[] = [];
        let totalBytes = 0;

        try {
            while (true) {
                const { done, value } = await reader.read();
                if (done) break;
                if (!value) continue;

                totalBytes += value.byteLength;
                if (totalBytes > maxBytes) {
                    await reader.cancel();
                    throw new ImageTooLargeError();
                }

                chunks.push(value);
            }
        } finally {
            reader.releaseLock();
        }

        return Buffer.concat(chunks, totalBytes);
    }

    const arrayBuffer = await upstream.arrayBuffer();
    if (arrayBuffer.byteLength > maxBytes) {
        throw new ImageTooLargeError();
    }
    return Buffer.from(arrayBuffer);
}

function sendImageBytes(res: Response, buffer: Buffer, contentType: string): Response {
    res.setHeader("Content-Type", contentType);
    res.setHeader("Content-Length", String(buffer.byteLength));
    res.setHeader("Cache-Control", "public, max-age=86400, immutable");
    res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
    return res.status(200).send(buffer);
}

/**
 * @desc    CORS-safe, SSRF-hardened proxy for Spotify CDN album artwork
 * @route   GET /api/media/spotify-image?url=<encodedSpotifyCdnUrl>
 * @access  PUBLIC (rate-limited via roomReadLimiter)
 */
export const proxySpotifyImage = async (req: Request, res: Response) => {
    const validation = validateSpotifyImageUrl(req.query.url);
    if (!validation.ok) {
        return res.status(400).json({
            success: false,
            error: "Invalid image URL",
            message: validation.message,
        });
    }

    const targetUrl = validation.url;
    const cached = getCachedImage(targetUrl);
    if (cached) {
        return sendImageBytes(res, cached.buffer, cached.contentType);
    }

    try {
        const upstream = await fetch(targetUrl, {
            method: "GET",
            redirect: "error",
            signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
            headers: {
                Accept: "image/jpeg, image/png, image/webp",
            },
        });

        if (!upstream.ok) {
            const status = upstream.status === 404 ? 404 : 502;
            return res.status(status).json({
                success: false,
                error: "Upstream image fetch failed",
                message: "Could not load Spotify album artwork.",
            });
        }

        const rawContentType = upstream.headers.get("content-type") ?? "";
        const mimeType = rawContentType.split(";")[0]?.trim().toLowerCase() ?? "";
        if (!mimeType.startsWith("image/") || !ALLOWED_IMAGE_CONTENT_TYPES.has(mimeType)) {
            try {
                await upstream.body?.cancel();
            } catch {
                // Ignore cancellation failures
            }
            return res.status(502).json({
                success: false,
                error: "Invalid upstream media type",
                message: "Upstream response was not a supported image format.",
            });
        }

        const buffer = await readBoundedResponseBody(upstream, MAX_IMAGE_BYTES);
        if (buffer.byteLength === 0) {
            return res.status(502).json({
                success: false,
                error: "Empty image response",
                message: "Upstream Spotify artwork response was empty.",
            });
        }

        setCachedImage(targetUrl, buffer, mimeType);
        return sendImageBytes(res, buffer, mimeType);
    } catch (err) {
        if (err instanceof ImageTooLargeError) {
            return res.status(502).json({
                success: false,
                error: "Image too large",
                message: "Upstream Spotify album artwork exceeds the 2 MiB size limit.",
            });
        }

        const errorName = err instanceof Error ? err.name : "";
        if (errorName === "TimeoutError" || errorName === "AbortError") {
            req.log?.warn({ err, targetUrl }, "Timed out fetching Spotify album artwork");
            return res.status(504).json({
                success: false,
                error: "Upstream timeout",
                message: "Timed out fetching Spotify album artwork.",
            });
        }

        req.log?.warn({ err, targetUrl }, "Failed to proxy Spotify album artwork");
        return res.status(502).json({
            success: false,
            error: "Upstream fetch failed",
            message: "Could not fetch Spotify album artwork.",
        });
    }
};

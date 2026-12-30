import { brotliCompress, constants, gzip } from "node:zlib";
import type { NextFunction, Request, Response } from "express";

export const MIN_COMPRESSIBLE_BYTES = 1024;
export const MAX_COMPRESS_BYTES = 2 * 1024 * 1024;

const BROTLI_OPTIONS = {
    params: {
        [constants.BROTLI_PARAM_QUALITY]: 4,
    },
} as const;

const GZIP_OPTIONS = {
    level: 6,
} as const;

const isCompressibleContentType = (contentType: string) => {
    const mime = contentType.split(";")[0]?.trim().toLowerCase() ?? "";
    return (
        mime === "application/json" ||
        mime === "application/javascript" ||
        mime === "text/javascript" ||
        mime === "image/svg+xml" ||
        mime.startsWith("text/")
    );
};

const parseAcceptedEncodings = (header: string | undefined) => {
    const accepted = new Map<string, number>();
    if (!header) return accepted;

    for (const part of header.split(",")) {
        const [rawName, ...params] = part.trim().toLowerCase().split(";");
        const name = rawName?.trim();
        if (!name) continue;
        let q = 1;
        for (const param of params) {
            const [key, value] = param.trim().split("=");
            if (key === "q") {
                const parsed = Number(value);
                if (!Number.isNaN(parsed)) q = parsed;
            }
        }
        accepted.set(name, q);
    }
    return accepted;
};

const pickEncoding = (header: string | undefined): "br" | "gzip" | null => {
    const accepted = parseAcceptedEncodings(header);
    const quality = (encoding: string) => accepted.get(encoding) ?? accepted.get("*") ?? 0;
    const brQ = quality("br");
    const gzipQ = quality("gzip");
    if (brQ <= 0 && gzipQ <= 0) return null;
    return brQ >= gzipQ ? "br" : "gzip";
};

const appendVaryAcceptEncoding = (res: Response) => {
    const current = res.getHeader("Vary");
    if (!current) {
        res.setHeader("Vary", "Accept-Encoding");
        return;
    }
    const value = Array.isArray(current) ? current.join(", ") : String(current);
    const hasIt = value.split(/\s*,\s*/).some((entry) => entry.toLowerCase() === "accept-encoding");
    if (!hasIt) res.setHeader("Vary", `${value}, Accept-Encoding`);
};

export const weakenEtag = (etag: string): string => {
    const trimmed = etag.trim();
    if (!trimmed) return trimmed;
    return trimmed.startsWith("W/") ? trimmed : `W/${trimmed}`;
};

export const compressionMiddleware = (req: Request, res: Response, next: NextFunction) => {
    const originalSend = res.send.bind(res);
    let compressing = false;

    res.send = function compressedSend(this: Response, body?: unknown) {
        if (compressing) {
            return this;
        }

        if (typeof body !== "string" && !Buffer.isBuffer(body)) {
            return originalSend(body);
        }

        if (res.headersSent || res.writableEnded || res.destroyed) {
            return this;
        }

        const header = res.getHeader("Content-Type");
        const contentType = typeof header === "string"
            ? header
            : Array.isArray(header)
                ? header.join("; ")
                : typeof body === "string"
                    ? "text/html; charset=utf-8"
                    : "";

        if (!isCompressibleContentType(contentType)) {
            return originalSend(body);
        }

        appendVaryAcceptEncoding(res);

        const raw = Buffer.isBuffer(body) ? body : Buffer.from(body, "utf8");
        const status = res.statusCode;
        if (
            raw.length < MIN_COMPRESSIBLE_BYTES ||
            raw.length > MAX_COMPRESS_BYTES ||
            req.method === "HEAD" ||
            status === 204 ||
            status === 304 ||
            res.getHeader("Content-Encoding")
        ) {
            return originalSend(body);
        }

        const encoding = pickEncoding(req.headers["accept-encoding"]);
        if (!encoding) return originalSend(body);

        compressing = true;

        const onCompressed = (err: Error | null, compressed?: Buffer) => {
            compressing = false;

            if (res.headersSent || res.writableEnded || res.destroyed) {
                return;
            }

            if (err || !compressed) {
                originalSend(body);
                return;
            }

            if (!res.getHeader("Content-Type")) {
                res.setHeader("Content-Type", contentType);
            }

            const existingEtag = res.getHeader("ETag");
            if (existingEtag !== undefined) {
                const rawEtag = Array.isArray(existingEtag) ? existingEtag[0] : String(existingEtag);
                if (rawEtag) {
                    res.setHeader("ETag", weakenEtag(rawEtag));
                }
            }

            res.setHeader("Content-Encoding", encoding);
            res.setHeader("Content-Length", String(compressed.length));

            originalSend(compressed);
        };

        if (encoding === "br") {
            brotliCompress(raw, BROTLI_OPTIONS, onCompressed);
        } else {
            gzip(raw, GZIP_OPTIONS, onCompressed);
        }

        return this;
    } as Response["send"];

    next();
};

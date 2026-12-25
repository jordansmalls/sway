import { brotliCompressSync, gzipSync } from "node:zlib";
import type { NextFunction, Request, Response } from "express";

const MIN_COMPRESSIBLE_BYTES = 1024;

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
    const quality = (encoding: string) => accepted.get(encoding) ?? accepted.get("*");
    if ((quality("br") ?? 0) > 0) return "br";
    if ((quality("gzip") ?? 0) > 0) return "gzip";
    return null;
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

export const compressionMiddleware = (req: Request, res: Response, next: NextFunction) => {
    const originalSend = res.send.bind(res);

    res.send = function compressedSend(this: Response, body?: unknown) {
        if (typeof body !== "string" && !Buffer.isBuffer(body)) {
            return originalSend(body);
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
            req.method === "HEAD" ||
            status === 204 ||
            status === 304 ||
            res.getHeader("Content-Encoding") ||
            res.headersSent
        ) {
            return originalSend(body);
        }

        const encoding = pickEncoding(req.headers["accept-encoding"]);
        if (!encoding) return originalSend(body);

        const compressed = encoding === "br" ? brotliCompressSync(raw) : gzipSync(raw);

        if (!res.getHeader("Content-Type")) {
            res.setHeader("Content-Type", contentType);
        }
        res.setHeader("Content-Encoding", encoding);
        res.setHeader("Content-Length", String(compressed.length));
        res.removeHeader("ETag");

        return originalSend(compressed);
    } as Response["send"];

    next();
};

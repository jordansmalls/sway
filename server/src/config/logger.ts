import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { RequestHandler } from "express";
import pino from "pino";
import { pinoHttp } from "pino-http";
import config from "./config";
import { formatPrettyLogLine } from "./log-formatter";
import {
    captureServerEvent,
    captureServerException,
    enqueuePostHogLog,
} from "./posthog";

export interface WideEventContext {
    requestId?: string;
    socketId?: string;
    userId?: string;
    guestId?: string;
    roomId?: string;
    roomOwner?: boolean;
    demoRole?: string;
    action?: string;
    distinctId?: string;
    sessionId?: string;
    [key: string]: unknown;
}

const logContextStorage = new AsyncLocalStorage<WideEventContext>();
const responseContexts = new WeakMap<ServerResponse, WideEventContext>();

const SENSITIVE_KEY_PATTERN = /^(cookie|authorization|password|token|secret)$/i;

export const runWithLogContext = <T>(initial: WideEventContext, fn: () => T): T =>
    logContextStorage.run({ ...initial }, fn);

export const getLogContext = (): WideEventContext | undefined => logContextStorage.getStore();

export const getRequestId = (): string | undefined => logContextStorage.getStore()?.requestId;

/** Merge safe wide-event fields into the active request or socket context. */
export const enrichLog = (fields: Record<string, unknown>): void => {
    const store = logContextStorage.getStore();
    if (!store) return;
    for (const [key, value] of Object.entries(fields)) {
        if (value === undefined || SENSITIVE_KEY_PATTERN.test(key)) continue;
        if (key === "roomId") {
            if (typeof value === "string" && value) {
                store.roomId = value.slice(0, 64);
            }
            continue;
        }
        store[key] = value;
    }
};

/** Record a named product event in both the canonical wide event log and PostHog. */
export const trackEvent = (
    event: string,
    properties?: Record<string, unknown>,
    extraCtx?: Partial<WideEventContext>,
): void => {
    enrichLog({
        action: event,
        ...(extraCtx?.roomId ? { roomId: extraCtx.roomId } : {}),
        ...(extraCtx?.userId ? { userId: extraCtx.userId } : {}),
    });
    const mergedCtx = { ...logContextStorage.getStore(), ...extraCtx };
    captureServerEvent(event, properties, mergedCtx);
};

const isPrettyConsole = () =>
    config.log_format === "pretty" ||
    (config.log_format !== "json" && config.node_env === "development");

const destination: pino.DestinationStream = {
    write(chunk: string) {
        if (isPrettyConsole()) {
            process.stdout.write(`${formatPrettyLogLine(chunk)}\n`);
        } else {
            process.stdout.write(chunk);
        }
        enqueuePostHogLog(chunk);
    },
};

/**
 * JSON logs on stdout for Railway (single-line, string levels, `message` key).
 * Formatted with ANSI colors in local development. Silent in tests unless LOG_LEVEL is set.
 * Written through process.stdout so tests can capture lines without worker threads.
 */
export const logger = pino(
    {
        level: process.env.LOG_LEVEL ?? (config.node_env === "test" ? "silent" : "info"),
        base: { service: "sway-api" },
        messageKey: "message",
        formatters: {
            level: (label) => ({ level: label }),
        },
        // Session cookies and tokens (including demo session tokens) must never reach the logs.
        redact: {
            paths: [
                "req.headers.cookie",
                "req.headers.authorization",
                'req.headers["x-demo-token"]',
                'res.headers["set-cookie"]',
                "headers.cookie",
                "headers.authorization",
                'headers["x-demo-token"]',
                "err.config.headers.authorization",
                "err.config.headers.Authorization",
            ],
            censor: "[Redacted]",
        },
        mixin() {
            const store = logContextStorage.getStore();
            if (!store) return {};
            return {
                ...(store.requestId ? { requestId: store.requestId } : {}),
                ...(store.socketId ? { socketId: store.socketId } : {}),
                ...(store.userId ? { userId: store.userId } : {}),
                ...(store.roomId ? { roomId: store.roomId } : {}),
            };
        },
        hooks: {
            logMethod(args, method, level) {
                if (level >= 50) {
                    const first = args[0];
                    const err =
                        first instanceof Error
                            ? first
                            : first && typeof first === "object" && "err" in first && (first as { err?: unknown }).err instanceof Error
                              ? (first as { err: Error }).err
                              : undefined;
                    if (err) {
                        const logMessage = typeof args[1] === "string" ? args[1] : undefined;
                        captureServerException(
                            err,
                            logMessage ? { logMessage } : undefined,
                            logContextStorage.getStore(),
                        );
                    }
                }
                return method.apply(this, args);
            },
        },
    },
    destination,
);

const REQUEST_ID = /^[\w.-]{1,128}$/;
const POSTHOG_ID = /^[\w.:-]{1,128}$/;

type LoggedRequest = IncomingMessage & {
    user?: { _id: unknown };
    params?: Record<string, unknown>;
    body?: Record<string, unknown>;
    baseUrl?: string;
    route?: { path?: unknown };
};
type LoggedResponse = ServerResponse & { locals?: Record<string, unknown> };

/** Build wide-event attributes once the response finishes (after middlewares and controllers ran). */
export const wideEventContext = (req: LoggedRequest, res: LoggedResponse): Record<string, unknown> => {
    // Called at request start and on finish; auth, guest, and controllers have only run by finish.
    if (!res.headersSent) return {};
    const ctx = responseContexts.get(res) ?? logContextStorage.getStore() ?? {};
    const fallbackRoomId = res.locals?.roomId ?? req.params?.roomId ?? req.body?.roomId;
    const roomId =
        typeof ctx.roomId === "string" && ctx.roomId
            ? ctx.roomId.slice(0, 64)
            : typeof fallbackRoomId === "string" && fallbackRoomId
              ? fallbackRoomId.slice(0, 64)
              : undefined;
    const userId = ctx.userId ?? (req.user?._id ? String(req.user._id) : undefined);
    const route =
        typeof req.route?.path === "string"
            ? `${req.baseUrl ?? ""}${req.route.path}`
            : undefined;

    return {
        ...ctx,
        ...(userId ? { userId: String(userId) } : {}),
        ...(roomId ? { roomId } : {}),
        ...(route ? { route } : {}),
    };
};

const pinoHttpMiddleware = pinoHttp({
    logger,
    // Reuse the request ID created for the AsyncLocalStorage context and echo it to the client.
    genReqId: (req, res) => {
        const store = logContextStorage.getStore();
        const incoming = req.headers["x-request-id"];
        const id =
            store?.requestId ??
            (typeof incoming === "string" && REQUEST_ID.test(incoming) ? incoming : randomUUID());
        res.setHeader("X-Request-Id", id);
        return id;
    },
    customLogLevel: (_req, res, err) =>
        err || res.statusCode >= 500 ? "error" : res.statusCode >= 400 ? "warn" : "info",
    customProps: wideEventContext,
    serializers: {
        req: (req) => ({
            id: req.id,
            method: req.method,
            url: req.url,
            headers: req.headers,
            remoteAddress: req.remoteAddress,
        }),
    },
});

export const httpLogger: RequestHandler = (req, res, next) => {
    const incomingId = req.headers["x-request-id"];
    const requestId =
        typeof incomingId === "string" && REQUEST_ID.test(incomingId) ? incomingId : randomUUID();

    const rawDistinctId = req.headers["x-posthog-distinct-id"];
    const distinctId =
        typeof rawDistinctId === "string" && POSTHOG_ID.test(rawDistinctId)
            ? rawDistinctId
            : undefined;

    const rawSessionId = req.headers["x-posthog-session-id"];
    const sessionId =
        typeof rawSessionId === "string" && POSTHOG_ID.test(rawSessionId)
            ? rawSessionId
            : undefined;

    const ctx: WideEventContext = {
        requestId,
        ...(distinctId ? { distinctId } : {}),
        ...(sessionId ? { sessionId } : {}),
    };
    responseContexts.set(res, ctx);

    logContextStorage.run(ctx, () => {
        pinoHttpMiddleware(req, res, next);
    });
};

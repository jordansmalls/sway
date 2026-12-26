import { PostHog } from "posthog-node";
import config from "./config";
import { createPostHogLogShipper, type PostHogLogShipper } from "./posthog-logs";

const shouldEnable = Boolean(config.posthog_api_key) && config.node_env !== "test";

const client: PostHog | undefined = shouldEnable
    ? new PostHog(config.posthog_api_key!, {
          host: config.posthog_host,
          enableExceptionAutocapture: true,
      })
    : undefined;

const logShipper: PostHogLogShipper | undefined = shouldEnable
    ? createPostHogLogShipper({
          apiKey: config.posthog_api_key!,
          host: config.posthog_host,
          serviceName: "sway-api",
      })
    : undefined;

const capturedErrors = new WeakSet<object>();

export const isPostHogEnabled = (): boolean => Boolean(client);

export const enqueuePostHogLog = (rawJsonLine: string): void => {
    if (!logShipper || !config.posthog_logs_enabled) return;
    logShipper.enqueue(rawJsonLine);
};

const resolveDistinctId = (ctx?: Record<string, unknown>): string => {
    const candidate = ctx?.userId ?? ctx?.distinctId ?? ctx?.guestId;
    return typeof candidate === "string" && candidate ? candidate : "sway-server";
};

const buildContextProperties = (
    ctx?: Record<string, unknown>,
    extra?: Record<string, unknown>,
): Record<string, unknown> => {
    const properties: Record<string, unknown> = { service: "sway-api" };
    if (ctx) {
        if (typeof ctx.requestId === "string" && ctx.requestId) {
            properties.requestId = ctx.requestId;
        }
        if (typeof ctx.route === "string" && ctx.route) {
            properties.route = ctx.route;
        }
        if (typeof ctx.roomId === "string" && ctx.roomId) {
            properties.roomId = ctx.roomId;
        }
        if (typeof ctx.userId === "string" && ctx.userId) {
            properties.userId = ctx.userId;
        }
        if (typeof ctx.guestId === "string" && ctx.guestId) {
            properties.guestId = ctx.guestId;
        }
        if (typeof ctx.sessionId === "string" && ctx.sessionId) {
            properties.$session_id = ctx.sessionId;
        }
    }
    if (extra) {
        Object.assign(properties, extra);
    }
    return properties;
};

export const captureServerException = (
    err: unknown,
    extra?: Record<string, unknown>,
    ctx?: Record<string, unknown>,
): void => {
    if (!client) return;
    if (err && typeof err === "object") {
        if (capturedErrors.has(err)) return;
        capturedErrors.add(err);
    }

    try {
        client.captureException(err, {
            distinctId: resolveDistinctId(ctx),
            properties: buildContextProperties(ctx, extra),
        });
    } catch {
        // Never allow telemetry errors to disrupt request handling.
    }
};

export const captureServerEvent = (
    event: string,
    properties?: Record<string, unknown>,
    ctx?: Record<string, unknown>,
): void => {
    if (!client) return;
    try {
        client.capture({
            distinctId: resolveDistinctId(ctx),
            event,
            properties: buildContextProperties(ctx, properties),
        });
    } catch {
        // Never allow telemetry errors to disrupt request handling.
    }
};

export const shutdownPostHog = async (): Promise<void> => {
    if (!client && !logShipper) return;
    await Promise.allSettled([
        client ? client.shutdown() : Promise.resolve(),
        logShipper ? logShipper.shutdown() : Promise.resolve(),
    ]);
};

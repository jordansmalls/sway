type OtlpValue =
    | { stringValue: string }
    | { intValue: number }
    | { doubleValue: number }
    | { boolValue: boolean };

type OtlpAttribute = {
    key: string;
    value: OtlpValue;
};

type OtlpLogRecord = {
    timeUnixNano: string;
    severityText: string;
    severityNumber: number;
    body: { stringValue: string };
    attributes: OtlpAttribute[];
};

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface PostHogLogShipperOptions {
    apiKey: string;
    host: string;
    serviceName?: string;
    fetchImpl?: FetchLike;
    flushIntervalMs?: number;
    maxBatchSize?: number;
    maxQueueSize?: number;
}

export interface PostHogLogShipper {
    enqueue(rawJsonLine: string): void;
    flush(): Promise<void>;
    shutdown(): Promise<void>;
}

const SENSITIVE_KEY_PATTERN = /cookie|auth|token|secret|password/i;

const EXCLUDED_CUSTOM_KEYS = new Set([
    "req",
    "res",
    "headers",
    "pid",
    "hostname",
    "service",
    "level",
    "time",
    "message",
    "msg",
    "err",
    "requestId",
    "userId",
    "roomId",
    "guestId",
    "socketId",
    "distinctId",
    "sessionId",
    "route",
    "responseTime",
]);

const SEVERITY_BY_LABEL: Record<string, { text: string; number: number }> = {
    trace: { text: "TRACE", number: 1 },
    debug: { text: "DEBUG", number: 5 },
    info: { text: "INFO", number: 9 },
    warn: { text: "WARN", number: 13 },
    error: { text: "ERROR", number: 17 },
    fatal: { text: "FATAL", number: 21 },
};

const SEVERITY_BY_NUMBER: Record<number, { text: string; number: number }> = {
    10: { text: "TRACE", number: 1 },
    20: { text: "DEBUG", number: 5 },
    30: { text: "INFO", number: 9 },
    40: { text: "WARN", number: 13 },
    50: { text: "ERROR", number: 17 },
    60: { text: "FATAL", number: 21 },
};

const toOtlpValue = (value: unknown): OtlpValue | undefined => {
    if (typeof value === "string") return { stringValue: value };
    if (typeof value === "boolean") return { boolValue: value };
    if (typeof value === "number" && Number.isFinite(value)) {
        return Number.isInteger(value) ? { intValue: value } : { doubleValue: value };
    }
    return undefined;
};

const pushAttr = (attrs: OtlpAttribute[], key: string, value: unknown) => {
    const otlpValue = toOtlpValue(value);
    if (otlpValue !== undefined) {
        attrs.push({ key, value: otlpValue });
    }
};

const resolveSeverity = (level: unknown): { text: string; number: number } => {
    if (typeof level === "string") {
        return SEVERITY_BY_LABEL[level.toLowerCase()] ?? { text: "INFO", number: 9 };
    }
    if (typeof level === "number") {
        return SEVERITY_BY_NUMBER[level] ?? { text: "INFO", number: 9 };
    }
    return { text: "INFO", number: 9 };
};

const toUnixNano = (time: unknown): string => {
    const ms = typeof time === "number" && Number.isFinite(time) ? Math.trunc(time) : Date.now();
    return String(BigInt(ms) * 1_000_000n);
};

const toOtlpRecord = (rawJsonLine: string): OtlpLogRecord | undefined => {
    let record: Record<string, unknown>;
    try {
        const parsed: unknown = JSON.parse(rawJsonLine);
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return undefined;
        record = parsed as Record<string, unknown>;
    } catch {
        return undefined;
    }

    const severity = resolveSeverity(record.level);
    const req =
        record.req && typeof record.req === "object"
            ? (record.req as Record<string, unknown>)
            : undefined;
    const res =
        record.res && typeof record.res === "object"
            ? (record.res as Record<string, unknown>)
            : undefined;
    const err =
        record.err && typeof record.err === "object"
            ? (record.err as Record<string, unknown>)
            : undefined;

    const rawMessage =
        typeof record.message === "string"
            ? record.message
            : typeof record.msg === "string"
              ? record.msg
              : "";
    const method = typeof req?.method === "string" ? req.method : undefined;
    const url = typeof req?.url === "string" ? req.url : undefined;
    const statusCode = typeof res?.statusCode === "number" ? res.statusCode : undefined;

    const body =
        rawMessage ||
        (method && url && statusCode !== undefined ? `${method} ${url} ${statusCode}` : "log");

    const attributes: OtlpAttribute[] = [];
    const requestId =
        typeof record.requestId === "string"
            ? record.requestId
            : typeof req?.id === "string"
              ? req.id
              : undefined;

    pushAttr(attributes, "request.id", requestId);
    pushAttr(attributes, "http.method", method);
    pushAttr(attributes, "http.url", url);
    pushAttr(attributes, "http.route", record.route);
    pushAttr(attributes, "http.status_code", statusCode);
    pushAttr(attributes, "http.duration_ms", record.responseTime);

    pushAttr(attributes, "user.id", record.userId);
    pushAttr(attributes, "room.id", record.roomId);
    pushAttr(attributes, "guest.id", record.guestId);
    pushAttr(attributes, "socket.id", record.socketId);

    const distinctId = record.distinctId ?? record.userId ?? record.guestId;
    pushAttr(attributes, "distinct_id", distinctId);
    pushAttr(attributes, "session_id", record.sessionId);

    if (err) {
        pushAttr(attributes, "error.type", err.type);
        pushAttr(attributes, "error.message", err.message);
    }

    for (const [key, value] of Object.entries(record)) {
        if (EXCLUDED_CUSTOM_KEYS.has(key) || SENSITIVE_KEY_PATTERN.test(key)) continue;
        pushAttr(attributes, key, value);
    }

    return {
        timeUnixNano: toUnixNano(record.time),
        severityText: severity.text,
        severityNumber: severity.number,
        body: { stringValue: body },
        attributes,
    };
};

export function createPostHogLogShipper({
    apiKey,
    host,
    serviceName = "sway-api",
    fetchImpl = fetch,
    flushIntervalMs = 5_000,
    maxBatchSize = 50,
    maxQueueSize = 500,
}: PostHogLogShipperOptions): PostHogLogShipper {
    const endpoint = `${host.replace(/\/$/, "")}/i/v1/logs`;
    const queue: OtlpLogRecord[] = [];
    let timer: ReturnType<typeof setInterval> | undefined;
    let inFlight: Promise<void> | undefined;
    let closed = false;

    const sendBatch = async (batch: OtlpLogRecord[]): Promise<void> => {
        if (batch.length === 0) return;
        const payload = {
            resourceLogs: [
                {
                    resource: {
                        attributes: [
                            { key: "service.name", value: { stringValue: serviceName } },
                        ],
                    },
                    scopeLogs: [
                        {
                            scope: { name: serviceName },
                            logRecords: batch,
                        },
                    ],
                },
            ],
        };

        try {
            await fetchImpl(endpoint, {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    Authorization: `Bearer ${apiKey}`,
                },
                body: JSON.stringify(payload),
                signal: AbortSignal.timeout(5_000),
            });
        } catch {
            // Never log shipper failures through the logger to avoid infinite recursion.
        }
    };

    const flush = async (): Promise<void> => {
        if (inFlight) {
            await inFlight;
            if (queue.length === 0) return;
        }
        if (queue.length === 0) return;

        const batch = queue.splice(0, maxBatchSize);
        const task = sendBatch(batch);
        inFlight = task;
        try {
            await task;
        } finally {
            if (inFlight === task) {
                inFlight = undefined;
            }
        }
    };

    const ensureTimer = () => {
        if (timer || closed || flushIntervalMs <= 0) return;
        timer = setInterval(() => {
            void flush();
        }, flushIntervalMs);
        timer.unref?.();
    };

    const enqueue = (rawJsonLine: string): void => {
        if (closed) return;
        const otlpRecord = toOtlpRecord(rawJsonLine);
        if (!otlpRecord) return;

        if (queue.length >= maxQueueSize) {
            queue.shift();
        }
        queue.push(otlpRecord);
        ensureTimer();

        if (queue.length >= maxBatchSize) {
            void flush();
        }
    };

    const shutdown = async (): Promise<void> => {
        closed = true;
        if (timer) {
            clearInterval(timer);
            timer = undefined;
        }
        while (queue.length > 0 || inFlight) {
            await flush();
        }
    };

    return { enqueue, flush, shutdown };
}

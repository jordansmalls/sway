import { styleText } from "node:util";

type StyleFormat = Parameters<typeof styleText>[0];

type LogRecord = Record<string, unknown> & {
    level?: string | number;
    time?: number | string;
    message?: string;
    msg?: string;
    requestId?: string;
    req?: { id?: string; method?: string; url?: string };
    res?: { statusCode?: number };
    responseTime?: number;
    err?: { type?: string; message?: string; stack?: string };
};

const NUMERIC_LEVEL_MAP: Record<number, string> = {
    10: "trace",
    20: "debug",
    30: "info",
    40: "warn",
    50: "error",
    60: "fatal",
};

const SKIPPED_TAIL_KEYS = new Set([
    "level",
    "time",
    "pid",
    "hostname",
    "service",
    "req",
    "res",
    "responseTime",
    "message",
    "msg",
    "err",
    "requestId",
    "distinctId",
    "sessionId",
]);

const ORDERED_TAIL_KEYS = ["route", "userId", "roomId", "guestId", "socketId", "action"] as const;

const KEY_LABELS: Record<string, string> = {
    userId: "user",
    roomId: "room",
    guestId: "guest",
    socketId: "socket",
};

const isColorEnabled = (override?: boolean): boolean => {
    if (override !== undefined) return override;
    if (process.env.FORCE_COLOR && process.env.FORCE_COLOR !== "0") return true;
    if (process.env.NO_COLOR) return false;
    return Boolean(process.stdout.isTTY);
};

const paint = (color: boolean, format: StyleFormat, text: string): string =>
    color ? styleText(format, text, { validateStream: false }) : text;

const normalizeLevel = (level: unknown): string => {
    if (typeof level === "string") return level.toLowerCase();
    if (typeof level === "number") return NUMERIC_LEVEL_MAP[level] ?? "info";
    return "info";
};

const formatTimestamp = (time: unknown): string => {
    const date = typeof time === "number" || typeof time === "string" ? new Date(time) : new Date();
    const safeDate = Number.isNaN(date.getTime()) ? new Date() : date;
    const hh = String(safeDate.getHours()).padStart(2, "0");
    const mm = String(safeDate.getMinutes()).padStart(2, "0");
    const ss = String(safeDate.getSeconds()).padStart(2, "0");
    const ms = String(safeDate.getMilliseconds()).padStart(3, "0");
    return `${hh}:${mm}:${ss}.${ms}`;
};

const formatLevelBadge = (level: string, color: boolean): string => {
    switch (level) {
        case "fatal":
            return paint(color, ["bgRed", "white", "bold"], "FATAL");
        case "error":
            return paint(color, ["red", "bold"], "ERROR");
        case "warn":
            return paint(color, ["yellow", "bold"], "WARN ");
        case "debug":
            return paint(color, "magenta", "DEBUG");
        case "trace":
            return paint(color, "gray", "TRACE");
        default:
            return paint(color, ["cyan", "bold"], "INFO ");
    }
};

const formatMethodBadge = (method: string, color: boolean): string => {
    const padded = method.toUpperCase().padEnd(6);
    switch (method.toUpperCase()) {
        case "GET":
            return paint(color, "green", padded);
        case "POST":
            return paint(color, "cyan", padded);
        case "PUT":
        case "PATCH":
            return paint(color, "yellow", padded);
        case "DELETE":
            return paint(color, "red", padded);
        default:
            return paint(color, "white", padded);
    }
};

const formatStatusBadge = (status: number, color: boolean): string => {
    const text = String(status);
    if (status >= 500) return paint(color, ["red", "bold"], text);
    if (status >= 400) return paint(color, "yellow", text);
    if (status >= 300) return paint(color, "cyan", text);
    return paint(color, "green", text);
};

const formatDuration = (ms: number, color: boolean): string => {
    const rounded = Math.round(ms);
    const text = `${rounded}ms`;
    if (rounded >= 1000) return paint(color, "red", text);
    if (rounded >= 300) return paint(color, "yellow", text);
    return paint(color, "dim", text);
};

const shortRequestId = (id: string): string =>
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)
        ? id.slice(0, 8)
        : id;

const formatContextValue = (value: unknown): string | undefined => {
    if (value === undefined || value === null || value === "") return undefined;
    if (typeof value === "string") return value;
    if (typeof value === "number" || typeof value === "boolean") return String(value);
    try {
        const serialized = JSON.stringify(value);
        return serialized.length > 120 ? `${serialized.slice(0, 117)}...` : serialized;
    } catch {
        return undefined;
    }
};

const formatContextTail = (record: LogRecord, url: string | undefined, color: boolean): string => {
    const pairs: string[] = [];
    const reqId =
        typeof record.req?.id === "string"
            ? record.req.id
            : typeof record.requestId === "string"
              ? record.requestId
              : undefined;
    if (reqId) {
        pairs.push(`${paint(color, "dim", "req=")}${shortRequestId(reqId)}`);
    }

    const seen = new Set<string>();
    for (const key of ORDERED_TAIL_KEYS) {
        seen.add(key);
        const value = record[key];
        if (key === "route" && typeof value === "string" && url && value === url.split("?")[0]) {
            continue;
        }
        const formatted = formatContextValue(value);
        if (formatted !== undefined) {
            const label = KEY_LABELS[key] ?? key;
            pairs.push(`${paint(color, "dim", `${label}=`)}${formatted}`);
        }
    }

    for (const [key, value] of Object.entries(record)) {
        if (SKIPPED_TAIL_KEYS.has(key) || seen.has(key)) continue;
        const formatted = formatContextValue(value);
        if (formatted !== undefined) {
            pairs.push(`${paint(color, "dim", `${key}=`)}${formatted}`);
        }
    }

    return pairs.join(" ");
};

const formatErrorBlock = (err: NonNullable<LogRecord["err"]>, color: boolean): string => {
    const type = typeof err.type === "string" && err.type ? err.type : "Error";
    const message = typeof err.message === "string" ? err.message : "";
    const header = message ? `${type}: ${message}` : type;
    const lines = [`  ${paint(color, "red", `↳ ${header}`)}`];

    if (typeof err.stack === "string" && err.stack) {
        const stackLines = err.stack.split("\n");
        const frames = stackLines
            .slice(1)
            .map((line) => line.trim())
            .filter(Boolean);
        for (const frame of frames) {
            lines.push(`    ${paint(color, "dim", frame)}`);
        }
    }

    return lines.join("\n");
};

export function formatPrettyLogLine(rawJson: string, options?: { color?: boolean }): string {
    const trimmed = rawJson.trimEnd();
    let record: LogRecord;
    try {
        const parsed: unknown = JSON.parse(trimmed);
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
            return trimmed;
        }
        record = parsed as LogRecord;
    } catch {
        return trimmed;
    }

    const color = isColorEnabled(options?.color);
    const ts = paint(color, "dim", formatTimestamp(record.time));
    const level = formatLevelBadge(normalizeLevel(record.level), color);
    const isHttpWideEvent = Boolean(record.req && record.res && typeof record.res.statusCode === "number");

    let line: string;
    if (isHttpWideEvent) {
        const method = formatMethodBadge(record.req?.method ?? "HTTP", color);
        const url = typeof record.req?.url === "string" ? record.req.url : "/";
        const styledUrl = paint(color, "bold", url);
        const status = formatStatusBadge(record.res!.statusCode!, color);
        const duration =
            typeof record.responseTime === "number" ? ` ${formatDuration(record.responseTime, color)}` : "";
        const tail = formatContextTail(record, url, color);
        line = `${ts} ${level}  ${method} ${styledUrl} ${status}${duration}${tail ? `  ${tail}` : ""}`;
    } else {
        const message =
            typeof record.message === "string"
                ? record.message
                : typeof record.msg === "string"
                  ? record.msg
                  : "";
        const tail = formatContextTail(record, undefined, color);
        line = `${ts} ${level}  ${message}${tail ? `  ${tail}` : ""}`;
    }

    if (record.err && typeof record.err === "object") {
        return `${line}\n${formatErrorBlock(record.err, color)}`;
    }
    return line;
}

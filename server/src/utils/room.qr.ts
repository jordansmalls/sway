import QRCode from "qrcode";

export const PUBLIC_APP_ORIGIN = "https://app.sway.onl";

const MAX_CACHE_ENTRIES = 500;

type QrFormat = "dataUrl" | "pngBuffer";

type QrCacheEntry = Partial<Record<QrFormat, string | Buffer>>;

const qrCache = new Map<string, QrCacheEntry>();
const inFlight = new Map<string, Promise<string | Buffer>>();

const normalizeRoomCode = (roomCode: string) => roomCode.trim().toUpperCase();

const normalizeOrigin = (origin: string) => origin.trim().replace(/\/+$/, "") || PUBLIC_APP_ORIGIN;

const cacheKey = (normalizedRoomCode: string, origin: string) => `${origin}|${normalizedRoomCode}`;

const cacheGet = (key: string): QrCacheEntry | undefined => {
    const entry = qrCache.get(key);
    if (entry === undefined) return undefined;
    qrCache.delete(key);
    qrCache.set(key, entry);
    return entry;
};

const cacheMerge = (key: string, patch: QrCacheEntry) => {
    const existing = qrCache.get(key);
    if (existing !== undefined) qrCache.delete(key);
    qrCache.set(key, { ...existing, ...patch });
    if (qrCache.size > MAX_CACHE_ENTRIES) {
        const oldest = qrCache.keys().next().value;
        if (oldest !== undefined) qrCache.delete(oldest);
    }
};

const generateQr = (
    roomCode: string,
    origin: string,
    format: QrFormat,
    encode: (url: string) => Promise<string | Buffer>,
): Promise<string | Buffer> => {
    const normalizedRoomCode = normalizeRoomCode(roomCode);
    const normalizedOrigin = normalizeOrigin(origin);
    const key = cacheKey(normalizedRoomCode, normalizedOrigin);
    const cached = cacheGet(key)?.[format];
    if (cached !== undefined) return Promise.resolve(cached);

    const flightKey = `${key}|${format}`;
    const pending = inFlight.get(flightKey);
    if (pending) return pending;

    const promise: Promise<string | Buffer> = encode(`${normalizedOrigin}/room/${normalizedRoomCode}`)
        .then((value) => {
            cacheMerge(key, { [format]: value });
            return value;
        })
        .finally(() => {
            if (inFlight.get(flightKey) === promise) inFlight.delete(flightKey);
        });

    inFlight.set(flightKey, promise);
    return promise;
};

export async function generateRoomQr(
    roomCode: string,
    origin = PUBLIC_APP_ORIGIN,
): Promise<string> {
    return (await generateQr(roomCode, origin, "dataUrl", (url) =>
        QRCode.toDataURL(url, {
            errorCorrectionLevel: "H",
            type: "image/png",
            width: 300,
            margin: 2,
        }),
    )) as string;
}

export async function generateRoomQrBuffer(
    roomCode: string,
    origin = PUBLIC_APP_ORIGIN,
): Promise<Buffer> {
    return (await generateQr(roomCode, origin, "pngBuffer", (url) =>
        QRCode.toBuffer(url, {
            errorCorrectionLevel: "H",
            type: "png",
            width: 300,
            margin: 2,
        }),
    )) as Buffer;
}

export function clearRoomQrCache() {
    qrCache.clear();
    inFlight.clear();
}

import QRCode from "qrcode";

export const PUBLIC_APP_ORIGIN = "https://app.sway.onl";

const MAX_CACHE_ENTRIES = 500;

const qrDataUrlCache = new Map<string, string>();
const qrBufferCache = new Map<string, Buffer>();

const normalizeRoomCode = (roomCode: string) => roomCode.trim().toUpperCase();

const cacheGet = <T>(cache: Map<string, T>, key: string): T | undefined => {
    const value = cache.get(key);
    if (value === undefined) return undefined;
    cache.delete(key);
    cache.set(key, value);
    return value;
};

const cacheSet = <T>(cache: Map<string, T>, key: string, value: T) => {
    if (cache.has(key)) cache.delete(key);
    cache.set(key, value);
    if (cache.size > MAX_CACHE_ENTRIES) {
        const oldest = cache.keys().next().value;
        if (oldest !== undefined) cache.delete(oldest);
    }
};

export function generateRoomQr(roomCode: string): Promise<string> {
    const normalizedRoomsCode = normalizeRoomCode(roomCode);
    const cached = cacheGet(qrDataUrlCache, normalizedRoomsCode);
    if (cached !== undefined) return Promise.resolve(cached);

    return QRCode.toDataURL(`${PUBLIC_APP_ORIGIN}/room/${normalizedRoomsCode}`, {
        errorCorrectionLevel: "H",
        type: "image/png",
        width: 300,
        margin: 2,
    }).then((dataUrl) => {
        cacheSet(qrDataUrlCache, normalizedRoomsCode, dataUrl);
        return dataUrl;
    });
}

export function generateRoomQrBuffer(roomCode: string): Promise<Buffer> {
    const normalizedRoomsCode = normalizeRoomCode(roomCode);
    const cached = cacheGet(qrBufferCache, normalizedRoomsCode);
    if (cached !== undefined) return Promise.resolve(cached);

    return QRCode.toBuffer(`${PUBLIC_APP_ORIGIN}/room/${normalizedRoomsCode}`, {
        errorCorrectionLevel: "H",
        type: "png",
        width: 300,
        margin: 2,
    }).then((buffer) => {
        cacheSet(qrBufferCache, normalizedRoomsCode, buffer);
        return buffer;
    });
}

export function clearRoomQrCache() {
    qrDataUrlCache.clear();
    qrBufferCache.clear();
}

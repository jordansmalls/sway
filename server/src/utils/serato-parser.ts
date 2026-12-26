import { createHash } from "node:crypto";

export interface ParsedTrackMetadata {
    title: string;
    artist: string;
    album?: string | null;
    genre?: string | null;
    bpm?: number | null;
    musicalKey?: string | null;
    camelotKey?: string | null;
    year?: number | null;
    durationSeconds?: number | null;
    label?: string | null;
    remixer?: string | null;
    comment?: string | null;
    grouping?: string | null;
    fileExtension?: string | null;
    sourcePathHash?: string | null;
    addedAt?: Date | null;
    rawPath?: string | null;
}

import type { CrateSource } from "../models/crate.model";

export interface ParsedCrate {
    name: string;
    parentPath: string[];
    source: CrateSource;
    sourceFileName: string;
    version?: string | null;
    tracks: ParsedTrackMetadata[];
}

const COMBINING_MARKS = /[\u0300-\u036f]/g;

const PITCH_CLASSES: Record<string, number> = {
    c: 0,
    d: 2,
    e: 4,
    f: 5,
    g: 7,
    a: 9,
    b: 11,
};

const CAMELOT_MINOR: Record<number, number> = {
    8: 1,
    3: 2,
    10: 3,
    5: 4,
    0: 5,
    7: 6,
    2: 7,
    9: 8,
    4: 9,
    11: 10,
    6: 11,
    1: 12,
};

const CAMELOT_MAJOR: Record<number, number> = {
    11: 1,
    6: 2,
    1: 3,
    8: 4,
    3: 5,
    10: 6,
    5: 7,
    0: 8,
    7: 9,
    2: 10,
    9: 11,
    4: 12,
};

const DB_STRING_TAGS: Record<string, string> = {
    pfil: "path",
    tsng: "title",
    tart: "artist",
    talb: "album",
    tgen: "genre",
    tbpm: "bpm",
    tkey: "key",
    tlen: "length",
    "tyr ": "year",
    tcom: "comment",
    tgrp: "grouping",
    tlbl: "label",
    trmx: "remixer",
    ttyp: "type",
};

const COLUMN_ALIASES: Record<string, string> = {};

function registerAliases(canonical: string, aliases: string[]): void {
    for (const alias of aliases) {
        COLUMN_ALIASES[normalizeHeader(alias)] = canonical;
    }
}

registerAliases("title", [
    "title",
    "name",
    "song",
    "track",
    "song title",
    "track title",
    "song name",
    "track name",
    "songname",
    "trackname",
]);
registerAliases("artist", ["artist", "artists", "artist name", "artistname"]);
registerAliases("album", ["album", "album title", "release"]);
registerAliases("genre", ["genre", "genres", "style"]);
registerAliases("bpm", ["bpm", "tempo", "beats per minute"]);
registerAliases("key", ["key", "musical key", "musicalkey", "camelot", "camelot key", "initial key"]);
registerAliases("duration", ["length", "time", "duration", "track time", "total time", "song length"]);
registerAliases("year", ["year", "release year"]);
registerAliases("label", ["label", "publisher", "record label", "label name"]);
registerAliases("remixer", ["remixer", "remix", "remixed by"]);
registerAliases("comment", ["comment", "comments", "notes", "note"]);
registerAliases("grouping", ["grouping", "group", "groups", "my tag", "mytag"]);
registerAliases("path", [
    "filename",
    "file name",
    "location",
    "path",
    "file",
    "filepath",
    "file path",
    "file location",
    "file name location",
]);

function getBasename(filePath: string): string {
    if (typeof filePath !== "string") return "";
    const normalized = filePath.replace(/\\/g, "/");
    const index = normalized.lastIndexOf("/");
    return index >= 0 ? normalized.slice(index + 1) : normalized;
}

function normalizeOptionalString(value: string | undefined): string | null {
    if (value === undefined) return null;
    const trimmed = value.trim();
    return trimmed ? trimmed : null;
}

function extensionFromPath(rawPath: string): string | null {
    const base = getBasename(rawPath);
    const dot = base.lastIndexOf(".");
    if (dot <= 0 || dot >= base.length - 1) return null;
    const extension = base.slice(dot + 1).toLowerCase();
    return extension || null;
}

function basenameKeyOf(rawPath: string): string {
    return normalizePathKey(getBasename(rawPath));
}

function normalizeHeader(value: string): string {
    return value
        .replace(/^\uFEFF/u, "")
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, " ")
        .trim();
}

function resolveColumn(header: string): string | null {
    const normalized = normalizeHeader(header);
    if (!normalized) return null;
    return COLUMN_ALIASES[normalized] ?? null;
}

function toDateFromUnixSeconds(seconds: number | null): Date | null {
    if (seconds == null || !Number.isFinite(seconds) || seconds <= 0) return null;
    const date = new Date(seconds * 1000);
    return Number.isNaN(date.getTime()) ? null : date;
}

function readUint32BE(buffer: Uint8Array, offset: number): number {
    const b0 = buffer[offset] ?? 0;
    const b1 = buffer[offset + 1] ?? 0;
    const b2 = buffer[offset + 2] ?? 0;
    const b3 = buffer[offset + 3] ?? 0;
    return ((b0 << 24) >>> 0) + (b1 << 16) + (b2 << 8) + b3;
}

function asciiTag(buffer: Uint8Array, offset: number): string {
    let tag = "";
    for (let index = 0; index < 4; index++) {
        tag += String.fromCharCode(buffer[offset + index] ?? 0);
    }
    return tag;
}

function decodeUtf16be(bytes: Uint8Array): string {
    const length = bytes.length - (bytes.length % 2);
    const codes: number[] = [];
    for (let index = 0; index < length; index += 2) {
        codes.push(((bytes[index] ?? 0) << 8) | (bytes[index + 1] ?? 0));
    }
    let result = "";
    for (let index = 0; index < codes.length; index += 4096) {
        result += String.fromCharCode(...codes.slice(index, index + 4096));
    }
    return result.replace(/\u0000+$/u, "");
}

function walkTlv(
    buffer: Uint8Array,
    start: number,
    end: number,
    visit: (tag: string, payload: Uint8Array) => void,
): void {
    let offset = start;
    const limit = Math.min(end, buffer.length);
    while (offset + 8 <= limit) {
        const tag = asciiTag(buffer, offset);
        const length = readUint32BE(buffer, offset + 4);
        const payloadStart = offset + 8;
        const payloadEnd = Math.min(payloadStart + length, limit);
        visit(tag, buffer.subarray(payloadStart, payloadEnd));
        const next = payloadStart + length;
        if (next <= offset || next > limit) break;
        offset = next;
    }
}

function trackFromRawPath(rawPath: string): ParsedTrackMetadata {
    const meta = extractMetadataFromFilename(rawPath);
    return {
        title: meta.title,
        artist: meta.artist,
        album: null,
        genre: null,
        bpm: meta.bpm,
        musicalKey: null,
        camelotKey: meta.camelotKey,
        year: null,
        durationSeconds: null,
        label: null,
        remixer: null,
        comment: null,
        grouping: null,
        fileExtension: meta.fileExtension,
        sourcePathHash: hashSourcePath(rawPath),
        addedAt: null,
        rawPath,
    };
}

function stripEdgeNoise(value: string): string {
    return value.replace(/^[\s\p{P}\p{S}]+/u, "").replace(/[\s\p{P}\p{S}]+$/u, "");
}

function detectDelimiter(text: string): string {
    let inQuotes = false;
    let tabs = 0;
    let commas = 0;
    for (let index = 0; index < text.length; index++) {
        const character = text[index] ?? "";
        if (character === '"') {
            inQuotes = !inQuotes;
            continue;
        }
        if (!inQuotes && (character === "\n" || character === "\r")) break;
        if (!inQuotes && character === "\t") tabs += 1;
        if (!inQuotes && character === ",") commas += 1;
    }
    return tabs > 0 && tabs >= commas ? "\t" : ",";
}

function parseDelimitedRows(text: string, delimiter: string): string[][] {
    const rows: string[][] = [];
    let row: string[] = [];
    let field = "";
    let inQuotes = false;
    let index = 0;
    while (index < text.length) {
        const character = text[index] ?? "";
        if (inQuotes) {
            if (character === '"') {
                if ((text[index + 1] ?? "") === '"') {
                    field += '"';
                    index += 2;
                    continue;
                }
                inQuotes = false;
                index += 1;
                continue;
            }
            field += character;
            index += 1;
            continue;
        }
        if (character === '"' && field === "") {
            inQuotes = true;
            index += 1;
            continue;
        }
        if (character === delimiter) {
            row.push(field);
            field = "";
            index += 1;
            continue;
        }
        if (character === "\r" || character === "\n") {
            if (character === "\r" && (text[index + 1] ?? "") === "\n") index += 1;
            row.push(field);
            rows.push(row);
            row = [];
            field = "";
            index += 1;
            continue;
        }
        field += character;
        index += 1;
    }
    if (field.length > 0 || row.length > 0) {
        row.push(field);
        rows.push(row);
    }
    return rows;
}

function mergeTrackMetadata(base: ParsedTrackMetadata, override: ParsedTrackMetadata): ParsedTrackMetadata {
    return {
        title: override.title || base.title,
        artist: override.artist || base.artist,
        album: override.album ?? base.album,
        genre: override.genre ?? base.genre,
        bpm: override.bpm ?? base.bpm,
        musicalKey: override.musicalKey ?? base.musicalKey,
        camelotKey: override.camelotKey ?? base.camelotKey,
        year: override.year ?? base.year,
        durationSeconds: override.durationSeconds ?? base.durationSeconds,
        label: override.label ?? base.label,
        remixer: override.remixer ?? base.remixer,
        comment: override.comment ?? base.comment,
        grouping: override.grouping ?? base.grouping,
        fileExtension: override.fileExtension ?? base.fileExtension,
        sourcePathHash: override.sourcePathHash ?? base.sourcePathHash,
        addedAt: override.addedAt ?? base.addedAt,
        rawPath: override.rawPath ?? base.rawPath,
    };
}

function buildSuffixIndex(byNormalizedPath: Map<string, ParsedTrackMetadata>): Map<string, ParsedTrackMetadata> {
    const index = new Map<string, ParsedTrackMetadata>();
    for (const [key, track] of byNormalizedPath) {
        const segments = key.split("/").filter((segment) => segment.length > 0);
        const limit = Math.min(segments.length, 4);
        for (let count = 1; count <= limit; count++) {
            const suffix = segments.slice(segments.length - count).join("/");
            if (suffix && !index.has(suffix)) index.set(suffix, track);
        }
    }
    return index;
}

function findDatabaseMatch(
    rawPath: string,
    database: {
        byNormalizedPath: Map<string, ParsedTrackMetadata>;
        byBasename: Map<string, ParsedTrackMetadata>;
    },
    suffixIndex: Map<string, ParsedTrackMetadata>,
): ParsedTrackMetadata | null {
    const key = normalizePathKey(rawPath);
    if (!key) return null;
    const exact = database.byNormalizedPath.get(key);
    if (exact) return exact;
    const byBasename = database.byBasename.get(basenameKeyOf(rawPath));
    if (byBasename) return byBasename;
    const bySuffix = suffixIndex.get(key);
    if (bySuffix) return bySuffix;
    const segments = key.split("/").filter((segment) => segment.length > 0);
    for (let index = 1; index < segments.length; index++) {
        const suffix = segments.slice(index).join("/");
        const match = database.byBasename.get(suffix) ?? suffixIndex.get(suffix);
        if (match) return match;
    }
    return null;
}

export function normalizeTrackText(value: string): string {
    if (typeof value !== "string") return "";
    return value
        .normalize("NFKD")
        .replace(COMBINING_MARKS, "")
        .toLowerCase()
        .replace(/\s+/g, " ")
        .trim();
}

export function buildTrackFingerprint(artist: string, title: string): string {
    const artistPart = stripEdgeNoise(normalizeTrackText(artist)) || "unknown artist";
    const titlePart = stripEdgeNoise(normalizeTrackText(title)) || "untitled";
    return `${artistPart}::${titlePart}`;
}

export function normalizePathKey(rawPath: string): string {
    if (typeof rawPath !== "string") return "";
    let key = rawPath.replace(/\\/g, "/").trim();
    key = key.replace(/^[a-zA-Z]:/, "");
    key = key.replace(/^\/+/, "");
    key = key.replace(/\/+/g, "/");
    key = key.replace(/\/+$/, "");
    return key.toLowerCase().trim();
}

export function hashSourcePath(rawPath: string): string {
    return createHash("sha256").update(normalizePathKey(rawPath), "utf8").digest("hex").slice(0, 24);
}

export function normalizeMusicalKeyToCamelot(rawKey?: string | null): string | null {
    if (rawKey == null) return null;
    const raw = String(rawKey).trim();
    if (!raw) return null;

    const camelot = raw.match(/^(\d{1,2})\s*([A-Za-z])$/);
    if (camelot) {
        const number = Number(camelot[1]);
        const letter = (camelot[2] ?? "").toUpperCase();
        if (Number.isInteger(number) && number >= 1 && number <= 12) {
            if (letter === "A" || letter === "M") return `${number}A`;
            if (letter === "B" || letter === "D") return `${number}B`;
        }
        return null;
    }

    const normalizedKey = raw.replace(/♯/g, "#").replace(/♭/g, "b");
    const match = normalizedKey.toLowerCase().match(/^([a-g])([#b]?)(.*)$/);
    if (!match) return null;
    const root = match[1] ?? "";
    const accidental = match[2] ?? "";
    const rest = (match[3] ?? "").trim();

    let mode: "major" | "minor";
    if (rest === "" || rest.startsWith("maj")) mode = "major";
    else if (rest.startsWith("m") || rest === "-") mode = "minor";
    else return null;

    const base = PITCH_CLASSES[root];
    if (base === undefined) return null;
    let pitch = base;
    if (accidental === "#") pitch = (pitch + 1) % 12;
    else if (accidental === "b") pitch = (pitch + 11) % 12;

    const number = mode === "minor" ? CAMELOT_MINOR[pitch] : CAMELOT_MAJOR[pitch];
    if (number === undefined) return null;
    return `${number}${mode === "minor" ? "A" : "B"}`;
}

export function parseBpm(raw?: string | number | null): number | null {
    if (raw == null) return null;
    let value: number;
    if (typeof raw === "number") {
        value = raw;
    } else {
        const cleaned = String(raw)
            .replace(/[^0-9.,-]/g, "")
            .replace(/,/g, ".");
        if (!cleaned) return null;
        value = Number(cleaned);
    }
    if (!Number.isFinite(value)) return null;
    if (value < 30 || value > 300) return null;
    return Math.round(value * 100) / 100;
}

export function parseDurationSeconds(raw?: string | number | null): number | null {
    if (raw == null) return null;
    if (typeof raw === "number") {
        if (!Number.isFinite(raw) || raw <= 0) return null;
        return Math.round(raw);
    }
    const text = String(raw).trim();
    if (!text) return null;
    if (/^\d+(?:\.\d+)?$/.test(text)) {
        const value = Number(text);
        if (!Number.isFinite(value) || value <= 0) return null;
        return Math.round(value);
    }
    const parts = text.split(":");
    if (parts.length < 2 || parts.length > 3) return null;
    if (parts.some((part) => part.trim() === "")) return null;
    const numbers = parts.map((part) => Number(part.trim()));
    if (numbers.some((value) => !Number.isFinite(value) || value < 0)) return null;
    const seconds =
        numbers.length === 3
            ? (numbers[0] ?? 0) * 3600 + (numbers[1] ?? 0) * 60 + (numbers[2] ?? 0)
            : (numbers[0] ?? 0) * 60 + (numbers[1] ?? 0);
    if (seconds <= 0) return null;
    return Math.round(seconds);
}

export function parseYear(raw?: string | number | null): number | null {
    if (raw == null) return null;
    const match = String(raw).match(/\b(\d{4})\b/);
    if (!match) return null;
    const year = Number(match[1] ?? "");
    if (!Number.isInteger(year)) return null;
    if (year < 1900 || year > 2100) return null;
    return year;
}

export function extractMetadataFromFilename(filePath: string): {
    title: string;
    artist: string;
    bpm: number | null;
    camelotKey: string | null;
    fileExtension: string | null;
} {
    const basename = getBasename(filePath);
    let name = basename;
    let fileExtension: string | null = null;
    const lastDot = basename.lastIndexOf(".");
    if (lastDot > 0 && lastDot < basename.length - 1) {
        fileExtension = basename.slice(lastDot + 1).toLowerCase() || null;
        name = basename.slice(0, lastDot);
    }
    name = name.trim();

    let segments = name
        .split(/\s+-\s+/)
        .map((segment) => segment.trim())
        .filter((segment) => segment.length > 0);

    let bpm: number | null = null;
    let camelotKey: string | null = null;

    if (segments.length >= 3) {
        const maybeBpm = parseBpm(segments[0]);
        const maybeKey = normalizeMusicalKeyToCamelot(segments[1]);
        if (maybeBpm != null && maybeKey != null) {
            bpm = maybeBpm;
            camelotKey = maybeKey;
            segments = segments.slice(2);
        }
    }

    if (bpm == null && segments.length >= 2) {
        const first = segments[0] ?? "";
        const stripped = first.replace(/^\d{1,3}\s*[\.\)]\s*/, "").trim();
        if (stripped && stripped !== first) {
            segments[0] = stripped;
        } else if (/^\d{1,3}$/.test(first)) {
            segments = segments.slice(1);
        }
    }

    if (segments.length === 0) {
        const fallbackTitle = name.replace(/^\d{1,3}\s*[\.\)\-]\s*/, "").trim() || name;
        return {
            title: fallbackTitle || "Untitled",
            artist: "Unknown Artist",
            bpm,
            camelotKey,
            fileExtension,
        };
    }

    if (segments.length === 1) {
        return {
            title: segments[0] ?? name,
            artist: "Unknown Artist",
            bpm,
            camelotKey,
            fileExtension,
        };
    }

    const artist = (segments[0] ?? "").trim() || "Unknown Artist";
    const title = segments.slice(1).join(" - ").trim() || (segments[0] ?? "").trim();
    return { title, artist, bpm, camelotKey, fileExtension };
}

export function parseCrateHierarchy(fileName: string): { name: string; parentPath: string[] } {
    const base = getBasename(fileName);
    const withoutExtension = base.replace(/\.(crate|scrate|csv|m3u8|m3u|txt)$/i, "");
    const parts = withoutExtension
        .split("%%")
        .map((part) => part.trim())
        .filter((part) => part.length > 0);
    if (parts.length === 0) {
        return { name: withoutExtension.trim() || "Untitled", parentPath: [] };
    }
    const name = parts[parts.length - 1] ?? "";
    return { name, parentPath: parts.slice(0, -1) };
}

export function parseSeratoCrateBuffer(buffer: Uint8Array, fileName: string): ParsedCrate {
    const { name, parentPath } = parseCrateHierarchy(fileName);
    let version: string | null = null;
    const rawPaths: string[] = [];

    walkTlv(buffer, 0, buffer.length, (tag, payload) => {
        if (tag === "vrsn") {
            const decoded = decodeUtf16be(payload).trim();
            version = decoded || null;
            return;
        }
        if (tag !== "otrk") return;
        walkTlv(payload, 0, payload.length, (innerTag, innerPayload) => {
            if (innerTag !== "ptrk") return;
            const rawPath = decodeUtf16be(innerPayload).trim();
            if (rawPath) rawPaths.push(rawPath);
        });
    });

    return {
        name,
        parentPath,
        source: "serato_crate",
        sourceFileName: getBasename(fileName),
        version,
        tracks: rawPaths.map(trackFromRawPath),
    };
}

export function parseSeratoDatabaseBuffer(
    buffer: Uint8Array,
    fileName = "database V2",
): {
    version: string | null;
    tracks: ParsedTrackMetadata[];
    byNormalizedPath: Map<string, ParsedTrackMetadata>;
    byBasename: Map<string, ParsedTrackMetadata>;
} {
    let version: string | null = null;
    const tracks: ParsedTrackMetadata[] = [];

    walkTlv(buffer, 0, buffer.length, (tag, payload) => {
        if (tag === "vrsn") {
            const decoded = decodeUtf16be(payload).trim();
            version = decoded || null;
            return;
        }
        if (tag !== "otrk") return;

        const fields: Record<string, string> = {};
        let addedSeconds: number | null = null;
        walkTlv(payload, 0, payload.length, (innerTag, innerPayload) => {
            if (innerTag === "uadd") {
                if (innerPayload.length >= 4) addedSeconds = readUint32BE(innerPayload, 0);
                return;
            }
            const field = DB_STRING_TAGS[innerTag];
            if (!field) return;
            fields[field] = decodeUtf16be(innerPayload).trim();
        });

        if (Object.keys(fields).length === 0 && addedSeconds == null) return;

        const rawPath = (fields["path"] ?? "").trim();
        const fallback = rawPath ? extractMetadataFromFilename(rawPath) : null;
        const rawKey = (fields["key"] ?? "").trim();
        const title = (fields["title"] ?? "").trim() || fallback?.title || "Untitled";
        const artist = (fields["artist"] ?? "").trim() || fallback?.artist || "Unknown Artist";
        const bpm = parseBpm(fields["bpm"]) ?? fallback?.bpm ?? null;
        const camelotKey = normalizeMusicalKeyToCamelot(rawKey) ?? fallback?.camelotKey ?? null;
        const durationSeconds = parseDurationSeconds(fields["length"]);
        const year = parseYear(fields["year"]);
        const fileExtension =
            extensionFromPath(rawPath) ??
            normalizeOptionalString(fields["type"]) ??
            fallback?.fileExtension ??
            null;

        tracks.push({
            title,
            artist,
            album: normalizeOptionalString(fields["album"]),
            genre: normalizeOptionalString(fields["genre"]),
            bpm,
            musicalKey: rawKey || null,
            camelotKey,
            year,
            durationSeconds,
            label: normalizeOptionalString(fields["label"]),
            remixer: normalizeOptionalString(fields["remixer"]),
            comment: normalizeOptionalString(fields["comment"]),
            grouping: normalizeOptionalString(fields["grouping"]),
            fileExtension,
            sourcePathHash: rawPath ? hashSourcePath(rawPath) : null,
            addedAt: toDateFromUnixSeconds(addedSeconds),
            rawPath: rawPath || null,
        });
    });

    const byNormalizedPath = new Map<string, ParsedTrackMetadata>();
    const byBasename = new Map<string, ParsedTrackMetadata>();
    for (const track of tracks) {
        if (!track.rawPath) continue;
        const key = normalizePathKey(track.rawPath);
        if (key && !byNormalizedPath.has(key)) byNormalizedPath.set(key, track);
        const base = basenameKeyOf(track.rawPath);
        if (base && !byBasename.has(base)) byBasename.set(base, track);
    }

    return { version, tracks, byNormalizedPath, byBasename };
}

export function mergeCratesWithDatabase(
    crates: ParsedCrate[],
    database: {
        byNormalizedPath: Map<string, ParsedTrackMetadata>;
        byBasename: Map<string, ParsedTrackMetadata>;
    },
): ParsedCrate[] {
    const suffixIndex = buildSuffixIndex(database.byNormalizedPath);
    return crates.map((crate) => ({
        ...crate,
        tracks: crate.tracks.map((track) => {
            if (!track.rawPath) return track;
            const match = findDatabaseMatch(track.rawPath, database, suffixIndex);
            return match ? mergeTrackMetadata(track, match) : track;
        }),
    }));
}

export function parseCsvCrateText(text: string, fileName: string): ParsedCrate {
    const { name, parentPath } = parseCrateHierarchy(fileName);
    const delimiter = detectDelimiter(text);
    const rows = parseDelimitedRows(text, delimiter);
    const headerRow = rows[0] ?? [];

    const columns: Record<string, number> = {};
    headerRow.forEach((header, index) => {
        const canonical = resolveColumn(header);
        if (canonical && columns[canonical] === undefined) columns[canonical] = index;
    });

    const tracks: ParsedTrackMetadata[] = [];
    if (Object.keys(columns).length > 0) {
        for (let rowIndex = 1; rowIndex < rows.length; rowIndex++) {
            const row = rows[rowIndex] ?? [];
            if (row.every((cell) => cell.trim() === "")) continue;
            const get = (canonical: string): string => {
                const column = columns[canonical];
                if (column === undefined) return "";
                return (row[column] ?? "").trim();
            };

            const rawPath = get("path");
            const fallback = rawPath ? extractMetadataFromFilename(rawPath) : null;
            const title = get("title") || fallback?.title || "Untitled";
            const artist = get("artist") || fallback?.artist || "Unknown Artist";
            const rawKey = get("key");

            tracks.push({
                title,
                artist,
                album: normalizeOptionalString(get("album")),
                genre: normalizeOptionalString(get("genre")),
                bpm: parseBpm(get("bpm")) ?? fallback?.bpm ?? null,
                musicalKey: rawKey || null,
                camelotKey: normalizeMusicalKeyToCamelot(rawKey) ?? fallback?.camelotKey ?? null,
                year: parseYear(get("year")),
                durationSeconds: parseDurationSeconds(get("duration")),
                label: normalizeOptionalString(get("label")),
                remixer: normalizeOptionalString(get("remixer")),
                comment: normalizeOptionalString(get("comment")),
                grouping: normalizeOptionalString(get("grouping")),
                fileExtension: extensionFromPath(rawPath) ?? fallback?.fileExtension ?? null,
                sourcePathHash: rawPath ? hashSourcePath(rawPath) : null,
                addedAt: null,
                rawPath: rawPath || null,
            });
        }
    }

    return {
        name,
        parentPath,
        source: "csv",
        sourceFileName: getBasename(fileName),
        version: null,
        tracks,
    };
}

export function parseM3uCrateText(text: string, fileName: string): ParsedCrate {
    const { name, parentPath } = parseCrateHierarchy(fileName);
    const tracks: ParsedTrackMetadata[] = [];
    let pendingDuration: number | null = null;
    let pendingTitle = "";
    let pendingArtist = "";

    const lines = text.split(/\r?\n/);
    for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line) continue;
        if (line.startsWith("#EXTINF:")) {
            const info = line.slice("#EXTINF:".length);
            const commaIndex = info.indexOf(",");
            const durationPart = commaIndex >= 0 ? info.slice(0, commaIndex) : info;
            const labelPart = commaIndex >= 0 ? info.slice(commaIndex + 1).trim() : "";
            pendingDuration = parseDurationSeconds(durationPart);
            pendingTitle = labelPart;
            pendingArtist = "";
            const dashIndex = labelPart.indexOf(" - ");
            if (dashIndex > 0) {
                pendingArtist = labelPart.slice(0, dashIndex).trim();
                pendingTitle = labelPart.slice(dashIndex + 3).trim();
            }
            continue;
        }
        if (line.startsWith("#")) continue;

        const meta = extractMetadataFromFilename(line);
        tracks.push({
            title: pendingTitle.trim() || meta.title || "Untitled",
            artist: pendingArtist.trim() || meta.artist || "Unknown Artist",
            album: null,
            genre: null,
            bpm: meta.bpm,
            musicalKey: null,
            camelotKey: meta.camelotKey,
            year: null,
            durationSeconds: pendingDuration,
            label: null,
            remixer: null,
            comment: null,
            grouping: null,
            fileExtension: meta.fileExtension,
            sourcePathHash: hashSourcePath(line),
            addedAt: null,
            rawPath: line,
        });
        pendingDuration = null;
        pendingTitle = "";
        pendingArtist = "";
    }

    return {
        name,
        parentPath,
        source: "m3u",
        sourceFileName: getBasename(fileName),
        version: null,
        tracks,
    };
}

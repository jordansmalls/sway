import {
    extractMetadataFromFilename,
    hashSourcePath,
    normalizeMusicalKeyToCamelot,
    normalizePathKey,
    parseBpm,
    parseCsvCrateText,
    parseDurationSeconds,
    parseM3uCrateText,
    parseYear,
    type ParsedCrate,
    type ParsedTrackMetadata,
} from "./serato-parser";

export type XmlDjFormat =
    | "rekordbox_xml"
    | "virtualdj_database"
    | "virtualdj_folder"
    | "virtualdj_filter_folder"
    | "unknown";

export interface ParsedRekordboxXml {
    productName: string | null;
    productVersion: string | null;
    collectionTracks: ParsedTrackMetadata[];
    playlists: ParsedCrate[];
    byTrackId: Map<string, ParsedTrackMetadata>;
    byNormalizedPath: Map<string, ParsedTrackMetadata>;
    byBasename: Map<string, ParsedTrackMetadata>;
}

export interface ParsedVirtualDjDatabase {
    version: string | null;
    tracks: ParsedTrackMetadata[];
    byNormalizedPath: Map<string, ParsedTrackMetadata>;
    byBasename: Map<string, ParsedTrackMetadata>;
}

export interface ParsedVirtualDjFolder extends ParsedCrate {
    isFilterFolder: boolean;
}

interface XmlTagToken {
    kind: "open" | "close" | "self";
    name: string;
    lowerName: string;
    attrs: Record<string, string>;
    start: number;
    end: number;
}

const KIND_TO_EXTENSION: Array<[RegExp, string]> = [
    [/\bmp3\b/i, "mp3"],
    [/\bflac\b/i, "flac"],
    [/\bwav\b/i, "wav"],
    [/\baiff?\b/i, "aiff"],
    [/\bm4a\b|\baac\b|\bapple lossless\b|\balac\b/i, "m4a"],
    [/\bogg\b/i, "ogg"],
    [/\bopus\b/i, "opus"],
    [/\bwma\b/i, "wma"],
    [/\bmp4\b/i, "mp4"],
];

function getBasename(filePath: string): string {
    if (typeof filePath !== "string") return "";
    const normalized = filePath.replace(/\\/g, "/");
    const index = normalized.lastIndexOf("/");
    return index >= 0 ? normalized.slice(index + 1) : normalized;
}

function extensionFromPath(rawPath: string): string | null {
    if (!rawPath || /^[a-z]+:\/\//i.test(rawPath)) return null;
    const base = getBasename(rawPath);
    const dot = base.lastIndexOf(".");
    if (dot <= 0 || dot >= base.length - 1) return null;
    const ext = base.slice(dot + 1).toLowerCase();
    return ext && ext.length <= 10 ? ext : null;
}

function extensionFromKind(kind: string | undefined): string | null {
    if (!kind) return null;
    for (const [pattern, ext] of KIND_TO_EXTENSION) {
        if (pattern.test(kind)) return ext;
    }
    return null;
}

function cleanString(value: string | undefined): string | null {
    if (value === undefined) return null;
    const trimmed = value.trim();
    return trimmed ? trimmed : null;
}

function parseIsoOrDate(value: string | undefined): Date | null {
    if (!value) return null;
    const trimmed = value.trim();
    if (!trimmed) return null;
    const parsed = new Date(trimmed);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function toDateFromUnixSeconds(raw: string | undefined): Date | null {
    if (!raw) return null;
    const seconds = Number(raw.trim());
    if (!Number.isFinite(seconds) || seconds <= 0) return null;
    const date = new Date(seconds * 1000);
    return Number.isNaN(date.getTime()) ? null : date;
}

function decodeUtf16Bytes(bytes: Uint8Array, littleEndian: boolean): string {
    const length = bytes.length - (bytes.length % 2);
    const codes: number[] = [];
    for (let index = 0; index < length; index += 2) {
        const b0 = bytes[index] ?? 0;
        const b1 = bytes[index + 1] ?? 0;
        codes.push(littleEndian ? (b1 << 8) | b0 : (b0 << 8) | b1);
    }
    let result = "";
    for (let index = 0; index < codes.length; index += 4096) {
        result += String.fromCharCode(...codes.slice(index, index + 4096));
    }
    return result;
}

export function decodeTextBytes(bytes: Uint8Array): string {
    if (bytes.length === 0) return "";
    if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
        return decodeUtf16Bytes(bytes.subarray(2), true);
    }
    if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
        return decodeUtf16Bytes(bytes.subarray(2), false);
    }
    if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
        return new TextDecoder("utf-8").decode(bytes.subarray(3));
    }
    return new TextDecoder("utf-8").decode(bytes);
}

export function decodeXmlEntities(input: string): string {
    if (!input || !input.includes("&")) return input;
    return input.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (match, entity: string) => {
        switch (entity) {
            case "amp":
                return "&";
            case "lt":
                return "<";
            case "gt":
                return ">";
            case "quot":
                return '"';
            case "apos":
                return "'";
            default: {
                if (entity.startsWith("#x") || entity.startsWith("#X")) {
                    const code = Number.parseInt(entity.slice(2), 16);
                    return Number.isFinite(code) && code > 0 && code <= 0x10ffff
                        ? String.fromCodePoint(code)
                        : match;
                }
                if (entity.startsWith("#")) {
                    const code = Number.parseInt(entity.slice(1), 10);
                    return Number.isFinite(code) && code > 0 && code <= 0x10ffff
                        ? String.fromCodePoint(code)
                        : match;
                }
                return match;
            }
        }
    });
}

function parseXmlAttributes(attrSource: string): Record<string, string> {
    const attrs: Record<string, string> = {};
    let i = 0;
    const len = attrSource.length;

    while (i < len) {
        while (i < len && /\s/.test(attrSource[i] ?? "")) i++;
        if (i >= len) break;

        const nameStart = i;
        while (i < len && !/[\s=/>]/.test(attrSource[i] ?? "")) i++;
        const name = attrSource.slice(nameStart, i);
        if (!name) {
            i++;
            continue;
        }

        while (i < len && /\s/.test(attrSource[i] ?? "")) i++;
        if (attrSource[i] !== "=") continue;
        i++;

        while (i < len && /\s/.test(attrSource[i] ?? "")) i++;
        if (i >= len) break;

        const quote = attrSource[i];
        let rawValue = "";
        if (quote === '"' || quote === "'") {
            i++;
            const valStart = i;
            while (i < len && attrSource[i] !== quote) i++;
            rawValue = attrSource.slice(valStart, i);
            if (i < len && attrSource[i] === quote) i++;
        } else {
            const valStart = i;
            while (i < len && !/[\s/>]/.test(attrSource[i] ?? "")) i++;
            rawValue = attrSource.slice(valStart, i);
        }

        attrs[name.toLowerCase()] = decodeXmlEntities(rawValue);
    }

    return attrs;
}

function* scanXmlTags(xml: string): Generator<XmlTagToken> {
    const len = xml.length;
    let i = 0;

    while (i < len) {
        const lt = xml.indexOf("<", i);
        if (lt < 0) break;

        if (xml.startsWith("<!--", lt)) {
            const endComment = xml.indexOf("-->", lt + 4);
            i = endComment >= 0 ? endComment + 3 : len;
            continue;
        }
        if (xml.startsWith("<![CDATA[", lt)) {
            const endCdata = xml.indexOf("]]>", lt + 9);
            i = endCdata >= 0 ? endCdata + 3 : len;
            continue;
        }
        if (xml[lt + 1] === "?" || xml[lt + 1] === "!") {
            const gt = xml.indexOf(">", lt + 2);
            i = gt >= 0 ? gt + 1 : len;
            continue;
        }

        let j = lt + 1;
        let quote: string | null = null;
        while (j < len) {
            const ch = xml[j];
            if (quote) {
                if (ch === quote) quote = null;
            } else if (ch === '"' || ch === "'") {
                quote = ch;
            } else if (ch === ">") {
                break;
            }
            j++;
        }

        if (j >= len) break;

        const inner = xml.slice(lt + 1, j).trim();
        i = j + 1;
        if (!inner) continue;

        if (inner.startsWith("/")) {
            const closeName = inner.slice(1).trim().split(/\s+/)[0] ?? "";
            if (!closeName) continue;
            yield {
                kind: "close",
                name: closeName,
                lowerName: closeName.toLowerCase(),
                attrs: {},
                start: lt,
                end: j + 1,
            };
            continue;
        }

        const isSelfClosing = inner.endsWith("/");
        const body = isSelfClosing ? inner.slice(0, -1).trim() : inner;
        const spaceIdx = body.search(/\s/);
        const name = spaceIdx >= 0 ? body.slice(0, spaceIdx) : body;
        const attrSource = spaceIdx >= 0 ? body.slice(spaceIdx + 1) : "";
        if (!name) continue;

        yield {
            kind: isSelfClosing ? "self" : "open",
            name,
            lowerName: name.toLowerCase(),
            attrs: attrSource ? parseXmlAttributes(attrSource) : {},
            start: lt,
            end: j + 1,
        };
    }
}

export function detectXmlDjFormat(xml: string): XmlDjFormat {
    const sample = xml.slice(0, 4096);
    if (/<DJ_PLAYLISTS\b/i.test(sample)) return "rekordbox_xml";
    if (/<VirtualDJ_Database\b/i.test(sample)) return "virtualdj_database";
    if (/<VirtualFolder\b/i.test(sample)) return "virtualdj_folder";
    if (/<FilterFolder\b/i.test(sample)) return "virtualdj_filter_folder";
    return "unknown";
}

export function decodeRekordboxLocation(rawLocation: string): string {
    if (!rawLocation) return "";
    let cleaned = rawLocation.trim();
    cleaned = cleaned.replace(/^file:\/\/localhost(?=\/)/i, "");
    cleaned = cleaned.replace(/^file:\/\/(?=\/)/i, "");
    if (/^\/[A-Za-z]:\//.test(cleaned)) {
        cleaned = cleaned.slice(1);
    }
    try {
        return decodeURIComponent(cleaned);
    } catch {
        return cleaned.replace(/%([0-9A-Fa-f]{2})/g, (_, hex: string) =>
            String.fromCharCode(Number.parseInt(hex, 16)),
        );
    }
}

/**
 * VirtualDJ stores beat duration in seconds (60 / BPM, typically 0.2..2.0) in `<Scan Bpm>`
 * and sometimes `<Tags Bpm>`, while also using standard BPM values (30..300) in M3U/tags.
 */
export function parseVirtualDjBpm(raw?: string | number | null): number | null {
    if (raw == null) return null;
    const direct = parseBpm(raw);
    if (direct != null) return direct;

    const cleaned =
        typeof raw === "number"
            ? raw
            : Number(
                  String(raw)
                      .replace(/[^0-9.,-]/g, "")
                      .replace(/,/g, "."),
              );
    if (!Number.isFinite(cleaned) || cleaned <= 0) return null;
    if (cleaned >= 0.2 && cleaned <= 2.0) {
        return parseBpm(60 / cleaned);
    }
    return null;
}

export function parseRekordboxXmlText(
    xml: string,
    fileName = "rekordbox.xml",
): ParsedRekordboxXml {
    let productName: string | null = null;
    let productVersion: string | null = null;
    const collectionTracks: ParsedTrackMetadata[] = [];
    const byTrackId = new Map<string, ParsedTrackMetadata>();
    const byNormalizedPath = new Map<string, ParsedTrackMetadata>();
    const byBasename = new Map<string, ParsedTrackMetadata>();
    const byRawLocation = new Map<string, ParsedTrackMetadata>();
    const playlists: ParsedCrate[] = [];

    let inCollection = false;
    let inPlaylists = false;

    interface PlaylistNodeContext {
        type: "folder" | "playlist";
        name: string;
        keyType: "id" | "location";
        isRoot: boolean;
        tracks: ParsedTrackMetadata[];
    }

    const nodeStack: PlaylistNodeContext[] = [];
    const sourceFileName = getBasename(fileName) || "rekordbox.xml";

    const finalizePlaylist = (node: PlaylistNodeContext): void => {
        if (node.type !== "playlist" || node.tracks.length === 0) return;
        const parentPath = nodeStack
            .filter((ancestor) => ancestor.type === "folder" && !ancestor.isRoot && ancestor.name)
            .map((ancestor) => ancestor.name);
        playlists.push({
            name: node.name || "Untitled Playlist",
            parentPath,
            source: "rekordbox_playlist",
            sourceFileName,
            version: productVersion,
            tracks: node.tracks,
        });
    };

    for (const token of scanXmlTags(xml)) {
        if (token.kind === "close") {
            if (token.lowerName === "collection") {
                inCollection = false;
            } else if (token.lowerName === "playlists") {
                while (nodeStack.length > 0) {
                    const popped = nodeStack.pop();
                    if (popped) finalizePlaylist(popped);
                }
                inPlaylists = false;
            } else if (token.lowerName === "node" && inPlaylists) {
                const popped = nodeStack.pop();
                if (popped) finalizePlaylist(popped);
            }
            continue;
        }

        if (token.lowerName === "product") {
            productName = cleanString(token.attrs["name"]) ?? productName;
            productVersion = cleanString(token.attrs["version"]) ?? productVersion;
            continue;
        }

        if (token.lowerName === "collection") {
            if (token.kind === "open") inCollection = true;
            continue;
        }

        if (token.lowerName === "playlists") {
            if (token.kind === "open") inPlaylists = true;
            continue;
        }

        if (inCollection && token.lowerName === "track") {
            const rawLocation = token.attrs["location"] ?? "";
            const decodedPath = rawLocation ? decodeRekordboxLocation(rawLocation) : "";
            const fallback = decodedPath ? extractMetadataFromFilename(decodedPath) : null;
            const rawKey = cleanString(token.attrs["tonality"]);
            const title = cleanString(token.attrs["name"]) ?? fallback?.title ?? "Untitled";
            const artist = cleanString(token.attrs["artist"]) ?? fallback?.artist ?? "Unknown Artist";
            const bpm = parseBpm(token.attrs["averagebpm"]) ?? fallback?.bpm ?? null;
            const camelotKey = normalizeMusicalKeyToCamelot(rawKey) ?? fallback?.camelotKey ?? null;
            const fileExtension =
                extensionFromPath(decodedPath) ??
                extensionFromKind(token.attrs["kind"]) ??
                fallback?.fileExtension ??
                null;

            const track: ParsedTrackMetadata = {
                title,
                artist,
                album: cleanString(token.attrs["album"]),
                genre: cleanString(token.attrs["genre"]),
                bpm,
                musicalKey: rawKey,
                camelotKey,
                year: parseYear(token.attrs["year"]),
                durationSeconds: parseDurationSeconds(token.attrs["totaltime"]),
                label: cleanString(token.attrs["label"]),
                remixer: cleanString(token.attrs["remixer"]),
                comment: cleanString(token.attrs["comments"]),
                grouping: cleanString(token.attrs["grouping"]),
                fileExtension,
                sourcePathHash: decodedPath ? hashSourcePath(decodedPath) : null,
                addedAt: parseIsoOrDate(token.attrs["dateadded"]),
                rawPath: decodedPath || null,
            };

            collectionTracks.push(track);

            const trackId = cleanString(token.attrs["trackid"]);
            if (trackId) byTrackId.set(trackId, track);
            if (rawLocation) byRawLocation.set(rawLocation, track);
            if (decodedPath) {
                const pathKey = normalizePathKey(decodedPath);
                if (pathKey && !byNormalizedPath.has(pathKey)) {
                    byNormalizedPath.set(pathKey, track);
                }
                const baseKey = normalizePathKey(getBasename(decodedPath));
                if (baseKey && !byBasename.has(baseKey)) {
                    byBasename.set(baseKey, track);
                }
            }
            continue;
        }

        if (inPlaylists && token.lowerName === "node") {
            const typeAttr = token.attrs["type"] ?? "0";
            const name = (token.attrs["name"] ?? "").trim();
            const isRoot =
                nodeStack.length === 0 && typeAttr === "0" && name.toUpperCase() === "ROOT";
            const node: PlaylistNodeContext = {
                type: typeAttr === "1" ? "playlist" : "folder",
                name,
                keyType: token.attrs["keytype"] === "1" ? "location" : "id",
                isRoot,
                tracks: [],
            };
            if (token.kind === "open") {
                nodeStack.push(node);
            }
            continue;
        }

        if (inPlaylists && token.lowerName === "track") {
            const current = nodeStack[nodeStack.length - 1];
            if (!current || current.type !== "playlist") continue;
            const key = (token.attrs["key"] ?? "").trim();
            if (!key) continue;

            let matched: ParsedTrackMetadata | undefined;
            if (current.keyType === "location") {
                matched = byRawLocation.get(key);
                if (!matched) {
                    const decoded = decodeRekordboxLocation(key);
                    matched =
                        byNormalizedPath.get(normalizePathKey(decoded)) ??
                        byBasename.get(normalizePathKey(getBasename(decoded)));
                    if (!matched && decoded) {
                        const fallback = extractMetadataFromFilename(decoded);
                        matched = {
                            title: fallback.title,
                            artist: fallback.artist,
                            album: null,
                            genre: null,
                            bpm: fallback.bpm,
                            musicalKey: null,
                            camelotKey: fallback.camelotKey,
                            year: null,
                            durationSeconds: null,
                            label: null,
                            remixer: null,
                            comment: null,
                            grouping: null,
                            fileExtension: fallback.fileExtension,
                            sourcePathHash: hashSourcePath(decoded),
                            addedAt: null,
                            rawPath: decoded,
                        };
                    }
                }
            } else {
                matched = byTrackId.get(key);
            }

            if (matched) {
                current.tracks.push({ ...matched });
            }
        }
    }

    return {
        productName,
        productVersion,
        collectionTracks,
        playlists,
        byTrackId,
        byNormalizedPath,
        byBasename,
    };
}

export function parseVirtualDjDatabaseXmlText(xml: string): ParsedVirtualDjDatabase {
    let version: string | null = null;
    const tracks: ParsedTrackMetadata[] = [];
    const byNormalizedPath = new Map<string, ParsedTrackMetadata>();
    const byBasename = new Map<string, ParsedTrackMetadata>();

    interface PendingSong {
        filePath: string;
        tags: Record<string, string>;
        infos: Record<string, string>;
        scan: Record<string, string>;
        commentText: string | null;
    }

    let currentSong: PendingSong | null = null;
    let commentContentStart: number | null = null;

    const finalizeSong = (song: PendingSong): void => {
        const rawPath = song.filePath.trim();
        const isDirectoryPath = /[\\/]$/.test(rawPath);
        const tagTitle = cleanString(song.tags["title"]);
        const tagAuthor = cleanString(song.tags["author"]) ?? cleanString(song.tags["artist"]);
        if (isDirectoryPath && !tagTitle) return;

        const isVirtualUri = /^[a-z]+:\/\//i.test(rawPath);
        const fallback = rawPath && !isVirtualUri ? extractMetadataFromFilename(rawPath) : null;
        const title = tagTitle ?? fallback?.title ?? "";
        if (!title) return;

        const artist = tagAuthor ?? fallback?.artist ?? "Unknown Artist";
        const rawKey = cleanString(song.tags["key"]) ?? cleanString(song.scan["key"]);
        const bpm =
            parseVirtualDjBpm(song.tags["bpm"]) ??
            parseVirtualDjBpm(song.scan["bpm"]) ??
            fallback?.bpm ??
            null;
        const camelotKey = normalizeMusicalKeyToCamelot(rawKey) ?? fallback?.camelotKey ?? null;
        const durationSeconds = parseDurationSeconds(song.infos["songlength"]);
        const year = parseYear(song.tags["year"]);
        const comment = cleanString(song.tags["comment"]) ?? cleanString(song.commentText ?? undefined);

        const track: ParsedTrackMetadata = {
            title,
            artist,
            album: cleanString(song.tags["album"]),
            genre: cleanString(song.tags["genre"]),
            bpm,
            musicalKey: rawKey,
            camelotKey,
            year,
            durationSeconds,
            label: cleanString(song.tags["label"]),
            remixer: cleanString(song.tags["remix"]) ?? cleanString(song.tags["remixer"]),
            comment,
            grouping: cleanString(song.tags["grouping"]),
            fileExtension: extensionFromPath(rawPath) ?? fallback?.fileExtension ?? null,
            sourcePathHash: rawPath ? hashSourcePath(rawPath) : null,
            addedAt: toDateFromUnixSeconds(song.infos["firstseen"]),
            rawPath: rawPath || null,
        };

        tracks.push(track);

        if (rawPath) {
            const pathKey = normalizePathKey(rawPath);
            if (pathKey && !byNormalizedPath.has(pathKey)) {
                byNormalizedPath.set(pathKey, track);
            }
            const baseKey = normalizePathKey(getBasename(rawPath));
            if (baseKey && !byBasename.has(baseKey)) {
                byBasename.set(baseKey, track);
            }
        }
    };

    for (const token of scanXmlTags(xml)) {
        if (token.kind === "close") {
            if (token.lowerName === "comment" && currentSong && commentContentStart != null) {
                const rawComment = xml.slice(commentContentStart, token.start).trim();
                if (rawComment) {
                    currentSong.commentText = decodeXmlEntities(rawComment);
                }
                commentContentStart = null;
            } else if (token.lowerName === "song" && currentSong) {
                finalizeSong(currentSong);
                currentSong = null;
                commentContentStart = null;
            }
            continue;
        }

        if (token.lowerName === "virtualdj_database") {
            version = cleanString(token.attrs["version"]) ?? version;
            continue;
        }

        if (token.lowerName === "song") {
            if (currentSong) finalizeSong(currentSong);
            const pending: PendingSong = {
                filePath: token.attrs["filepath"] ?? token.attrs["path"] ?? "",
                tags: {},
                infos: {},
                scan: {},
                commentText: null,
            };
            if (token.kind === "self") {
                finalizeSong(pending);
                currentSong = null;
            } else {
                currentSong = pending;
            }
            continue;
        }

        if (!currentSong) continue;

        if (token.lowerName === "tags") {
            Object.assign(currentSong.tags, token.attrs);
        } else if (token.lowerName === "infos") {
            Object.assign(currentSong.infos, token.attrs);
        } else if (token.lowerName === "scan") {
            Object.assign(currentSong.scan, token.attrs);
        } else if (token.lowerName === "comment" && token.kind === "open") {
            commentContentStart = token.end;
        }
    }

    if (currentSong) {
        finalizeSong(currentSong);
    }

    return { version, tracks, byNormalizedPath, byBasename };
}

export function extractVirtualDjParentPath(fileName: string, relativePath?: string): {
    name: string;
    parentPath: string[];
} {
    const candidate = (relativePath || fileName).replace(/\\/g, "/").replace(/^\/+/, "");
    const segments = candidate.split("/").filter((seg) => seg.length > 0);
    const rawFile = segments[segments.length - 1] ?? getBasename(fileName);
    const name = rawFile.replace(/\.(vdjfolder|m3u8|m3u|xml)$/i, "").trim() || "Untitled";

    let dirSegments = segments.slice(0, -1);
    const anchorIndex = dirSegments.findIndex((seg) => {
        const lower = seg.toLowerCase();
        return lower === "folders" || lower === "playlists" || lower === "my lists";
    });
    if (anchorIndex >= 0) {
        dirSegments = dirSegments.slice(anchorIndex + 1);
    } else if (dirSegments.length > 0 && dirSegments[0]?.toLowerCase() === "virtualdj") {
        dirSegments = dirSegments.slice(1);
    }

    return {
        name,
        parentPath: dirSegments.map((seg) => seg.trim()).filter((seg) => seg.length > 0),
    };
}

export function parseVirtualDjFolderXmlText(
    xml: string,
    fileName: string,
    relativePath?: string,
): ParsedVirtualDjFolder {
    const { name, parentPath } = extractVirtualDjParentPath(fileName, relativePath);
    const tracks: ParsedTrackMetadata[] = [];
    let isFilterFolder = false;

    for (const token of scanXmlTags(xml)) {
        if (token.kind === "close") continue;
        if (token.lowerName === "filterfolder") {
            isFilterFolder = true;
            continue;
        }
        if (token.lowerName !== "song") continue;
        const rawPath = (token.attrs["path"] ?? token.attrs["filepath"] ?? "").trim();
        if (!rawPath) continue;
        const fallback = extractMetadataFromFilename(rawPath);
        tracks.push({
            title: fallback.title,
            artist: fallback.artist,
            album: null,
            genre: null,
            bpm: fallback.bpm,
            musicalKey: null,
            camelotKey: fallback.camelotKey,
            year: null,
            durationSeconds: null,
            label: null,
            remixer: null,
            comment: null,
            grouping: null,
            fileExtension: fallback.fileExtension,
            sourcePathHash: hashSourcePath(rawPath),
            addedAt: null,
            rawPath,
        });
    }

    return {
        name,
        parentPath,
        source: "virtualdj_crate",
        sourceFileName: getBasename(fileName),
        version: null,
        tracks,
        isFilterFolder: isFilterFolder && tracks.length === 0,
    };
}

function parseExtVdjLine(line: string): Record<string, string> {
    const payload = line.slice("#EXTVDJ:".length);
    const fields: Record<string, string> = {};
    const regex = /<([a-z0-9_]+)>([\s\S]*?)<\/\1>/gi;
    let match: RegExpExecArray | null;
    while ((match = regex.exec(payload)) !== null) {
        const key = (match[1] ?? "").toLowerCase();
        const value = decodeXmlEntities((match[2] ?? "").trim());
        if (key && value) fields[key] = value;
    }
    return fields;
}

export function parseVirtualDjM3uText(
    text: string,
    fileName: string,
    relativePath?: string,
): ParsedCrate & { hasExtVdj: boolean } {
    const hasExtVdj = /^#EXTVDJ:/im.test(text);
    if (!hasExtVdj) {
        return { ...parseM3uCrateText(text, fileName), hasExtVdj: false };
    }

    const { name, parentPath } = extractVirtualDjParentPath(fileName, relativePath);
    const tracks: ParsedTrackMetadata[] = [];
    let pendingVdj: Record<string, string> | null = null;
    let pendingDuration: number | null = null;
    let pendingTitle = "";
    let pendingArtist = "";

    for (const rawLine of text.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line) continue;

        if (line.toUpperCase().startsWith("#EXTVDJ:")) {
            pendingVdj = parseExtVdjLine(line);
            continue;
        }

        if (line.toUpperCase().startsWith("#EXTINF:")) {
            const info = line.slice("#EXTINF:".length);
            const commaIndex = info.indexOf(",");
            const durationPart = commaIndex >= 0 ? info.slice(0, commaIndex) : info;
            const labelPart = commaIndex >= 0 ? info.slice(commaIndex + 1).trim() : "";
            pendingDuration = parseDurationSeconds(durationPart);
            const dashParts = labelPart.split(/\s+-\s+/);
            if (dashParts.length >= 2) {
                pendingArtist = (dashParts[0] ?? "").trim();
                pendingTitle = dashParts.slice(1).join(" - ").trim();
            } else {
                pendingArtist = "";
                pendingTitle = labelPart;
            }
            continue;
        }

        if (line.startsWith("#")) continue;

        const fallback = extractMetadataFromFilename(line);
        const vdj = pendingVdj ?? {};
        const rawKey = cleanString(vdj["key"]);
        const title =
            cleanString(vdj["title"]) ?? (pendingTitle || fallback.title || "Untitled");
        const artist =
            cleanString(vdj["artist"]) ??
            cleanString(vdj["author"]) ??
            (pendingArtist || fallback.artist || "Unknown Artist");
        const bpm = parseVirtualDjBpm(vdj["bpm"]) ?? fallback.bpm ?? null;
        const camelotKey = normalizeMusicalKeyToCamelot(rawKey) ?? fallback.camelotKey ?? null;
        const durationSeconds =
            parseDurationSeconds(vdj["time"] ?? vdj["songlength"]) ?? pendingDuration ?? null;

        tracks.push({
            title,
            artist,
            album: cleanString(vdj["album"]),
            genre: cleanString(vdj["genre"]),
            bpm,
            musicalKey: rawKey,
            camelotKey,
            year: parseYear(vdj["year"]),
            durationSeconds,
            label: cleanString(vdj["label"]),
            remixer: cleanString(vdj["remix"]) ?? cleanString(vdj["remixer"]),
            comment: cleanString(vdj["comment"]),
            grouping: cleanString(vdj["grouping"]),
            fileExtension: extensionFromPath(line) ?? fallback.fileExtension ?? null,
            sourcePathHash: hashSourcePath(line),
            addedAt: null,
            rawPath: line,
        });

        pendingVdj = null;
        pendingDuration = null;
        pendingTitle = "";
        pendingArtist = "";
    }

    return {
        name,
        parentPath,
        source: "virtualdj_crate",
        sourceFileName: getBasename(fileName),
        version: null,
        tracks,
        hasExtVdj: true,
    };
}

export function isRekordboxTextPlaylist(text: string): boolean {
    const firstLine = text.split(/\r?\n/).find((line) => line.trim().length > 0) ?? "";
    if (!firstLine.includes("\t")) return false;
    const headers = firstLine
        .replace(/^\uFEFF/u, "")
        .split("\t")
        .map((h) => h.trim().toLowerCase());
    const hasTrackTitle = headers.includes("track title") || headers.includes("title");
    const hasArtist = headers.includes("artist");
    const hasRekordboxSignature =
        headers.includes("artwork") ||
        headers.includes("my tag") ||
        headers.includes("track title") ||
        (headers.includes("#") && headers.includes("bpm") && headers.includes("key"));
    return hasTrackTitle && hasArtist && hasRekordboxSignature;
}

export function parseRekordboxTextPlaylist(text: string, fileName: string): ParsedCrate {
    const parsed = parseCsvCrateText(text, fileName);
    return {
        ...parsed,
        source: isRekordboxTextPlaylist(text) ? "rekordbox_playlist" : "tracklist",
    };
}

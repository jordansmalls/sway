import { describe, expect, it } from "vitest";
import {
    buildTrackFingerprint,
    extractMetadataFromFilename,
    hashSourcePath,
    mergeCratesWithDatabase,
    normalizeMusicalKeyToCamelot,
    normalizePathKey,
    normalizeTrackText,
    parseBpm,
    parseCrateHierarchy,
    parseCsvCrateText,
    parseDurationSeconds,
    parseM3uCrateText,
    parseSeratoCrateBuffer,
    parseSeratoDatabaseBuffer,
    parseYear,
} from "../src/utils/serato-parser";

function utf16be(value: string): Uint8Array {
    const out = new Uint8Array(value.length * 2);
    for (let index = 0; index < value.length; index++) {
        const code = value.charCodeAt(index);
        out[index * 2] = (code >> 8) & 0xff;
        out[index * 2 + 1] = code & 0xff;
    }
    return out;
}

function uint32(value: number): Uint8Array {
    const out = new Uint8Array(4);
    out[0] = (value >>> 24) & 0xff;
    out[1] = (value >>> 16) & 0xff;
    out[2] = (value >>> 8) & 0xff;
    out[3] = value & 0xff;
    return out;
}

function concat(...parts: Uint8Array[]): Uint8Array {
    const total = parts.reduce((sum, part) => sum + part.length, 0);
    const out = new Uint8Array(total);
    let offset = 0;
    for (const part of parts) {
        out.set(part, offset);
        offset += part.length;
    }
    return out;
}

function tlv(tag: string, payload: Uint8Array): Uint8Array {
    const out = new Uint8Array(8 + payload.length);
    for (let index = 0; index < 4; index++) out[index] = tag.charCodeAt(index);
    out.set(uint32(payload.length), 4);
    out.set(payload, 8);
    return out;
}

function textTag(tag: string, value: string): Uint8Array {
    return tlv(tag, utf16be(value));
}

function dbTrack(fields: Array<[string, string]>, added?: number): Uint8Array {
    const parts = fields.map(([tag, value]) => textTag(tag, value));
    if (added !== undefined) parts.push(tlv("uadd", uint32(added)));
    return tlv("otrk", concat(...parts));
}

const pathOne = "C:\\Users\\dj\\Music\\Artist One - First Song.mp3";
const pathTwo = "/Users/dj/Music/Ünicode Ärtist - Tïtle.flac";

function buildCrateBuffer(): Uint8Array {
    return concat(
        textTag("vrsn", "1.0/Serato Scratch LIVE Crate"),
        tlv("otrk", textTag("ptrk", pathOne)),
        tlv("otrk", textTag("ptrk", pathTwo)),
    );
}

function buildDatabaseBuffer(): Uint8Array {
    return concat(
        textTag("vrsn", "2.0/Serato Scratch LIVE Database"),
        dbTrack(
            [
                ["pfil", pathOne],
                ["tsng", "First Song"],
                ["tart", "Artist One"],
                ["talb", "Album A"],
                ["tgen", "House"],
                ["tbpm", "128.5"],
                ["tkey", "8A"],
                ["tlen", "3:45"],
                ["tyr ", "2021"],
                ["tlbl", "Label X"],
                ["trmx", "Remixer Y"],
                ["tcom", "Some comment"],
                ["tgrp", "Group Z"],
                ["ttyp", "mp3"],
            ],
            1_700_000_000,
        ),
        dbTrack([
            ["pfil", pathTwo],
            ["tsng", "Tïtle"],
            ["tart", "Artist Two"],
            ["tbpm", "124"],
            ["tkey", "Am"],
            ["tlen", "245"],
        ]),
        dbTrack([
            ["pfil", "/Users/dj/Music/Deep/House/Track Three.mp3"],
            ["tsng", "Track Three"],
            ["tart", "Artist Three"],
            ["talb", "Album C"],
        ]),
    );
}

describe("text normalization", () => {
    it("lowercases, strips diacritics and collapses whitespace", () => {
        expect(normalizeTrackText("  Beyoncé   KNOWLES  ")).toBe("beyonce knowles");
        expect(normalizeTrackText("Café\tDéjà")).toBe("cafe deja");
    });

    it("builds a stable fingerprint with fallbacks and punctuation stripping", () => {
        expect(buildTrackFingerprint("The Artist", "Song!")).toBe("the artist::song");
        expect(buildTrackFingerprint("!!! Artist ???", "... Title ...")).toBe("artist::title");
        expect(buildTrackFingerprint("", "")).toBe("unknown artist::untitled");
        expect(buildTrackFingerprint("Beyoncé", "Déjà Vu")).toBe("beyonce::deja vu");
    });

    it("normalizes path keys and hashes them", () => {
        expect(normalizePathKey("C:\\Music\\Song.MP3")).toBe("music/song.mp3");
        expect(normalizePathKey("/Users/DJ/Song.mp3")).toBe("users/dj/song.mp3");
        expect(normalizePathKey("\\\\server\\share\\x")).toBe("server/share/x");
        const hash = hashSourcePath("C:\\Music\\Song.MP3");
        expect(hash).toHaveLength(24);
        expect(hash).toMatch(/^[0-9a-f]{24}$/);
        expect(hashSourcePath("c:/music/song.mp3")).toBe(hash);
    });
});

describe("normalizeMusicalKeyToCamelot", () => {
    it("converts standard major/minor notation", () => {
        expect(normalizeMusicalKeyToCamelot("Am")).toBe("8A");
        expect(normalizeMusicalKeyToCamelot("A minor")).toBe("8A");
        expect(normalizeMusicalKeyToCamelot("A min")).toBe("8A");
        expect(normalizeMusicalKeyToCamelot("C")).toBe("8B");
        expect(normalizeMusicalKeyToCamelot("C major")).toBe("8B");
        expect(normalizeMusicalKeyToCamelot("C maj")).toBe("8B");
        expect(normalizeMusicalKeyToCamelot("F#m")).toBe("11A");
        expect(normalizeMusicalKeyToCamelot("Gb minor")).toBe("11A");
        expect(normalizeMusicalKeyToCamelot("Bbm")).toBe("3A");
        expect(normalizeMusicalKeyToCamelot("A#m")).toBe("3A");
        expect(normalizeMusicalKeyToCamelot("Db")).toBe("3B");
        expect(normalizeMusicalKeyToCamelot("C#")).toBe("3B");
        expect(normalizeMusicalKeyToCamelot("Abm")).toBe("1A");
        expect(normalizeMusicalKeyToCamelot("B")).toBe("1B");
    });

    it("converts Camelot and OpenKey notation", () => {
        expect(normalizeMusicalKeyToCamelot("8A")).toBe("8A");
        expect(normalizeMusicalKeyToCamelot("08A")).toBe("8A");
        expect(normalizeMusicalKeyToCamelot("8a")).toBe("8A");
        expect(normalizeMusicalKeyToCamelot("12B")).toBe("12B");
        expect(normalizeMusicalKeyToCamelot("8m")).toBe("8A");
        expect(normalizeMusicalKeyToCamelot("8d")).toBe("8B");
        expect(normalizeMusicalKeyToCamelot("1m")).toBe("1A");
        expect(normalizeMusicalKeyToCamelot("1d")).toBe("1B");
    });

    it("returns null for unrecognized keys", () => {
        expect(normalizeMusicalKeyToCamelot("")).toBeNull();
        expect(normalizeMusicalKeyToCamelot(null)).toBeNull();
        expect(normalizeMusicalKeyToCamelot(undefined)).toBeNull();
        expect(normalizeMusicalKeyToCamelot("H")).toBeNull();
        expect(normalizeMusicalKeyToCamelot("foo")).toBeNull();
        expect(normalizeMusicalKeyToCamelot("13A")).toBeNull();
        expect(normalizeMusicalKeyToCamelot("0A")).toBeNull();
    });
});

describe("numeric parsing", () => {
    it("parses BPM within range", () => {
        expect(parseBpm("128")).toBe(128);
        expect(parseBpm("128.5")).toBe(128.5);
        expect(parseBpm("128,55")).toBe(128.55);
        expect(parseBpm(128.567)).toBe(128.57);
        expect(parseBpm("128 BPM")).toBe(128);
        expect(parseBpm("29")).toBeNull();
        expect(parseBpm("301")).toBeNull();
        expect(parseBpm("abc")).toBeNull();
        expect(parseBpm(null)).toBeNull();
        expect(parseBpm(Number.NaN)).toBeNull();
    });

    it("parses durations in seconds and clock formats", () => {
        expect(parseDurationSeconds(225)).toBe(225);
        expect(parseDurationSeconds("225")).toBe(225);
        expect(parseDurationSeconds("3:45")).toBe(225);
        expect(parseDurationSeconds("03:45.5")).toBe(226);
        expect(parseDurationSeconds("1:02:03")).toBe(3723);
        expect(parseDurationSeconds("0:00")).toBeNull();
        expect(parseDurationSeconds("3:")).toBeNull();
        expect(parseDurationSeconds("-5")).toBeNull();
        expect(parseDurationSeconds("abc")).toBeNull();
        expect(parseDurationSeconds(null)).toBeNull();
    });

    it("parses years within range", () => {
        expect(parseYear("2021")).toBe(2021);
        expect(parseYear(1999)).toBe(1999);
        expect(parseYear("Released 2010-05-01")).toBe(2010);
        expect(parseYear("1800")).toBeNull();
        expect(parseYear("20200")).toBeNull();
        expect(parseYear("abc")).toBeNull();
        expect(parseYear(null)).toBeNull();
    });
});

describe("filename metadata", () => {
    it("parses artist/title and extension", () => {
        const extended = extractMetadataFromFilename("Artist - Title (Extended Mix).mp3");
        expect(extended).toEqual({
            title: "Title (Extended Mix)",
            artist: "Artist",
            bpm: null,
            camelotKey: null,
            fileExtension: "mp3",
        });

        const numbered = extractMetadataFromFilename("01. Artist - Title.wav");
        expect(numbered.artist).toBe("Artist");
        expect(numbered.title).toBe("Title");
        expect(numbered.fileExtension).toBe("wav");

        const bpmKey = extractMetadataFromFilename("124 - 8A - Artist - Title.mp3");
        expect(bpmKey.artist).toBe("Artist");
        expect(bpmKey.title).toBe("Title");
        expect(bpmKey.bpm).toBe(124);
        expect(bpmKey.camelotKey).toBe("8A");

        const bare = extractMetadataFromFilename("Just A Song.flac");
        expect(bare).toEqual({
            title: "Just A Song",
            artist: "Unknown Artist",
            bpm: null,
            camelotKey: null,
            fileExtension: "flac",
        });

        const windows = extractMetadataFromFilename("C:\\Music\\Dir\\Artist - Title.mp3");
        expect(windows.artist).toBe("Artist");
        expect(windows.title).toBe("Title");
    });

    it("parses crate hierarchy", () => {
        expect(parseCrateHierarchy("House%%Deep%%Late Night.crate")).toEqual({
            name: "Late Night",
            parentPath: ["House", "Deep"],
        });
        expect(parseCrateHierarchy("Simple.scrate")).toEqual({ name: "Simple", parentPath: [] });
        expect(parseCrateHierarchy("Folder%%Tracklist.txt")).toEqual({
            name: "Tracklist",
            parentPath: ["Folder"],
        });
        expect(parseCrateHierarchy("Radio.m3u8")).toEqual({ name: "Radio", parentPath: [] });
    });
});

describe("Serato binary parsing", () => {
    it("parses crate TLV with version, multiple tracks and unicode", () => {
        const crate = parseSeratoCrateBuffer(buildCrateBuffer(), "House%%Deep%%Late Night.crate");
        expect(crate.name).toBe("Late Night");
        expect(crate.parentPath).toEqual(["House", "Deep"]);
        expect(crate.source).toBe("serato_crate");
        expect(crate.sourceFileName).toBe("House%%Deep%%Late Night.crate");
        expect(crate.version).toBe("1.0/Serato Scratch LIVE Crate");
        expect(crate.tracks).toHaveLength(2);
        expect(crate.tracks[0]?.rawPath).toBe(pathOne);
        expect(crate.tracks[0]?.artist).toBe("Artist One");
        expect(crate.tracks[0]?.title).toBe("First Song");
        expect(crate.tracks[0]?.fileExtension).toBe("mp3");
        expect(crate.tracks[0]?.sourcePathHash).toBe(hashSourcePath(pathOne));
        expect(crate.tracks[1]?.rawPath).toBe(pathTwo);
        expect(crate.tracks[1]?.artist).toBe("Ünicode Ärtist");
        expect(crate.tracks[1]?.title).toBe("Tïtle");
        expect(crate.tracks[1]?.fileExtension).toBe("flac");
    });

    it("parses database V2 with every supported tag and indexes paths", () => {
        const database = parseSeratoDatabaseBuffer(buildDatabaseBuffer());
        expect(database.version).toBe("2.0/Serato Scratch LIVE Database");
        expect(database.tracks).toHaveLength(3);

        const first = database.tracks[0];
        expect(first?.title).toBe("First Song");
        expect(first?.artist).toBe("Artist One");
        expect(first?.album).toBe("Album A");
        expect(first?.genre).toBe("House");
        expect(first?.bpm).toBe(128.5);
        expect(first?.musicalKey).toBe("8A");
        expect(first?.camelotKey).toBe("8A");
        expect(first?.durationSeconds).toBe(225);
        expect(first?.year).toBe(2021);
        expect(first?.label).toBe("Label X");
        expect(first?.remixer).toBe("Remixer Y");
        expect(first?.comment).toBe("Some comment");
        expect(first?.grouping).toBe("Group Z");
        expect(first?.fileExtension).toBe("mp3");
        expect(first?.addedAt?.getTime()).toBe(1_700_000_000_000);
        expect(first?.sourcePathHash).toBe(hashSourcePath(pathOne));

        const second = database.tracks[1];
        expect(second?.title).toBe("Tïtle");
        expect(second?.artist).toBe("Artist Two");
        expect(second?.bpm).toBe(124);
        expect(second?.musicalKey).toBe("Am");
        expect(second?.camelotKey).toBe("8A");
        expect(second?.durationSeconds).toBe(245);
        expect(second?.addedAt).toBeNull();

        expect(database.byNormalizedPath.get(normalizePathKey(pathOne))).toBe(first);
        expect(database.byNormalizedPath.get(normalizePathKey(pathTwo))).toBe(second);
        expect(database.byBasename.get(normalizePathKey("Artist One - First Song.mp3"))).toBe(first);
    });

    it("handles empty, truncated and malformed buffers without throwing", () => {
        expect(parseSeratoCrateBuffer(new Uint8Array(), "Empty.crate").tracks).toEqual([]);
        expect(parseSeratoDatabaseBuffer(new Uint8Array()).tracks).toEqual([]);

        const truncatedCrate = buildCrateBuffer().slice(0, 6);
        expect(() => parseSeratoCrateBuffer(truncatedCrate, "Truncated.crate")).not.toThrow();
        expect(parseSeratoCrateBuffer(truncatedCrate, "Truncated.crate").version).toBeNull();

        const huge = new Uint8Array(12);
        huge.set([0x6f, 0x74, 0x72, 0x6b], 0);
        huge.set([0xff, 0xff, 0xff, 0xff], 4);
        expect(() => parseSeratoCrateBuffer(huge, "Huge.crate")).not.toThrow();
        expect(parseSeratoCrateBuffer(huge, "Huge.crate").tracks).toEqual([]);
        expect(() => parseSeratoDatabaseBuffer(huge)).not.toThrow();
        expect(parseSeratoDatabaseBuffer(huge).tracks).toEqual([]);

        const truncatedDatabase = buildDatabaseBuffer().slice(0, 20);
        expect(() => parseSeratoDatabaseBuffer(truncatedDatabase)).not.toThrow();
    });
});

describe("mergeCratesWithDatabase", () => {
    it("matches by exact path, then basename and suffix, preserving order", () => {
        const database = parseSeratoDatabaseBuffer(buildDatabaseBuffer());
        const crate = parseSeratoCrateBuffer(
            concat(
                textTag("vrsn", "1.0/Serato Scratch LIVE Crate"),
                tlv("otrk", textTag("ptrk", pathOne)),
                tlv("otrk", textTag("ptrk", "/Volumes/DJ/Ünicode Ärtist - Tïtle.flac")),
                tlv("otrk", textTag("ptrk", "House/Track Three.mp3")),
                tlv("otrk", textTag("ptrk", "/music/Unmatched - Song.mp3")),
            ),
            "Merged.crate",
        );

        const merged = mergeCratesWithDatabase([crate], database);
        expect(merged).toHaveLength(1);
        const tracks = merged[0]?.tracks ?? [];
        expect(tracks).toHaveLength(4);

        expect(tracks[0]?.album).toBe("Album A");
        expect(tracks[0]?.genre).toBe("House");
        expect(tracks[0]?.addedAt?.getTime()).toBe(1_700_000_000_000);

        expect(tracks[1]?.artist).toBe("Artist Two");
        expect(tracks[1]?.bpm).toBe(124);

        expect(tracks[2]?.title).toBe("Track Three");
        expect(tracks[2]?.album).toBe("Album C");

        expect(tracks[3]?.title).toBe("Song");
        expect(tracks[3]?.artist).toBe("Unmatched");
        expect(tracks[3]?.album).toBeNull();
        expect(tracks[3]?.rawPath).toBe("/music/Unmatched - Song.mp3");
    });
});

describe("CSV and TSV parsing", () => {
    it("parses quoted CSV fields and Serato-style headers", () => {
        const csv = [
            "Track,Artist,Album,Genre,BPM,Key,Time,Year,Label,Remixer,Comment,Grouping,File Name",
            '"Song, One","Artist ""A""",Album,House,128,8A,3:45,2021,Label,Remix,Comment,Group,/music/a.mp3',
        ].join("\n");

        const crate = parseCsvCrateText(csv, "House%%CSV Crate.csv");
        expect(crate.name).toBe("CSV Crate");
        expect(crate.parentPath).toEqual(["House"]);
        expect(crate.source).toBe("csv");
        expect(crate.tracks).toHaveLength(1);

        const track = crate.tracks[0];
        expect(track?.title).toBe("Song, One");
        expect(track?.artist).toBe('Artist "A"');
        expect(track?.album).toBe("Album");
        expect(track?.genre).toBe("House");
        expect(track?.bpm).toBe(128);
        expect(track?.musicalKey).toBe("8A");
        expect(track?.camelotKey).toBe("8A");
        expect(track?.durationSeconds).toBe(225);
        expect(track?.year).toBe(2021);
        expect(track?.label).toBe("Label");
        expect(track?.remixer).toBe("Remix");
        expect(track?.comment).toBe("Comment");
        expect(track?.grouping).toBe("Group");
        expect(track?.rawPath).toBe("/music/a.mp3");
        expect(track?.fileExtension).toBe("mp3");
    });

    it("auto-detects tab-separated files and header aliases", () => {
        const tsv = [
            "Name\tArtists\tTempo\tMusical Key\tLength\tLocation",
            "Song Two\tArtist B\t124\tAm\t4:05\tC:\\Music\\b.wav",
        ].join("\n");

        const crate = parseCsvCrateText(tsv, "Late Night.csv");
        expect(crate.name).toBe("Late Night");
        expect(crate.tracks).toHaveLength(1);

        const track = crate.tracks[0];
        expect(track?.title).toBe("Song Two");
        expect(track?.artist).toBe("Artist B");
        expect(track?.bpm).toBe(124);
        expect(track?.camelotKey).toBe("8A");
        expect(track?.durationSeconds).toBe(245);
        expect(track?.rawPath).toBe("C:\\Music\\b.wav");
        expect(track?.fileExtension).toBe("wav");
    });
});

describe("M3U parsing", () => {
    it("parses EXTINF metadata and path fallback", () => {
        const m3u = [
            "#EXTM3U",
            "#EXTINF:225,Artist One - Song One",
            "/music/song1.mp3",
            "#EXTINF:-1,Artist Two - Song Two",
            "/music/song2.flac",
            "# a comment",
            "/music/song3.mp3",
        ].join("\n");

        const crate = parseM3uCrateText(m3u, "Folder%%Late Night.m3u8");
        expect(crate.name).toBe("Late Night");
        expect(crate.parentPath).toEqual(["Folder"]);
        expect(crate.source).toBe("m3u");
        expect(crate.tracks).toHaveLength(3);

        expect(crate.tracks[0]?.title).toBe("Song One");
        expect(crate.tracks[0]?.artist).toBe("Artist One");
        expect(crate.tracks[0]?.durationSeconds).toBe(225);
        expect(crate.tracks[0]?.rawPath).toBe("/music/song1.mp3");
        expect(crate.tracks[0]?.fileExtension).toBe("mp3");

        expect(crate.tracks[1]?.title).toBe("Song Two");
        expect(crate.tracks[1]?.artist).toBe("Artist Two");
        expect(crate.tracks[1]?.durationSeconds).toBeNull();

        expect(crate.tracks[2]?.title).toBe("song3");
        expect(crate.tracks[2]?.artist).toBe("Unknown Artist");
        expect(crate.tracks[2]?.fileExtension).toBe("mp3");
    });
});

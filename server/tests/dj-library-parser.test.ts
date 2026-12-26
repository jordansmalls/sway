import { describe, expect, it } from "vitest";
import {
    decodeRekordboxLocation,
    decodeTextBytes,
    detectXmlDjFormat,
    isRekordboxTextPlaylist,
    parseRekordboxTextPlaylist,
    parseRekordboxXmlText,
    parseVirtualDjBpm,
    parseVirtualDjDatabaseXmlText,
    parseVirtualDjFolderXmlText,
    parseVirtualDjM3uText,
} from "../src/utils/dj-library-parser";

function encodeUtf16LeWithBom(text: string): Uint8Array {
    const out = new Uint8Array(2 + text.length * 2);
    out[0] = 0xff;
    out[1] = 0xfe;
    for (let i = 0; i < text.length; i++) {
        const code = text.charCodeAt(i);
        out[2 + i * 2] = code & 0xff;
        out[2 + i * 2 + 1] = code >> 8;
    }
    return out;
}

const REKORDBOX_XML = `<?xml version="1.0" encoding="UTF-8"?>
<DJ_PLAYLISTS Version="1.0.0">
  <PRODUCT Name="rekordbox" Version="7.0.2" Company="AlphaTheta"/>
  <COLLECTION Entries="2">
    <TRACK TrackID="10" Name="One More Time" Artist="Daft Punk" Album="Discovery" Genre="French House" Kind="MP3 File" TotalTime="320" Year="2001" AverageBpm="123.00" DateAdded="2021-05-09" Comments="Classic &amp; timeless" Location="file://localhost/Users/dj/Music/Daft%20Punk%20-%20One%20More%20Time.mp3" Remixer="Daft Punk" Tonality="D" Label="Virgin" Grouping="Anthems"/>
    <TRACK TrackID="11" Name="Latch" Artist="Disclosure" Genre="UK Garage" Kind="FLAC File" TotalTime="256" Year="2012" AverageBpm="122.00" Location="file://localhost/C:/Music/Disclosure%20-%20Latch.flac" Tonality="Fm"/>
  </COLLECTION>
  <PLAYLISTS>
    <NODE Type="0" Name="ROOT" Count="1">
      <NODE Name="Weekend" Type="0" Count="1">
        <NODE Name="Main Room" Type="1" KeyType="0" Entries="2">
          <TRACK Key="10"/>
          <TRACK Key="11"/>
        </NODE>
      </NODE>
    </NODE>
  </PLAYLISTS>
</DJ_PLAYLISTS>`;

const VDJ_DATABASE_XML = `<?xml version="1.0" encoding="UTF-8"?>
<VirtualDJ_Database Version="2024">
  <Song FilePath="/Users/dj/Music/Daft Punk - One More Time.mp3">
    <Tags Author="Daft Punk" Title="One More Time" Genre="French House" Album="Discovery" Year="2001" Label="Virgin" Remix="Club Mix"/>
    <Infos SongLength="320.4" FirstSeen="1700000000"/>
    <Comment>Peak hour</Comment>
    <Scan Version="801" Bpm="0.487805" Key="D"/>
  </Song>
</VirtualDJ_Database>`;

describe("server dj-library-parser (Rekordbox & VirtualDJ)", () => {
    it("detects XML DJ formats accurately", () => {
        expect(detectXmlDjFormat(REKORDBOX_XML)).toBe("rekordbox_xml");
        expect(detectXmlDjFormat(VDJ_DATABASE_XML)).toBe("virtualdj_database");
        expect(detectXmlDjFormat(`<VirtualFolder><song path="/a.mp3"/></VirtualFolder>`)).toBe(
            "virtualdj_folder",
        );
        expect(detectXmlDjFormat(`<FilterFolder filter="bpm>=120"/>`)).toBe(
            "virtualdj_filter_folder",
        );
        expect(detectXmlDjFormat("<Other/>")).toBe("unknown");
    });

    it("decodes Rekordbox file://localhost URLs and UTF-16LE BOM exports", () => {
        expect(
            decodeRekordboxLocation("file://localhost/Users/dj/Music/One%20More%20Time.mp3"),
        ).toBe("/Users/dj/Music/One More Time.mp3");
        expect(decodeRekordboxLocation("file://localhost/C:/Music/Track%201.wav")).toBe(
            "C:/Music/Track 1.wav",
        );

        const tsv = "#\tArtwork\tTrack Title\tArtist\tBPM\tKey\tMy Tag\n1\t\tLatch\tDisclosure\t122\tFm\tVocal";
        const decoded = decodeTextBytes(encodeUtf16LeWithBom(tsv));
        expect(isRekordboxTextPlaylist(decoded)).toBe(true);

        const parsedTsv = parseRekordboxTextPlaylist(decoded, "Club.txt");
        expect(parsedTsv.source).toBe("rekordbox_playlist");
        expect(parsedTsv.tracks).toHaveLength(1);
        expect(parsedTsv.tracks[0]?.title).toBe("Latch");
        expect(parsedTsv.tracks[0]?.camelotKey).toBe("4A");
        expect(parsedTsv.tracks[0]?.grouping).toBe("Vocal");
    });

    it("parses Rekordbox XML collection and nested playlists", () => {
        const parsed = parseRekordboxXmlText(REKORDBOX_XML, "rekordbox.xml");
        expect(parsed.productName).toBe("rekordbox");
        expect(parsed.productVersion).toBe("7.0.2");
        expect(parsed.collectionTracks).toHaveLength(2);
        expect(parsed.collectionTracks[0]?.camelotKey).toBe("10B");
        expect(parsed.collectionTracks[0]?.comment).toBe("Classic & timeless");
        expect(parsed.collectionTracks[0]?.grouping).toBe("Anthems");

        expect(parsed.playlists).toHaveLength(1);
        expect(parsed.playlists[0]?.name).toBe("Main Room");
        expect(parsed.playlists[0]?.parentPath).toEqual(["Weekend"]);
        expect(parsed.playlists[0]?.source).toBe("rekordbox_playlist");
        expect(parsed.playlists[0]?.tracks).toHaveLength(2);
    });

    it("parses VirtualDJ database.xml, seconds-per-beat BPM, .vdjfolder, and #EXTVDJ M3U", () => {
        expect(parseVirtualDjBpm("0.46875")).toBe(128);
        expect(parseVirtualDjBpm("0.487805")).toBe(123);
        expect(parseVirtualDjBpm("126")).toBe(126);

        const db = parseVirtualDjDatabaseXmlText(VDJ_DATABASE_XML);
        expect(db.version).toBe("2024");
        expect(db.tracks).toHaveLength(1);
        expect(db.tracks[0]?.bpm).toBe(123);
        expect(db.tracks[0]?.camelotKey).toBe("10B");
        expect(db.tracks[0]?.comment).toBe("Peak hour");
        expect(db.tracks[0]?.addedAt?.getTime()).toBe(1_700_000_000_000);

        const folder = parseVirtualDjFolderXmlText(
            `<VirtualFolder><song path="/Users/dj/Music/Daft Punk - One More Time.mp3"/></VirtualFolder>`,
            "Peak Hour.vdjfolder",
            "VirtualDJ/Folders/Club/Peak Hour.vdjfolder",
        );
        expect(folder.name).toBe("Peak Hour");
        expect(folder.parentPath).toEqual(["Club"]);
        expect(folder.source).toBe("virtualdj_crate");
        expect(folder.isFilterFolder).toBe(false);
        expect(folder.tracks).toHaveLength(1);

        const m3u = parseVirtualDjM3uText(
            [
                "#EXTM3U",
                "#EXTVDJ:<time>4:00</time><artist>Daft Punk</artist><title>One More Time</title><bpm>0.487805</bpm><key>10B</key><genre>House</genre>",
                "/Users/dj/Music/Daft Punk - One More Time.mp3",
            ].join("\n"),
            "Set.m3u",
            "VirtualDJ/Playlists/Set.m3u",
        );
        expect(m3u.hasExtVdj).toBe(true);
        expect(m3u.source).toBe("virtualdj_crate");
        expect(m3u.tracks[0]?.bpm).toBe(123);
        expect(m3u.tracks[0]?.camelotKey).toBe("10B");
        expect(m3u.tracks[0]?.durationSeconds).toBe(240);
    });
});

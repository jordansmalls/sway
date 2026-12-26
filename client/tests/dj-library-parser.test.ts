import { describe, expect, test } from "bun:test"

import {
  decodeRekordboxLocation,
  decodeTextBytes,
  detectXmlDjFormat,
  isEncryptedRekordboxDatabaseFile,
  isRekordboxTextPlaylist,
  isSupportedMetadataFile,
  parseM3uCrateText,
  parseRekordboxXmlText,
  parseVirtualDjBpm,
  parseVirtualDjDatabaseXmlText,
  parseVirtualDjFolderXmlText,
  scanDjLibraryFiles,
} from "../src/lib/dj-library-parser"

function encodeUtf16LeWithBom(text: string): Uint8Array {
  const out = new Uint8Array(2 + text.length * 2)
  out[0] = 0xff
  out[1] = 0xfe
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    out[2 + i * 2] = code & 0xff
    out[2 + i * 2 + 1] = code >> 8
  }
  return out
}

function concatBytes(chunks: Uint8Array[]): Uint8Array {
  const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0)
  const out = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    out.set(chunk, offset)
    offset += chunk.length
  }
  return out
}

function u32be(value: number): Uint8Array {
  const bytes = new Uint8Array(4)
  new DataView(bytes.buffer).setUint32(0, value, false)
  return bytes
}

function utf16be(text: string): Uint8Array {
  const bytes = new Uint8Array(text.length * 2)
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    bytes[i * 2] = code >> 8
    bytes[i * 2 + 1] = code & 0xff
  }
  return bytes
}

function tlv(tag: string, payload: Uint8Array): Uint8Array {
  const tagBytes = new Uint8Array(4)
  for (let i = 0; i < 4; i++) tagBytes[i] = tag.charCodeAt(i) || 0x20
  return concatBytes([tagBytes, u32be(payload.length), payload])
}

const SAMPLE_REKORDBOX_XML = `<?xml version="1.0" encoding="UTF-8"?>
<DJ_PLAYLISTS Version="1.0.0">
  <PRODUCT Name="rekordbox" Version="6.8.5" Company="AlphaTheta"/>
  <COLLECTION Entries="3">
    <TRACK TrackID="1" Name="One More Time &amp; Again" Artist="Daft Punk" Album="Discovery" Grouping="Classics" Genre="French House" Kind="MP3 File" TotalTime="320" Year="2001" AverageBpm="123.00" DateAdded="2021-05-09" Comments="Peak hour &gt; opener" Location="file://localhost/Users/dj/Music/Daft%20Punk%20-%20One%20More%20Time.mp3" Remixer="Daft Punk" Tonality="D" Label="Virgin"/>
    <TRACK TrackID="2" Name="Delilah (pull me out of this)" Artist="Fred again.." Genre="House" Kind="FLAC File" TotalTime="250" Year="2022" AverageBpm="134.00" DateAdded="2023-01-12" Location="file://localhost/C:/Music/Fred%20again..%20-%20Delilah.flac" Tonality="Am" Label="Atlantic"/>
    <TRACK TrackID="3" Name="100% Pure Love" Artist="Crystal Waters" Genre="House" Kind="WAV File" TotalTime="278" Year="1994" AverageBpm="120.50" Location="file://localhost/Users/dj/Music/100%_Pure_Love.wav" Tonality="6A"/>
  </COLLECTION>
  <PLAYLISTS>
    <NODE Type="0" Name="ROOT" Count="2">
      <NODE Name="Club Sets" Type="0" Count="2">
        <NODE Name="Peak Hour" Type="1" KeyType="0" Entries="2">
          <TRACK Key="1"/>
          <TRACK Key="2"/>
        </NODE>
        <NODE Name="Empty Draft" Type="1" KeyType="0" Entries="0">
        </NODE>
      </NODE>
      <NODE Name="Location Refs" Type="1" KeyType="1" Entries="1">
        <TRACK Key="file://localhost/Users/dj/Music/100%_Pure_Love.wav"/>
      </NODE>
    </NODE>
  </PLAYLISTS>
</DJ_PLAYLISTS>`

const SAMPLE_VDJ_DATABASE_XML = `<?xml version="1.0" encoding="UTF-8"?>
<VirtualDJ_Database Version="2024">
  <Song FilePath="/Users/dj/Music/Daft Punk - One More Time.mp3" FileSize="10240000">
    <Tags Author="Daft Punk" Title="One More Time" Genre="French House" Album="Discovery" Year="2001" Label="Virgin" Remix="Club Mix" Grouping="Classics" Key="10B"/>
    <Infos SongLength="320.4" FirstSeen="1620518400"/>
    <Comment>Peak hour &amp; singalong</Comment>
    <Scan Version="801" Bpm="0.487805" Key="D"/>
  </Song>
  <Song FilePath="C:\\Music\\Disclosure - Latch.flac">
    <Tags Author="Disclosure" Title="Latch" Genre="UK Garage" Year="2012" Bpm="122" Key="Fm"/>
    <Infos SongLength="256"/>
    <Scan Version="801" Bpm="0.491803" Key="Fm"/>
  </Song>
  <Song FilePath="/Users/dj/Music/EmptyFolder/">
    <Infos SongLength="0"/>
  </Song>
</VirtualDJ_Database>`

const SAMPLE_VDJ_FOLDER_XML = `<?xml version="1.0" encoding="UTF-8"?>
<VirtualFolder noDuplicates="yes">
  <song path="/Users/dj/Music/Daft Punk - One More Time.mp3" idx="1"/>
  <song path="C:\\Music\\Disclosure - Latch.flac" idx="2"/>
</VirtualFolder>`

const SAMPLE_VDJ_FILTER_FOLDER_XML = `<?xml version="1.0" encoding="UTF-8"?>
<FilterFolder filter="bpm&gt;=120 and bpm&lt;=130"/>`

const SAMPLE_VDJ_M3U = [
  "#EXTM3U",
  "#EXTVDJ:<time>4:10</time><artist>Fred again..</artist><title>Delilah &amp; Friends</title><genre>House</genre><bpm>0.447761</bpm><key>Am</key><album>Actual Life 3</album><year>2022</year><label>Atlantic</label><remix>VIP</remix><comment>Crowd pleaser</comment>",
  "/Users/dj/Music/Fred again.. - Delilah.mp3",
  "#EXTVDJ:<time>3:45</time><artist>Burna Boy</artist><title>Last Last</title><genre>Afrobeats</genre><bpm>108</bpm><key>8A</key>",
  "/Users/dj/Music/Burna Boy - Last Last.mp3",
].join("\n")

describe("Rekordbox and VirtualDJ classifiers & helpers", () => {
  test("recognizes XML, .vdjfolder, and encrypted Rekordbox DB files", () => {
    expect(isSupportedMetadataFile({ name: "rekordbox.xml" })).toBe(true)
    expect(isSupportedMetadataFile({ name: "database.xml" })).toBe(true)
    expect(isSupportedMetadataFile({ name: "Peak Hour.vdjfolder" })).toBe(true)
    expect(isSupportedMetadataFile({ name: "settings.xml" })).toBe(false)
    expect(isSupportedMetadataFile({ name: "database.xml.bak" })).toBe(false)

    expect(isEncryptedRekordboxDatabaseFile("master.db")).toBe(true)
    expect(isEncryptedRekordboxDatabaseFile("export.pdb")).toBe(true)
    expect(isEncryptedRekordboxDatabaseFile("datafile.edb")).toBe(true)
    expect(isEncryptedRekordboxDatabaseFile("rekordbox.xml")).toBe(false)
  })

  test("sniffs XML DJ format reliably", () => {
    expect(detectXmlDjFormat(SAMPLE_REKORDBOX_XML)).toBe("rekordbox_xml")
    expect(detectXmlDjFormat(SAMPLE_VDJ_DATABASE_XML)).toBe("virtualdj_database")
    expect(detectXmlDjFormat(SAMPLE_VDJ_FOLDER_XML)).toBe("virtualdj_folder")
    expect(detectXmlDjFormat(SAMPLE_VDJ_FILTER_FOLDER_XML)).toBe(
      "virtualdj_filter_folder"
    )
    expect(detectXmlDjFormat("<Settings><Option/></Settings>")).toBe("unknown")
  })

  test("decodes Rekordbox file://localhost locations safely on macOS, Windows, and stray %", () => {
    expect(
      decodeRekordboxLocation(
        "file://localhost/Users/dj/Music/Daft%20Punk%20-%20One%20More%20Time.mp3"
      )
    ).toBe("/Users/dj/Music/Daft Punk - One More Time.mp3")
    expect(
      decodeRekordboxLocation(
        "file://localhost/C:/Music/Fred%20again..%20-%20Delilah.flac"
      )
    ).toBe("C:/Music/Fred again.. - Delilah.flac")
    expect(
      decodeRekordboxLocation("file://localhost/Users/dj/Music/100%_Pure_Love.wav")
    ).toBe("/Users/dj/Music/100%_Pure_Love.wav")
  })

  test("converts VirtualDJ seconds-per-beat and direct BPM accurately", () => {
    expect(parseVirtualDjBpm("0.46875")).toBe(128)
    expect(parseVirtualDjBpm("0.487805")).toBe(123)
    expect(parseVirtualDjBpm("124.5")).toBe(124.5)
    expect(parseVirtualDjBpm("0")).toBeNull()
    expect(parseVirtualDjBpm("abc")).toBeNull()
  })

  test("decodes UTF-16LE with BOM text exports", () => {
    const tsv = "#\tArtwork\tTrack Title\tArtist\tBPM\tKey\n1\t\tOne More Time\tDaft Punk\t123\t10B"
    const decoded = decodeTextBytes(encodeUtf16LeWithBom(tsv))
    expect(decoded).toBe(tsv)
    expect(isRekordboxTextPlaylist(decoded)).toBe(true)
  })
})

describe("Rekordbox XML parsing", () => {
  test("parses collection tracks, entities, keys, and nested folder playlists", () => {
    const parsed = parseRekordboxXmlText(SAMPLE_REKORDBOX_XML, "rekordbox.xml")

    expect(parsed.productName).toBe("rekordbox")
    expect(parsed.productVersion).toBe("6.8.5")
    expect(parsed.collectionTracks).toHaveLength(3)

    const first = parsed.collectionTracks[0]
    expect(first.title).toBe("One More Time & Again")
    expect(first.artist).toBe("Daft Punk")
    expect(first.album).toBe("Discovery")
    expect(first.genre).toBe("French House")
    expect(first.bpm).toBe(123)
    expect(first.musicalKey).toBe("D")
    expect(first.camelotKey).toBe("10B")
    expect(first.year).toBe(2001)
    expect(first.durationSeconds).toBe(320)
    expect(first.label).toBe("Virgin")
    expect(first.remixer).toBe("Daft Punk")
    expect(first.comment).toBe("Peak hour > opener")
    expect(first.grouping).toBe("Classics")
    expect(first.fileExtension).toBe("mp3")
    expect(first.addedAt).toBe("2021-05-09")

    // Empty playlist is skipped; ROOT is not included in parentPath
    expect(parsed.playlists).toHaveLength(2)

    const peakHour = parsed.playlists.find((p) => p.name === "Peak Hour")!
    expect(peakHour.parentPath).toEqual(["Club Sets"])
    expect(peakHour.source).toBe("rekordbox_playlist")
    expect(peakHour.tracks).toHaveLength(2)
    expect(peakHour.tracks[1].camelotKey).toBe("8A")
    expect(peakHour.tracks[1].fileExtension).toBe("flac")

    const locationRefs = parsed.playlists.find((p) => p.name === "Location Refs")!
    expect(locationRefs.parentPath).toEqual([])
    expect(locationRefs.tracks).toHaveLength(1)
    expect(locationRefs.tracks[0].title).toBe("100% Pure Love")
    expect(locationRefs.tracks[0].camelotKey).toBe("6A")
  })

  test("survives truncated/malformed Rekordbox XML without throwing", () => {
    const broken = `<DJ_PLAYLISTS><COLLECTION><TRACK TrackID="1" Name="Broken`
    expect(() => parseRekordboxXmlText(broken)).not.toThrow()
    expect(parseRekordboxXmlText(broken).collectionTracks).toHaveLength(0)
  })
})

describe("VirtualDJ parsing", () => {
  test("parses database.xml including Scan seconds-per-beat BPM and Comment element", () => {
    const parsed = parseVirtualDjDatabaseXmlText(SAMPLE_VDJ_DATABASE_XML)

    expect(parsed.version).toBe("2024")
    expect(parsed.tracks).toHaveLength(2)

    const first = parsed.tracks[0]
    expect(first.title).toBe("One More Time")
    expect(first.artist).toBe("Daft Punk")
    expect(first.genre).toBe("French House")
    expect(first.bpm).toBe(123)
    expect(first.camelotKey).toBe("10B")
    expect(first.durationSeconds).toBe(320)
    expect(first.label).toBe("Virgin")
    expect(first.remixer).toBe("Club Mix")
    expect(first.comment).toBe("Peak hour & singalong")
    expect(first.grouping).toBe("Classics")
    expect(first.addedAt).toBe("2021-05-09T00:00:00.000Z")

    const second = parsed.tracks[1]
    expect(second.title).toBe("Latch")
    expect(second.artist).toBe("Disclosure")
    expect(second.bpm).toBe(122)
    expect(second.camelotKey).toBe("4A")
    expect(second.fileExtension).toBe("flac")
  })

  test("parses .vdjfolder virtual folders with nested folder hierarchy", () => {
    const parsed = parseVirtualDjFolderXmlText(
      SAMPLE_VDJ_FOLDER_XML,
      "Peak Hour.vdjfolder",
      "VirtualDJ/Folders/Club Sets/Peak Hour.vdjfolder"
    )

    expect(parsed.name).toBe("Peak Hour")
    expect(parsed.parentPath).toEqual(["Club Sets"])
    expect(parsed.source).toBe("virtualdj_crate")
    expect(parsed.isFilterFolder).toBe(false)
    expect(parsed.tracks).toHaveLength(2)
    expect(parsed.tracks[0].artist).toBe("Daft Punk")
  })

  test("flags dynamic FilterFolder files without throwing", () => {
    const parsed = parseVirtualDjFolderXmlText(
      SAMPLE_VDJ_FILTER_FOLDER_XML,
      "120-130 BPM.vdjfolder"
    )
    expect(parsed.isFilterFolder).toBe(true)
    expect(parsed.tracks).toHaveLength(0)
  })

  test("parses VirtualDJ #EXTVDJ M3U playlists with full metadata", () => {
    const crate = parseM3uCrateText(
      SAMPLE_VDJ_M3U,
      "Friday Night.m3u",
      "VirtualDJ/Playlists/Club/Friday Night.m3u"
    )

    expect(crate.name).toBe("Friday Night")
    expect(crate.parentPath).toEqual(["Club"])
    expect(crate.source).toBe("virtualdj_crate")
    expect(crate.tracks).toHaveLength(2)

    const first = crate.tracks[0]
    expect(first.title).toBe("Delilah & Friends")
    expect(first.artist).toBe("Fred again..")
    expect(first.genre).toBe("House")
    expect(first.bpm).toBe(134)
    expect(first.camelotKey).toBe("8A")
    expect(first.durationSeconds).toBe(250)
    expect(first.remixer).toBe("VIP")
    expect(first.comment).toBe("Crowd pleaser")

    const second = crate.tracks[1]
    expect(second.bpm).toBe(108)
    expect(second.camelotKey).toBe("8A")
  })
})

describe("scanDjLibraryFiles end to end", () => {
  test("scans Rekordbox XML, emits playlists + collection, skips audio, leaks no paths", async () => {
    const files = [
      new File([SAMPLE_REKORDBOX_XML], "rekordbox.xml", { type: "text/xml" }),
      new File(["audio bytes"], "song.mp3"),
    ]

    const result = await scanDjLibraryFiles(files)

    expect(result.source).toBe("rekordbox")
    expect(result.detectedPlatforms).toEqual(["rekordbox"])
    expect(result.hasRekordboxXml).toBe(true)
    expect(result.skippedAudioFiles).toBe(1)
    expect(result.crates).toHaveLength(3)

    const names = result.crates.map((crate) => crate.name)
    expect(names).toEqual(["Peak Hour", "Location Refs", "Rekordbox Collection"])

    const collection = result.crates.find(
      (crate) => crate.source === "rekordbox_library"
    )!
    expect(collection.tracks).toHaveLength(3)
    expect(result.stats.uniqueTrackCount).toBe(3)
    // Only Peak Hour (2 tracks -> 1 pair) contributes to estimatedConnections; collection is excluded
    expect(result.stats.estimatedConnections).toBe(1)

    const serialized = JSON.stringify(result)
    expect(serialized).not.toContain("_rawPath")
    expect(serialized).not.toContain("file://localhost")
    expect(serialized).not.toContain("/Users/dj/Music")
  })

  test("scans UTF-16LE Rekordbox .txt playlist export automatically", async () => {
    const tsv = [
      "#\tArtwork\tTrack Title\tArtist\tAlbum\tGenre\tBPM\tKey\tTime\tMy Tag\tLocation",
      "1\t\tOne More Time\tDaft Punk\tDiscovery\tHouse\t123\t10B\t5:20\tPeak\t/Users/dj/Music/One More Time.mp3",
    ].join("\n")

    const file = new File([encodeUtf16LeWithBom(tsv)], "Friday Warmup.txt")
    const result = await scanDjLibraryFiles([file])

    expect(result.source).toBe("rekordbox")
    expect(result.detectedPlatforms).toEqual(["rekordbox"])
    expect(result.crates).toHaveLength(1)
    expect(result.crates[0].source).toBe("rekordbox_playlist")
    expect(result.crates[0].tracks[0].title).toBe("One More Time")
    expect(result.crates[0].tracks[0].bpm).toBe(123)
    expect(result.crates[0].tracks[0].camelotKey).toBe("10B")
    expect(result.crates[0].tracks[0].grouping).toBe("Peak")
  })

  test("warns helpfully when encrypted Rekordbox master.db is dropped", async () => {
    const result = await scanDjLibraryFiles([new File(["binary"], "master.db")])
    expect(result.crates).toHaveLength(0)
    expect(
      result.warnings.some((warning) => warning.includes("Export Collection in xml"))
    ).toBe(true)
  })

  test("scans VirtualDJ database.xml + .vdjfolder + #EXTVDJ .m3u and enriches tracks", async () => {
    const dbFile = new File([SAMPLE_VDJ_DATABASE_XML], "database.xml")
    const folderFile = new File([SAMPLE_VDJ_FOLDER_XML], "Peak Hour.vdjfolder")
    const filterFile = new File([SAMPLE_VDJ_FILTER_FOLDER_XML], "Smart.vdjfolder")
    const m3uFile = new File([SAMPLE_VDJ_M3U], "Friday Night.m3u")
    const settingsFile = new File(["<Settings/>"], "settings.xml")

    const relativePaths = new WeakMap<File, string>([
      [dbFile, "VirtualDJ/database.xml"],
      [folderFile, "VirtualDJ/Folders/Club Sets/Peak Hour.vdjfolder"],
      [filterFile, "VirtualDJ/Folders/Smart.vdjfolder"],
      [m3uFile, "VirtualDJ/Playlists/Friday Night.m3u"],
      [settingsFile, "VirtualDJ/settings.xml"],
    ])

    const result = await scanDjLibraryFiles(
      [dbFile, folderFile, filterFile, m3uFile, settingsFile],
      { relativePaths }
    )

    expect(result.source).toBe("virtualdj")
    expect(result.detectedPlatforms).toEqual(["virtualdj"])
    expect(result.hasVirtualDjDatabase).toBe(true)

    const peakHour = result.crates.find((crate) => crate.name === "Peak Hour")!
    expect(peakHour.source).toBe("virtualdj_crate")
    expect(peakHour.parentPath).toEqual(["Club Sets"])
    expect(peakHour.tracks).toHaveLength(2)
    // Enriched from VirtualDJ database.xml!
    expect(peakHour.tracks[0].bpm).toBe(123)
    expect(peakHour.tracks[0].camelotKey).toBe("10B")
    expect(peakHour.tracks[0].genre).toBe("French House")
    expect(peakHour.tracks[1].bpm).toBe(122)
    expect(peakHour.tracks[1].camelotKey).toBe("4A")

    const friday = result.crates.find((crate) => crate.name === "Friday Night")!
    expect(friday.source).toBe("virtualdj_crate")
    expect(friday.tracks).toHaveLength(2)

    const vdjLib = result.crates.find(
      (crate) => crate.source === "virtualdj_library"
    )!
    expect(vdjLib.name).toBe("VirtualDJ Library")
    expect(vdjLib.tracks).toHaveLength(2)

    expect(
      result.warnings.some((warning) => warning.includes("filter folder"))
    ).toBe(true)

    const serialized = JSON.stringify(result)
    expect(serialized).not.toContain("_rawPath")
    expect(serialized).not.toContain("/Users/dj/Music")
  })

  test("auto-detects Serato + Rekordbox + VirtualDJ combined in one drop", async () => {
    const seratoCrateBytes = concatBytes([
      tlv("vrsn", utf16be("1.0/Serato Scratch LIVE Crate")),
      tlv(
        "otrk",
        tlv("ptrk", utf16be("/Users/dj/Music/Daft Punk - One More Time.mp3"))
      ),
    ])

    const files = [
      new File([seratoCrateBytes], "House%%Serato Set.crate"),
      new File([SAMPLE_REKORDBOX_XML], "rekordbox.xml"),
      new File([SAMPLE_VDJ_DATABASE_XML], "database.xml"),
      new File([SAMPLE_VDJ_FOLDER_XML], "VDJ Peak.vdjfolder"),
    ]

    const result = await scanDjLibraryFiles(files)

    expect(result.source).toBe("mixed")
    expect(result.detectedPlatforms).toEqual([
      "serato",
      "rekordbox",
      "virtualdj",
    ])

    // Even the Serato .crate track gets cross-enriched from the Rekordbox/VDJ databases!
    const seratoCrate = result.crates.find(
      (crate) => crate.source === "serato_crate"
    )!
    expect(seratoCrate.tracks[0].bpm).toBe(123)
    expect(seratoCrate.tracks[0].camelotKey).toBe("10B")
  })
})

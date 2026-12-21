import { describe, expect, test } from "bun:test"

import {
  buildTrackFingerprint,
  extractMetadataFromFilename,
  isAudioFileName,
  isSeratoDatabaseFile,
  isSupportedMetadataFile,
  normalizeMusicalKeyToCamelot,
  parseCrateHierarchy,
  parseCsvCrateText,
  parseM3uCrateText,
  parseSeratoCrateBytes,
  parseSeratoDatabaseBytes,
  scanSeratoFiles,
} from "../src/lib/serato-parser"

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

function databaseTrack(fields: Array<[string, string]>): Uint8Array {
  return tlv(
    "otrk",
    concatBytes(fields.map(([tag, value]) => tlv(tag, utf16be(value)))),
  )
}

function databaseBytes(
  version: string,
  trackFields: Array<Array<[string, string]>>,
): Uint8Array {
  return concatBytes([
    tlv("vrsn", utf16be(version)),
    ...trackFields.map((fields) => databaseTrack(fields)),
  ])
}

function crateBytes(paths: string[]): Uint8Array {
  return concatBytes([
    tlv("vrsn", utf16be("1.0/Serato Scratch LIVE Crate")),
    ...paths.map((path) => tlv("otrk", tlv("ptrk", utf16be(path)))),
  ])
}

const SAMPLE_PATH = "C:\\Music\\Daft Punk - One More Time.mp3"

const SAMPLE_TRACK: Array<[string, string]> = [
  ["pfil", SAMPLE_PATH],
  ["tsng", "One More Time"],
  ["tart", "Daft Punk"],
  ["talb", "Discovery"],
  ["tgen", "House"],
  ["tbpm", "128.5"],
  ["tkey", "8A"],
  ["tlen", "320"],
  ["tyr ", "2001"],
  ["tlbl", "Virgin"],
  ["trmx", "Daft Punk"],
  ["tgrp", "Classics"],
  ["tcom", "Signature track"],
  ["uadd", "2021/5/9"],
]

describe("file classifiers", () => {
  test("detects audio files", () => {
    expect(isAudioFileName("track.mp3")).toBe(true)
    expect(isAudioFileName("TRACK.WAV")).toBe(true)
    expect(isAudioFileName("track.stem.mp4")).toBe(true)
    expect(isAudioFileName("track.flac")).toBe(true)
    expect(isAudioFileName("cover.png")).toBe(false)
    expect(isAudioFileName("database V2")).toBe(false)
    expect(isAudioFileName("no-extension")).toBe(false)
  })

  test("detects the Serato database file", () => {
    expect(isSeratoDatabaseFile("database V2")).toBe(true)
    expect(isSeratoDatabaseFile("DATABASE V2")).toBe(true)
    expect(isSeratoDatabaseFile("database V2", "_Serato_/database V2")).toBe(true)
    expect(isSeratoDatabaseFile("anything", "C:\\_Serato_\\database V2")).toBe(true)
    expect(isSeratoDatabaseFile("database V2.bak")).toBe(false)
    expect(isSeratoDatabaseFile("database V3")).toBe(false)
  })

  test("detects supported metadata files and rejects Serato noise", () => {
    expect(isSupportedMetadataFile({ name: "database V2" })).toBe(true)
    expect(isSupportedMetadataFile({ name: "House.crate" })).toBe(true)
    expect(isSupportedMetadataFile({ name: "Set.CSV" })).toBe(true)
    expect(isSupportedMetadataFile({ name: "Set.tsv" })).toBe(true)
    expect(isSupportedMetadataFile({ name: "Set.m3u" })).toBe(true)
    expect(isSupportedMetadataFile({ name: "Set.m3u8" })).toBe(true)
    expect(isSupportedMetadataFile({ name: "notes.txt" })).toBe(true)
    expect(isSupportedMetadataFile({ name: "history.session" })).toBe(false)
    expect(isSupportedMetadataFile({ name: "neworder.pref" })).toBe(false)
    expect(isSupportedMetadataFile({ name: "cover.jpg" })).toBe(false)
    expect(isSupportedMetadataFile({ name: "track.mp3" })).toBe(false)
    expect(isSupportedMetadataFile({ name: "database" })).toBe(false)
  })
})

describe("Camelot key normalization", () => {
  test("normalizes musical keys", () => {
    expect(normalizeMusicalKeyToCamelot("Am")).toBe("8A")
    expect(normalizeMusicalKeyToCamelot("A minor")).toBe("8A")
    expect(normalizeMusicalKeyToCamelot("Amin")).toBe("8A")
    expect(normalizeMusicalKeyToCamelot("C")).toBe("8B")
    expect(normalizeMusicalKeyToCamelot("C major")).toBe("8B")
    expect(normalizeMusicalKeyToCamelot("F#m")).toBe("11A")
    expect(normalizeMusicalKeyToCamelot("Bbm")).toBe("3A")
    expect(normalizeMusicalKeyToCamelot("Db major")).toBe("3B")
    expect(normalizeMusicalKeyToCamelot("G♯ minor")).toBe("1A")
  })

  test("passes through Camelot and OpenKey notations", () => {
    expect(normalizeMusicalKeyToCamelot("8A")).toBe("8A")
    expect(normalizeMusicalKeyToCamelot("08A")).toBe("8A")
    expect(normalizeMusicalKeyToCamelot("12B")).toBe("12B")
    expect(normalizeMusicalKeyToCamelot("8m")).toBe("8A")
    expect(normalizeMusicalKeyToCamelot("8d")).toBe("8B")
  })

  test("returns null for unknown or out-of-range values", () => {
    expect(normalizeMusicalKeyToCamelot("13A")).toBeNull()
    expect(normalizeMusicalKeyToCamelot("H")).toBeNull()
    expect(normalizeMusicalKeyToCamelot("")).toBeNull()
    expect(normalizeMusicalKeyToCamelot(null)).toBeNull()
    expect(normalizeMusicalKeyToCamelot(undefined)).toBeNull()
  })
})

describe("fingerprints and filename extraction", () => {
  test("builds stable, case and punctuation insensitive fingerprints", () => {
    const a = buildTrackFingerprint("Daft Punk", "One More Time")
    const b = buildTrackFingerprint("  daft   punk ", "ONE more time!")
    expect(a).toBe(b)
    expect(a).toBe("daft punk::one more time")
    expect(buildTrackFingerprint("", "")).toBe("")
  })

  test("extracts artist and title from a filename", () => {
    const metadata = extractMetadataFromFilename(SAMPLE_PATH)
    expect(metadata.title).toBe("One More Time")
    expect(metadata.artist).toBe("Daft Punk")
    expect(metadata.fileExtension).toBe("mp3")
    expect(metadata.sourcePathHash).toMatch(/^[0-9a-f]{16}$/)
  })

  test("strips leading track numbers", () => {
    const metadata = extractMetadataFromFilename("/music/01 - Daft Punk - One More Time.flac")
    expect(metadata.title).toBe("One More Time")
    expect(metadata.artist).toBe("Daft Punk")
    expect(metadata.fileExtension).toBe("flac")
  })
})

describe("crate hierarchy", () => {
  test("splits %% subcrate separators", () => {
    expect(parseCrateHierarchy("Subcrates/House%%Deep%%Tech House.crate")).toEqual({
      name: "Tech House",
      parentPath: ["House", "Deep"],
    })
  })

  test("handles flat and path-only names", () => {
    expect(parseCrateHierarchy("House.crate")).toEqual({ name: "House", parentPath: [] })
    expect(parseCrateHierarchy("_Serato_\\Subcrates\\House.crate")).toEqual({
      name: "House",
      parentPath: [],
    })
  })
})

describe("Serato database V2 parsing", () => {
  test("parses every supported tag", () => {
    const bytes = databaseBytes("2.0/Serato Scratch LIVE", [SAMPLE_TRACK])
    const parsed = parseSeratoDatabaseBytes(bytes)

    expect(parsed.version).toBe("2.0/Serato Scratch LIVE")
    expect(parsed.tracks).toHaveLength(1)

    const track = parsed.tracks[0]
    expect(track.title).toBe("One More Time")
    expect(track.artist).toBe("Daft Punk")
    expect(track.album).toBe("Discovery")
    expect(track.genre).toBe("House")
    expect(track.bpm).toBe(128.5)
    expect(track.musicalKey).toBe("8A")
    expect(track.camelotKey).toBe("8A")
    expect(track.year).toBe(2001)
    expect(track.durationSeconds).toBe(320)
    expect(track.label).toBe("Virgin")
    expect(track.remixer).toBe("Daft Punk")
    expect(track.grouping).toBe("Classics")
    expect(track.comment).toBe("Signature track")
    expect(track.addedAt).toBe("2021-05-09")
    expect(track.fileExtension).toBe("mp3")
    expect(track.sourcePathHash).toMatch(/^[0-9a-f]{16}$/)
    expect(track._rawPath).toBe(SAMPLE_PATH)

    expect(parsed.byNormalizedPath.get("c:/music/daft punk - one more time.mp3")).toBe(track)
    expect(parsed.byBasename.get("daft punk - one more time.mp3")).toBe(track)
  })

  test("falls back to filename-derived title and artist", () => {
    const bytes = databaseBytes("2.0", [[["pfil", SAMPLE_PATH]]])
    const track = parseSeratoDatabaseBytes(bytes).tracks[0]
    expect(track.title).toBe("One More Time")
    expect(track.artist).toBe("Daft Punk")
  })

  test("survives malformed and truncated buffers", () => {
    expect(parseSeratoDatabaseBytes(new Uint8Array([])).tracks).toHaveLength(0)

    const hugeLength = new Uint8Array([0x6f, 0x74, 0x72, 0x6b, 0xff, 0xff, 0xff, 0xff])
    expect(parseSeratoDatabaseBytes(hugeLength).tracks).toHaveLength(0)

    const truncatedNested = concatBytes([
      tlv("vrsn", utf16be("2.0")),
      tlv("otrk", new Uint8Array([0x70, 0x66, 0x69, 0x6c, 0x00, 0x00, 0xff, 0xff])),
    ])
    expect(() => parseSeratoDatabaseBytes(truncatedNested)).not.toThrow()

    const oddLength = concatBytes([
      new Uint8Array([0x76, 0x72, 0x73, 0x6e, 0x00, 0x00, 0x00, 0x03]),
      new Uint8Array([0x00, 0x32, 0x00]),
    ])
    expect(() => parseSeratoDatabaseBytes(oddLength)).not.toThrow()
  })
})

describe("Serato crate parsing", () => {
  test("reads ptrk paths and derives metadata", () => {
    const parsed = parseSeratoCrateBytes(crateBytes([SAMPLE_PATH]), "House%%Deep.crate")
    expect(parsed.name).toBe("Deep")
    expect(parsed.parentPath).toEqual(["House"])
    expect(parsed.sourceFileName).toBe("House%%Deep.crate")
    expect(parsed.tracks).toHaveLength(1)
    expect(parsed.tracks[0].title).toBe("One More Time")
    expect(parsed.tracks[0].artist).toBe("Daft Punk")
    expect(parsed.tracks[0]._rawPath).toBe(SAMPLE_PATH)
  })

  test("ignores corrupt records without throwing", () => {
    const corrupt = new Uint8Array([0x6f, 0x74, 0x72, 0x6b, 0x7f, 0xff, 0xff, 0xff])
    expect(() => parseSeratoCrateBytes(corrupt, "Broken.crate")).not.toThrow()
    expect(parseSeratoCrateBytes(corrupt, "Broken.crate").tracks).toHaveLength(0)
  })
})

describe("CSV and TSV parsing", () => {
  test("parses a CSV with headers, quotes, and duration", () => {
    const csv = [
      "Title,Artist,Album,Genre,BPM,Key,Year,Duration,Label,Remixer,Comment,Grouping,Path,Added",
      '"One, More Time",Daft Punk,Discovery,House,128,8A,2001,3:30,Virgin,,Encore,Classics,C:\\Music\\Daft Punk - One More Time.mp3,2021-05-09',
      "Around the World,Daft Punk,Homework,French House,121,11A,1997,4:00,,,,",
    ].join("\n")

    const crate = parseCsvCrateText(csv, "My Set.csv")
    expect(crate.name).toBe("My Set")
    expect(crate.source).toBe("csv")
    expect(crate.tracks).toHaveLength(2)

    const first = crate.tracks[0]
    expect(first.title).toBe("One, More Time")
    expect(first.artist).toBe("Daft Punk")
    expect(first.genre).toBe("House")
    expect(first.bpm).toBe(128)
    expect(first.camelotKey).toBe("8A")
    expect(first.year).toBe(2001)
    expect(first.durationSeconds).toBe(210)
    expect(first.label).toBe("Virgin")
    expect(first.comment).toBe("Encore")
    expect(first.fileExtension).toBe("mp3")
    expect(first.sourcePathHash).toMatch(/^[0-9a-f]{16}$/)

    expect(crate.tracks[1].durationSeconds).toBe(240)
  })

  test("parses TSV by extension", () => {
    const tsv = [
      "Title\tArtist\tBPM\tKey",
      "One More Time\tDaft Punk\t128\tAm",
    ].join("\n")
    const crate = parseCsvCrateText(tsv, "set.tsv")
    expect(crate.tracks).toHaveLength(1)
    expect(crate.tracks[0].camelotKey).toBe("8A")
  })

  test("treats headerless text as a path list", () => {
    const crate = parseCsvCrateText(`${SAMPLE_PATH}\nC:\\Music\\Stardust - Music Sounds Better.mp3`, "paths.csv")
    expect(crate.tracks).toHaveLength(2)
    expect(crate.tracks[0].title).toBe("One More Time")
    expect(crate.tracks[0].artist).toBe("Daft Punk")
  })
})

describe("M3U parsing", () => {
  test("skips directives and parses paths", () => {
    const m3u = [
      "#EXTM3U",
      "#EXTINF:320,Daft Punk - One More Time",
      "C:\\Music\\Daft Punk - One More Time.mp3",
      "",
      "/music/Stardust - Music Sounds Better.mp3",
    ].join("\n")

    const crate = parseM3uCrateText(m3u, "Weekend.m3u8")
    expect(crate.name).toBe("Weekend")
    expect(crate.source).toBe("m3u")
    expect(crate.tracks).toHaveLength(2)
    expect(crate.tracks[0].title).toBe("One More Time")
    expect(crate.tracks[1].artist).toBe("Stardust")
  })
})

describe("scanSeratoFiles end to end", () => {
  test("enriches crates, emits progress, skips audio, and leaks no paths", async () => {
    const database = databaseBytes("2.0/Serato Scratch LIVE", [SAMPLE_TRACK])
    const crate = crateBytes([SAMPLE_PATH])

    const files = [
      new File([database], "database V2"),
      new File([crate], "House%%Deep.crate"),
      new File(["not really audio"], "track.mp3"),
      new File(["not really an image"], "cover.png"),
    ]

    const progress: Array<{ stage: string; percent: number }> = []
    const result = await scanSeratoFiles(files, (event) => {
      progress.push({ stage: event.stage, percent: event.percent })
    })

    const stages = progress.map((event) => event.stage)
    expect(stages[0]).toBe("discovering")
    expect(stages).toContain("reading_database")
    expect(stages).toContain("parsing_crates")
    expect(stages).toContain("enriching")
    expect(stages).toContain("analyzing")
    expect(stages[stages.length - 1]).toBe("complete")
    expect(progress[progress.length - 1].percent).toBe(100)
    expect(stages.indexOf("reading_database")).toBeLessThan(stages.indexOf("parsing_crates"))

    expect(result.source).toBe("serato")
    expect(result.hasDatabaseV2).toBe(true)
    expect(result.skippedAudioFiles).toBe(1)
    expect(result.skippedUnsupportedFiles).toBe(1)

    const names = result.crates.map((entry) => entry.name)
    expect(names).toContain("Deep")
    expect(names).toContain("Serato Library")

    const deep = result.crates.find((entry) => entry.name === "Deep")!
    expect(deep.source).toBe("serato_crate")
    expect(deep.parentPath).toEqual(["House"])
    expect(deep.tracks).toHaveLength(1)
    expect(deep.tracks[0].title).toBe("One More Time")
    expect(deep.tracks[0].artist).toBe("Daft Punk")
    expect(deep.tracks[0].bpm).toBe(128.5)
    expect(deep.tracks[0].genre).toBe("House")
    expect(deep.tracks[0].camelotKey).toBe("8A")

    const library = result.crates.find((entry) => entry.name === "Serato Library")!
    expect(library.source).toBe("serato_library")
    expect(library.tracks).toHaveLength(1)

    expect(result.stats.crateCount).toBe(2)
    expect(result.stats.trackCount).toBe(2)
    expect(result.stats.uniqueTrackCount).toBe(1)
    expect(result.stats.avgBpm).toBe(128.5)
    expect(result.stats.bpmRange).toEqual({ min: 128.5, max: 128.5 })
    expect(result.stats.topGenres[0]).toEqual({ genre: "House", count: 2 })
    expect(result.stats.topArtists[0]).toEqual({ artist: "Daft Punk", count: 2 })
    expect(result.stats.estimatedConnections).toBe(0)

    const serialized = JSON.stringify(result)
    expect(serialized).not.toContain("_rawPath")
    expect(serialized).not.toContain("C:\\\\Music")
    expect(serialized).not.toContain("C:\\\\")
    expect(serialized).toContain("sourcePathHash")
  })

  test("includes a library crate when only database V2 is uploaded", async () => {
    const database = databaseBytes("2.0", [SAMPLE_TRACK])
    const result = await scanSeratoFiles([new File([database], "database V2")])

    expect(result.crates).toHaveLength(1)
    expect(result.crates[0].name).toBe("Serato Library")
    expect(result.crates[0].source).toBe("serato_library")
    expect(result.source).toBe("serato")
    expect(result.stats.crateCount).toBe(1)
    expect(result.stats.trackCount).toBe(1)
  })

  test("parses playlists without a database and warns about missing enrichment", async () => {
    const files = [
      new File(["Title,Artist,BPM\nOne More Time,Daft Punk,128"], "Set.csv"),
      new File(["#EXTM3U\nC:\\Music\\A - B.mp3"], "Set.m3u"),
    ]
    const result = await scanSeratoFiles(files)

    expect(result.hasDatabaseV2).toBe(false)
    expect(result.source).toBe("mixed")
    expect(result.crates).toHaveLength(2)
    expect(result.skippedAudioFiles).toBe(0)
    expect(result.warnings.length).toBeGreaterThan(0)
  })

  test("handles an empty selection gracefully", async () => {
    const result = await scanSeratoFiles([])
    expect(result.crates).toHaveLength(0)
    expect(result.stats.trackCount).toBe(0)
    expect(result.stats.avgBpm).toBeNull()
    expect(result.stats.bpmRange).toBeNull()
    expect(result.warnings.length).toBeGreaterThan(0)
  })
})

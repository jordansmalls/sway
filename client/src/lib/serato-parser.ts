export type ImportedCrateSource =
  | "serato_crate"
  | "serato_library"
  | "csv"
  | "m3u"
  | "tracklist"

export interface ScannedTrackMetadata {
  title: string
  artist: string
  album?: string | null
  genre?: string | null
  bpm?: number | null
  musicalKey?: string | null
  camelotKey?: string | null
  year?: number | null
  durationSeconds?: number | null
  label?: string | null
  remixer?: string | null
  comment?: string | null
  grouping?: string | null
  fileExtension?: string | null
  sourcePathHash?: string | null
  addedAt?: string | null
}

export interface ScannedCrate {
  name: string
  parentPath: string[]
  source: ImportedCrateSource
  sourceFileName: string
  tracks: ScannedTrackMetadata[]
}

export type ScanStage =
  | "discovering"
  | "reading_database"
  | "parsing_crates"
  | "enriching"
  | "analyzing"
  | "complete"

export interface ScanProgress {
  stage: ScanStage
  message: string
  percent: number
  filesProcessed: number
  totalFiles: number
  currentFile: string | null
  cratesFound: number
  tracksFound: number
  skippedAudioFiles: number
  hasDatabaseV2: boolean
}

export interface SeratoScanResult {
  source: "serato" | "csv" | "m3u" | "mixed"
  fileNames: string[]
  crates: ScannedCrate[]
  skippedAudioFiles: number
  skippedUnsupportedFiles: number
  hasDatabaseV2: boolean
  stats: {
    crateCount: number
    trackCount: number
    uniqueTrackCount: number
    avgBpm: number | null
    bpmRange: { min: number; max: number } | null
    topGenres: Array<{ genre: string; count: number }>
    topArtists: Array<{ artist: string; count: number }>
    estimatedConnections: number
  }
  warnings: string[]
}

type ScannedTrack = ScannedTrackMetadata & { _rawPath?: string }

type ParsedDatabase = ReturnType<typeof parseSeratoDatabaseBytes>

const AUDIO_EXTENSIONS = [
  "mp3",
  "wav",
  "flac",
  "aiff",
  "aif",
  "m4a",
  "aac",
  "ogg",
  "opus",
  "wma",
  "alac",
  "mp4",
  "mov",
  "stem.mp4",
]

const METADATA_EXTENSIONS = ["crate", "csv", "tsv", "m3u", "m3u8", "txt"]

const SERATO_NOISE_FILES = ["history.session", "neworder.pref"]

const IMAGE_EXTENSIONS = ["png", "jpg", "jpeg", "gif", "bmp", "webp", "heic", "tif", "tiff"]

const HEADER_FIELDS = new Set([
  "title",
  "artist",
  "album",
  "genre",
  "bpm",
  "key",
  "year",
  "duration",
  "label",
  "remixer",
  "comment",
  "grouping",
  "path",
  "added",
])

const MAJOR_KEY_TO_CAMELOT: Record<string, string> = {
  c: "8B",
  "c#": "3B",
  db: "3B",
  d: "10B",
  "d#": "5B",
  eb: "5B",
  e: "12B",
  f: "7B",
  "f#": "2B",
  gb: "2B",
  g: "9B",
  "g#": "4B",
  ab: "4B",
  a: "11B",
  "a#": "6B",
  bb: "6B",
  b: "1B",
}

const MINOR_KEY_TO_CAMELOT: Record<string, string> = {
  c: "5A",
  "c#": "12A",
  db: "12A",
  d: "7A",
  "d#": "2A",
  eb: "2A",
  e: "9A",
  f: "4A",
  "f#": "11A",
  gb: "11A",
  g: "6A",
  "g#": "1A",
  ab: "1A",
  a: "8A",
  "a#": "3A",
  bb: "3A",
  b: "10A",
}

function extensionOf(fileName: string): string | null {
  const base = basenameOf(fileName).toLowerCase()
  const dot = base.lastIndexOf(".")
  if (dot <= 0 || dot === base.length - 1) return null
  return base.slice(dot + 1)
}

function basenameOf(filePath: string): string {
  const normalized = filePath.replace(/\\/g, "/")
  const parts = normalized.split("/")
  return parts[parts.length - 1] ?? normalized
}

function normalizePath(filePath: string): string {
  return filePath
    .replace(/\\/g, "/")
    .replace(/^\.\//, "")
    .replace(/\/+/g, "/")
    .toLowerCase()
}

function basenameLower(filePath: string): string {
  return basenameOf(filePath).toLowerCase()
}

function fnv1a64Hex(input: string): string {
  const bytes = new TextEncoder().encode(input)
  let low = 0x84222325
  let high = 0xcbf29ce4
  for (let i = 0; i < bytes.length; i++) {
    low = (low ^ bytes[i]) >>> 0
    const product = low * 0x1b3
    const nextLow = product >>> 0
    const carry = Math.floor(product / 0x100000000)
    high = (high * 0x1b3 + Math.imul(low, 0x100) + carry) >>> 0
    low = nextLow
  }
  return high.toString(16).padStart(8, "0") + low.toString(16).padStart(8, "0")
}

function hashSourcePath(filePath: string): string {
  return fnv1a64Hex(normalizePath(filePath))
}

export function isAudioFileName(fileName: string): boolean {
  const ext = extensionOf(fileName)
  return ext !== null && AUDIO_EXTENSIONS.includes(ext)
}

export function isSeratoDatabaseFile(fileName: string, relativePath?: string): boolean {
  const candidate = relativePath ?? fileName
  return basenameOf(candidate).toLowerCase() === "database v2"
}

export function isSupportedMetadataFile(file: { name: string; webkitRelativePath?: string }): boolean {
  const base = basenameOf(file.webkitRelativePath ?? file.name).toLowerCase()

  if (isAudioFileName(file.name)) return false
  if (isSeratoDatabaseFile(file.name, file.webkitRelativePath)) return true

  const ext = extensionOf(file.name)
  if (ext !== null && IMAGE_EXTENSIONS.includes(ext)) return false
  if (SERATO_NOISE_FILES.includes(base)) return false
  if (base.startsWith(".")) return false

  return ext !== null && METADATA_EXTENSIONS.includes(ext)
}

export function normalizeMusicalKeyToCamelot(rawKey?: string | null): string | null {
  if (!rawKey) return null
  const key = rawKey.trim()
  if (!key) return null

  const camelot = key.match(/^(\d{1,2})\s*([ab])$/i)
  if (camelot) {
    const wheel = Number.parseInt(camelot[1], 10)
    if (wheel >= 1 && wheel <= 12) return `${wheel}${camelot[2].toUpperCase()}`
    return null
  }

  const openKey = key.match(/^(\d{1,2})\s*([md])$/i)
  if (openKey) {
    const wheel = Number.parseInt(openKey[1], 10)
    if (wheel >= 1 && wheel <= 12) {
      return `${wheel}${openKey[2].toLowerCase() === "m" ? "A" : "B"}`
    }
    return null
  }

  let normalized = key
    .toLowerCase()
    .replace(/♯/g, "#")
    .replace(/♭/g, "b")
    .replace(/\s+/g, "")

  let minor = false
  if (normalized.endsWith("minor")) {
    minor = true
    normalized = normalized.slice(0, -"minor".length)
  } else if (normalized.endsWith("min")) {
    minor = true
    normalized = normalized.slice(0, -"min".length)
  } else if (normalized.endsWith("major")) {
    normalized = normalized.slice(0, -"major".length)
  } else if (normalized.endsWith("maj")) {
    normalized = normalized.slice(0, -"maj".length)
  } else if (normalized.endsWith("m") && normalized.length > 1) {
    minor = true
    normalized = normalized.slice(0, -1)
  }

  const table = minor ? MINOR_KEY_TO_CAMELOT : MAJOR_KEY_TO_CAMELOT
  return table[normalized] ?? null
}

function normalizeFingerprintPart(value: string): string {
  return value
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
}

export function buildTrackFingerprint(artist: string, title: string): string {
  const normalizedArtist = normalizeFingerprintPart(artist)
  const normalizedTitle = normalizeFingerprintPart(title)
  if (!normalizedArtist && !normalizedTitle) return ""
  return `${normalizedArtist}::${normalizedTitle}`
}

export function extractMetadataFromFilename(filePath: string): ScannedTrackMetadata {
  const normalized = filePath.replace(/\\/g, "/")
  const base = basenameOf(normalized)
  const ext = extensionOf(normalized)
  let stem = ext ? base.slice(0, base.length - ext.length - 1) : base
  stem = stem.replace(/_/g, " ").replace(/\s+/g, " ").trim()
  stem = stem.replace(/^\s*\d{1,3}\s*[-.)]\s*/, "").trim()

  let artist = ""
  let title = stem
  const dashSplit = stem.split(/\s+-\s+/)
  if (dashSplit.length >= 2) {
    artist = dashSplit[0].trim()
    title = dashSplit.slice(1).join(" - ").trim()
  }
  if (!title) title = stem

  return {
    title,
    artist,
    album: null,
    genre: null,
    bpm: null,
    musicalKey: null,
    camelotKey: null,
    year: null,
    durationSeconds: null,
    label: null,
    remixer: null,
    comment: null,
    grouping: null,
    fileExtension: ext,
    sourcePathHash: hashSourcePath(filePath),
    addedAt: null,
  }
}

export function parseCrateHierarchy(fileName: string): { name: string; parentPath: string[] } {
  const normalized = fileName.replace(/\\/g, "/")
  const baseWithExtension = basenameOf(normalized)
  const base = baseWithExtension.replace(/\.(crate|csv|tsv|m3u8|m3u|txt)$/i, "")
  const parts = base
    .split("%%")
    .map((part) => part.trim())
    .filter((part) => part.length > 0)
  if (parts.length === 0) return { name: base.trim() || "Untitled", parentPath: [] }
  return {
    name: parts[parts.length - 1],
    parentPath: parts.slice(0, -1),
  }
}

interface TlvRecord {
  tag: string
  payload: Uint8Array
}

function* iterateTlv(bytes: Uint8Array): Generator<TlvRecord> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let offset = 0
  while (offset + 8 <= bytes.length) {
    const tag = String.fromCharCode(
      bytes[offset],
      bytes[offset + 1],
      bytes[offset + 2],
      bytes[offset + 3],
    )
    const length = view.getUint32(offset + 4, false)
    offset += 8
    if (length > bytes.length - offset) break
    yield { tag, payload: bytes.subarray(offset, offset + length) }
    offset += length
  }
}

function decodeUtf16(payload: Uint8Array): string {
  if (payload.length === 0) return ""
  const sampleLength = Math.min(payload.length, 256)
  let zeroEven = 0
  let zeroOdd = 0
  for (let i = 0; i < sampleLength; i++) {
    if (payload[i] === 0) {
      if (i % 2 === 0) zeroEven++
      else zeroOdd++
    }
  }
  const littleEndian = zeroOdd > 0 && zeroOdd > zeroEven * 2
  const length = payload.length - (payload.length % 2)
  let result = ""
  for (let i = 0; i < length; i += 2) {
    const high = littleEndian ? payload[i + 1] : payload[i]
    const low = littleEndian ? payload[i] : payload[i + 1]
    result += String.fromCharCode((high << 8) | low)
  }
  let end = result.length
  while (end > 0 && result.charCodeAt(end - 1) === 0) {
    end -= 1
  }
  return result.slice(0, end).trim()
}

function parseNumber(value: string): number | null {
  const cleaned = value.trim().replace(/,/g, "")
  if (!cleaned) return null
  const parsed = Number.parseFloat(cleaned)
  return Number.isFinite(parsed) ? parsed : null
}

function parseIntSafe(value: string): number | null {
  const parsed = Number.parseInt(value.trim(), 10)
  return Number.isFinite(parsed) ? parsed : null
}

function parseDurationSeconds(value: string): number | null {
  const trimmed = value.trim()
  if (!trimmed) return null
  if (trimmed.includes(":")) {
    const parts = trimmed.split(":").map((part) => Number.parseFloat(part))
    if (parts.some((part) => !Number.isFinite(part))) return null
    let total = 0
    for (const part of parts) total = total * 60 + part
    return total
  }
  return parseNumber(trimmed)
}

function normalizeDate(value: string): string | null {
  const trimmed = value.trim()
  if (!trimmed) return null
  const match = trimmed.match(/^(\d{4})[/\-.](\d{1,2})[/\-.](\d{1,2})/)
  if (match) {
    const month = match[2].padStart(2, "0")
    const day = match[3].padStart(2, "0")
    return `${match[1]}-${month}-${day}`
  }
  const parsed = Date.parse(trimmed)
  if (!Number.isNaN(parsed)) return new Date(parsed).toISOString()
  return null
}

function trackFromRawPath(rawPath: string): ScannedTrack {
  const derived = extractMetadataFromFilename(rawPath)
  return { ...derived, _rawPath: rawPath }
}

function parseDatabaseTrack(payload: Uint8Array): ScannedTrack {
  let rawPath = ""
  let title = ""
  let artist = ""
  let album = ""
  let genre = ""
  let key = ""
  let label = ""
  let remixer = ""
  let comment = ""
  let grouping = ""
  let bpm: number | null = null
  let durationSeconds: number | null = null
  let year: number | null = null
  let addedAt: string | null = null

  for (const record of iterateTlv(payload)) {
    switch (record.tag) {
      case "pfil":
        rawPath = decodeUtf16(record.payload)
        break
      case "tsng":
        title = decodeUtf16(record.payload)
        break
      case "tart":
        artist = decodeUtf16(record.payload)
        break
      case "talb":
        album = decodeUtf16(record.payload)
        break
      case "tgen":
        genre = decodeUtf16(record.payload)
        break
      case "tbpm":
        bpm = parseNumber(decodeUtf16(record.payload))
        break
      case "tkey":
        key = decodeUtf16(record.payload)
        break
      case "tlen":
        durationSeconds = parseNumber(decodeUtf16(record.payload))
        break
      case "tyr ":
      case "tyr":
        year = parseIntSafe(decodeUtf16(record.payload))
        break
      case "tcom":
      case "tcmt":
        comment = decodeUtf16(record.payload)
        break
      case "tgrp":
        grouping = decodeUtf16(record.payload)
        break
      case "tlbl":
        label = decodeUtf16(record.payload)
        break
      case "trmx":
        remixer = decodeUtf16(record.payload)
        break
      case "uadd":
        addedAt = normalizeDate(decodeUtf16(record.payload))
        break
      default:
        break
    }
  }

  const derived = rawPath ? extractMetadataFromFilename(rawPath) : null

  return {
    title: title || derived?.title || "",
    artist: artist || derived?.artist || "",
    album: album || null,
    genre: genre || null,
    bpm,
    musicalKey: key || null,
    camelotKey: normalizeMusicalKeyToCamelot(key),
    year,
    durationSeconds,
    label: label || null,
    remixer: remixer || null,
    comment: comment || null,
    grouping: grouping || null,
    fileExtension: rawPath ? extensionOf(rawPath) : null,
    sourcePathHash: rawPath ? hashSourcePath(rawPath) : null,
    addedAt,
    _rawPath: rawPath || undefined,
  }
}

export function parseSeratoCrateBytes(
  bytes: Uint8Array,
  fileName: string,
): {
  name: string
  parentPath: string[]
  sourceFileName: string
  tracks: Array<ScannedTrackMetadata & { _rawPath?: string }>
} {
  const hierarchy = parseCrateHierarchy(fileName)
  const tracks: ScannedTrack[] = []

  for (const record of iterateTlv(bytes)) {
    if (record.tag !== "otrk") continue
    let rawPath = ""
    for (const nested of iterateTlv(record.payload)) {
      if (nested.tag === "ptrk") {
        rawPath = decodeUtf16(nested.payload)
        break
      }
    }
    if (rawPath) tracks.push(trackFromRawPath(rawPath))
  }

  return {
    name: hierarchy.name,
    parentPath: hierarchy.parentPath,
    sourceFileName: fileName,
    tracks,
  }
}

export function parseSeratoDatabaseBytes(bytes: Uint8Array): {
  version: string | null
  tracks: Array<ScannedTrackMetadata & { _rawPath?: string }>
  byNormalizedPath: Map<string, ScannedTrackMetadata>
  byBasename: Map<string, ScannedTrackMetadata>
} {
  let version: string | null = null
  const tracks: ScannedTrack[] = []
  const byNormalizedPath = new Map<string, ScannedTrackMetadata>()
  const byBasename = new Map<string, ScannedTrackMetadata>()

  for (const record of iterateTlv(bytes)) {
    if (record.tag === "vrsn") {
      version = decodeUtf16(record.payload)
      continue
    }
    if (record.tag !== "otrk") continue
    const track = parseDatabaseTrack(record.payload)
    tracks.push(track)
    if (track._rawPath) {
      byNormalizedPath.set(normalizePath(track._rawPath), track)
      byBasename.set(basenameLower(track._rawPath), track)
    }
  }

  return { version, tracks, byNormalizedPath, byBasename }
}

function detectDelimiter(text: string, fileName: string): string {
  if (/\.tsv$/i.test(fileName)) return "\t"
  const firstLine = text.split(/\r?\n/).find((line) => line.trim().length > 0) ?? ""
  const tabs = (firstLine.match(/\t/g) ?? []).length
  const commas = (firstLine.match(/,/g) ?? []).length
  const semicolons = (firstLine.match(/;/g) ?? []).length
  if (tabs >= commas && tabs >= semicolons && tabs > 0) return "\t"
  if (semicolons > commas && semicolons > 0) return ";"
  return ","
}

function parseDelimitedRows(text: string, delimiter: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let field = ""
  let inQuotes = false

  for (let i = 0; i < text.length; i++) {
    const char = text[i]
    if (inQuotes) {
      if (char === '"') {
        if (text[i + 1] === '"') {
          field += '"'
          i++
        } else {
          inQuotes = false
        }
      } else {
        field += char
      }
    } else if (char === '"') {
      inQuotes = true
    } else if (char === delimiter) {
      row.push(field)
      field = ""
    } else if (char === "\n") {
      row.push(field)
      rows.push(row)
      row = []
      field = ""
    } else if (char !== "\r") {
      field += char
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field)
    rows.push(row)
  }

  return rows.filter((cells) => cells.some((cell) => cell.trim().length > 0))
}

function canonicalHeader(header: string): string {
  const normalized = header.toLowerCase().replace(/[\s_-]+/g, "")
  if (["title", "song", "songtitle", "track", "trackname", "name"].includes(normalized)) return "title"
  if (["artist", "artists"].includes(normalized)) return "artist"
  if (normalized === "album") return "album"
  if (normalized === "genre") return "genre"
  if (["bpm", "tempo"].includes(normalized)) return "bpm"
  if (["key", "musicalkey"].includes(normalized)) return "key"
  if (normalized === "year") return "year"
  if (["duration", "length", "time", "durationseconds"].includes(normalized)) return "duration"
  if (normalized === "label") return "label"
  if (["remixer", "remix", "remixerartist"].includes(normalized)) return "remixer"
  if (["comment", "comments", "notes"].includes(normalized)) return "comment"
  if (["grouping", "group"].includes(normalized)) return "grouping"
  if (["path", "location", "file", "filename", "filepath", "url"].includes(normalized)) return "path"
  if (["added", "dateadded", "addedat"].includes(normalized)) return "added"
  return normalized
}

function trackFromRecord(record: Record<string, string>): ScannedTrack | null {
  const path = record.path
  const derived = path ? extractMetadataFromFilename(path) : null
  const title = record.title || derived?.title || ""
  const artist = record.artist || derived?.artist || ""
  if (!title && !artist && !path) return null

  const key = record.key ?? ""

  return {
    title,
    artist,
    album: record.album || null,
    genre: record.genre || null,
    bpm: parseNumber(record.bpm ?? ""),
    musicalKey: key || null,
    camelotKey: normalizeMusicalKeyToCamelot(key),
    year: parseIntSafe(record.year ?? ""),
    durationSeconds: parseDurationSeconds(record.duration ?? ""),
    label: record.label || null,
    remixer: record.remixer || null,
    comment: record.comment || null,
    grouping: record.grouping || null,
    fileExtension: path ? extensionOf(path) : null,
    sourcePathHash: path ? hashSourcePath(path) : null,
    addedAt: normalizeDate(record.added ?? ""),
    ...(path ? { _rawPath: path } : {}),
  }
}

export function parseCsvCrateText(text: string, fileName: string): ScannedCrate {
  const hierarchy = parseCrateHierarchy(fileName)
  const delimiter = detectDelimiter(text, fileName)
  const rows = parseDelimitedRows(text, delimiter)
  const tracks: ScannedTrack[] = []

  if (rows.length === 0) {
    return { ...hierarchy, source: "csv", sourceFileName: fileName, tracks }
  }

  const header = rows[0].map(canonicalHeader)
  const hasHeader = header.some((field) => HEADER_FIELDS.has(field))
  const dataRows = hasHeader ? rows.slice(1) : rows

  if (hasHeader) {
    for (const cells of dataRows) {
      const record: Record<string, string> = {}
      header.forEach((field, index) => {
        record[field] = (cells[index] ?? "").trim()
      })
      const track = trackFromRecord(record)
      if (track) tracks.push(track)
    }
  } else {
    for (const cells of dataRows) {
      const rawPath = cells.find((cell) => cell.trim().length > 0)?.trim()
      if (!rawPath) continue
      tracks.push(trackFromRawPath(rawPath))
    }
  }

  return { ...hierarchy, source: "csv", sourceFileName: fileName, tracks }
}

export function parseM3uCrateText(text: string, fileName: string): ScannedCrate {
  const hierarchy = parseCrateHierarchy(fileName)
  const tracks: ScannedTrack[] = []

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || line.startsWith("#")) continue
    tracks.push(trackFromRawPath(line))
  }

  return { ...hierarchy, source: "m3u", sourceFileName: fileName, tracks }
}

function mergeDatabases(existing: ParsedDatabase | null, next: ParsedDatabase): ParsedDatabase {
  if (!existing) return next
  const byNormalizedPath = new Map(existing.byNormalizedPath)
  const byBasename = new Map(existing.byBasename)
  for (const [key, value] of next.byNormalizedPath) {
    if (!byNormalizedPath.has(key)) byNormalizedPath.set(key, value)
  }
  for (const [key, value] of next.byBasename) {
    if (!byBasename.has(key)) byBasename.set(key, value)
  }
  return {
    version: existing.version ?? next.version,
    tracks: [...existing.tracks, ...next.tracks],
    byNormalizedPath,
    byBasename,
  }
}

function findDatabaseMatch(rawPath: string | undefined, database: ParsedDatabase): ScannedTrackMetadata | undefined {
  if (!rawPath) return undefined
  return database.byNormalizedPath.get(normalizePath(rawPath)) ?? database.byBasename.get(basenameLower(rawPath))
}

function mergeTracks(crateTrack: ScannedTrack, databaseTrack: ScannedTrackMetadata): ScannedTrack {
  return {
    ...crateTrack,
    title: databaseTrack.title || crateTrack.title,
    artist: databaseTrack.artist || crateTrack.artist,
    album: databaseTrack.album ?? crateTrack.album,
    genre: databaseTrack.genre ?? crateTrack.genre,
    bpm: databaseTrack.bpm ?? crateTrack.bpm,
    musicalKey: databaseTrack.musicalKey ?? crateTrack.musicalKey,
    camelotKey: databaseTrack.camelotKey ?? crateTrack.camelotKey,
    year: databaseTrack.year ?? crateTrack.year,
    durationSeconds: databaseTrack.durationSeconds ?? crateTrack.durationSeconds,
    label: databaseTrack.label ?? crateTrack.label,
    remixer: databaseTrack.remixer ?? crateTrack.remixer,
    comment: databaseTrack.comment ?? crateTrack.comment,
    grouping: databaseTrack.grouping ?? crateTrack.grouping,
    fileExtension: crateTrack.fileExtension ?? databaseTrack.fileExtension,
    sourcePathHash: crateTrack.sourcePathHash ?? databaseTrack.sourcePathHash,
    addedAt: databaseTrack.addedAt ?? crateTrack.addedAt,
    _rawPath: crateTrack._rawPath,
  }
}

function stripInternal(track: ScannedTrack): ScannedTrackMetadata {
  const copy: ScannedTrack = { ...track }
  delete copy._rawPath
  return copy
}

function totalTracks(crates: ScannedCrate[]): number {
  return crates.reduce((sum, crate) => sum + crate.tracks.length, 0)
}

function topEntries(counts: Map<string, number>, limit: number): Array<[string, number]> {
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, limit)
}

function buildStats(crates: ScannedCrate[]): SeratoScanResult["stats"] {
  let trackCount = 0
  let estimatedConnections = 0
  const fingerprints = new Set<string>()
  const genreCounts = new Map<string, number>()
  const artistCounts = new Map<string, number>()
  const bpms: number[] = []

  for (const crate of crates) {
    const count = crate.tracks.length
    trackCount += count
    if (crate.source !== "serato_library") {
      estimatedConnections += (count * (count - 1)) / 2
    }
    for (const track of crate.tracks) {
      const fingerprint = buildTrackFingerprint(track.artist, track.title)
      const identity = fingerprint || track.sourcePathHash || `${crate.source}:${crate.name}:${track.title}`
      fingerprints.add(identity)
      if (track.genre) genreCounts.set(track.genre, (genreCounts.get(track.genre) ?? 0) + 1)
      if (track.artist) artistCounts.set(track.artist, (artistCounts.get(track.artist) ?? 0) + 1)
      if (typeof track.bpm === "number" && Number.isFinite(track.bpm) && track.bpm > 0) bpms.push(track.bpm)
    }
  }

  let avgBpm: number | null = null
  let bpmRange: { min: number; max: number } | null = null
  if (bpms.length > 0) {
    let sum = 0
    let min = bpms[0]
    let max = bpms[0]
    for (const bpm of bpms) {
      sum += bpm
      if (bpm < min) min = bpm
      if (bpm > max) max = bpm
    }
    avgBpm = Math.round((sum / bpms.length) * 100) / 100
    bpmRange = { min: Math.round(min * 100) / 100, max: Math.round(max * 100) / 100 }
  }

  return {
    crateCount: crates.length,
    trackCount,
    uniqueTrackCount: fingerprints.size,
    avgBpm,
    bpmRange,
    topGenres: topEntries(genreCounts, 8).map(([genre, count]) => ({ genre, count })),
    topArtists: topEntries(artistCounts, 8).map(([artist, count]) => ({ artist, count })),
    estimatedConnections: Math.round(estimatedConnections),
  }
}

function determineSource(crates: ScannedCrate[]): SeratoScanResult["source"] {
  let hasSerato = false
  let hasCsv = false
  let hasM3u = false
  for (const crate of crates) {
    if (crate.source === "serato_crate" || crate.source === "serato_library") hasSerato = true
    else if (crate.source === "csv" || crate.source === "tracklist") hasCsv = true
    else if (crate.source === "m3u") hasM3u = true
  }
  const kinds = Number(hasSerato) + Number(hasCsv) + Number(hasM3u)
  if (kinds > 1) return "mixed"
  if (hasSerato) return "serato"
  if (hasCsv) return "csv"
  if (hasM3u) return "m3u"
  return "serato"
}

function yieldToUi(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0))
}

export async function scanSeratoFiles(
  files: File[],
  onProgress?: (progress: ScanProgress) => void,
): Promise<SeratoScanResult> {
  const fileNames = files.map((file) => file.name)
  const databaseFiles: File[] = []
  const crateFiles: File[] = []
  const csvFiles: File[] = []
  const m3uFiles: File[] = []
  const textFiles: File[] = []
  const warnings: string[] = []

  let skippedAudioFiles = 0
  let skippedUnsupportedFiles = 0
  let processedFiles = 0
  let hasDatabaseV2 = false

  const report = (
    stage: ScanStage,
    message: string,
    percent: number,
    currentFile: string | null,
    cratesFound: number,
    tracksFound: number,
  ) => {
    if (!onProgress) return
    onProgress({
      stage,
      message,
      percent: Math.max(0, Math.min(100, Math.round(percent))),
      filesProcessed: processedFiles,
      totalFiles: files.length,
      currentFile,
      cratesFound,
      tracksFound,
      skippedAudioFiles,
      hasDatabaseV2,
    })
  }

  report("discovering", "Inspecting uploaded files", 1, null, 0, 0)

  for (const file of files) {
    if (isAudioFileName(file.name)) {
      skippedAudioFiles++
      continue
    }
    if (isSeratoDatabaseFile(file.name, file.webkitRelativePath)) {
      databaseFiles.push(file)
      continue
    }
    const lower = file.name.toLowerCase()
    if (lower.endsWith(".crate")) {
      crateFiles.push(file)
      continue
    }
    if (lower.endsWith(".csv") || lower.endsWith(".tsv")) {
      csvFiles.push(file)
      continue
    }
    if (lower.endsWith(".m3u") || lower.endsWith(".m3u8")) {
      m3uFiles.push(file)
      continue
    }
    if (lower.endsWith(".txt") && isSupportedMetadataFile(file)) {
      textFiles.push(file)
      continue
    }
    if (isSupportedMetadataFile(file)) continue
    skippedUnsupportedFiles++
  }

  hasDatabaseV2 = databaseFiles.length > 0

  report(
    "discovering",
    `Found ${databaseFiles.length} database, ${crateFiles.length} crate, ${csvFiles.length + m3uFiles.length + textFiles.length} playlist file(s)`,
    4,
    null,
    0,
    0,
  )

  let database: ParsedDatabase | null = null

  if (databaseFiles.length > 0) {
    report("reading_database", "Reading database V2", 8, databaseFiles[0].name, 0, 0)
    for (let index = 0; index < databaseFiles.length; index++) {
      const file = databaseFiles[index]
      try {
        const bytes = new Uint8Array(await file.arrayBuffer())
        const parsed = parseSeratoDatabaseBytes(bytes)
        database = mergeDatabases(database, parsed)
        if (parsed.tracks.length > 0) hasDatabaseV2 = true
        if (!parsed.version && parsed.tracks.length === 0) {
          warnings.push(`${file.name} did not contain any readable tracks.`)
        }
      } catch {
        warnings.push(`Could not read ${file.name}.`)
      }
      processedFiles++
      const percent = 8 + ((index + 1) / databaseFiles.length) * 7
      report(
        "reading_database",
        `Read ${file.name}`,
        percent,
        file.name,
        0,
        database ? database.tracks.length : 0,
      )
      await yieldToUi()
    }
  }

  const crates: ScannedCrate[] = []
  const metadataFileCount = crateFiles.length + csvFiles.length + m3uFiles.length + textFiles.length
  let parsedFiles = 0

  const parsingPercent = () => {
    if (metadataFileCount === 0) return 78
    return 18 + (parsedFiles / metadataFileCount) * 60
  }

  report("parsing_crates", "Parsing crate files", 18, null, 0, 0)

  for (const file of crateFiles) {
    report("parsing_crates", `Parsing ${file.name}`, parsingPercent(), file.name, crates.length, totalTracks(crates))
    try {
      const bytes = new Uint8Array(await file.arrayBuffer())
      const parsed = parseSeratoCrateBytes(bytes, file.name)
      crates.push({
        name: parsed.name,
        parentPath: parsed.parentPath,
        source: "serato_crate",
        sourceFileName: parsed.sourceFileName,
        tracks: parsed.tracks,
      })
    } catch {
      warnings.push(`Could not parse crate ${file.name}.`)
    }
    parsedFiles++
    processedFiles++
    report("parsing_crates", `Parsed ${file.name}`, parsingPercent(), file.name, crates.length, totalTracks(crates))
    await yieldToUi()
  }

  for (const file of csvFiles) {
    report("parsing_crates", `Parsing ${file.name}`, parsingPercent(), file.name, crates.length, totalTracks(crates))
    try {
      const text = await file.text()
      crates.push(parseCsvCrateText(text, file.name))
    } catch {
      warnings.push(`Could not parse ${file.name}.`)
    }
    parsedFiles++
    processedFiles++
    report("parsing_crates", `Parsed ${file.name}`, parsingPercent(), file.name, crates.length, totalTracks(crates))
    await yieldToUi()
  }

  for (const file of m3uFiles) {
    report("parsing_crates", `Parsing ${file.name}`, parsingPercent(), file.name, crates.length, totalTracks(crates))
    try {
      const text = await file.text()
      crates.push(parseM3uCrateText(text, file.name))
    } catch {
      warnings.push(`Could not parse ${file.name}.`)
    }
    parsedFiles++
    processedFiles++
    report("parsing_crates", `Parsed ${file.name}`, parsingPercent(), file.name, crates.length, totalTracks(crates))
    await yieldToUi()
  }

  for (const file of textFiles) {
    report("parsing_crates", `Parsing ${file.name}`, parsingPercent(), file.name, crates.length, totalTracks(crates))
    try {
      const text = await file.text()
      const firstLine = text.split(/\r?\n/).find((line) => line.trim().length > 0) ?? ""
      const looksDelimited = /[,;\t]/.test(firstLine)
      if (looksDelimited) {
        const crate = parseCsvCrateText(text, file.name)
        crate.source = "tracklist"
        crates.push(crate)
      } else {
        const crate = parseM3uCrateText(text, file.name)
        crate.source = "tracklist"
        crates.push(crate)
      }
    } catch {
      warnings.push(`Could not parse ${file.name}.`)
    }
    parsedFiles++
    processedFiles++
    report("parsing_crates", `Parsed ${file.name}`, parsingPercent(), file.name, crates.length, totalTracks(crates))
    await yieldToUi()
  }

  if (database && database.tracks.length > 0) {
    crates.push({
      name: "Serato Library",
      parentPath: [],
      source: "serato_library",
      sourceFileName: databaseFiles[0]?.name ?? "database V2",
      tracks: database.tracks.map((track) => ({ ...track })),
    })
  }

  report("enriching", "Matching Serato database metadata", 82, null, crates.length, totalTracks(crates))

  for (const crate of crates) {
    if (crate.source !== "serato_library" && database) {
      const activeDatabase = database
      crate.tracks = (crate.tracks as ScannedTrack[]).map((track) => {
        const match = findDatabaseMatch(track._rawPath, activeDatabase)
        return match ? mergeTracks(track, match) : track
      })
    }
    await yieldToUi()
  }

  report("analyzing", "Computing library insights", 92, null, crates.length, totalTracks(crates))

  const sanitizedCrates: ScannedCrate[] = crates.map((crate) => ({
    ...crate,
    tracks: (crate.tracks as ScannedTrack[]).map(stripInternal),
  }))
  const stats = buildStats(sanitizedCrates)

  if (!hasDatabaseV2 && (crateFiles.length > 0 || csvFiles.length > 0 || m3uFiles.length > 0)) {
    warnings.push("database V2 was not included; BPM, key, and genre enrichment may be incomplete.")
  }
  if (sanitizedCrates.length === 0) {
    warnings.push("No supported crate or library files were found.")
  }
  if (skippedUnsupportedFiles > 0) {
    warnings.push(`${skippedUnsupportedFiles} unsupported file(s) were skipped.`)
  }

  await yieldToUi()

  const result: SeratoScanResult = {
    source: determineSource(sanitizedCrates),
    fileNames,
    crates: sanitizedCrates,
    skippedAudioFiles,
    skippedUnsupportedFiles,
    hasDatabaseV2,
    stats,
    warnings,
  }

  report("complete", "Scan complete", 100, null, stats.crateCount, stats.trackCount)

  return result
}

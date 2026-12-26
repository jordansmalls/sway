import type { CrateSource, LibraryImportSource } from "@/api/library"

export type DjPlatform = "serato" | "rekordbox" | "virtualdj"

export type ImportedCrateSource = CrateSource

export type XmlDjFormat =
  | "rekordbox_xml"
  | "virtualdj_database"
  | "virtualdj_folder"
  | "virtualdj_filter_folder"
  | "unknown"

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
  hasLibraryDatabase?: boolean
  detectedPlatforms?: DjPlatform[]
}

export interface DjLibraryScanResult {
  source: LibraryImportSource
  detectedPlatforms: DjPlatform[]
  fileNames: string[]
  crates: ScannedCrate[]
  skippedAudioFiles: number
  skippedUnsupportedFiles: number
  hasDatabaseV2: boolean
  hasRekordboxXml: boolean
  hasVirtualDjDatabase: boolean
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

export type SeratoScanResult = DjLibraryScanResult

export interface ScanDjLibraryOptions {
  onProgress?: (progress: ScanProgress) => void
  sourceHint?: DjPlatform | "auto"
  relativePaths?: WeakMap<File, string>
}

type ScannedTrack = ScannedTrackMetadata & { _rawPath?: string }

interface ParsedDatabaseIndex {
  version: string | null
  tracks: ScannedTrack[]
  byNormalizedPath: Map<string, ScannedTrackMetadata>
  byStrippedPath: Map<string, ScannedTrackMetadata>
  byBasename: Map<string, ScannedTrackMetadata>
}

interface XmlTagToken {
  kind: "open" | "close" | "self"
  name: string
  lowerName: string
  attrs: Record<string, string>
  start: number
  end: number
}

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

const METADATA_EXTENSIONS = [
  "crate",
  "xml",
  "vdjfolder",
  "csv",
  "tsv",
  "m3u",
  "m3u8",
  "txt",
]

const NOISE_FILES = [
  "history.session",
  "neworder.pref",
  "settings.xml",
  "options.xml",
  "database.xml.bak",
]

const ENCRYPTED_REKORDBOX_FILES = [
  "master.db",
  "master.backup.db",
  "datafile.edb",
  "export.pdb",
  "exportext.pdb",
]

const IMAGE_EXTENSIONS = [
  "png",
  "jpg",
  "jpeg",
  "gif",
  "bmp",
  "webp",
  "heic",
  "tif",
  "tiff",
]

const FULL_LIBRARY_SOURCES = new Set<ImportedCrateSource>([
  "serato_library",
  "rekordbox_library",
  "virtualdj_library",
])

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
]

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

export function isFullLibraryCrateSource(source: ImportedCrateSource): boolean {
  return FULL_LIBRARY_SOURCES.has(source)
}

function extensionOf(fileName: string): string | null {
  if (!fileName || /^[a-z]+:\/\//i.test(fileName)) return null
  const base = basenameOf(fileName).toLowerCase()
  const dot = base.lastIndexOf(".")
  if (dot <= 0 || dot === base.length - 1) return null
  const ext = base.slice(dot + 1)
  return ext.length <= 10 ? ext : null
}

function extensionFromKind(kind: string | undefined): string | null {
  if (!kind) return null
  for (const [pattern, ext] of KIND_TO_EXTENSION) {
    if (pattern.test(kind)) return ext
  }
  return null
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

function stripDriveAndLeadingSlash(filePath: string): string {
  return normalizePath(filePath)
    .replace(/^[a-z]:/, "")
    .replace(/^\/+/, "")
    .replace(/\/+$/, "")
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

export function decodeTextBytes(bytes: Uint8Array): string {
  if (bytes.length === 0) return ""
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return new TextDecoder("utf-16le").decode(bytes.subarray(2))
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return new TextDecoder("utf-16be").decode(bytes.subarray(2))
  }
  if (
    bytes.length >= 3 &&
    bytes[0] === 0xef &&
    bytes[1] === 0xbb &&
    bytes[2] === 0xbf
  ) {
    return new TextDecoder("utf-8").decode(bytes.subarray(3))
  }
  return new TextDecoder("utf-8").decode(bytes)
}

async function readFileTextSafe(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer())
  return decodeTextBytes(bytes)
}

export function isAudioFileName(fileName: string): boolean {
  const ext = extensionOf(fileName)
  return ext !== null && AUDIO_EXTENSIONS.includes(ext)
}

export function isSeratoDatabaseFile(
  fileName: string,
  relativePath?: string
): boolean {
  const candidate = relativePath ?? fileName
  return basenameOf(candidate).toLowerCase() === "database v2"
}

export function isEncryptedRekordboxDatabaseFile(
  fileName: string,
  relativePath?: string
): boolean {
  const base = basenameOf(relativePath ?? fileName).toLowerCase()
  return ENCRYPTED_REKORDBOX_FILES.includes(base)
}

export function isSupportedMetadataFile(file: {
  name: string
  webkitRelativePath?: string
}): boolean {
  const base = basenameOf(file.webkitRelativePath ?? file.name).toLowerCase()

  if (isAudioFileName(file.name)) return false
  if (isSeratoDatabaseFile(file.name, file.webkitRelativePath)) return true

  const ext = extensionOf(file.name)
  if (ext !== null && IMAGE_EXTENSIONS.includes(ext)) return false
  if (NOISE_FILES.includes(base)) return false
  if (base.startsWith(".")) return false

  return ext !== null && METADATA_EXTENSIONS.includes(ext)
}

export function normalizeMusicalKeyToCamelot(
  rawKey?: string | null
): string | null {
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
  } else if (normalized.endsWith("-") && normalized.length > 1) {
    minor = true
    normalized = normalized.slice(0, -1)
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

export function extractMetadataFromFilename(
  filePath: string
): ScannedTrackMetadata {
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

export function parseCrateHierarchy(fileName: string): {
  name: string
  parentPath: string[]
} {
  const normalized = fileName.replace(/\\/g, "/")
  const baseWithExtension = basenameOf(normalized)
  const base = baseWithExtension.replace(
    /\.(crate|vdjfolder|xml|csv|tsv|m3u8|m3u|txt)$/i,
    ""
  )
  const parts = base
    .split("%%")
    .map((part) => part.trim())
    .filter((part) => part.length > 0)
  if (parts.length === 0) {
    return { name: base.trim() || "Untitled", parentPath: [] }
  }
  return {
    name: parts[parts.length - 1],
    parentPath: parts.slice(0, -1),
  }
}

export function extractVirtualDjParentPath(
  fileName: string,
  relativePath?: string
): { name: string; parentPath: string[] } {
  const candidate = (relativePath || fileName)
    .replace(/\\/g, "/")
    .replace(/^\/+/, "")
  const segments = candidate.split("/").filter((segment) => segment.length > 0)
  const rawFile = segments[segments.length - 1] ?? basenameOf(fileName)
  const name =
    rawFile.replace(/\.(vdjfolder|m3u8|m3u|xml)$/i, "").trim() || "Untitled"

  let dirSegments = segments.slice(0, -1)
  const anchorIndex = dirSegments.findIndex((segment) => {
    const lower = segment.toLowerCase()
    return (
      lower === "folders" || lower === "playlists" || lower === "my lists"
    )
  })
  if (anchorIndex >= 0) {
    dirSegments = dirSegments.slice(anchorIndex + 1)
  } else if (
    dirSegments.length > 0 &&
    dirSegments[0]?.toLowerCase() === "virtualdj"
  ) {
    dirSegments = dirSegments.slice(1)
  }

  return {
    name,
    parentPath: dirSegments
      .map((segment) => segment.trim())
      .filter((segment) => segment.length > 0),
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
      bytes[offset + 3]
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

function parseBpmValue(value: string | number | null | undefined): number | null {
  if (value == null) return null
  const parsed =
    typeof value === "number"
      ? value
      : Number.parseFloat(
          String(value)
            .replace(/[^0-9.,-]/g, "")
            .replace(/,/g, ".")
        )
  if (!Number.isFinite(parsed) || parsed < 30 || parsed > 300) return null
  return Math.round(parsed * 100) / 100
}

/**
 * VirtualDJ stores beat duration in seconds (`60 / BPM`, typically 0.2..2.0) in `<Scan Bpm>`
 * and sometimes `<Tags Bpm>`, while also using direct BPM (30..300) in `#EXTVDJ` / tags.
 */
export function parseVirtualDjBpm(
  value: string | number | null | undefined
): number | null {
  if (value == null) return null
  const direct = parseBpmValue(value)
  if (direct !== null) return direct

  const parsed =
    typeof value === "number"
      ? value
      : Number.parseFloat(
          String(value)
            .replace(/[^0-9.,-]/g, "")
            .replace(/,/g, ".")
        )
  if (!Number.isFinite(parsed) || parsed <= 0) return null
  if (parsed >= 0.2 && parsed <= 2.0) {
    return parseBpmValue(60 / parsed)
  }
  return null
}

function parseIntSafe(value: string): number | null {
  const parsed = Number.parseInt(value.trim(), 10)
  return Number.isFinite(parsed) ? parsed : null
}

function parseYearSafe(value: string | undefined): number | null {
  if (!value) return null
  const match = value.match(/\b(\d{4})\b/)
  if (!match) return null
  const year = Number.parseInt(match[1], 10)
  if (!Number.isInteger(year) || year < 1900 || year > 2100) return null
  return year
}

function parseDurationSeconds(value: string | undefined): number | null {
  if (!value) return null
  const trimmed = value.trim()
  if (!trimmed) return null
  if (trimmed.includes(":")) {
    const parts = trimmed.split(":").map((part) => Number.parseFloat(part))
    if (parts.some((part) => !Number.isFinite(part) || part < 0)) return null
    let total = 0
    for (const part of parts) total = total * 60 + part
    return total > 0 ? Math.round(total) : null
  }
  const parsed = parseNumber(trimmed)
  return parsed !== null && parsed > 0 ? Math.round(parsed) : null
}

function normalizeDate(value: string | undefined): string | null {
  if (!value) return null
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

function normalizeUnixSecondsDate(value: string | undefined): string | null {
  if (!value) return null
  const seconds = Number.parseFloat(value.trim())
  if (!Number.isFinite(seconds) || seconds <= 0) return null
  const date = new Date(seconds * 1000)
  return Number.isNaN(date.getTime()) ? null : date.toISOString()
}

function decodeXmlEntities(input: string): string {
  if (!input || !input.includes("&")) return input
  return input.replace(
    /&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g,
    (match, entity: string) => {
      switch (entity) {
        case "amp":
          return "&"
        case "lt":
          return "<"
        case "gt":
          return ">"
        case "quot":
          return '"'
        case "apos":
          return "'"
        default: {
          if (entity.startsWith("#x") || entity.startsWith("#X")) {
            const code = Number.parseInt(entity.slice(2), 16)
            return Number.isFinite(code) && code > 0 && code <= 0x10ffff
              ? String.fromCodePoint(code)
              : match
          }
          if (entity.startsWith("#")) {
            const code = Number.parseInt(entity.slice(1), 10)
            return Number.isFinite(code) && code > 0 && code <= 0x10ffff
              ? String.fromCodePoint(code)
              : match
          }
          return match
        }
      }
    }
  )
}

function parseXmlAttributes(attrSource: string): Record<string, string> {
  const attrs: Record<string, string> = {}
  let i = 0
  const len = attrSource.length

  while (i < len) {
    while (i < len && /\s/.test(attrSource[i])) i++
    if (i >= len) break

    const nameStart = i
    while (i < len && !/[\s=/>]/.test(attrSource[i])) i++
    const name = attrSource.slice(nameStart, i)
    if (!name) {
      i++
      continue
    }

    while (i < len && /\s/.test(attrSource[i])) i++
    if (attrSource[i] !== "=") continue
    i++

    while (i < len && /\s/.test(attrSource[i])) i++
    if (i >= len) break

    const quote = attrSource[i]
    let rawValue: string
    if (quote === '"' || quote === "'") {
      i++
      const valStart = i
      while (i < len && attrSource[i] !== quote) i++
      rawValue = attrSource.slice(valStart, i)
      if (i < len && attrSource[i] === quote) i++
    } else {
      const valStart = i
      while (i < len && !/[\s/>]/.test(attrSource[i])) i++
      rawValue = attrSource.slice(valStart, i)
    }

    attrs[name.toLowerCase()] = decodeXmlEntities(rawValue)
  }

  return attrs
}

function* scanXmlTags(xml: string): Generator<XmlTagToken> {
  const len = xml.length
  let i = 0

  while (i < len) {
    const lt = xml.indexOf("<", i)
    if (lt < 0) break

    if (xml.startsWith("<!--", lt)) {
      const endComment = xml.indexOf("-->", lt + 4)
      i = endComment >= 0 ? endComment + 3 : len
      continue
    }
    if (xml.startsWith("<![CDATA[", lt)) {
      const endCdata = xml.indexOf("]]>", lt + 9)
      i = endCdata >= 0 ? endCdata + 3 : len
      continue
    }
    if (xml[lt + 1] === "?" || xml[lt + 1] === "!") {
      const gt = xml.indexOf(">", lt + 2)
      i = gt >= 0 ? gt + 1 : len
      continue
    }

    let j = lt + 1
    let quote: string | null = null
    while (j < len) {
      const ch = xml[j]
      if (quote) {
        if (ch === quote) quote = null
      } else if (ch === '"' || ch === "'") {
        quote = ch
      } else if (ch === ">") {
        break
      }
      j++
    }

    if (j >= len) break

    const inner = xml.slice(lt + 1, j).trim()
    i = j + 1
    if (!inner) continue

    if (inner.startsWith("/")) {
      const closeName = inner.slice(1).trim().split(/\s+/)[0] ?? ""
      if (!closeName) continue
      yield {
        kind: "close",
        name: closeName,
        lowerName: closeName.toLowerCase(),
        attrs: {},
        start: lt,
        end: j + 1,
      }
      continue
    }

    const isSelfClosing = inner.endsWith("/")
    const body = isSelfClosing ? inner.slice(0, -1).trim() : inner
    const spaceIdx = body.search(/\s/)
    const name = spaceIdx >= 0 ? body.slice(0, spaceIdx) : body
    const attrSource = spaceIdx >= 0 ? body.slice(spaceIdx + 1) : ""
    if (!name) continue

    yield {
      kind: isSelfClosing ? "self" : "open",
      name,
      lowerName: name.toLowerCase(),
      attrs: attrSource ? parseXmlAttributes(attrSource) : {},
      start: lt,
      end: j + 1,
    }
  }
}

export function detectXmlDjFormat(xml: string): XmlDjFormat {
  const sample = xml.slice(0, 4096)
  if (/<DJ_PLAYLISTS\b/i.test(sample)) return "rekordbox_xml"
  if (/<VirtualDJ_Database\b/i.test(sample)) return "virtualdj_database"
  if (/<VirtualFolder\b/i.test(sample)) return "virtualdj_folder"
  if (/<FilterFolder\b/i.test(sample)) return "virtualdj_filter_folder"
  return "unknown"
}

export function decodeRekordboxLocation(rawLocation: string): string {
  if (!rawLocation) return ""
  let cleaned = rawLocation.trim()
  cleaned = cleaned.replace(/^file:\/\/localhost(?=\/)/i, "")
  cleaned = cleaned.replace(/^file:\/\/(?=\/)/i, "")
  if (/^\/[A-Za-z]:\//.test(cleaned)) {
    cleaned = cleaned.slice(1)
  }
  try {
    return decodeURIComponent(cleaned)
  } catch {
    return cleaned.replace(/%([0-9A-Fa-f]{2})/g, (_, hex: string) =>
      String.fromCharCode(Number.parseInt(hex, 16))
    )
  }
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
        durationSeconds = parseDurationSeconds(decodeUtf16(record.payload))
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
  fileName: string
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

export function parseRekordboxXmlText(
  xml: string,
  fileName = "rekordbox.xml"
): {
  productName: string | null
  productVersion: string | null
  collectionTracks: Array<ScannedTrackMetadata & { _rawPath?: string }>
  playlists: Array<
    Omit<ScannedCrate, "tracks"> & {
      tracks: Array<ScannedTrackMetadata & { _rawPath?: string }>
    }
  >
  byTrackId: Map<string, ScannedTrack>
  byNormalizedPath: Map<string, ScannedTrackMetadata>
  byBasename: Map<string, ScannedTrackMetadata>
} {
  let productName: string | null = null
  let productVersion: string | null = null
  const collectionTracks: ScannedTrack[] = []
  const byTrackId = new Map<string, ScannedTrack>()
  const byNormalizedPath = new Map<string, ScannedTrackMetadata>()
  const byStrippedPath = new Map<string, ScannedTrack>()
  const byBasename = new Map<string, ScannedTrackMetadata>()
  const byRawLocation = new Map<string, ScannedTrack>()
  const playlists: Array<
    Omit<ScannedCrate, "tracks"> & { tracks: ScannedTrack[] }
  > = []

  let inCollection = false
  let inPlaylists = false

  interface PlaylistNode {
    type: "folder" | "playlist"
    name: string
    keyType: "id" | "location"
    isRoot: boolean
    tracks: ScannedTrack[]
  }

  const nodeStack: PlaylistNode[] = []
  const sourceFileName = basenameOf(fileName) || "rekordbox.xml"

  const finalizePlaylist = (node: PlaylistNode) => {
    if (node.type !== "playlist" || node.tracks.length === 0) return
    const parentPath = nodeStack
      .filter(
        (ancestor) => ancestor.type === "folder" && !ancestor.isRoot && ancestor.name
      )
      .map((ancestor) => ancestor.name)
    playlists.push({
      name: node.name || "Untitled Playlist",
      parentPath,
      source: "rekordbox_playlist",
      sourceFileName,
      tracks: node.tracks,
    })
  }

  for (const token of scanXmlTags(xml)) {
    if (token.kind === "close") {
      if (token.lowerName === "collection") {
        inCollection = false
      } else if (token.lowerName === "playlists") {
        while (nodeStack.length > 0) {
          const popped = nodeStack.pop()
          if (popped) finalizePlaylist(popped)
        }
        inPlaylists = false
      } else if (token.lowerName === "node" && inPlaylists) {
        const popped = nodeStack.pop()
        if (popped) finalizePlaylist(popped)
      }
      continue
    }

    if (token.lowerName === "product") {
      productName = token.attrs.name?.trim() || productName
      productVersion = token.attrs.version?.trim() || productVersion
      continue
    }

    if (token.lowerName === "collection") {
      if (token.kind === "open") inCollection = true
      continue
    }

    if (token.lowerName === "playlists") {
      if (token.kind === "open") inPlaylists = true
      continue
    }

    if (inCollection && token.lowerName === "track") {
      const rawLocation = token.attrs.location ?? ""
      const decodedPath = rawLocation
        ? decodeRekordboxLocation(rawLocation)
        : ""
      const derived = decodedPath
        ? extractMetadataFromFilename(decodedPath)
        : null
      const rawKey = token.attrs.tonality?.trim() || ""
      const title = token.attrs.name?.trim() || derived?.title || ""
      const artist = token.attrs.artist?.trim() || derived?.artist || ""
      if (!title && !artist && !decodedPath) continue

      const track: ScannedTrack = {
        title: title || "Untitled",
        artist,
        album: token.attrs.album?.trim() || null,
        genre: token.attrs.genre?.trim() || null,
        bpm: parseBpmValue(token.attrs.averagebpm),
        musicalKey: rawKey || null,
        camelotKey: normalizeMusicalKeyToCamelot(rawKey),
        year: parseYearSafe(token.attrs.year),
        durationSeconds: parseDurationSeconds(token.attrs.totaltime),
        label: token.attrs.label?.trim() || null,
        remixer: token.attrs.remixer?.trim() || null,
        comment: token.attrs.comments?.trim() || null,
        grouping: token.attrs.grouping?.trim() || null,
        fileExtension:
          (decodedPath ? extensionOf(decodedPath) : null) ??
          extensionFromKind(token.attrs.kind) ??
          derived?.fileExtension ??
          null,
        sourcePathHash: decodedPath ? hashSourcePath(decodedPath) : null,
        addedAt: normalizeDate(token.attrs.dateadded),
        ...(decodedPath ? { _rawPath: decodedPath } : {}),
      }

      collectionTracks.push(track)

      const trackId = token.attrs.trackid?.trim()
      if (trackId) byTrackId.set(trackId, track)
      if (rawLocation) byRawLocation.set(rawLocation, track)
      if (decodedPath) {
        const norm = normalizePath(decodedPath)
        const stripped = stripDriveAndLeadingSlash(decodedPath)
        const base = basenameLower(decodedPath)
        if (norm && !byNormalizedPath.has(norm)) byNormalizedPath.set(norm, track)
        if (stripped && !byStrippedPath.has(stripped)) byStrippedPath.set(stripped, track)
        if (base && !byBasename.has(base)) byBasename.set(base, track)
      }
      continue
    }

    if (inPlaylists && token.lowerName === "node") {
      const typeAttr = token.attrs.type ?? "0"
      const name = (token.attrs.name ?? "").trim()
      const isRoot =
        nodeStack.length === 0 &&
        typeAttr === "0" &&
        name.toUpperCase() === "ROOT"
      const node: PlaylistNode = {
        type: typeAttr === "1" ? "playlist" : "folder",
        name,
        keyType: token.attrs.keytype === "1" ? "location" : "id",
        isRoot,
        tracks: [],
      }
      if (token.kind === "open") {
        nodeStack.push(node)
      }
      continue
    }

    if (inPlaylists && token.lowerName === "track") {
      const current = nodeStack[nodeStack.length - 1]
      if (!current || current.type !== "playlist") continue
      const key = (token.attrs.key ?? "").trim()
      if (!key) continue

      let matched: ScannedTrack | undefined
      if (current.keyType === "location") {
        matched = byRawLocation.get(key)
        if (!matched) {
          const decoded = decodeRekordboxLocation(key)
          matched =
            (byNormalizedPath.get(normalizePath(decoded)) as ScannedTrack | undefined) ??
            byStrippedPath.get(stripDriveAndLeadingSlash(decoded)) ??
            (byBasename.get(basenameLower(decoded)) as ScannedTrack | undefined)
          if (!matched && decoded) {
            matched = trackFromRawPath(decoded)
          }
        }
      } else {
        matched = byTrackId.get(key)
      }

      if (matched) {
        current.tracks.push({ ...matched })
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
  }
}

export function parseVirtualDjDatabaseXmlText(xml: string): {
  version: string | null
  tracks: Array<ScannedTrackMetadata & { _rawPath?: string }>
  byNormalizedPath: Map<string, ScannedTrackMetadata>
  byBasename: Map<string, ScannedTrackMetadata>
} {
  let version: string | null = null
  const tracks: ScannedTrack[] = []
  const byNormalizedPath = new Map<string, ScannedTrackMetadata>()
  const byBasename = new Map<string, ScannedTrackMetadata>()

  interface PendingSong {
    filePath: string
    tags: Record<string, string>
    infos: Record<string, string>
    scan: Record<string, string>
    commentText: string | null
  }

  let currentSong: PendingSong | null = null
  let commentStart: number | null = null

  const finalizeSong = (song: PendingSong) => {
    const rawPath = song.filePath.trim()
    const isDirectoryPath = /[\\/]$/.test(rawPath)
    const tagTitle = song.tags.title?.trim() || ""
    const tagAuthor =
      song.tags.author?.trim() || song.tags.artist?.trim() || ""
    if (isDirectoryPath && !tagTitle) return

    const isVirtualUri = /^[a-z]+:\/\//i.test(rawPath)
    const derived =
      rawPath && !isVirtualUri ? extractMetadataFromFilename(rawPath) : null
    const title = tagTitle || derived?.title || ""
    if (!title) return

    const artist = tagAuthor || derived?.artist || ""
    const rawKey = song.tags.key?.trim() || song.scan.key?.trim() || ""
    const bpm =
      parseVirtualDjBpm(song.tags.bpm) ?? parseVirtualDjBpm(song.scan.bpm)

    const track: ScannedTrack = {
      title,
      artist,
      album: song.tags.album?.trim() || null,
      genre: song.tags.genre?.trim() || null,
      bpm,
      musicalKey: rawKey || null,
      camelotKey: normalizeMusicalKeyToCamelot(rawKey),
      year: parseYearSafe(song.tags.year),
      durationSeconds: parseDurationSeconds(song.infos.songlength),
      label: song.tags.label?.trim() || null,
      remixer:
        song.tags.remix?.trim() || song.tags.remixer?.trim() || null,
      comment:
        song.tags.comment?.trim() || song.commentText?.trim() || null,
      grouping: song.tags.grouping?.trim() || null,
      fileExtension: rawPath ? extensionOf(rawPath) : null,
      sourcePathHash: rawPath ? hashSourcePath(rawPath) : null,
      addedAt: normalizeUnixSecondsDate(song.infos.firstseen),
      ...(rawPath ? { _rawPath: rawPath } : {}),
    }

    tracks.push(track)

    if (rawPath) {
      const norm = normalizePath(rawPath)
      const base = basenameLower(rawPath)
      if (norm && !byNormalizedPath.has(norm)) byNormalizedPath.set(norm, track)
      if (base && !byBasename.has(base)) byBasename.set(base, track)
    }
  }

  for (const token of scanXmlTags(xml)) {
    if (token.kind === "close") {
      if (token.lowerName === "comment" && currentSong && commentStart !== null) {
        const rawComment = xml.slice(commentStart, token.start).trim()
        if (rawComment) {
          currentSong.commentText = decodeXmlEntities(rawComment)
        }
        commentStart = null
      } else if (token.lowerName === "song" && currentSong) {
        finalizeSong(currentSong)
        currentSong = null
        commentStart = null
      }
      continue
    }

    if (token.lowerName === "virtualdj_database") {
      version = token.attrs.version?.trim() || version
      continue
    }

    if (token.lowerName === "song") {
      if (currentSong) finalizeSong(currentSong)
      const pending: PendingSong = {
        filePath: token.attrs.filepath ?? token.attrs.path ?? "",
        tags: {},
        infos: {},
        scan: {},
        commentText: null,
      }
      if (token.kind === "self") {
        finalizeSong(pending)
        currentSong = null
      } else {
        currentSong = pending
      }
      continue
    }

    if (!currentSong) continue

    if (token.lowerName === "tags") {
      Object.assign(currentSong.tags, token.attrs)
    } else if (token.lowerName === "infos") {
      Object.assign(currentSong.infos, token.attrs)
    } else if (token.lowerName === "scan") {
      Object.assign(currentSong.scan, token.attrs)
    } else if (token.lowerName === "comment" && token.kind === "open") {
      commentStart = token.end
    }
  }

  if (currentSong) {
    finalizeSong(currentSong)
  }

  return { version, tracks, byNormalizedPath, byBasename }
}

export function parseVirtualDjFolderXmlText(
  xml: string,
  fileName: string,
  relativePath?: string
): Omit<ScannedCrate, "tracks"> & {
  tracks: Array<ScannedTrackMetadata & { _rawPath?: string }>
  isFilterFolder: boolean
} {
  const { name, parentPath } = extractVirtualDjParentPath(
    fileName,
    relativePath
  )
  const tracks: ScannedTrack[] = []
  let isFilterFolder = false

  for (const token of scanXmlTags(xml)) {
    if (token.kind === "close") continue
    if (token.lowerName === "filterfolder") {
      isFilterFolder = true
      continue
    }
    if (token.lowerName !== "song") continue
    const rawPath = (token.attrs.path ?? token.attrs.filepath ?? "").trim()
    if (!rawPath) continue
    tracks.push(trackFromRawPath(rawPath))
  }

  return {
    name,
    parentPath,
    source: "virtualdj_crate",
    sourceFileName: basenameOf(fileName),
    tracks,
    isFilterFolder: isFilterFolder && tracks.length === 0,
  }
}

function detectDelimiter(text: string, fileName: string): string {
  if (/\.tsv$/i.test(fileName)) return "\t"
  const firstLine =
    text.split(/\r?\n/).find((line) => line.trim().length > 0) ?? ""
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
  const normalized = header
    .replace(/^\uFEFF/u, "")
    .toLowerCase()
    .replace(/[\s_-]+/g, "")
  if (
    [
      "title",
      "song",
      "songtitle",
      "track",
      "tracktitle",
      "trackname",
      "name",
    ].includes(normalized)
  ) {
    return "title"
  }
  if (["artist", "artists", "artistname"].includes(normalized)) return "artist"
  if (normalized === "album") return "album"
  if (normalized === "genre") return "genre"
  if (["bpm", "tempo"].includes(normalized)) return "bpm"
  if (["key", "musicalkey", "initialkey", "camelotkey"].includes(normalized)) {
    return "key"
  }
  if (normalized === "year") return "year"
  if (
    ["duration", "length", "time", "durationseconds", "totaltime"].includes(
      normalized
    )
  ) {
    return "duration"
  }
  if (normalized === "label") return "label"
  if (["remixer", "remix", "remixerartist"].includes(normalized)) {
    return "remixer"
  }
  if (["comment", "comments", "notes"].includes(normalized)) return "comment"
  if (["grouping", "group", "mytag"].includes(normalized)) return "grouping"
  if (
    ["path", "location", "file", "filename", "filepath", "url"].includes(
      normalized
    )
  ) {
    return "path"
  }
  if (["added", "dateadded", "addedat"].includes(normalized)) return "added"
  return normalized
}

export function isRekordboxTextPlaylist(text: string): boolean {
  const firstLine =
    text.split(/\r?\n/).find((line) => line.trim().length > 0) ?? ""
  if (!firstLine.includes("\t")) return false
  const headers = firstLine
    .replace(/^\uFEFF/u, "")
    .split("\t")
    .map((h) => h.trim().toLowerCase())
  const hasTrackTitle =
    headers.includes("track title") || headers.includes("title")
  const hasArtist = headers.includes("artist")
  const hasRekordboxSignature =
    headers.includes("artwork") ||
    headers.includes("my tag") ||
    headers.includes("track title") ||
    (headers.includes("#") && headers.includes("bpm") && headers.includes("key"))
  return hasTrackTitle && hasArtist && hasRekordboxSignature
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

function parseExtVdjLine(line: string): Record<string, string> {
  const payload = line.slice("#EXTVDJ:".length)
  const fields: Record<string, string> = {}
  const regex = /<([a-z0-9_]+)>([\s\S]*?)<\/\1>/gi
  let match: RegExpExecArray | null
  while ((match = regex.exec(payload)) !== null) {
    const key = (match[1] ?? "").toLowerCase()
    const value = decodeXmlEntities((match[2] ?? "").trim())
    if (key && value) fields[key] = value
  }
  return fields
}

export function parseM3uCrateText(
  text: string,
  fileName: string,
  relativePath?: string
): ScannedCrate & { hasExtVdj?: boolean } {
  const hasExtVdj = /^#EXTVDJ:/im.test(text)
  const isVdjPath =
    relativePath !== undefined &&
    /(?:^|\/)virtualdj\/playlists\//i.test(relativePath.replace(/\\/g, "/"))
  const hierarchy =
    hasExtVdj || isVdjPath
      ? extractVirtualDjParentPath(fileName, relativePath)
      : parseCrateHierarchy(fileName)

  const tracks: ScannedTrack[] = []
  let pendingVdj: Record<string, string> | null = null
  let pendingDuration: number | null = null
  let pendingArtist = ""
  let pendingTitle = ""

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line) continue

    if (line.toUpperCase().startsWith("#EXTVDJ:")) {
      pendingVdj = parseExtVdjLine(line)
      continue
    }

    if (line.toUpperCase().startsWith("#EXTINF:")) {
      const info = line.slice("#EXTINF:".length)
      const commaIndex = info.indexOf(",")
      const durationPart = commaIndex >= 0 ? info.slice(0, commaIndex) : info
      const labelPart =
        commaIndex >= 0 ? info.slice(commaIndex + 1).trim() : ""
      pendingDuration = parseDurationSeconds(durationPart)
      const dashSplit = labelPart.split(/\s+-\s+/)
      if (dashSplit.length >= 2) {
        pendingArtist = dashSplit[0].trim()
        pendingTitle = dashSplit.slice(1).join(" - ").trim()
      } else {
        pendingArtist = ""
        pendingTitle = labelPart
      }
      continue
    }

    if (line.startsWith("#")) continue

    const derived = extractMetadataFromFilename(line)
    const vdj = pendingVdj
    const rawKey = vdj?.key?.trim() || ""

    tracks.push({
      title: vdj?.title?.trim() || pendingTitle || derived.title,
      artist:
        vdj?.artist?.trim() ||
        vdj?.author?.trim() ||
        pendingArtist ||
        derived.artist,
      album: vdj?.album?.trim() || null,
      genre: vdj?.genre?.trim() || null,
      bpm: vdj ? parseVirtualDjBpm(vdj.bpm) : null,
      musicalKey: rawKey || null,
      camelotKey: normalizeMusicalKeyToCamelot(rawKey),
      year: parseYearSafe(vdj?.year),
      durationSeconds:
        parseDurationSeconds(vdj?.time ?? vdj?.songlength) ?? pendingDuration,
      label: vdj?.label?.trim() || null,
      remixer: vdj?.remix?.trim() || vdj?.remixer?.trim() || null,
      comment: vdj?.comment?.trim() || null,
      grouping: vdj?.grouping?.trim() || null,
      fileExtension: derived.fileExtension,
      sourcePathHash: derived.sourcePathHash,
      addedAt: null,
      _rawPath: line,
    })

    pendingVdj = null
    pendingDuration = null
    pendingArtist = ""
    pendingTitle = ""
  }

  return {
    ...hierarchy,
    source: hasExtVdj || isVdjPath ? "virtualdj_crate" : "m3u",
    sourceFileName: basenameOf(fileName),
    tracks,
    ...(hasExtVdj ? { hasExtVdj: true } : {}),
  }
}

function buildDatabaseIndex(
  version: string | null,
  tracks: ScannedTrack[]
): ParsedDatabaseIndex {
  const byNormalizedPath = new Map<string, ScannedTrackMetadata>()
  const byStrippedPath = new Map<string, ScannedTrackMetadata>()
  const byBasename = new Map<string, ScannedTrackMetadata>()

  for (const track of tracks) {
    if (!track._rawPath) continue
    const norm = normalizePath(track._rawPath)
    const stripped = stripDriveAndLeadingSlash(track._rawPath)
    const base = basenameLower(track._rawPath)
    if (norm && !byNormalizedPath.has(norm)) byNormalizedPath.set(norm, track)
    if (stripped && !byStrippedPath.has(stripped)) {
      byStrippedPath.set(stripped, track)
    }
    if (base && !byBasename.has(base)) byBasename.set(base, track)
  }

  return { version, tracks, byNormalizedPath, byStrippedPath, byBasename }
}

function mergeDatabases(
  existing: ParsedDatabaseIndex | null,
  next: ParsedDatabaseIndex
): ParsedDatabaseIndex {
  if (!existing) return next
  const byNormalizedPath = new Map(existing.byNormalizedPath)
  const byStrippedPath = new Map(existing.byStrippedPath)
  const byBasename = new Map(existing.byBasename)
  for (const [key, value] of next.byNormalizedPath) {
    if (!byNormalizedPath.has(key)) byNormalizedPath.set(key, value)
  }
  for (const [key, value] of next.byStrippedPath) {
    if (!byStrippedPath.has(key)) byStrippedPath.set(key, value)
  }
  for (const [key, value] of next.byBasename) {
    if (!byBasename.has(key)) byBasename.set(key, value)
  }
  return {
    version: existing.version ?? next.version,
    tracks: [...existing.tracks, ...next.tracks],
    byNormalizedPath,
    byStrippedPath,
    byBasename,
  }
}

function findDatabaseMatch(
  rawPath: string | undefined,
  database: ParsedDatabaseIndex
): ScannedTrackMetadata | undefined {
  if (!rawPath) return undefined
  return (
    database.byNormalizedPath.get(normalizePath(rawPath)) ??
    database.byStrippedPath.get(stripDriveAndLeadingSlash(rawPath)) ??
    database.byBasename.get(basenameLower(rawPath))
  )
}

function mergeTracks(
  crateTrack: ScannedTrack,
  databaseTrack: ScannedTrackMetadata
): ScannedTrack {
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

function topEntries(
  counts: Map<string, number>,
  limit: number
): Array<[string, number]> {
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, limit)
}

function buildStats(crates: ScannedCrate[]): DjLibraryScanResult["stats"] {
  let trackCount = 0
  let estimatedConnections = 0
  const fingerprints = new Set<string>()
  const genreCounts = new Map<string, number>()
  const artistCounts = new Map<string, number>()
  const bpms: number[] = []

  for (const crate of crates) {
    const count = crate.tracks.length
    trackCount += count
    if (!isFullLibraryCrateSource(crate.source)) {
      estimatedConnections += (count * (count - 1)) / 2
    }
    for (const track of crate.tracks) {
      const fingerprint = buildTrackFingerprint(track.artist, track.title)
      const identity =
        fingerprint ||
        track.sourcePathHash ||
        `${crate.source}:${crate.name}:${track.title}`
      fingerprints.add(identity)
      if (track.genre) {
        genreCounts.set(track.genre, (genreCounts.get(track.genre) ?? 0) + 1)
      }
      if (track.artist) {
        artistCounts.set(
          track.artist,
          (artistCounts.get(track.artist) ?? 0) + 1
        )
      }
      if (
        typeof track.bpm === "number" &&
        Number.isFinite(track.bpm) &&
        track.bpm > 0
      ) {
        bpms.push(track.bpm)
      }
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
    bpmRange = {
      min: Math.round(min * 100) / 100,
      max: Math.round(max * 100) / 100,
    }
  }

  return {
    crateCount: crates.length,
    trackCount,
    uniqueTrackCount: fingerprints.size,
    avgBpm,
    bpmRange,
    topGenres: topEntries(genreCounts, 8).map(([genre, count]) => ({
      genre,
      count,
    })),
    topArtists: topEntries(artistCounts, 8).map(([artist, count]) => ({
      artist,
      count,
    })),
    estimatedConnections: Math.round(estimatedConnections),
  }
}

function detectPlatformsFromCrates(crates: ScannedCrate[]): DjPlatform[] {
  const present = new Set<DjPlatform>()
  for (const crate of crates) {
    if (crate.source === "serato_crate" || crate.source === "serato_library") {
      present.add("serato")
    } else if (
      crate.source === "rekordbox_playlist" ||
      crate.source === "rekordbox_library" ||
      crate.source === "rekordbox_xml"
    ) {
      present.add("rekordbox")
    } else if (
      crate.source === "virtualdj_crate" ||
      crate.source === "virtualdj_library"
    ) {
      present.add("virtualdj")
    }
  }
  const canonicalOrder: DjPlatform[] = ["serato", "rekordbox", "virtualdj"]
  return canonicalOrder.filter((platform) => present.has(platform))
}

function determineSource(crates: ScannedCrate[]): LibraryImportSource {
  let hasSerato = false
  let hasRekordbox = false
  let hasVirtualDj = false
  let hasCsv = false
  let hasM3u = false

  for (const crate of crates) {
    if (crate.source === "serato_crate" || crate.source === "serato_library") {
      hasSerato = true
    } else if (
      crate.source === "rekordbox_playlist" ||
      crate.source === "rekordbox_library" ||
      crate.source === "rekordbox_xml"
    ) {
      hasRekordbox = true
    } else if (
      crate.source === "virtualdj_crate" ||
      crate.source === "virtualdj_library"
    ) {
      hasVirtualDj = true
    } else if (crate.source === "csv" || crate.source === "tracklist") {
      hasCsv = true
    } else if (crate.source === "m3u") {
      hasM3u = true
    }
  }

  const kinds =
    Number(hasSerato) +
    Number(hasRekordbox) +
    Number(hasVirtualDj) +
    Number(hasCsv) +
    Number(hasM3u)

  if (kinds > 1) return "mixed"
  if (hasSerato) return "serato"
  if (hasRekordbox) return "rekordbox"
  if (hasVirtualDj) return "virtualdj"
  if (hasCsv) return "csv"
  if (hasM3u) return "m3u"
  return "serato"
}

function yieldToUi(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0))
}

function getRelativePath(
  file: File,
  relativePaths?: WeakMap<File, string>
): string | undefined {
  const mapped = relativePaths?.get(file)
  if (mapped) return mapped
  if (file.webkitRelativePath) return file.webkitRelativePath
  return undefined
}

export async function scanDjLibraryFiles(
  files: File[],
  optionsOrCallback?:
    | ((progress: ScanProgress) => void)
    | ScanDjLibraryOptions
): Promise<DjLibraryScanResult> {
  const options: ScanDjLibraryOptions =
    typeof optionsOrCallback === "function"
      ? { onProgress: optionsOrCallback }
      : (optionsOrCallback ?? {})
  const { onProgress, sourceHint = "auto", relativePaths } = options

  const fileNames = files.map((file) => file.name)
  const seratoDatabaseFiles: File[] = []
  const crateFiles: File[] = []
  const xmlFiles: File[] = []
  const vdjFolderFiles: File[] = []
  const csvFiles: File[] = []
  const m3uFiles: File[] = []
  const textFiles: File[] = []
  const warnings: string[] = []

  let skippedAudioFiles = 0
  let skippedUnsupportedFiles = 0
  let skippedEncryptedRekordboxDb = false
  let skippedFilterFolders = 0
  let processedFiles = 0
  let hasDatabaseV2 = false
  let hasRekordboxXml = false
  let hasVirtualDjDatabase = false

  const activePlatforms = new Set<DjPlatform>()

  const report = (
    stage: ScanStage,
    message: string,
    percent: number,
    currentFile: string | null,
    cratesFound: number,
    tracksFound: number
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
      hasLibraryDatabase:
        hasDatabaseV2 || hasRekordboxXml || hasVirtualDjDatabase,
      detectedPlatforms: Array.from(activePlatforms),
    })
  }

  report("discovering", "Inspecting uploaded files", 1, null, 0, 0)

  for (const file of files) {
    const relPath = getRelativePath(file, relativePaths)
    if (isAudioFileName(file.name)) {
      skippedAudioFiles++
      continue
    }
    if (isEncryptedRekordboxDatabaseFile(file.name, relPath)) {
      skippedEncryptedRekordboxDb = true
      skippedUnsupportedFiles++
      continue
    }
    if (isSeratoDatabaseFile(file.name, relPath)) {
      seratoDatabaseFiles.push(file)
      activePlatforms.add("serato")
      continue
    }
    const baseLower = basenameOf(relPath ?? file.name).toLowerCase()
    if (NOISE_FILES.includes(baseLower) || baseLower.startsWith(".")) {
      skippedUnsupportedFiles++
      continue
    }
    const lower = file.name.toLowerCase()
    if (lower.endsWith(".crate")) {
      crateFiles.push(file)
      activePlatforms.add("serato")
      continue
    }
    if (lower.endsWith(".vdjfolder")) {
      vdjFolderFiles.push(file)
      activePlatforms.add("virtualdj")
      continue
    }
    if (lower.endsWith(".xml")) {
      xmlFiles.push(file)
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

  hasDatabaseV2 = seratoDatabaseFiles.length > 0

  const totalDiscoveredPlaylists =
    crateFiles.length +
    vdjFolderFiles.length +
    csvFiles.length +
    m3uFiles.length +
    textFiles.length

  report(
    "discovering",
    `Found ${seratoDatabaseFiles.length + xmlFiles.length} library/XML and ${totalDiscoveredPlaylists} crate/playlist file(s)`,
    4,
    null,
    0,
    0
  )

  let enrichmentDatabase: ParsedDatabaseIndex | null = null
  const seratoLibraryTracks: ScannedTrack[] = []
  const rekordboxCollectionTracks: ScannedTrack[] = []
  const virtualDjLibraryTracks: ScannedTrack[] = []
  const crates: ScannedCrate[] = []

  const libraryStageFiles = seratoDatabaseFiles.length + xmlFiles.length
  let libraryStageProcessed = 0

  if (libraryStageFiles > 0) {
    const firstFile = seratoDatabaseFiles[0] ?? xmlFiles[0]
    report(
      "reading_database",
      seratoDatabaseFiles.length > 0
        ? "Reading Serato database V2"
        : "Reading DJ library XML",
      8,
      firstFile?.name ?? null,
      0,
      0
    )

    for (const file of seratoDatabaseFiles) {
      try {
        const bytes = new Uint8Array(await file.arrayBuffer())
        const parsed = parseSeratoDatabaseBytes(bytes)
        const indexed = buildDatabaseIndex(parsed.version, parsed.tracks)
        enrichmentDatabase = mergeDatabases(enrichmentDatabase, indexed)
        seratoLibraryTracks.push(...parsed.tracks)
        if (parsed.tracks.length > 0) {
          hasDatabaseV2 = true
          activePlatforms.add("serato")
        }
        if (!parsed.version && parsed.tracks.length === 0) {
          warnings.push(`${file.name} did not contain any readable tracks.`)
        }
      } catch {
        warnings.push(`Could not read ${file.name}.`)
      }
      libraryStageProcessed++
      processedFiles++
      const percent = 8 + (libraryStageProcessed / libraryStageFiles) * 9
      report(
        "reading_database",
        `Read ${file.name}`,
        percent,
        file.name,
        crates.length,
        enrichmentDatabase ? enrichmentDatabase.tracks.length : 0
      )
      await yieldToUi()
    }

    for (const file of xmlFiles) {
      const relPath = getRelativePath(file, relativePaths)
      try {
        const xmlText = await readFileTextSafe(file)
        const xmlFormat = detectXmlDjFormat(xmlText)

        if (xmlFormat === "rekordbox_xml") {
          const parsed = parseRekordboxXmlText(xmlText, file.name)
          hasRekordboxXml = true
          activePlatforms.add("rekordbox")

          if (parsed.collectionTracks.length > 0) {
            const indexed = buildDatabaseIndex(
              parsed.productVersion,
              parsed.collectionTracks
            )
            enrichmentDatabase = mergeDatabases(enrichmentDatabase, indexed)
            rekordboxCollectionTracks.push(...parsed.collectionTracks)
          }

          for (const playlist of parsed.playlists) {
            crates.push(playlist)
          }

          if (
            parsed.collectionTracks.length === 0 &&
            parsed.playlists.length === 0
          ) {
            warnings.push(
              `${file.name} did not contain any readable Rekordbox tracks or playlists.`
            )
          }
        } else if (xmlFormat === "virtualdj_database") {
          const parsed = parseVirtualDjDatabaseXmlText(xmlText)
          hasVirtualDjDatabase = true
          activePlatforms.add("virtualdj")

          if (parsed.tracks.length > 0) {
            const indexed = buildDatabaseIndex(parsed.version, parsed.tracks)
            enrichmentDatabase = mergeDatabases(enrichmentDatabase, indexed)
            virtualDjLibraryTracks.push(...parsed.tracks)
          } else {
            warnings.push(
              `${file.name} did not contain any readable VirtualDJ tracks.`
            )
          }
        } else if (xmlFormat === "virtualdj_folder") {
          const parsed = parseVirtualDjFolderXmlText(
            xmlText,
            file.name,
            relPath
          )
          activePlatforms.add("virtualdj")
          if (parsed.tracks.length > 0) {
            crates.push({
              name: parsed.name,
              parentPath: parsed.parentPath,
              source: "virtualdj_crate",
              sourceFileName: parsed.sourceFileName,
              tracks: parsed.tracks,
            })
          }
        } else if (xmlFormat === "virtualdj_filter_folder") {
          skippedFilterFolders++
        } else {
          skippedUnsupportedFiles++
        }
      } catch {
        warnings.push(`Could not parse XML file ${file.name}.`)
      }
      libraryStageProcessed++
      processedFiles++
      const percent = 8 + (libraryStageProcessed / libraryStageFiles) * 9
      report(
        "reading_database",
        `Read ${file.name}`,
        percent,
        file.name,
        crates.length,
        totalTracks(crates) +
          seratoLibraryTracks.length +
          rekordboxCollectionTracks.length +
          virtualDjLibraryTracks.length
      )
      await yieldToUi()
    }
  }

  const metadataFileCount =
    crateFiles.length +
    vdjFolderFiles.length +
    csvFiles.length +
    m3uFiles.length +
    textFiles.length
  let parsedFiles = 0

  const parsingPercent = () => {
    if (metadataFileCount === 0) return 78
    return 18 + (parsedFiles / metadataFileCount) * 60
  }

  report(
    "parsing_crates",
    "Parsing crates & playlists",
    18,
    null,
    crates.length,
    totalTracks(crates)
  )

  for (const file of crateFiles) {
    report(
      "parsing_crates",
      `Parsing ${file.name}`,
      parsingPercent(),
      file.name,
      crates.length,
      totalTracks(crates)
    )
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
    report(
      "parsing_crates",
      `Parsed ${file.name}`,
      parsingPercent(),
      file.name,
      crates.length,
      totalTracks(crates)
    )
    await yieldToUi()
  }

  for (const file of vdjFolderFiles) {
    const relPath = getRelativePath(file, relativePaths)
    report(
      "parsing_crates",
      `Parsing ${file.name}`,
      parsingPercent(),
      file.name,
      crates.length,
      totalTracks(crates)
    )
    try {
      const xmlText = await readFileTextSafe(file)
      const parsed = parseVirtualDjFolderXmlText(xmlText, file.name, relPath)
      if (parsed.isFilterFolder) {
        skippedFilterFolders++
      } else {
        crates.push({
          name: parsed.name,
          parentPath: parsed.parentPath,
          source: "virtualdj_crate",
          sourceFileName: parsed.sourceFileName,
          tracks: parsed.tracks,
        })
      }
    } catch {
      warnings.push(`Could not parse VirtualDJ folder ${file.name}.`)
    }
    parsedFiles++
    processedFiles++
    report(
      "parsing_crates",
      `Parsed ${file.name}`,
      parsingPercent(),
      file.name,
      crates.length,
      totalTracks(crates)
    )
    await yieldToUi()
  }

  for (const file of csvFiles) {
    report(
      "parsing_crates",
      `Parsing ${file.name}`,
      parsingPercent(),
      file.name,
      crates.length,
      totalTracks(crates)
    )
    try {
      const text = await readFileTextSafe(file)
      crates.push(parseCsvCrateText(text, file.name))
    } catch {
      warnings.push(`Could not parse ${file.name}.`)
    }
    parsedFiles++
    processedFiles++
    report(
      "parsing_crates",
      `Parsed ${file.name}`,
      parsingPercent(),
      file.name,
      crates.length,
      totalTracks(crates)
    )
    await yieldToUi()
  }

  for (const file of m3uFiles) {
    const relPath = getRelativePath(file, relativePaths)
    report(
      "parsing_crates",
      `Parsing ${file.name}`,
      parsingPercent(),
      file.name,
      crates.length,
      totalTracks(crates)
    )
    try {
      const text = await readFileTextSafe(file)
      const parsed = parseM3uCrateText(text, file.name, relPath)
      if (parsed.source === "virtualdj_crate") {
        activePlatforms.add("virtualdj")
      } else if (sourceHint === "rekordbox") {
        parsed.source = "rekordbox_playlist"
        activePlatforms.add("rekordbox")
      } else if (sourceHint === "virtualdj") {
        parsed.source = "virtualdj_crate"
        activePlatforms.add("virtualdj")
      }
      crates.push({
        name: parsed.name,
        parentPath: parsed.parentPath,
        source: parsed.source,
        sourceFileName: parsed.sourceFileName,
        tracks: parsed.tracks,
      })
    } catch {
      warnings.push(`Could not parse ${file.name}.`)
    }
    parsedFiles++
    processedFiles++
    report(
      "parsing_crates",
      `Parsed ${file.name}`,
      parsingPercent(),
      file.name,
      crates.length,
      totalTracks(crates)
    )
    await yieldToUi()
  }

  for (const file of textFiles) {
    report(
      "parsing_crates",
      `Parsing ${file.name}`,
      parsingPercent(),
      file.name,
      crates.length,
      totalTracks(crates)
    )
    try {
      const text = await readFileTextSafe(file)
      const firstLine =
        text.split(/\r?\n/).find((line) => line.trim().length > 0) ?? ""
      const looksDelimited = /[,;\t]/.test(firstLine)
      if (isRekordboxTextPlaylist(text)) {
        const crate = parseCsvCrateText(text, file.name)
        crate.source = "rekordbox_playlist"
        activePlatforms.add("rekordbox")
        crates.push(crate)
      } else if (looksDelimited) {
        const crate = parseCsvCrateText(text, file.name)
        crate.source =
          sourceHint === "rekordbox" ? "rekordbox_playlist" : "tracklist"
        if (sourceHint === "rekordbox") activePlatforms.add("rekordbox")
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
    report(
      "parsing_crates",
      `Parsed ${file.name}`,
      parsingPercent(),
      file.name,
      crates.length,
      totalTracks(crates)
    )
    await yieldToUi()
  }

  if (seratoLibraryTracks.length > 0) {
    crates.push({
      name: "Serato Library",
      parentPath: [],
      source: "serato_library",
      sourceFileName: seratoDatabaseFiles[0]?.name ?? "database V2",
      tracks: seratoLibraryTracks.map((track) => ({ ...track })),
    })
  }

  if (rekordboxCollectionTracks.length > 0) {
    crates.push({
      name: "Rekordbox Collection",
      parentPath: [],
      source: "rekordbox_library",
      sourceFileName:
        xmlFiles.find((file) => /rekordbox/i.test(file.name))?.name ??
        xmlFiles[0]?.name ??
        "rekordbox.xml",
      tracks: rekordboxCollectionTracks.map((track) => ({ ...track })),
    })
  }

  if (virtualDjLibraryTracks.length > 0) {
    crates.push({
      name: "VirtualDJ Library",
      parentPath: [],
      source: "virtualdj_library",
      sourceFileName:
        xmlFiles.find((file) => /database\.xml$/i.test(file.name))?.name ??
        xmlFiles[0]?.name ??
        "database.xml",
      tracks: virtualDjLibraryTracks.map((track) => ({ ...track })),
    })
  }

  report(
    "enriching",
    "Matching BPM, keys & metadata across your library",
    82,
    null,
    crates.length,
    totalTracks(crates)
  )

  for (const crate of crates) {
    if (!isFullLibraryCrateSource(crate.source) && enrichmentDatabase) {
      const activeDatabase = enrichmentDatabase
      crate.tracks = (crate.tracks as ScannedTrack[]).map((track) => {
        const match = findDatabaseMatch(track._rawPath, activeDatabase)
        return match ? mergeTracks(track, match) : track
      })
    }
    await yieldToUi()
  }

  report(
    "analyzing",
    "Computing library insights",
    92,
    null,
    crates.length,
    totalTracks(crates)
  )

  const sanitizedCrates: ScannedCrate[] = crates.map((crate) => ({
    ...crate,
    tracks: (crate.tracks as ScannedTrack[]).map(stripInternal),
  }))
  const stats = buildStats(sanitizedCrates)
  const detectedPlatforms = detectPlatformsFromCrates(sanitizedCrates)

  if (skippedEncryptedRekordboxDb) {
    warnings.push(
      "Rekordbox's internal master.db / export.pdb files are encrypted. In Rekordbox, go to File → Export Collection in xml format and upload the exported rekordbox.xml file instead."
    )
  }
  if (!hasDatabaseV2 && crateFiles.length > 0) {
    warnings.push(
      "Serato database V2 was not included; BPM, key, and genre enrichment may be incomplete."
    )
  }
  if (!hasVirtualDjDatabase && vdjFolderFiles.length > 0) {
    warnings.push(
      "VirtualDJ database.xml was not included; include it alongside your .vdjfolder crates for full BPM, Camelot key, and genre tags."
    )
  }
  if (
    !hasDatabaseV2 &&
    !hasRekordboxXml &&
    !hasVirtualDjDatabase &&
    crateFiles.length === 0 &&
    vdjFolderFiles.length === 0 &&
    (csvFiles.length > 0 || m3uFiles.length > 0) &&
    sanitizedCrates.some((crate) =>
      crate.tracks.some((track) => track.bpm == null || track.camelotKey == null)
    )
  ) {
    warnings.push(
      "No library database file was included; BPM, key, and genre enrichment may be incomplete."
    )
  }
  if (skippedFilterFolders > 0) {
    warnings.push(
      `${skippedFilterFolders} VirtualDJ smart filter folder${skippedFilterFolders === 1 ? " was" : "s were"} skipped because filter folders store search rules instead of track lists.`
    )
  }
  if (sanitizedCrates.length === 0) {
    warnings.push("No supported crate or library files were found.")
  }
  if (skippedUnsupportedFiles > 0) {
    warnings.push(
      `${skippedUnsupportedFiles} unsupported file(s) were skipped.`
    )
  }

  await yieldToUi()

  const result: DjLibraryScanResult = {
    source: determineSource(sanitizedCrates),
    detectedPlatforms,
    fileNames,
    crates: sanitizedCrates,
    skippedAudioFiles,
    skippedUnsupportedFiles,
    hasDatabaseV2,
    hasRekordboxXml,
    hasVirtualDjDatabase,
    stats,
    warnings,
  }

  report(
    "complete",
    "Scan complete",
    100,
    null,
    stats.crateCount,
    stats.trackCount
  )

  return result
}

export async function scanSeratoFiles(
  files: File[],
  onProgress?: (progress: ScanProgress) => void
): Promise<SeratoScanResult> {
  return scanDjLibraryFiles(files, { onProgress })
}

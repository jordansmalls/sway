import { lazy, Suspense, useState } from "react"
import {
  ChevronLeft,
  ChevronRight,
  Clock,
  Database,
  Disc3,
  FileAudio,
  FileMusic,
  FolderKanban,
  FolderOpen,
  GitFork,
  History,
  Layers,
  Music2,
  Search,
  Sparkles,
  Trash2,
  Upload,
} from "lucide-react"
import { toast } from "@/lib/toast"

import { getApiErrorMessage } from "@/api/client"
import {
  useClearLibraryMutation,
  useDeleteLibraryCrateMutation,
  useLibraryCrateDetailQuery,
  useLibraryCratesQuery,
  useLibraryTrendsQuery,
  type BpmRange,
  type CrateSource,
  type CrateTrackItem,
  type LibraryCrateSummary,
  type LibraryImportSource,
} from "@/api/library"
import { LibraryTrendsSection } from "@/components/library/library-trends-section"
import type { DjPlatform } from "@/lib/dj-library-parser"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { SidebarTrigger } from "@/components/ui/sidebar"
import { Skeleton } from "@/components/ui/skeleton"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { useDebouncedValue } from "@/hooks/use-debounced-value"
import { cn } from "@/lib/utils"

const LibraryImportDialog = lazy(() =>
  import("@/components/library/library-import-dialog").then((m) => ({
    default: m.LibraryImportDialog,
  }))
)

const CRATE_SOURCE_LABELS: Record<CrateSource, string> = {
  serato_crate: "Serato Crate",
  serato_library: "Serato Library",
  rekordbox_playlist: "Rekordbox Playlist",
  rekordbox_library: "Rekordbox Collection",
  rekordbox_xml: "Rekordbox XML",
  virtualdj_crate: "VirtualDJ Crate",
  virtualdj_library: "VirtualDJ Library",
  csv: "CSV",
  m3u: "M3U",
  tracklist: "Tracklist",
}

const IMPORT_SOURCE_LABELS: Record<LibraryImportSource, string> = {
  serato: "Serato",
  rekordbox: "Rekordbox",
  virtualdj: "VirtualDJ",
  csv: "CSV",
  m3u: "M3U",
  mixed: "Mixed",
  tracklist: "Tracklist",
}

type CrateSourceFilter = "all" | DjPlatform | "other"

function getCratePlatformGroup(source: CrateSource): DjPlatform | "other" {
  if (source === "serato_crate" || source === "serato_library") return "serato"
  if (
    source === "rekordbox_playlist" ||
    source === "rekordbox_library" ||
    source === "rekordbox_xml"
  ) {
    return "rekordbox"
  }
  if (source === "virtualdj_crate" || source === "virtualdj_library") {
    return "virtualdj"
  }
  return "other"
}

function getSourceBadgeClasses(source: CrateSource | LibraryImportSource): string {
  if (
    source === "serato" ||
    source === "serato_crate" ||
    source === "serato_library"
  ) {
    return "border-sky-500/25 bg-sky-500/10 text-sky-700 dark:border-sky-400/30 dark:bg-sky-400/15 dark:text-sky-300"
  }
  if (
    source === "rekordbox" ||
    source === "rekordbox_playlist" ||
    source === "rekordbox_library" ||
    source === "rekordbox_xml"
  ) {
    return "border-indigo-500/25 bg-indigo-500/10 text-indigo-700 dark:border-indigo-400/30 dark:bg-indigo-400/15 dark:text-indigo-300"
  }
  if (
    source === "virtualdj" ||
    source === "virtualdj_crate" ||
    source === "virtualdj_library"
  ) {
    return "border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:border-emerald-400/30 dark:bg-emerald-400/15 dark:text-emerald-300"
  }
  return ""
}

function formatNumber(value: number | null | undefined) {
  return (value ?? 0).toLocaleString()
}

const dateTimeFormatter = new Intl.DateTimeFormat("en", {
  month: "short",
  day: "numeric",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
})

function formatDateTime(value: string | null | undefined) {
  if (!value) return null

  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return null

  return dateTimeFormatter.format(date)
}

function formatBpmRange(range: BpmRange | null | undefined) {
  if (!range) return null
  return `${Math.round(range.min)}–${Math.round(range.max)}`
}

function formatTrackDuration(seconds: number | null) {
  if (seconds === null || !Number.isFinite(seconds)) return "—"

  const total = Math.max(0, Math.round(seconds))
  const minutes = Math.floor(total / 60)
  const remainder = total % 60

  return `${minutes}:${String(remainder).padStart(2, "0")}`
}

function getCamelotBadgeClasses(camelotKey: string) {
  const normalized = camelotKey.trim().toUpperCase()

  if (normalized.endsWith("A")) {
    return "border-indigo-500/25 bg-indigo-500/10 text-indigo-700 dark:border-indigo-400/30 dark:bg-indigo-400/15 dark:text-indigo-300"
  }

  if (normalized.endsWith("B")) {
    return "border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:border-emerald-400/30 dark:bg-emerald-400/15 dark:text-emerald-300"
  }

  return "border-border bg-muted/60 text-muted-foreground"
}

function getTrackSubtitle(track: CrateTrackItem) {
  const parts: string[] = []
  if (track.artist) parts.push(track.artist)
  if (track.remixer) parts.push(`Remix: ${track.remixer}`)
  if (track.label) parts.push(track.label)

  return parts.length > 0 ? parts.join(" · ") : "Unknown artist"
}

function CrateCard({
  crate,
  onInspect,
  onDelete,
}: {
  crate: LibraryCrateSummary
  onInspect: () => void
  onDelete: () => void
}) {
  const bpmRange = formatBpmRange(crate.bpmRange)
  const genres = crate.topGenres.slice(0, 3)
  const keys = crate.topKeys.slice(0, 3)

  return (
    <div className="flex flex-col gap-3 rounded-lg border bg-muted/20 p-3.5 transition-colors hover:border-primary/30 hover:bg-muted/30">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 space-y-1">
          {crate.parentPath.length > 0 ? (
            <div className="flex items-center gap-1 text-[11px] text-muted-foreground">
              <FolderOpen className="size-3 shrink-0" />
              <span className="truncate" title={crate.parentPath.join(" / ")}>
                {crate.parentPath.join(" / ")}
              </span>
            </div>
          ) : null}
          <div className="truncate font-medium" title={crate.name}>
            {crate.name}
          </div>
          <Badge
            variant="outline"
            className={cn("font-normal", getSourceBadgeClasses(crate.source))}
          >
            {CRATE_SOURCE_LABELS[crate.source]}
          </Badge>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={`Delete ${crate.name}`}
          onClick={onDelete}
        >
          <Trash2 className="size-3.5 text-muted-foreground" />
        </Button>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        <Badge variant="secondary" className="gap-1 font-normal">
          <Music2 className="size-3" />
          {formatNumber(crate.trackCount)} tracks
        </Badge>
        {bpmRange ? (
          <Badge variant="secondary" className="font-mono font-normal">
            {bpmRange} BPM
          </Badge>
        ) : null}
        {crate.avgBpm ? (
          <Badge variant="secondary" className="font-mono font-normal">
            Avg {Math.round(crate.avgBpm)}
          </Badge>
        ) : null}
      </div>

      {genres.length > 0 || keys.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1.5">
          {genres.map((genre) => (
            <Badge
              key={genre.genre}
              variant="secondary"
              className="max-w-[140px] truncate font-normal"
              title={genre.genre}
            >
              {genre.genre}
            </Badge>
          ))}
          {keys.map((key) => (
            <span
              key={key.key}
              className={cn(
                "inline-flex h-5 items-center rounded-full border px-2 font-mono text-[11px] font-medium",
                getCamelotBadgeClasses(key.key)
              )}
            >
              {key.key}
            </span>
          ))}
        </div>
      ) : null}

      <div className="mt-auto flex items-center justify-between gap-2 border-t pt-3">
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={onInspect}
        >
          Inspect Tracks
        </Button>
        <span className="flex items-center gap-1 text-[11px] text-muted-foreground">
          <Layers className="size-3" />
          {formatNumber(crate.uniqueTrackCount)} unique
        </span>
      </div>
    </div>
  )
}

export default function Library() {
  const [importDialogOpen, setImportDialogOpen] = useState(false)
  const [hasOpenedImport, setHasOpenedImport] = useState(false)
  const [importPlatform, setImportPlatform] = useState<DjPlatform>("serato")
  const [clearDialogOpen, setClearDialogOpen] = useState(false)
  const [crateSearch, setCrateSearch] = useState("")
  const [sourceFilter, setSourceFilter] = useState<CrateSourceFilter>("all")
  const [deleteTarget, setDeleteTarget] = useState<LibraryCrateSummary | null>(
    null
  )
  const [selectedCrateId, setSelectedCrateId] = useState<string | null>(null)
  const [detailPage, setDetailPage] = useState(1)
  const [detailSearch, setDetailSearch] = useState("")

  const openImportDialog = (platform?: DjPlatform) => {
    if (platform) setImportPlatform(platform)
    setHasOpenedImport(true)
    setImportDialogOpen(true)
  }

  const debouncedCrateSearch = useDebouncedValue(crateSearch, 300)
  const debouncedDetailSearch = useDebouncedValue(detailSearch, 300)

  const trendsQuery = useLibraryTrendsQuery()
  const cratesQuery = useLibraryCratesQuery(debouncedCrateSearch)
  const deleteCrateMutation = useDeleteLibraryCrateMutation()
  const clearLibraryMutation = useClearLibraryMutation()

  const detailQuery = useLibraryCrateDetailQuery(
    selectedCrateId ?? "",
    { page: detailPage, limit: 25, q: debouncedDetailSearch },
    { enabled: Boolean(selectedCrateId) }
  )

  const trends = trendsQuery.data?.trends
  const totalCrates = trends?.overview.totalCrates ?? 0
  const uniqueTracks = trends?.overview.uniqueTracks ?? 0
  const lastImportedLabel = formatDateTime(trends?.overview.lastImportedAt)
  const crates = cratesQuery.data?.crates ?? []
  const platformGroupsPresent = new Set(
    crates.map((crate) => getCratePlatformGroup(crate.source))
  )
  const filteredCrates =
    sourceFilter === "all"
      ? crates
      : crates.filter(
          (crate) => getCratePlatformGroup(crate.source) === sourceFilter
        )
  const recentImports = trends?.recentImports ?? []
  const showCratesExplorer =
    totalCrates > 0 || cratesQuery.isLoading || crates.length > 0

  const detail = detailQuery.data
  const detailCrate = detail?.crate
  const detailTracks = detail?.tracks ?? []
  const detailPagination = detail?.pagination

  const openCrateDetail = (crateId: string) => {
    setSelectedCrateId(crateId)
    setDetailPage(1)
    setDetailSearch("")
  }

  const handleDetailOpenChange = (open: boolean) => {
    if (open) return
    setSelectedCrateId(null)
    setDetailPage(1)
    setDetailSearch("")
  }

  const handleDeleteCrate = async () => {
    if (!deleteTarget) return

    const target = deleteTarget
    try {
      await deleteCrateMutation.mutateAsync(target._id)
      toast.success("Crate deleted", {
        flaggedTitle: "Crate Deleted.",
        description: `${target.name} was removed from your library.`,
        flaggedDescription: `${target.name} was removed from your library.`,
      })
      if (selectedCrateId === target._id) {
        setSelectedCrateId(null)
      }
      setDeleteTarget(null)
    } catch (error) {
      toast.error("Could not delete crate", {
        flaggedTitle: "Oops. Something went wrong.",
        description: getApiErrorMessage(
          error,
          "Something went wrong while deleting this crate."
        ),
        flaggedDescription: getApiErrorMessage(
          error,
          "We're having trouble deleting this crate, please try again soon."
        ),
      })
    }
  }

  const handleClearLibrary = async () => {
    try {
      await clearLibraryMutation.mutateAsync()
      toast.success("Library cleared", {
        flaggedTitle: "Library Cleared.",
        description:
          "All imported crates, track metadata, and crate connections were removed.",
        flaggedDescription:
          "All imported crates, track metadata, and crate connections were removed.",
      })
      setSelectedCrateId(null)
      setClearDialogOpen(false)
    } catch (error) {
      toast.error("Could not clear library", {
        flaggedTitle: "Oops. Couldn't clear library.",
        description: getApiErrorMessage(
          error,
          "Something went wrong while clearing your library."
        ),
        flaggedDescription: getApiErrorMessage(
          error,
          "Something went wrong while clearing your library."
        ),
      })
    }
  }

  return (
    <>
      <header className="sticky top-0 z-10 flex h-[60px] shrink-0 items-center justify-between gap-2 bg-card px-4 sm:px-6">
        <div className="flex items-center gap-3">
          <SidebarTrigger className="-ml-2" />
          <div className="flex items-center gap-2">
            <Disc3 className="size-4 text-pink-500 dark:text-icon-indigo" />
            <span className="text-sm font-semibold">Crates &amp; Library</span>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {totalCrates > 0 ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setClearDialogOpen(true)}
            >
              <Trash2 className="size-3.5" />
              <span className="hidden sm:inline">Clear Library</span>
            </Button>
          ) : null}
          <Button
            type="button"
            size="sm"
            onClick={() => openImportDialog()}
          >
            <Upload />
            Import Crates
          </Button>
        </div>
      </header>

      <div className="flex-1 space-y-4 overflow-y-auto overflow-x-hidden p-4">
        <Card className="rounded-xl bg-muted/30 shadow-none ring-1 ring-foreground/10">
          <CardContent className="flex flex-col gap-5 p-5 sm:p-6 lg:flex-row lg:items-center lg:justify-between">
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="secondary" className="gap-1 font-normal">
                  <Sparkles className="size-3" />
                  Personal DJ intelligence
                </Badge>
                {lastImportedLabel ? (
                  <Badge variant="outline" className="gap-1 font-normal">
                    <Clock className="size-3" />
                    Last synced {lastImportedLabel}
                  </Badge>
                ) : null}
              </div>

              <div>
                <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">
                  Your crates. Your sound. Your graph.
                </h1>
                <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted-foreground">
                  Import crates and library metadata from{" "}
                  <span className="font-medium text-foreground">Serato</span>,{" "}
                  <span className="font-medium text-foreground">Rekordbox</span>
                  , or{" "}
                  <span className="font-medium text-foreground">VirtualDJ</span>{" "}
                  to fuel your personal DJ trends, live{" "}
                  <span className="font-medium text-foreground">
                    In Crate · BPM · Key
                  </span>{" "}
                  badges inside your DJ rooms, and Sway&apos;s DJ-curated
                  recommendation graph.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => openImportDialog("serato")}
                  className={cn(
                    "inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium transition-opacity hover:opacity-80",
                    getSourceBadgeClasses("serato")
                  )}
                >
                  <span className="size-1.5 rounded-full bg-sky-500" />
                  Serato DJ
                </button>
                <button
                  type="button"
                  onClick={() => openImportDialog("rekordbox")}
                  className={cn(
                    "inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium transition-opacity hover:opacity-80",
                    getSourceBadgeClasses("rekordbox")
                  )}
                >
                  <span className="size-1.5 rounded-full bg-indigo-500" />
                  Rekordbox
                </button>
                <button
                  type="button"
                  onClick={() => openImportDialog("virtualdj")}
                  className={cn(
                    "inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium transition-opacity hover:opacity-80",
                    getSourceBadgeClasses("virtualdj")
                  )}
                >
                  <span className="size-1.5 rounded-full bg-emerald-500" />
                  VirtualDJ
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-muted-foreground">
                <span className="flex items-center gap-1.5">
                  <Database className="size-3.5" />
                  Metadata only — no audio uploaded
                </span>
                <span className="flex items-center gap-1.5">
                  <Music2 className="size-3.5" />
                  BPM, Camelot keys &amp; genres
                </span>
                <span className="flex items-center gap-1.5">
                  <GitFork className="size-3.5" />
                  Crate connection graph
                </span>
              </div>
            </div>

            <div className="flex shrink-0 flex-col items-start gap-2 lg:items-end">
              <Button
                type="button"
                onClick={() => openImportDialog()}
              >
                <Upload />
                Import Crates
              </Button>
              {totalCrates > 0 ? (
                <span className="text-xs text-muted-foreground">
                  {formatNumber(totalCrates)} crates ·{" "}
                  {formatNumber(uniqueTracks)} unique tracks
                </span>
              ) : (
                <span className="text-xs text-muted-foreground">
                  Works with <code className="font-mono">.crate</code>,{" "}
                  <code className="font-mono">rekordbox.xml</code>, and{" "}
                  <code className="font-mono">.vdjfolder</code>.
                </span>
              )}
            </div>
          </CardContent>
        </Card>

        <LibraryTrendsSection
          trends={trends}
          isLoading={trendsQuery.isLoading}
          isError={trendsQuery.isError}
          onOpenImport={() => openImportDialog()}
        />

        {showCratesExplorer ? (
          <Card>
            <CardHeader>
              <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                <div>
                  <CardTitle>Imported Crates</CardTitle>
                  <CardDescription>
                    Browse the crates in your library, then inspect the tracks,
                    BPMs, and keys inside each one.
                  </CardDescription>
                </div>
                <div className="relative w-full sm:w-72">
                  <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    value={crateSearch}
                    onChange={(event) => setCrateSearch(event.target.value)}
                    placeholder="Search crates…"
                    className="pl-8"
                    aria-label="Search crates"
                  />
                </div>
              </div>
              {platformGroupsPresent.size > 1 ? (
                <div className="mt-2 flex flex-wrap items-center gap-1.5">
                  {(
                    [
                      { id: "all", label: "All Sources" },
                      { id: "serato", label: "Serato" },
                      { id: "rekordbox", label: "Rekordbox" },
                      { id: "virtualdj", label: "VirtualDJ" },
                      { id: "other", label: "CSV / M3U" },
                    ] as const
                  )
                    .filter(
                      (option) =>
                        option.id === "all" ||
                        platformGroupsPresent.has(option.id)
                    )
                    .map((option) => (
                      <Button
                        key={option.id}
                        type="button"
                        size="sm"
                        variant={
                          sourceFilter === option.id ? "secondary" : "ghost"
                        }
                        className="h-7 px-2.5 text-xs"
                        onClick={() => setSourceFilter(option.id)}
                      >
                        {option.label}
                      </Button>
                    ))}
                </div>
              ) : null}
            </CardHeader>
            <CardContent>
              {cratesQuery.isError ? (
                <div className="rounded-lg border border-destructive/30 bg-destructive/10 p-4 text-sm text-destructive">
                  Your crates could not be loaded right now. Try refreshing in a
                  moment.
                </div>
              ) : cratesQuery.isLoading ? (
                <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                  {Array.from({ length: 6 }).map((_, index) => (
                    <Skeleton
                      key={index}
                      className="h-44 w-full rounded-lg"
                    />
                  ))}
                </div>
              ) : filteredCrates.length === 0 ? (
                <div className="flex min-h-40 flex-col items-center justify-center gap-2 rounded-lg border border-dashed p-6 text-center">
                  <FolderKanban className="size-6 text-muted-foreground" />
                  <p className="text-sm font-medium">No crates match that filter</p>
                  <p className="max-w-sm text-xs text-muted-foreground">
                    Try a different name or source filter, or import crates from
                    Serato, Rekordbox, or VirtualDJ.
                  </p>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => openImportDialog()}
                  >
                    <Upload className="size-3.5" />
                    Import Crates
                  </Button>
                </div>
              ) : (
                <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                  {filteredCrates.map((crate) => (
                    <CrateCard
                      key={crate._id}
                      crate={crate}
                      onInspect={() => openCrateDetail(crate._id)}
                      onDelete={() => setDeleteTarget(crate)}
                    />
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        ) : null}

        {recentImports.length > 0 ? (
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <History className="size-4 text-muted-foreground" />
                Recent Imports
              </CardTitle>
              <CardDescription>
                A quick history of the DJ libraries and crate files you&apos;ve
                synced into Sway.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="divide-y divide-border/70 rounded-lg border">
                {recentImports.map((record) => {
                  const importedAt = formatDateTime(record.importedAt)
                  const fileCount = record.fileNames.length

                  return (
                    <div
                      key={record._id}
                      className="flex flex-col gap-2.5 p-3 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="flex items-center gap-2.5">
                        <div className="flex size-9 items-center justify-center rounded-md bg-muted">
                          <History className="size-4 text-muted-foreground" />
                        </div>
                        <div>
                          <div className="text-sm font-medium">
                            {importedAt ?? "Unknown time"}
                          </div>
                          <div className="flex items-center gap-1 text-xs text-muted-foreground">
                            <FileMusic className="size-3" />
                            {formatNumber(fileCount)} file
                            {fileCount === 1 ? "" : "s"}
                          </div>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge
                          variant="outline"
                          className={cn(
                            "font-normal",
                            getSourceBadgeClasses(record.source)
                          )}
                        >
                          {IMPORT_SOURCE_LABELS[record.source]}
                        </Badge>
                        <Badge variant="secondary" className="font-normal">
                          {formatNumber(record.crateCount)} crates
                        </Badge>
                        <Badge variant="secondary" className="font-normal">
                          {formatNumber(record.uniqueTrackCount)} unique tracks
                        </Badge>
                        <Badge variant="secondary" className="gap-1 font-normal">
                          <GitFork className="size-3" />
                          {formatNumber(record.connectionCount)} connections
                        </Badge>
                        <Badge variant="secondary" className="gap-1 font-normal">
                          <FileAudio className="size-3" />
                          {formatNumber(record.skippedAudioFiles)} skipped
                        </Badge>
                      </div>
                    </div>
                  )
                })}
              </div>
            </CardContent>
          </Card>
        ) : null}
      </div>

      <Dialog open={Boolean(selectedCrateId)} onOpenChange={handleDetailOpenChange}>
        <DialogContent className="max-h-[90vh] gap-4 overflow-y-auto sm:max-w-4xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-lg">
              <span className="flex size-8 items-center justify-center rounded-lg bg-primary/10 text-primary">
                <Disc3 className="size-4" />
              </span>
              {detailCrate?.name ?? "Crate details"}
            </DialogTitle>
            <DialogDescription>
              {detailCrate?.parentPath.length
                ? detailCrate.parentPath.join(" / ")
                : "Tracks inside this crate, with BPM, key, and metadata."}
            </DialogDescription>
          </DialogHeader>

          {detailCrate ? (
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge
                variant="outline"
                className={cn(
                  "font-normal",
                  getSourceBadgeClasses(detailCrate.source)
                )}
              >
                {CRATE_SOURCE_LABELS[detailCrate.source]}
              </Badge>
              <Badge variant="secondary" className="gap-1 font-normal">
                <Music2 className="size-3" />
                {formatNumber(detailCrate.trackCount)} tracks
              </Badge>
              {formatBpmRange(detailCrate.bpmRange) ? (
                <Badge variant="secondary" className="font-mono font-normal">
                  {formatBpmRange(detailCrate.bpmRange)} BPM
                </Badge>
              ) : null}
              {detailCrate.parentPath.length > 0 ? (
                <Badge variant="secondary" className="gap-1 font-normal">
                  <FolderOpen className="size-3" />
                  {detailCrate.parentPath.join(" / ")}
                </Badge>
              ) : null}
            </div>
          ) : null}

          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={detailSearch}
              onChange={(event) => {
                setDetailSearch(event.target.value)
                setDetailPage(1)
              }}
              placeholder="Search tracks in this crate…"
              className="pl-8"
              aria-label="Search tracks in this crate"
            />
          </div>

          {detailQuery.isError ? (
            <div className="rounded-lg border border-destructive/30 bg-destructive/10 p-4 text-sm text-destructive">
              This crate could not be loaded right now. Try again in a moment.
            </div>
          ) : detailQuery.isLoading ? (
            <div className="space-y-2">
              {Array.from({ length: 8 }).map((_, index) => (
                <Skeleton key={index} className="h-10 w-full" />
              ))}
            </div>
          ) : detailTracks.length === 0 ? (
            <div className="flex min-h-40 items-center justify-center rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
              No tracks match this search.
            </div>
          ) : (
            <Table className="min-w-[680px]">
              <TableHeader>
                <TableRow>
                  <TableHead className="w-10">#</TableHead>
                  <TableHead>Track</TableHead>
                  <TableHead className="w-16 text-right">BPM</TableHead>
                  <TableHead className="w-16">Key</TableHead>
                  <TableHead className="w-28">Genre</TableHead>
                  <TableHead className="w-14 text-right">Year</TableHead>
                  <TableHead className="w-16 text-right">Duration</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {detailTracks.map((track) => (
                  <TableRow key={track._id}>
                    <TableCell className="text-muted-foreground">
                      {track.position}
                    </TableCell>
                    <TableCell className="max-w-[260px]">
                      <div className="min-w-0">
                        <div
                          className="truncate font-medium"
                          title={track.title}
                        >
                          {track.title}
                        </div>
                        <div
                          className="truncate text-xs text-muted-foreground"
                          title={getTrackSubtitle(track)}
                        >
                          {getTrackSubtitle(track)}
                        </div>
                      </div>
                    </TableCell>
                    <TableCell className="text-right font-mono tabular-nums">
                      {track.bpm !== null ? Math.round(track.bpm) : "—"}
                    </TableCell>
                    <TableCell>
                      {track.camelotKey ? (
                        <span
                          className={cn(
                            "inline-flex h-5 items-center rounded-full border px-2 font-mono text-[11px] font-medium",
                            getCamelotBadgeClasses(track.camelotKey)
                          )}
                        >
                          {track.camelotKey}
                        </span>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </TableCell>
                    <TableCell className="max-w-[140px]">
                      <span
                        className="block truncate"
                        title={track.genre ?? undefined}
                      >
                        {track.genre ?? "—"}
                      </span>
                    </TableCell>
                    <TableCell className="text-right font-mono tabular-nums">
                      {track.year ?? "—"}
                    </TableCell>
                    <TableCell className="text-right font-mono tabular-nums">
                      {formatTrackDuration(track.durationSeconds)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}

          {detailPagination && detailPagination.totalPages > 1 ? (
            <div className="flex flex-col gap-2 border-t pt-3 sm:flex-row sm:items-center sm:justify-between">
              <span className="text-xs text-muted-foreground">
                Page {detailPagination.page} of {detailPagination.totalPages} ·{" "}
                {formatNumber(detailPagination.total)} tracks
              </span>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={detailPagination.page <= 1}
                  onClick={() => setDetailPage((page) => Math.max(1, page - 1))}
                >
                  <ChevronLeft className="size-3.5" />
                  Previous
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={detailPagination.page >= detailPagination.totalPages}
                  onClick={() =>
                    setDetailPage((page) =>
                      Math.min(detailPagination.totalPages, page + 1)
                    )
                  }
                >
                  Next
                  <ChevronRight className="size-3.5" />
                </Button>
              </div>
            </div>
          ) : null}
        </DialogContent>
      </Dialog>

      <AlertDialog
        open={deleteTarget !== null}
        onOpenChange={(open) => {
          if (!open && !deleteCrateMutation.isPending) setDeleteTarget(null)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {deleteTarget?.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              This permanently removes the crate from your Sway library. Your
              local DJ library files stay untouched, and you can re-import
              anytime.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleteCrateMutation.isPending}>
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={deleteCrateMutation.isPending}
              onClick={() => {
                void handleDeleteCrate()
              }}
            >
              {deleteCrateMutation.isPending ? "Deleting…" : "Delete crate"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={clearDialogOpen}
        onOpenChange={(open) => {
          if (!open && !clearLibraryMutation.isPending) setClearDialogOpen(open)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Clear your entire library?</AlertDialogTitle>
            <AlertDialogDescription>
              This permanently removes all imported crates, track metadata, and
              crate connections. Your local DJ library files stay untouched, and
              you can re-import anytime.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={clearLibraryMutation.isPending}>
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={clearLibraryMutation.isPending}
              onClick={() => {
                void handleClearLibrary()
              }}
            >
              {clearLibraryMutation.isPending ? "Clearing…" : "Clear library"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {(hasOpenedImport || importDialogOpen) && (
        <Suspense fallback={null}>
          <LibraryImportDialog
            open={importDialogOpen}
            onOpenChange={(open) => {
              if (open) setHasOpenedImport(true)
              setImportDialogOpen(open)
            }}
            initialPlatform={importPlatform}
          />
        </Suspense>
      )}
    </>
  )
}

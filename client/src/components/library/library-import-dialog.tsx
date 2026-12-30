import { useCallback, useEffect, useRef, useState } from "react"
import type { ChangeEvent, DragEvent } from "react"
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  Circle,
  Database,
  Disc3,
  FileAudio,
  FileMusic,
  FolderOpen,
  ListMusic,
  Loader2,
  Music2,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  TrendingUp,
  Upload,
} from "lucide-react"
import { toast } from "@/lib/toast"

import { getApiErrorMessage } from "@/api/client"
import {
  useImportLibraryMutation,
  type LibraryImportResponse,
} from "@/api/library"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Progress } from "@/components/ui/progress"
import { cn } from "@/lib/utils"
import {
  scanDjLibraryFiles,
  type DjLibraryScanResult,
  type DjPlatform,
  type ScanProgress,
  type ScanStage,
} from "@/lib/dj-library-parser"

export interface LibraryImportDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  onImportComplete?: (result: LibraryImportResponse) => void
  initialPlatform?: DjPlatform
}

type Phase = "idle" | "scanning" | "syncing" | "complete" | "empty" | "error"

type StepState = "pending" | "active" | "done"

interface PlatformConfig {
  id: DjPlatform
  label: string
  shortHint: string
  accentDotClass: string
  activeCardClass: string
  dropTitle: string
  dropSubtitle: string
  primaryAction: "folder" | "files"
  folderButtonLabel: string
  filesButtonLabel: string
  accept: string
  guideTitle: string
  databaseStepLabel: string
}

const PLATFORM_CONFIGS: Record<DjPlatform, PlatformConfig> = {
  serato: {
    id: "serato",
    label: "Serato DJ",
    shortHint: ".crate · database V2",
    accentDotClass: "bg-sky-500",
    activeCardClass:
      "border-sky-500/50 bg-sky-500/10 text-foreground ring-1 ring-sky-500/30",
    dropTitle: "Drag & drop your _Serato_ folder",
    dropSubtitle:
      "Supports _Serato_ folders, nested Subcrates (.crate), database V2, CSV, and M3U.",
    primaryAction: "folder",
    folderButtonLabel: "Select _Serato_ Folder",
    filesButtonLabel: "Choose Crate / Library Files",
    accept: ".crate,.xml,.vdjfolder,.csv,.tsv,.m3u,.m3u8,.txt,*",
    guideTitle: "Where do I find my Serato files?",
    databaseStepLabel: "Reading Serato database V2 index",
  },
  rekordbox: {
    id: "rekordbox",
    label: "Rekordbox",
    shortHint: "rekordbox.xml · .txt · .m3u8",
    accentDotClass: "bg-indigo-500",
    activeCardClass:
      "border-indigo-500/50 bg-indigo-500/10 text-foreground ring-1 ring-indigo-500/30",
    dropTitle: "Drag & drop your rekordbox.xml or playlists",
    dropSubtitle:
      "Imports your full XML collection, nested playlist folders, BPMs, keys, and .txt / .m3u8 exports.",
    primaryAction: "files",
    folderButtonLabel: "Select Playlist Folder",
    filesButtonLabel: "Choose Rekordbox XML / Playlists",
    accept: ".xml,.txt,.m3u8,.m3u,.csv,.tsv,.crate,.vdjfolder,*",
    guideTitle: "How do I export from Rekordbox?",
    databaseStepLabel: "Reading Rekordbox XML collection",
  },
  virtualdj: {
    id: "virtualdj",
    label: "VirtualDJ",
    shortHint: "database.xml · .vdjfolder · .m3u",
    accentDotClass: "bg-emerald-500",
    activeCardClass:
      "border-emerald-500/50 bg-emerald-500/10 text-foreground ring-1 ring-emerald-500/30",
    dropTitle: "Drag & drop your VirtualDJ folder or .vdjfolder crates",
    dropSubtitle:
      "Supports VirtualDJ database.xml, Virtual Folders (.vdjfolder), and #EXTVDJ playlists (.m3u).",
    primaryAction: "folder",
    folderButtonLabel: "Select VirtualDJ Folder",
    filesButtonLabel: "Choose VirtualDJ Files",
    accept: ".xml,.vdjfolder,.m3u,.m3u8,.csv,.tsv,.txt,.crate,*",
    guideTitle: "Where do I find my VirtualDJ files?",
    databaseStepLabel: "Reading VirtualDJ database.xml index",
  },
}

const PLATFORM_ORDER: DjPlatform[] = ["serato", "rekordbox", "virtualdj"]

const STAGE_ORDER: ScanStage[] = [
  "discovering",
  "reading_database",
  "parsing_crates",
  "enriching",
  "analyzing",
  "complete",
]

const INITIAL_PROGRESS: ScanProgress = {
  stage: "discovering",
  message: "Preparing files",
  percent: 0,
  filesProcessed: 0,
  totalFiles: 0,
  currentFile: null,
  cratesFound: 0,
  tracksFound: 0,
  skippedAudioFiles: 0,
  hasDatabaseV2: false,
  hasLibraryDatabase: false,
  detectedPlatforms: [],
}

function readAllDirectoryEntries(
  reader: FileSystemDirectoryReader
): Promise<FileSystemEntry[]> {
  return new Promise((resolve, reject) => {
    const entries: FileSystemEntry[] = []
    const readBatch = () => {
      reader.readEntries((batch) => {
        if (batch.length === 0) {
          resolve(entries)
          return
        }
        entries.push(...batch)
        readBatch()
      }, reject)
    }
    readBatch()
  })
}

async function collectEntryFiles(
  entry: FileSystemEntry,
  output: File[],
  relativePaths: WeakMap<File, string>
): Promise<void> {
  if (entry.isFile) {
    const file = await new Promise<File>((resolve, reject) => {
      ;(entry as FileSystemFileEntry).file(resolve, reject)
    })
    if (entry.fullPath) {
      relativePaths.set(file, entry.fullPath.replace(/^\/+/, ""))
    }
    output.push(file)
    return
  }

  if (entry.isDirectory) {
    const reader = (entry as FileSystemDirectoryEntry).createReader()
    const children = await readAllDirectoryEntries(reader)
    for (const child of children) {
      await collectEntryFiles(child, output, relativePaths)
    }
  }
}

async function collectDroppedFiles(
  dataTransfer: DataTransfer
): Promise<{ files: File[]; relativePaths: WeakMap<File, string> }> {
  const relativePaths = new WeakMap<File, string>()
  const entries: FileSystemEntry[] = []
  const items = Array.from(dataTransfer.items ?? [])

  for (const item of items) {
    if (item.kind !== "file") continue
    const entry =
      typeof item.webkitGetAsEntry === "function"
        ? item.webkitGetAsEntry()
        : null
    if (entry) entries.push(entry)
  }

  if (entries.length > 0) {
    const files: File[] = []
    for (const entry of entries) {
      await collectEntryFiles(entry, files, relativePaths)
    }
    if (files.length > 0) return { files, relativePaths }
  }

  return { files: Array.from(dataTransfer.files ?? []), relativePaths }
}

function formatCount(value: number): string {
  return value.toLocaleString()
}

function getPlatformSuccessTitle(result: DjLibraryScanResult | null): string {
  if (!result) return "DJ library imported"
  if (result.source === "serato") return "Serato library imported"
  if (result.source === "rekordbox") return "Rekordbox library imported"
  if (result.source === "virtualdj") return "VirtualDJ library imported"
  return "DJ library imported"
}

function getPlatformLabel(platform: DjPlatform): string {
  return PLATFORM_CONFIGS[platform].label
}

function getDatabaseStepLabel(
  progress: ScanProgress | null,
  selectedPlatform: DjPlatform
): string {
  const detected = progress?.detectedPlatforms ?? []
  if (detected.length > 1) return "Reading DJ library & XML indexes"
  if (detected.length === 1) {
    return PLATFORM_CONFIGS[detected[0]].databaseStepLabel
  }
  return PLATFORM_CONFIGS[selectedPlatform].databaseStepLabel
}

export function LibraryImportDialog({
  open,
  onOpenChange,
  onImportComplete,
  initialPlatform = "serato",
}: LibraryImportDialogProps) {
  const importMutation = useImportLibraryMutation()
  const folderInputRef = useRef<HTMLInputElement>(null)
  const filesInputRef = useRef<HTMLInputElement>(null)
  const runningRef = useRef(false)

  const [platformOverride, setPlatformOverride] = useState<DjPlatform | null>(
    null
  )
  const selectedPlatform = platformOverride ?? initialPlatform
  const [phase, setPhase] = useState<Phase>("idle")
  const [scanProgress, setScanProgress] = useState<ScanProgress | null>(null)
  const [scanResult, setScanResult] = useState<DjLibraryScanResult | null>(null)
  const [importResult, setImportResult] =
    useState<LibraryImportResponse | null>(null)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [replaceExisting, setReplaceExisting] = useState(false)
  const [isDragging, setIsDragging] = useState(false)
  const [syncPercent, setSyncPercent] = useState(82)

  const busy = phase === "scanning" || phase === "syncing"
  const activeConfig = PLATFORM_CONFIGS[selectedPlatform]

  const resetAll = useCallback(() => {
    setPlatformOverride(null)
    setPhase("idle")
    setScanProgress(null)
    setScanResult(null)
    setImportResult(null)
    setErrorMessage(null)
    setSyncPercent(82)
    setIsDragging(false)
  }, [])

  useEffect(() => {
    if (!open && !runningRef.current) {
      resetAll()
    }
  }, [open, resetAll])

  useEffect(() => {
    if (phase !== "syncing") return
    const timer = window.setInterval(() => {
      setSyncPercent((current) => (current >= 95 ? 95 : current + 1))
    }, 220)
    return () => window.clearInterval(timer)
  }, [phase])

  const processFiles = useCallback(
    async (files: File[], relativePaths?: WeakMap<File, string>) => {
      if (files.length === 0 || runningRef.current) return
      runningRef.current = true
      setPhase("scanning")
      setErrorMessage(null)
      setScanResult(null)
      setImportResult(null)
      setScanProgress(INITIAL_PROGRESS)

      try {
        const result = await scanDjLibraryFiles(files, {
          sourceHint: selectedPlatform,
          relativePaths,
          onProgress: (progress) => {
            setScanProgress(progress)
          },
        })
        setScanResult(result)

        if (result.crates.length === 0) {
          setPhase("empty")
          return
        }

        setPhase("syncing")
        setSyncPercent(82)

        const response = await importMutation.mutateAsync({
          source: result.source,
          replaceExisting,
          skippedAudioFiles: result.skippedAudioFiles,
          fileNames: result.fileNames,
          crates: result.crates,
        })

        setImportResult(response)
        setPhase("complete")

        const importedCrates = response.import.crateCount
        const importedTracks = response.import.uniqueTrackCount
        toast.success(getPlatformSuccessTitle(result), {
          flaggedTitle: `${getPlatformSuccessTitle(result)}!`,
          description: `${formatCount(importedCrates)} crate${
            importedCrates === 1 ? "" : "s"
          } and ${formatCount(importedTracks)} unique track${
            importedTracks === 1 ? "" : "s"
          } are now in Sway.`,
          flaggedDescription: `${formatCount(importedCrates)} crate(s) and ${formatCount(importedTracks)} unique track(s) are now in Sway.`,
        })
      } catch (error) {
        setErrorMessage(
          getApiErrorMessage(
            error,
            "Something went wrong while importing your DJ library. Please try again."
          )
        )
        setPhase("error")
      } finally {
        runningRef.current = false
      }
    },
    [importMutation, replaceExisting, selectedPlatform]
  )

  const handleOpenChange = (next: boolean) => {
    if (!next && busy) return
    onOpenChange(next)
  }

  const handleInputChange = (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? [])
    event.target.value = ""
    if (files.length > 0) void processFiles(files)
  }

  const handleDragEnter = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault()
    if (busy) return
    setIsDragging(true)
  }

  const handleDragOver = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault()
    if (busy) return
    setIsDragging(true)
  }

  const handleDragLeave = (event: DragEvent<HTMLDivElement>) => {
    const nextTarget = event.relatedTarget as Node | null
    if (nextTarget && event.currentTarget.contains(nextTarget)) return
    setIsDragging(false)
  }

  const handleDrop = async (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault()
    setIsDragging(false)
    if (busy) return
    const { files, relativePaths } = await collectDroppedFiles(
      event.dataTransfer
    )
    if (files.length > 0) void processFiles(files, relativePaths)
  }

  const handleImportMore = () => {
    resetAll()
  }

  const handleViewTrends = () => {
    if (!importResult) return
    onOpenChange(false)
    onImportComplete?.(importResult)
  }

  const scanSteps = [
    {
      icon: FileMusic,
      label: "Discovering metadata files & skipping audio",
    },
    {
      icon: Database,
      label: getDatabaseStepLabel(scanProgress, selectedPlatform),
    },
    {
      icon: ListMusic,
      label: "Scanning crates, folders & playlists",
    },
    {
      icon: Music2,
      label: "Matching BPM, Camelot keys & normalizing metadata",
    },
    {
      icon: Sparkles,
      label: "Syncing metadata & updating your personal trends",
    },
  ]

  const activeStageIndex =
    phase === "complete"
      ? STAGE_ORDER.length - 1
      : phase === "syncing"
        ? STAGE_ORDER.length - 2
        : STAGE_ORDER.indexOf(scanProgress?.stage ?? "discovering")

  const stepState = (index: number): StepState => {
    if (phase === "complete") return "done"
    if (index < activeStageIndex) return "done"
    if (index === activeStageIndex) return "active"
    return "pending"
  }

  const barValue =
    phase === "complete"
      ? 100
      : phase === "syncing"
        ? syncPercent
        : phase === "scanning"
          ? Math.min(80, Math.round((scanProgress?.percent ?? 0) * 0.8))
          : 0

  const warnings: string[] = []
  if (scanResult) {
    warnings.push(...scanResult.warnings)
  }

  const summary = importResult
    ? {
        crateCount: importResult.import.crateCount,
        uniqueTrackCount: importResult.import.uniqueTrackCount,
        connectionCount: importResult.import.connectionCount,
        bpmRange:
          importResult.import.summary?.bpmRange ??
          scanResult?.stats.bpmRange ??
          null,
        topGenres:
          importResult.import.summary?.topGenres ??
          scanResult?.stats.topGenres ??
          [],
        detectedPlatforms: scanResult?.detectedPlatforms ?? [],
      }
    : null

  const description =
    phase === "scanning"
      ? "Scanning your files locally — nothing is uploaded until metadata is ready."
      : phase === "syncing"
        ? "Uploading crate metadata and updating your Sway library."
        : phase === "complete"
          ? "Your crates, playlists, and track metadata are now part of Sway."
          : "Import crates, BPMs, and Camelot keys from Serato, Rekordbox, or VirtualDJ."

  const folderButton = (
    <Button
      type="button"
      variant={activeConfig.primaryAction === "folder" ? "default" : "outline"}
      className="sm:w-auto"
      onClick={() => folderInputRef.current?.click()}
    >
      <FolderOpen />
      {activeConfig.folderButtonLabel}
    </Button>
  )

  const filesButton = (
    <Button
      type="button"
      variant={activeConfig.primaryAction === "files" ? "default" : "outline"}
      className="sm:w-auto"
      onClick={() => filesInputRef.current?.click()}
    >
      <FileMusic />
      {activeConfig.filesButtonLabel}
    </Button>
  )

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent
        className="max-h-[90vh] gap-5 overflow-y-auto sm:max-w-2xl"
        showCloseButton={!busy}
        onEscapeKeyDown={(event) => {
          if (busy) event.preventDefault()
        }}
        onInteractOutside={(event) => {
          if (busy) event.preventDefault()
        }}
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-lg">
            <span className="flex size-8 items-center justify-center rounded-lg bg-primary/10 text-primary">
              <Disc3 className="size-4" />
            </span>
            Import DJ Crates &amp; Library
          </DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>

        {phase === "idle" && (
          <div className="flex flex-col gap-4">
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-muted-foreground">
                  Choose your DJ software
                </span>
                <span className="text-[11px] text-muted-foreground">
                  Auto-detects any format on drop
                </span>
              </div>
              <div
                role="tablist"
                aria-label="DJ software platform"
                className="grid grid-cols-1 gap-2 sm:grid-cols-3"
              >
                {PLATFORM_ORDER.map((platformId) => {
                  const config = PLATFORM_CONFIGS[platformId]
                  const isActive = selectedPlatform === platformId
                  return (
                    <button
                      key={platformId}
                      type="button"
                      role="tab"
                      aria-selected={isActive}
                      onClick={() => setPlatformOverride(platformId)}
                      className={cn(
                        "flex cursor-pointer flex-col items-start gap-1 rounded-lg border px-3 py-2.5 text-left transition-all",
                        isActive
                          ? config.activeCardClass
                          : "border-border bg-muted/20 text-muted-foreground hover:border-foreground/20 hover:bg-muted/40 hover:text-foreground"
                      )}
                    >
                      <span className="flex items-center gap-2 text-sm font-medium">
                        <span
                          className={cn(
                            "size-2 shrink-0 rounded-full",
                            config.accentDotClass
                          )}
                        />
                        {config.label}
                      </span>
                      <span className="font-mono text-[11px] text-muted-foreground">
                        {config.shortHint}
                      </span>
                    </button>
                  )
                })}
              </div>
            </div>

            <div
              role="group"
              aria-label="DJ library file drop zone"
              onDragEnter={handleDragEnter}
              onDragOver={handleDragOver}
              onDragLeave={handleDragLeave}
              onDrop={(event) => void handleDrop(event)}
              className={cn(
                "flex flex-col items-center justify-center gap-3 rounded-xl border-2 border-dashed px-6 py-8 text-center transition-colors",
                isDragging
                  ? "border-primary bg-primary/5"
                  : "border-border bg-muted/20 hover:border-primary/50 hover:bg-muted/30"
              )}
            >
              <span
                className={cn(
                  "flex size-12 items-center justify-center rounded-full border bg-background transition-colors",
                  isDragging
                    ? "border-primary text-primary"
                    : "text-muted-foreground"
                )}
              >
                <Upload className="size-5" />
              </span>
              <div className="space-y-1">
                <p className="text-sm font-medium">
                  {isDragging
                    ? "Drop your DJ library or crate files"
                    : activeConfig.dropTitle}
                </p>
                <p className="max-w-md text-xs text-muted-foreground">
                  {activeConfig.dropSubtitle}
                </p>
              </div>
              <div className="flex w-full flex-col gap-2 sm:flex-row sm:justify-center">
                {activeConfig.primaryAction === "files" ? (
                  <>
                    {filesButton}
                    {folderButton}
                  </>
                ) : (
                  <>
                    {folderButton}
                    {filesButton}
                  </>
                )}
              </div>
            </div>

            <input
              ref={folderInputRef}
              type="file"
              multiple
              tabIndex={-1}
              className="hidden"
              onChange={handleInputChange}
              {...({ webkitdirectory: "", directory: "" } as Record<
                string,
                string
              >)}
            />
            <input
              ref={filesInputRef}
              type="file"
              multiple
              tabIndex={-1}
              className="hidden"
              accept={activeConfig.accept}
              onChange={handleInputChange}
            />

            <div className="flex items-start gap-2.5 rounded-lg border border-emerald-500/20 bg-emerald-500/5 px-3 py-2.5 text-xs text-muted-foreground">
              <ShieldCheck className="mt-0.5 size-4 shrink-0 text-emerald-500" />
              <p>
                <span className="font-medium text-foreground">
                  Metadata only
                </span>{" "}
                — audio files (.mp3, .wav, .flac, etc.) are automatically
                skipped and never leave your device.
              </p>
            </div>

            <Collapsible className="rounded-lg border bg-muted/20">
              <CollapsibleTrigger asChild>
                <button
                  type="button"
                  className="group flex w-full cursor-pointer items-center justify-between gap-2 px-3 py-2.5 text-left text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
                >
                  <span className="flex items-center gap-2">
                    <Database className="size-3.5" />
                    {activeConfig.guideTitle}
                  </span>
                  <ChevronDown className="size-3.5 transition-transform group-data-[state=open]:rotate-180" />
                </button>
              </CollapsibleTrigger>
              <CollapsibleContent className="space-y-2 border-t px-3 py-2.5 text-xs text-muted-foreground">
                {selectedPlatform === "serato" && (
                  <>
                    <p>
                      <span className="font-medium text-foreground">
                        macOS:
                      </span>{" "}
                      <code className="rounded bg-muted px-1 py-0.5 font-mono text-[11px]">
                        ~/Music/_Serato_
                      </code>
                    </p>
                    <p>
                      <span className="font-medium text-foreground">
                        Windows:
                      </span>{" "}
                      <code className="rounded bg-muted px-1 py-0.5 font-mono text-[11px]">
                        Music\_Serato_
                      </code>
                    </p>
                    <p>
                      Grab{" "}
                      <code className="rounded bg-muted px-1 py-0.5 font-mono text-[11px]">
                        Subcrates/*.crate
                      </code>{" "}
                      plus{" "}
                      <code className="rounded bg-muted px-1 py-0.5 font-mono text-[11px]">
                        database V2
                      </code>{" "}
                      for full BPM, key, and genre tags. You can also import{" "}
                      <code className="rounded bg-muted px-1 py-0.5 font-mono text-[11px]">
                        .csv
                      </code>{" "}
                      or{" "}
                      <code className="rounded bg-muted px-1 py-0.5 font-mono text-[11px]">
                        .m3u
                      </code>{" "}
                      exports.
                    </p>
                  </>
                )}

                {selectedPlatform === "rekordbox" && (
                  <>
                    <p>
                      <span className="font-medium text-foreground">
                        Full collection &amp; playlists (recommended):
                      </span>{" "}
                      In Rekordbox, click{" "}
                      <code className="rounded bg-muted px-1 py-0.5 font-mono text-[11px]">
                        File → Export Collection in xml format
                      </code>{" "}
                      and upload the saved{" "}
                      <code className="rounded bg-muted px-1 py-0.5 font-mono text-[11px]">
                        rekordbox.xml
                      </code>{" "}
                      file. This preserves all playlist folders, BPMs, Camelot
                      keys, genres, and comments.
                    </p>
                    <p>
                      <span className="font-medium text-foreground">
                        Single playlists:
                      </span>{" "}
                      Right-click any playlist in Rekordbox →{" "}
                      <code className="rounded bg-muted px-1 py-0.5 font-mono text-[11px]">
                        Export a playlist to a file
                      </code>{" "}
                      as{" "}
                      <code className="rounded bg-muted px-1 py-0.5 font-mono text-[11px]">
                        .txt
                      </code>{" "}
                      or{" "}
                      <code className="rounded bg-muted px-1 py-0.5 font-mono text-[11px]">
                        .m3u8
                      </code>
                      .
                    </p>
                  </>
                )}

                {selectedPlatform === "virtualdj" && (
                  <>
                    <p>
                      <span className="font-medium text-foreground">
                        macOS:
                      </span>{" "}
                      <code className="rounded bg-muted px-1 py-0.5 font-mono text-[11px]">
                        ~/Library/Application Support/VirtualDJ
                      </code>
                    </p>
                    <p>
                      <span className="font-medium text-foreground">
                        Windows:
                      </span>{" "}
                      <code className="rounded bg-muted px-1 py-0.5 font-mono text-[11px]">
                        Documents\VirtualDJ
                      </code>
                    </p>
                    <p>
                      Select your{" "}
                      <code className="rounded bg-muted px-1 py-0.5 font-mono text-[11px]">
                        VirtualDJ
                      </code>{" "}
                      folder — or pick{" "}
                      <code className="rounded bg-muted px-1 py-0.5 font-mono text-[11px]">
                        database.xml
                      </code>{" "}
                      together with{" "}
                      <code className="rounded bg-muted px-1 py-0.5 font-mono text-[11px]">
                        Folders/*.vdjfolder
                      </code>{" "}
                      and{" "}
                      <code className="rounded bg-muted px-1 py-0.5 font-mono text-[11px]">
                        Playlists/*.m3u
                      </code>{" "}
                      for full BPM, Camelot key, and genre metadata.
                    </p>
                  </>
                )}
              </CollapsibleContent>
            </Collapsible>

            <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border px-3 py-2.5 text-sm transition-colors hover:bg-muted/30">
              <input
                type="checkbox"
                className="mt-0.5 size-4 shrink-0 accent-primary"
                checked={replaceExisting}
                onChange={(event) => setReplaceExisting(event.target.checked)}
                disabled={busy}
              />
              <span className="flex flex-col gap-0.5">
                <span className="font-medium">Replace existing crates</span>
                <span className="text-xs text-muted-foreground">
                  Off: merge and update matching crates across Serato, Rekordbox
                  &amp; VirtualDJ. On: clear previously imported crates first.
                </span>
              </span>
            </label>
          </div>
        )}

        {(phase === "scanning" || phase === "syncing") && (
          <div className="flex flex-col gap-4">
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-3 text-xs">
                <span className="flex items-center gap-1.5 text-muted-foreground">
                  <Loader2 className="size-3.5 animate-spin text-primary" />
                  {phase === "syncing"
                    ? "Syncing metadata to Sway…"
                    : (scanProgress?.message ?? "Scanning files…")}
                </span>
                <span className="font-mono tabular-nums text-muted-foreground">
                  {barValue}%
                </span>
              </div>
              <Progress value={barValue} className="h-2.5" />
            </div>

            <ul className="flex flex-col gap-2 rounded-lg border bg-muted/20 p-3">
              {scanSteps.map((step, index) => {
                const state = stepState(index)
                const StepIcon = step.icon
                return (
                  <li
                    key={step.label}
                    className={cn(
                      "flex items-center gap-2.5 text-sm transition-colors",
                      state === "active" && "font-medium text-foreground",
                      state === "done" && "text-foreground",
                      state === "pending" && "text-muted-foreground"
                    )}
                  >
                    <span className="flex size-5 shrink-0 items-center justify-center">
                      {state === "done" ? (
                        <CheckCircle2 className="size-4 text-emerald-500" />
                      ) : state === "active" ? (
                        <Loader2 className="size-4 animate-spin text-primary" />
                      ) : (
                        <Circle className="size-4 text-muted-foreground/40" />
                      )}
                    </span>
                    <StepIcon
                      className={cn(
                        "size-3.5 shrink-0",
                        state === "pending"
                          ? "text-muted-foreground/50"
                          : "text-muted-foreground"
                      )}
                    />
                    <span className="min-w-0 flex-1">{step.label}</span>
                  </li>
                )
              })}
            </ul>

            <div className="grid grid-cols-3 gap-2">
              <div className="rounded-lg border bg-muted/20 px-3 py-2">
                <p className="text-[11px] uppercase tracking-wide text-muted-foreground">
                  Crates found
                </p>
                <p className="text-lg font-semibold tabular-nums">
                  {formatCount(scanProgress?.cratesFound ?? 0)}
                </p>
              </div>
              <div className="rounded-lg border bg-muted/20 px-3 py-2">
                <p className="text-[11px] uppercase tracking-wide text-muted-foreground">
                  Tracks indexed
                </p>
                <p className="text-lg font-semibold tabular-nums">
                  {formatCount(scanProgress?.tracksFound ?? 0)}
                </p>
              </div>
              <div className="rounded-lg border bg-muted/20 px-3 py-2">
                <p className="text-[11px] uppercase tracking-wide text-muted-foreground">
                  Audio skipped
                </p>
                <p className="text-lg font-semibold tabular-nums">
                  {formatCount(scanProgress?.skippedAudioFiles ?? 0)}
                </p>
              </div>
            </div>

            <div className="flex min-w-0 items-center gap-2 rounded-lg border bg-muted/20 px-3 py-2">
              <FileAudio className="size-3.5 shrink-0 text-muted-foreground" />
              <span className="shrink-0 text-[11px] uppercase tracking-wide text-muted-foreground">
                Current file
              </span>
              <code className="min-w-0 flex-1 truncate rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] text-foreground">
                {phase === "syncing"
                  ? "Uploading crate metadata…"
                  : (scanProgress?.currentFile ?? "Preparing files…")}
              </code>
            </div>

            <p className="text-xs text-muted-foreground">
              {phase === "syncing"
                ? "Hang tight — we're saving your crates and refreshing your trends."
                : `${formatCount(scanProgress?.filesProcessed ?? 0)} of ${formatCount(
                    scanProgress?.totalFiles ?? 0
                  )} files processed locally.`}
            </p>
          </div>
        )}

        {phase === "complete" && summary && (
          <div className="flex flex-col gap-4">
            <div className="flex flex-col items-center gap-2 text-center">
              <span className="flex size-12 items-center justify-center rounded-full bg-emerald-500/10 text-emerald-500">
                <CheckCircle2 className="size-6" />
              </span>
              <div className="space-y-1">
                <p className="text-base font-medium">
                  {getPlatformSuccessTitle(scanResult)}
                </p>
                <p className="text-xs text-muted-foreground">
                  Your crates, BPMs, and Camelot keys are ready to explore.
                </p>
              </div>
              {summary.detectedPlatforms.length > 0 && (
                <div className="flex flex-wrap justify-center gap-1.5 pt-1">
                  {summary.detectedPlatforms.map((platform) => (
                    <Badge
                      key={platform}
                      variant="outline"
                      className="gap-1.5 font-normal"
                    >
                      <span
                        className={cn(
                          "size-1.5 rounded-full",
                          PLATFORM_CONFIGS[platform].accentDotClass
                        )}
                      />
                      {getPlatformLabel(platform)}
                    </Badge>
                  ))}
                </div>
              )}
            </div>

            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <div className="rounded-lg border bg-muted/20 px-3 py-2">
                <p className="text-[11px] uppercase tracking-wide text-muted-foreground">
                  Crates
                </p>
                <p className="text-lg font-semibold tabular-nums">
                  {formatCount(summary.crateCount)}
                </p>
              </div>
              <div className="rounded-lg border bg-muted/20 px-3 py-2">
                <p className="text-[11px] uppercase tracking-wide text-muted-foreground">
                  Unique tracks
                </p>
                <p className="text-lg font-semibold tabular-nums">
                  {formatCount(summary.uniqueTrackCount)}
                </p>
              </div>
              <div className="rounded-lg border bg-muted/20 px-3 py-2">
                <p className="text-[11px] uppercase tracking-wide text-muted-foreground">
                  BPM range
                </p>
                <p className="text-lg font-semibold tabular-nums">
                  {summary.bpmRange
                    ? `${summary.bpmRange.min}–${summary.bpmRange.max}`
                    : "—"}
                </p>
              </div>
              <div className="rounded-lg border bg-muted/20 px-3 py-2">
                <p className="text-[11px] uppercase tracking-wide text-muted-foreground">
                  Connections
                </p>
                <p className="text-lg font-semibold tabular-nums">
                  {formatCount(summary.connectionCount)}
                </p>
              </div>
            </div>

            {summary.topGenres.length > 0 && (
              <div className="flex flex-col gap-2">
                <p className="text-[11px] uppercase tracking-wide text-muted-foreground">
                  Top genres
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {summary.topGenres.slice(0, 6).map((genre) => (
                    <Badge key={genre.genre} variant="secondary">
                      {genre.genre}
                      <span className="text-muted-foreground">
                        {formatCount(genre.count)}
                      </span>
                    </Badge>
                  ))}
                </div>
              </div>
            )}

            {warnings.length > 0 && (
              <ul className="flex flex-col gap-1.5 rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 text-xs text-amber-700 dark:text-amber-400">
                {warnings.map((warning) => (
                  <li key={warning} className="flex items-start gap-2">
                    <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
                    <span>{warning}</span>
                  </li>
                ))}
              </ul>
            )}

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={handleImportMore}
              >
                <RefreshCw />
                Import More
              </Button>
              <Button type="button" onClick={handleViewTrends}>
                <TrendingUp />
                View My Trends
              </Button>
            </DialogFooter>
          </div>
        )}

        {phase === "empty" && (
          <div className="flex flex-col items-center gap-3 text-center">
            <span className="flex size-12 items-center justify-center rounded-full bg-amber-500/10 text-amber-500">
              <AlertTriangle className="size-6" />
            </span>
            <div className="space-y-1">
              <p className="text-base font-medium">
                No DJ crates or library files found
              </p>
              <p className="max-w-md text-xs text-muted-foreground">
                We didn&apos;t find any{" "}
                <code className="rounded bg-muted px-1 py-0.5 font-mono text-[11px]">
                  .crate
                </code>
                ,{" "}
                <code className="rounded bg-muted px-1 py-0.5 font-mono text-[11px]">
                  database V2
                </code>
                ,{" "}
                <code className="rounded bg-muted px-1 py-0.5 font-mono text-[11px]">
                  rekordbox.xml
                </code>
                ,{" "}
                <code className="rounded bg-muted px-1 py-0.5 font-mono text-[11px]">
                  database.xml
                </code>
                ,{" "}
                <code className="rounded bg-muted px-1 py-0.5 font-mono text-[11px]">
                  .vdjfolder
                </code>
                ,{" "}
                <code className="rounded bg-muted px-1 py-0.5 font-mono text-[11px]">
                  .csv
                </code>
                , or{" "}
                <code className="rounded bg-muted px-1 py-0.5 font-mono text-[11px]">
                  .m3u
                </code>{" "}
                files in that selection.
              </p>
              {(scanResult?.skippedAudioFiles ?? 0) > 0 && (
                <p className="text-xs text-muted-foreground">
                  {formatCount(scanResult?.skippedAudioFiles ?? 0)} audio file
                  {scanResult?.skippedAudioFiles === 1 ? "" : "s"} were skipped,
                  as expected.
                </p>
              )}
            </div>
            {warnings.filter(
              (warning) =>
                !warning.startsWith("No supported crate") &&
                !warning.endsWith("unsupported file(s) were skipped.")
            ).length > 0 && (
              <ul className="flex w-full flex-col gap-1.5 rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 text-left text-xs text-amber-700 dark:text-amber-400">
                {warnings
                  .filter(
                    (warning) =>
                      !warning.startsWith("No supported crate") &&
                      !warning.endsWith("unsupported file(s) were skipped.")
                  )
                  .map((warning) => (
                    <li key={warning} className="flex items-start gap-2">
                      <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
                      <span>{warning}</span>
                    </li>
                  ))}
              </ul>
            )}
            <Button type="button" onClick={resetAll}>
              <RefreshCw />
              Try Again
            </Button>
          </div>
        )}

        {phase === "error" && (
          <div className="flex flex-col gap-3">
            <div className="flex items-start gap-2.5 rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">
              <AlertTriangle className="mt-0.5 size-4 shrink-0" />
              <div className="space-y-0.5">
                <p className="font-medium">Import failed</p>
                <p className="text-xs text-destructive/90">
                  {errorMessage ??
                    "Something went wrong while importing your library."}
                </p>
              </div>
            </div>
            <div className="flex justify-end">
              <Button type="button" onClick={resetAll}>
                <RefreshCw />
                Try Again
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}

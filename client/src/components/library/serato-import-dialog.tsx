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
import { toast } from "sonner"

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
  scanSeratoFiles,
  type ScanProgress,
  type ScanStage,
  type SeratoScanResult,
} from "@/lib/serato-parser"

export interface SeratoImportDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  onImportComplete?: (result: LibraryImportResponse) => void
}

type Phase = "idle" | "scanning" | "syncing" | "complete" | "empty" | "error"

type StepState = "pending" | "active" | "done"

const STAGE_ORDER: ScanStage[] = [
  "discovering",
  "reading_database",
  "parsing_crates",
  "enriching",
  "analyzing",
  "complete",
]

const SCAN_STEPS = [
  {
    icon: FileMusic,
    label: "Discovering metadata files & skipping audio",
  },
  {
    icon: Database,
    label: "Reading Serato database V2 index",
  },
  {
    icon: ListMusic,
    label: "Scanning crates & tracklists",
  },
  {
    icon: Music2,
    label: "Matching BPM, Camelot keys & normalizing metadata",
  },
  {
    icon: Sparkles,
    label: "Syncing metadata & updating your personal trends",
  },
] as const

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
  output: File[]
): Promise<void> {
  if (entry.isFile) {
    const file = await new Promise<File>((resolve, reject) => {
      ;(entry as FileSystemFileEntry).file(resolve, reject)
    })
    output.push(file)
    return
  }

  if (entry.isDirectory) {
    const reader = (entry as FileSystemDirectoryEntry).createReader()
    const children = await readAllDirectoryEntries(reader)
    for (const child of children) {
      await collectEntryFiles(child, output)
    }
  }
}

async function collectDroppedFiles(dataTransfer: DataTransfer): Promise<File[]> {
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
      await collectEntryFiles(entry, files)
    }
    if (files.length > 0) return files
  }

  return Array.from(dataTransfer.files ?? [])
}

function formatCount(value: number): string {
  return value.toLocaleString()
}

export function SeratoImportDialog({
  open,
  onOpenChange,
  onImportComplete,
}: SeratoImportDialogProps) {
  const importMutation = useImportLibraryMutation()
  const folderInputRef = useRef<HTMLInputElement>(null)
  const filesInputRef = useRef<HTMLInputElement>(null)
  const runningRef = useRef(false)

  const [phase, setPhase] = useState<Phase>("idle")
  const [scanProgress, setScanProgress] = useState<ScanProgress | null>(null)
  const [scanResult, setScanResult] = useState<SeratoScanResult | null>(null)
  const [importResult, setImportResult] =
    useState<LibraryImportResponse | null>(null)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [replaceExisting, setReplaceExisting] = useState(false)
  const [isDragging, setIsDragging] = useState(false)
  const [syncPercent, setSyncPercent] = useState(82)

  const busy = phase === "scanning" || phase === "syncing"

  const resetAll = useCallback(() => {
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
    async (files: File[]) => {
      if (files.length === 0 || runningRef.current) return
      runningRef.current = true
      setPhase("scanning")
      setErrorMessage(null)
      setScanResult(null)
      setImportResult(null)
      setScanProgress(INITIAL_PROGRESS)

      try {
        const result = await scanSeratoFiles(files, (progress) => {
          setScanProgress(progress)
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
        toast.success("Serato library imported", {
          description: `${formatCount(importedCrates)} crate${
            importedCrates === 1 ? "" : "s"
          } and ${formatCount(importedTracks)} unique track${
            importedTracks === 1 ? "" : "s"
          } are now in Sway.`,
        })
      } catch (error) {
        setErrorMessage(
          getApiErrorMessage(
            error,
            "Something went wrong while importing your Serato library. Please try again."
          )
        )
        setPhase("error")
      } finally {
        runningRef.current = false
      }
    },
    [importMutation, replaceExisting]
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
    const files = await collectDroppedFiles(event.dataTransfer)
    if (files.length > 0) void processFiles(files)
  }

  const handleImportMore = () => {
    resetAll()
  }

  const handleViewTrends = () => {
    if (!importResult) return
    onOpenChange(false)
    onImportComplete?.(importResult)
  }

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
    const hasCrateFiles = scanResult.crates.some(
      (crate) => crate.source === "serato_crate"
    )
    const mentionsDatabase = scanResult.warnings.some((warning) =>
      warning.toLowerCase().includes("database v2")
    )
    if (!scanResult.hasDatabaseV2 && hasCrateFiles && !mentionsDatabase) {
      warnings.push(
        "Tip: include the database V2 file next time so Sway can fill in BPM, Camelot keys, and genres for every track."
      )
    }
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
      }
    : null

  const description =
    phase === "scanning"
      ? "Scanning your files locally — nothing is uploaded until metadata is ready."
      : phase === "syncing"
        ? "Uploading crate metadata and updating your Sway library."
        : phase === "complete"
          ? "Your Serato crates are now part of Sway."
          : "Import your crates, BPMs, and Camelot keys straight from Serato DJ."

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
            Import from Serato
          </DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>

        {phase === "idle" && (
          <div className="flex flex-col gap-4">
            <div
              role="group"
              aria-label="Serato file drop zone"
              onDragEnter={handleDragEnter}
              onDragOver={handleDragOver}
              onDragLeave={handleDragLeave}
              onDrop={(event) => void handleDrop(event)}
              className={cn(
                "flex flex-col items-center justify-center gap-3 rounded-xl border-2 border-dashed px-6 py-9 text-center transition-colors",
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
                    ? "Drop your Serato files"
                    : "Drag & drop your _Serato_ folder"}
                </p>
                <p className="text-xs text-muted-foreground">
                  Folders and individual files both work — including nested
                  Subcrates.
                </p>
              </div>
              <div className="flex w-full flex-col gap-2 sm:flex-row sm:justify-center">
                <Button
                  type="button"
                  className="sm:w-auto"
                  onClick={() => folderInputRef.current?.click()}
                >
                  <FolderOpen />
                  Select _Serato_ Folder
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  className="sm:w-auto"
                  onClick={() => filesInputRef.current?.click()}
                >
                  <FileMusic />
                  Choose Crate / Library Files
                </Button>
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
              accept=".crate,.csv,.tsv,.m3u,.m3u8,.txt,*"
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
                    Where do I find my Serato files?
                  </span>
                  <ChevronDown className="size-3.5 transition-transform group-data-[state=open]:rotate-180" />
                </button>
              </CollapsibleTrigger>
              <CollapsibleContent className="space-y-2 border-t px-3 py-2.5 text-xs text-muted-foreground">
                <p>
                  <span className="font-medium text-foreground">macOS:</span>{" "}
                  <code className="rounded bg-muted px-1 py-0.5 font-mono text-[11px]">
                    ~/Music/_Serato_
                  </code>
                </p>
                <p>
                  <span className="font-medium text-foreground">Windows:</span>{" "}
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
                  Off: merge and update matching crates. On: clear previously
                  imported crates first.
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
              {SCAN_STEPS.map((step, index) => {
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
                <p className="text-base font-medium">Library imported</p>
                <p className="text-xs text-muted-foreground">
                  Your crates, BPMs, and Camelot keys are ready to explore.
                </p>
              </div>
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
                No Serato crates or metadata files found
              </p>
              <p className="text-xs text-muted-foreground">
                We didn't find any{" "}
                <code className="rounded bg-muted px-1 py-0.5 font-mono text-[11px]">
                  .crate
                </code>
                ,{" "}
                <code className="rounded bg-muted px-1 py-0.5 font-mono text-[11px]">
                  database V2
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

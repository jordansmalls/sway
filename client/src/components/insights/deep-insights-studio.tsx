import { useEffect, useState } from "react"
import { Link } from "react-router-dom"
import {
  Activity,
  AlertTriangle,
  Award,
  CalendarClock,
  Check,
  Clock,
  Compass,
  Copy,
  Disc3,
  Download,
  Flame,
  Gauge,
  HeartHandshake,
  History,
  Lightbulb,
  Lock,
  Music2,
  Repeat,
  ShieldCheck,
  Sparkles,
  Target,
  TrendingDown,
  TrendingUp,
  Upload,
  Users,
  Zap,
} from "lucide-react"
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  PolarAngleAxis,
  PolarGrid,
  Radar,
  RadarChart,
  XAxis,
  YAxis,
} from "recharts"
import { toast } from "@/lib/toast"

import { getApiErrorMessage } from "@/api/client"
import {
  useDeepInsightsQuery,
  useDeepInsightsReportQuery,
  useGenerateDeepInsightsMutation,
  type DeepInsightsAiAllowance,
  type DeepInsightsDiscovery,
  type DeepInsightsReportDTO,
  type DeepInsightsTrackItem,
} from "@/api/deep-insights"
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
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "@/components/ui/chart"
import { Progress } from "@/components/ui/progress"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Skeleton } from "@/components/ui/skeleton"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { cn } from "@/lib/utils"
import {
  buildDossierExportPayload,
  buildRadarData,
  formatCooldownRemaining,
  formatDurationMinutes,
  formatSignedDelta,
  getScoreTier,
} from "./deep-insights-helpers"

const snapshotDateFormatter = new Intl.DateTimeFormat("en", {
  month: "short",
  day: "numeric",
  year: "numeric",
})

const snapshotDateTimeFormatter = new Intl.DateTimeFormat("en", {
  month: "short",
  day: "numeric",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
})

const radarChartConfig = {
  score: {
    label: "Score",
    color: "var(--color-chart-1)",
  },
} satisfies ChartConfig

const dayOfWeekChartConfig = {
  requestsReceived: {
    label: "Requests",
    color: "var(--color-chart-1)",
  },
  requestsPlayed: {
    label: "Played",
    color: "var(--color-chart-2)",
  },
} satisfies ChartConfig

const hourlyChartConfig = {
  requestsReceived: {
    label: "Requests",
    color: "var(--color-chart-1)",
  },
  requestsPlayed: {
    label: "Played",
    color: "var(--color-chart-3)",
  },
} satisfies ChartConfig

const phaseChartConfig = {
  requestShare: {
    label: "Request Share %",
    color: "var(--color-chart-1)",
  },
  playRate: {
    label: "Play Rate %",
    color: "var(--color-chart-2)",
  },
} satisfies ChartConfig

const decadeChartConfig = {
  requestCount: {
    label: "Requests",
    color: "var(--color-chart-4)",
  },
  playCount: {
    label: "Played",
    color: "var(--color-chart-2)",
  },
} satisfies ChartConfig

function formatDate(value: string | null | undefined) {
  if (!value) return "—"
  const d = new Date(value)
  if (Number.isNaN(d.getTime())) return "—"
  return snapshotDateFormatter.format(d)
}

function formatDateTime(value: string | null | undefined) {
  if (!value) return "—"
  const d = new Date(value)
  if (Number.isNaN(d.getTime())) return "—"
  return snapshotDateTimeFormatter.format(d)
}

function getCategoryBadgeClass(category: DeepInsightsDiscovery["category"]) {
  switch (category) {
    case "Habits":
      return "border-indigo-500/30 bg-indigo-500/10 text-indigo-700 dark:text-indigo-300"
    case "Events":
      return "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300"
    case "Experiences":
      return "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
    case "Music DNA":
      return "border-pink-500/30 bg-pink-500/10 text-pink-700 dark:text-pink-300"
    case "Crate Strategy":
      return "border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300"
  }
}

function getMomentumBadgeClass(label: string) {
  switch (label) {
    case "Surging":
      return "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
    case "Growing":
      return "border-indigo-500/30 bg-indigo-500/10 text-indigo-700 dark:text-indigo-300"
    case "Cooling":
      return "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300"
    default:
      return "border-border bg-muted/60 text-muted-foreground"
  }
}

function SectionHeading({
  eyebrow,
  title,
  description,
  icon: Icon,
}: {
  eyebrow: string
  title: string
  description: string
  icon: React.ComponentType<{ className?: string }>
}) {
  return (
    <div className="flex flex-col gap-1 pt-2">
      <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
        <Icon className="size-3.5 text-primary" />
        <span>{eyebrow}</span>
      </div>
      <h2 className="text-lg font-semibold tracking-tight sm:text-xl">{title}</h2>
      <p className="text-xs text-muted-foreground sm:text-sm">{description}</p>
    </div>
  )
}

function MiniStatTile({
  label,
  value,
  subtext,
  icon: Icon,
}: {
  label: string
  value: string
  subtext: string
  icon: React.ComponentType<{ className?: string }>
}) {
  return (
    <div className="flex flex-col gap-2 rounded-lg bg-muted/30 p-3 ring-1 ring-foreground/10">
      <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
        <span>{label}</span>
        <Icon className="size-3.5" />
      </div>
      <div className="rounded-md bg-card p-3 ring-1 ring-foreground/10">
        <div className="text-xl font-semibold tracking-tight tabular-nums sm:text-2xl">
          {value}
        </div>
        <p className="mt-1 text-xs text-muted-foreground">{subtext}</p>
      </div>
    </div>
  )
}

function TrackMiniList({
  tracks,
  metricLabel,
  getMetric,
  emptyMessage,
}: {
  tracks: DeepInsightsTrackItem[]
  metricLabel: string
  getMetric: (track: DeepInsightsTrackItem) => string
  emptyMessage: string
}) {
  if (tracks.length === 0) {
    return (
      <div className="flex min-h-32 items-center justify-center rounded-lg border border-dashed p-4 text-center text-xs text-muted-foreground">
        {emptyMessage}
      </div>
    )
  }

  return (
    <div className="divide-y divide-border/70 overflow-hidden rounded-lg border">
      {tracks.map((track, idx) => (
        <div
          key={`${track.spotifyTrackId}-${idx}`}
          className="flex items-center gap-3 px-3 py-2.5 transition-colors hover:bg-muted/30"
        >
          <span className="w-4 shrink-0 text-xs font-medium tabular-nums text-muted-foreground">
            {idx + 1}
          </span>
          {track.albumArtUrl ? (
            <img
              src={track.albumArtUrl}
              alt=""
              loading="lazy"
              decoding="async"
              className="size-9 shrink-0 rounded-md object-cover"
            />
          ) : (
            <div className="flex size-9 shrink-0 items-center justify-center rounded-md bg-muted text-xs font-medium text-muted-foreground">
              {track.title.slice(0, 1).toUpperCase()}
            </div>
          )}
          <div className="min-w-0 flex-1">
            {track.spotifyLink ? (
              <a
                href={track.spotifyLink}
                target="_blank"
                rel="noreferrer"
                className="block truncate text-sm font-medium hover:underline"
              >
                {track.title}
              </a>
            ) : (
              <div className="truncate text-sm font-medium">{track.title}</div>
            )}
            <div className="truncate text-xs text-muted-foreground">
              {track.artist}
              {track.releaseYear ? ` · ${track.releaseYear}` : ""}
            </div>
          </div>
          <div className="shrink-0 text-right">
            <div className="text-xs font-semibold tabular-nums">{getMetric(track)}</div>
            <div className="text-[10px] text-muted-foreground">{metricLabel}</div>
          </div>
        </div>
      ))}
    </div>
  )
}

function PreGenerationShowcase({
  canGenerate,
  isGenerating,
  enforced,
  remainingLabel,
  aiAllowance,
  onGenerate,
}: {
  canGenerate: boolean
  isGenerating: boolean
  enforced: boolean
  remainingLabel: string
  aiAllowance?: DeepInsightsAiAllowance
  onGenerate: () => void
}) {
  const pillars = [
    {
      icon: CalendarClock,
      title: "Your Habits & Timing",
      description:
        "Signature gig nights, 24-hour demand peaks, median request-to-play speed, streaks, and explicit vs. clean instincts.",
    },
    {
      icon: Flame,
      title: "Your Events & Set Arcs",
      description:
        "Warm-Up → Rising → Peak → Closing breakdown, room energy scores, and your Event Hall of Fame.",
    },
    {
      icon: HeartHandshake,
      title: "Your Experiences & Crowd DNA",
      description:
        "Returning superfans, guest dwell time, crowd consensus vs. DJ instinct, missed anthems, and collective listening age.",
    },
    {
      icon: Sparkles,
      title: "Music DNA & AI Playbook",
      description:
        "DJ crate-to-floor overlap (Serato, Rekordbox, VirtualDJ), missing crate gaps, artist conversion efficiency, next-set moves, and a booking pitch.",
    },
  ]

  return (
    <Card className="overflow-hidden border-foreground/10 bg-gradient-to-b from-muted/40 via-card to-card">
      <CardContent className="flex flex-col items-center gap-6 px-6 py-10 text-center sm:py-12">
        <div className="inline-flex items-center gap-2 rounded-full border border-indigo-500/30 bg-indigo-500/10 px-3 py-1 text-xs font-medium text-indigo-700 dark:text-indigo-300">
          <Sparkles className="size-3.5" />
          Weekly Deep Insights Dossier · 1x Per Week in Production
        </div>

        <div className="max-w-2xl space-y-2.5">
          <h2 className="text-2xl font-semibold tracking-tight sm:text-3xl">
            Understand your habits, events, experiences, and insights like NO ONE ELSE.
          </h2>
          <p className="text-sm leading-relaxed text-muted-foreground">
            Generate your weekly intelligence snapshot combining every room, song request, crowd
            vote, guest visit, tracklist, and imported DJ crate into one deep, AI-assisted briefing
            built specifically for working DJs.
          </p>
        </div>

        <div className="grid w-full max-w-4xl gap-3 text-left sm:grid-cols-2">
          {pillars.map((pillar) => (
            <div
              key={pillar.title}
              className="rounded-lg border bg-card/80 p-4 transition-colors hover:bg-muted/30"
            >
              <div className="flex items-center gap-2 text-sm font-semibold">
                <pillar.icon className="size-4 text-primary" />
                {pillar.title}
              </div>
              <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
                {pillar.description}
              </p>
            </div>
          ))}
        </div>

        <div className="flex flex-col items-center gap-2 pt-2">
          <Button
            size="lg"
            disabled={!canGenerate || isGenerating}
            onClick={onGenerate}
            className="gap-2 px-6"
          >
            <Sparkles className="size-4" />
            {isGenerating
              ? "Analyzing your sets & building dossier..."
              : canGenerate
                ? "Generate Your Weekly Deep Insights"
                : `Next Report Unlocks in ${remainingLabel}`}
          </Button>
          {aiAllowance ? (
            <p className="text-xs text-muted-foreground">
              {aiAllowance.allowed ? (
                <>
                  AI synthesis uses{" "}
                  <strong className="font-medium text-foreground">
                    {aiAllowance.creditsRequired} AI credits
                  </strong>{" "}
                  (counts toward your{" "}
                  <Link to="/usage" className="underline underline-offset-4 hover:text-foreground">
                    account usage
                  </Link>
                  {aiAllowance.creditsRemaining !== null
                    ? ` · ${aiAllowance.creditsRemaining} credits left`
                    : ""}
                  ).
                </>
              ) : (
                <>
                  AI limit reached ({aiAllowance.reason ?? "check plan limits"}). Generating now
                  saves deterministic analytics only —{" "}
                  <Link to="/usage" className="underline underline-offset-4 hover:text-foreground">
                    view Usage &amp; Limits
                  </Link>
                  .
                </>
              )}
            </p>
          ) : null}
          <p className="text-xs text-muted-foreground">
            {enforced
              ? "Production cadence: one fresh deep-insights report can be created every 7 days."
              : "Development mode: weekly production cooldown is bypassed so you can test freely."}
          </p>
        </div>
      </CardContent>
    </Card>
  )
}

export function DeepInsightsStudio({
  userId,
  username,
  onOpenImport,
}: {
  userId: string
  username?: string | null
  onOpenImport: () => void
}) {
  const overviewQuery = useDeepInsightsQuery(userId)
  const generateMutation = useGenerateDeepInsightsMutation(userId)
  const [selectedReportId, setSelectedReportId] = useState<string | null>(null)
  const [copiedPitch, setCopiedPitch] = useState(false)

  const latestReport = overviewQuery.data?.latestReport ?? null
  const history = overviewQuery.data?.history ?? []
  const cooldown = overviewQuery.data?.cooldown
  const aiAllowance = overviewQuery.data?.aiAllowance
  const isViewingHistorical = Boolean(
    selectedReportId && latestReport && selectedReportId !== latestReport._id
  )
  const historicalQuery = useDeepInsightsReportQuery(
    userId,
    isViewingHistorical ? selectedReportId : null
  )

  const activeReport: DeepInsightsReportDTO | null = isViewingHistorical
    ? (historicalQuery.data?.report ?? latestReport)
    : latestReport

  useEffect(() => {
    if (!copiedPitch) return
    const timer = window.setTimeout(() => setCopiedPitch(false), 2200)
    return () => window.clearTimeout(timer)
  }, [copiedPitch])

  const canGenerate = cooldown ? cooldown.canGenerate : true
  const remainingLabel = formatCooldownRemaining(cooldown?.remainingMs ?? 0)

  async function handleGenerate() {
    try {
      const res = await generateMutation.mutateAsync()
      setSelectedReportId(res.report._id)
      toast.success("Weekly Deep Insights ready", {
        flaggedTitle: "Weekly Deep Insights Ready!",
        description:
          res.report.aiStatus === "ready"
            ? "Your AI-synthesized weekly DJ dossier has been saved and counted toward your AI usage."
            : res.report.aiStatus === "limit_reached"
              ? "Deterministic analytics saved — AI synthesis was skipped because your account AI limit was reached."
              : "Your deep analytics snapshot has been saved.",
        flaggedDescription:
          res.report.aiStatus === "ready"
            ? "Your weekly DJ dossier has been saved!"
            : res.report.aiStatus === "limit_reached"
              ? "Deterministic analytics saved. AI analysis was skipped because your account AI limit was reached."
              : "Your deep analytics snapshot has been saved.",
      })
    } catch (error) {
      toast.error("Could not generate Deep Insights", {
        flaggedTitle: "Oops. Couldn't generate Deep Insights.",
        description: getApiErrorMessage(
          error,
          "You can generate one Deep Insights report every 7 days in production."
        ),
        flaggedDescription: getApiErrorMessage(
          error,
          "You can generate one Deep Insights report every 7 days in production."
        ),
      })
    }
  }

  function handleDownloadDossier() {
    if (!activeReport) return
    const payload = buildDossierExportPayload(activeReport, username)
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: "application/json",
    })
    const url = window.URL.createObjectURL(blob)
    const link = document.createElement("a")
    const safeUser =
      (username ?? "dj")
        .trim()
        .replace(/[^a-z0-9-_]+/gi, "_")
        .replace(/^_+|_+$/g, "") || "dj"
    const dateStamp = activeReport.generatedAt.slice(0, 10)
    link.href = url
    link.download = `${safeUser}_deep_insights_${dateStamp}.json`
    document.body.appendChild(link)
    link.click()
    link.remove()
    window.URL.revokeObjectURL(url)
  }

  async function handleCopyBookingPitch() {
    if (!activeReport?.synthesis.bookingPitch) return
    try {
      await navigator.clipboard.writeText(activeReport.synthesis.bookingPitch)
      setCopiedPitch(true)
      toast.success("Booking pitch copied to clipboard", {
        flaggedTitle: "Booking Pitch Copied to Clipboard.",
        description: "Ready to paste into emails, press kits, or promoter DMs.",
        flaggedDescription: "Ready to paste into emails, press kits, or promoter DMs.",
        flagGatedDescription: true,
      })
    } catch {
      toast.error("Unable to copy booking pitch", {
        flaggedTitle: "Oops. Couldn't copy booking pitch.",
        description:
          "Your browser blocked clipboard access. Select and copy the text manually instead.",
        flaggedDescription:
          "Your browser blocked clipboard access. Please select and copy the text manually instead.",
        flagGatedDescription: true,
      })
    }
  }

  if (overviewQuery.isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-44 w-full rounded-xl" />
        <div className="grid gap-4 xl:grid-cols-2">
          <Skeleton className="h-72 w-full rounded-xl" />
          <Skeleton className="h-72 w-full rounded-xl" />
        </div>
      </div>
    )
  }

  if (overviewQuery.isError) {
    return (
      <Card className="border-destructive/30 bg-destructive/10">
        <CardContent className="flex flex-col items-center justify-between gap-3 py-6 sm:flex-row">
          <p className="text-sm text-destructive">
            We couldn&apos;t load your Weekly Deep Insights right now.
          </p>
          <Button
            variant="outline"
            size="sm"
            onClick={() => overviewQuery.refetch()}
          >
            Try again
          </Button>
        </CardContent>
      </Card>
    )
  }

  if (!activeReport) {
    return (
      <PreGenerationShowcase
        canGenerate={canGenerate}
        isGenerating={generateMutation.isPending}
        enforced={Boolean(cooldown?.enforced)}
        remainingLabel={remainingLabel}
        aiAllowance={aiAllowance}
        onGenerate={handleGenerate}
      />
    )
  }

  const { metrics, synthesis } = activeReport
  const { overview, habits, events, experiences, musicDna } = metrics
  const radarData = buildRadarData(overview.scorecard)
  const overallTier = getScoreTier(overview.scorecard.overall)

  return (
    <div className="space-y-6">
      {/* Editorial Hero & Weekly Ritual Control Bar */}
      <section className="overflow-hidden rounded-xl border bg-gradient-to-br from-muted/50 via-card to-card p-5 sm:p-6">
        <div className="flex flex-col gap-5 lg:flex-row lg:items-start lg:justify-between">
          <div className="max-w-2xl space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <Badge
                variant="outline"
                className="gap-1 border-indigo-500/30 bg-indigo-500/10 text-indigo-700 dark:text-indigo-300"
              >
                <Sparkles className="size-3" />
                {activeReport.aiStatus === "ready"
                  ? "AI-Synthesized Weekly Dossier"
                  : "Deep Analytics Dossier"}
              </Badge>
              <Badge
                variant="outline"
                className={cn("font-medium", getMomentumBadgeClass(overview.momentum.label))}
              >
                {overview.momentum.label}
              </Badge>
              {cooldown?.enforced ? (
                <Badge variant="secondary" className="gap-1 font-normal">
                  <Lock className="size-3" />
                  1x every {cooldown.cooldownDays} days in production
                </Badge>
              ) : (
                <Badge variant="secondary" className="font-normal">
                  Dev mode · Weekly limit bypassed
                </Badge>
              )}
              {aiAllowance ? (
                <Link
                  to="/usage"
                  className="inline-flex items-center rounded-full border border-border bg-muted/50 px-2.5 py-0.5 text-[11px] font-medium text-muted-foreground transition-colors hover:text-foreground tabular-nums"
                >
                  {aiAllowance.creditsRequired} AI credits / run
                  {aiAllowance.creditsRemaining !== null
                    ? ` · ${aiAllowance.creditsRemaining} left`
                    : ""}
                </Link>
              ) : null}
            </div>

            <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">
              Understand your habits, events, experiences, and insights like NO ONE ELSE.
            </h1>
            <p className="text-xs text-muted-foreground sm:text-sm">
              Snapshot generated {formatDateTime(activeReport.generatedAt)} ·{" "}
              {activeReport.window.totalRoomsAnalyzed.toLocaleString()} rooms,{" "}
              {activeReport.window.totalRequestsAnalyzed.toLocaleString()} requests, and{" "}
              {activeReport.window.totalVotesAnalyzed.toLocaleString()} votes analyzed.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {history.length > 1 ? (
              <Select
                value={selectedReportId ?? latestReport?._id ?? ""}
                onValueChange={(value) => setSelectedReportId(value)}
              >
                <SelectTrigger className="h-9 w-[210px] bg-card text-xs">
                  <History className="mr-1.5 size-3.5 text-muted-foreground" />
                  <SelectValue placeholder="Select snapshot" />
                </SelectTrigger>
                <SelectContent>
                  {history.map((item, idx) => (
                    <SelectItem key={item._id} value={item._id} className="text-xs">
                      {formatDate(item.generatedAt)}
                      {idx === 0 ? " (Latest)" : ""} · {item.overallScore}/100
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : null}

            <Button
              size="sm"
              variant="outline"
              className="h-9 gap-1.5"
              onClick={handleDownloadDossier}
            >
              <Download className="size-3.5" />
              Export Dossier
            </Button>

            <Button
              size="sm"
              className="h-9 gap-1.5"
              disabled={!canGenerate || generateMutation.isPending}
              onClick={handleGenerate}
            >
              {!canGenerate ? (
                <Lock className="size-3.5" />
              ) : (
                <Sparkles className="size-3.5" />
              )}
              {generateMutation.isPending
                ? "Generating..."
                : !canGenerate
                  ? `Unlocks in ${remainingLabel}`
                  : "Generate Weekly Report"}
            </Button>
          </div>
        </div>

        {!canGenerate && cooldown?.nextAvailableAt ? (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-muted/40 px-3.5 py-2 text-xs text-muted-foreground">
            <span className="flex items-center gap-1.5">
              <Clock className="size-3.5" />
              Your weekly report slot is locked in production until{" "}
              <strong className="font-medium text-foreground">
                {formatDateTime(cooldown.nextAvailableAt)}
              </strong>{" "}
              ({remainingLabel} remaining).
            </span>
            <span>Browse past snapshots anytime above.</span>
          </div>
        ) : null}

        {activeReport.aiStatus === "limit_reached" || (aiAllowance && !aiAllowance.allowed) ? (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3.5 py-2 text-xs">
            <span className="text-foreground">
              {activeReport.aiStatus === "limit_reached"
                ? (activeReport.aiError ??
                  "AI synthesis was skipped because your account AI limit was reached. Full deterministic analytics are shown below.")
                : (aiAllowance?.reason ??
                  "Your account AI credit limit is currently reached. New reports will use deterministic analytics until credits refresh.")}
            </span>
            <Link
              to="/usage"
              className="shrink-0 font-medium underline underline-offset-4 hover:opacity-80"
            >
              View Usage &amp; Limits
            </Link>
          </div>
        ) : null}
      </section>

      {historicalQuery.isFetching && isViewingHistorical ? (
        <Skeleton className="h-64 w-full rounded-xl" />
      ) : (
        <>
          {/* AI Executive Briefing + 5-Axis Booth Scorecard */}
          <section className="grid gap-4 xl:grid-cols-[1.25fr_0.75fr]">
            <Card className="flex flex-col justify-between">
              <CardHeader className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <div className="flex size-9 items-center justify-center rounded-lg bg-primary/10 text-primary ring-1 ring-primary/20">
                      <Award className="size-5" />
                    </div>
                    <div>
                      <div className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                        DJ Archetype
                      </div>
                      <CardTitle className="text-base sm:text-lg">
                        {overview.archetype.title}
                      </CardTitle>
                    </div>
                  </div>
                  <span className="text-xs italic text-muted-foreground">
                    {overview.archetype.tagline}
                  </span>
                </div>

                <div className="rounded-lg border bg-muted/30 p-4">
                  <p className="text-base font-semibold leading-snug tracking-tight">
                    {synthesis.headline}
                  </p>
                  <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
                    {synthesis.archetypeNarrative}
                  </p>
                </div>
              </CardHeader>

              <CardContent className="space-y-4">
                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                  <div className="rounded-lg border p-2.5">
                    <div className="text-[11px] text-muted-foreground">30d Rooms</div>
                    <div className="mt-1 flex items-baseline gap-1.5">
                      <span className="text-lg font-semibold tabular-nums">
                        {overview.momentum.recentRooms}
                      </span>
                      <span className="text-[11px] font-medium text-muted-foreground">
                        ({formatSignedDelta(overview.momentum.roomsDelta)})
                      </span>
                    </div>
                  </div>
                  <div className="rounded-lg border p-2.5">
                    <div className="text-[11px] text-muted-foreground">30d Requests</div>
                    <div className="mt-1 flex items-baseline gap-1.5">
                      <span className="text-lg font-semibold tabular-nums">
                        {overview.momentum.recentRequests}
                      </span>
                      <span className="text-[11px] font-medium text-muted-foreground">
                        ({formatSignedDelta(overview.momentum.requestsDelta)})
                      </span>
                    </div>
                  </div>
                  <div className="rounded-lg border p-2.5">
                    <div className="text-[11px] text-muted-foreground">30d Guests</div>
                    <div className="mt-1 flex items-baseline gap-1.5">
                      <span className="text-lg font-semibold tabular-nums">
                        {overview.momentum.recentGuests}
                      </span>
                      <span className="text-[11px] font-medium text-muted-foreground">
                        ({formatSignedDelta(overview.momentum.guestsDelta)})
                      </span>
                    </div>
                  </div>
                  <div className="rounded-lg border p-2.5">
                    <div className="text-[11px] text-muted-foreground">Play Rate Δ</div>
                    <div className="mt-1 flex items-baseline gap-1.5">
                      <span className="text-lg font-semibold tabular-nums">
                        {overview.momentum.recentPlayRate}%
                      </span>
                      <span className="text-[11px] font-medium text-muted-foreground">
                        ({formatSignedDelta(overview.momentum.playRateDelta, "pt")})
                      </span>
                    </div>
                  </div>
                </div>

                {/* Copyable Client Booking Pitch */}
                <div className="rounded-lg border border-dashed bg-muted/20 p-3.5">
                  <div className="mb-1.5 flex items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                      Ready-to-Send Client Booking Pitch
                    </span>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-7 gap-1 px-2 text-xs"
                      onClick={handleCopyBookingPitch}
                    >
                      {copiedPitch ? (
                        <>
                          <Check className="size-3.5 text-emerald-500" />
                          Copied
                        </>
                      ) : (
                        <>
                          <Copy className="size-3.5" />
                          Copy pitch
                        </>
                      )}
                    </Button>
                  </div>
                  <p className="text-xs leading-relaxed text-foreground/90">
                    {synthesis.bookingPitch}
                  </p>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="flex flex-row items-start justify-between gap-2">
                <div>
                  <CardTitle>Booth Intelligence Score</CardTitle>
                  <CardDescription>
                    Five-dimension fingerprint of your live DJ performance.
                  </CardDescription>
                </div>
                <div className="text-right">
                  <div className="text-2xl font-bold tabular-nums">
                    {overview.scorecard.overall}
                    <span className="text-xs font-normal text-muted-foreground">/100</span>
                  </div>
                  <Badge variant="secondary" className="text-[10px]">
                    {overallTier.label}
                  </Badge>
                </div>
              </CardHeader>
              <CardContent className="space-y-4">
                <ChartContainer config={radarChartConfig} className="mx-auto h-56 w-full max-w-80">
                  <RadarChart data={radarData}>
                    <PolarGrid />
                    <PolarAngleAxis dataKey="axis" tick={{ fontSize: 11 }} />
                    <ChartTooltip content={<ChartTooltipContent />} />
                    <Radar
                      dataKey="score"
                      stroke="var(--color-score)"
                      fill="var(--color-score)"
                      fillOpacity={0.28}
                      strokeWidth={2}
                    />
                  </RadarChart>
                </ChartContainer>

                <div className="grid grid-cols-5 gap-1.5 text-center">
                  {radarData.map((axis) => (
                    <div key={axis.axis} className="rounded-md border p-1.5">
                      <div className="text-sm font-semibold tabular-nums">{axis.score}</div>
                      <div className="truncate text-[10px] text-muted-foreground">
                        {axis.axis.split(" ")[0]}
                      </div>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>
          </section>

          {/* AI Strategic Intelligence: Discoveries, Blind Spots, Next-Set Playbook */}
          <section className="grid gap-4 xl:grid-cols-3">
            <Card className="xl:col-span-2">
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Lightbulb className="size-4 text-amber-500" />
                  Key Discoveries
                </CardTitle>
                <CardDescription>
                  High-signal patterns extracted from your habits, events, crowds, and crates.
                </CardDescription>
              </CardHeader>
              <CardContent className="grid gap-3 sm:grid-cols-2">
                {synthesis.keyDiscoveries.map((item, index) => (
                  <div
                    key={`${item.title}-${index}`}
                    className="flex flex-col gap-2 rounded-lg border bg-muted/20 p-3.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <Badge
                        variant="outline"
                        className={cn("text-[10px]", getCategoryBadgeClass(item.category))}
                      >
                        {item.category}
                      </Badge>
                      {item.impact === "high" ? (
                        <span className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                          High Signal
                        </span>
                      ) : null}
                    </div>
                    <div className="text-sm font-semibold leading-snug">{item.title}</div>
                    <p className="text-xs leading-relaxed text-muted-foreground">{item.insight}</p>
                  </div>
                ))}
              </CardContent>
            </Card>

            <div className="flex flex-col gap-4">
              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <AlertTriangle className="size-4 text-amber-500" />
                    Blind Spots
                  </CardTitle>
                  <CardDescription>
                    Untapped demand and patterns worth inspecting.
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-2.5">
                  {synthesis.blindSpots.map((spot, idx) => (
                    <div
                      key={idx}
                      className="rounded-lg border border-amber-500/20 bg-amber-500/5 p-3 text-xs leading-relaxed"
                    >
                      {spot}
                    </div>
                  ))}
                </CardContent>
              </Card>

              <Card className="flex-1">
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <Target className="size-4 text-emerald-500" />
                    Next-Set Playbook
                  </CardTitle>
                  <CardDescription>
                    Actionable moves for your very next room.
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-3">
                  {synthesis.nextSetPlaybook.map((item, idx) => (
                    <div key={idx} className="flex gap-2.5">
                      <div className="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full bg-primary/10 text-[11px] font-semibold text-primary">
                        {idx + 1}
                      </div>
                      <div className="space-y-0.5">
                        <div className="text-xs font-semibold leading-snug">{item.step}</div>
                        <p className="text-[11px] leading-relaxed text-muted-foreground">
                          {item.rationale}
                        </p>
                      </div>
                    </div>
                  ))}
                </CardContent>
              </Card>
            </div>
          </section>

          {/* PILLAR 1: HABITS & HOSTING RHYTHM */}
          <SectionHeading
            eyebrow="Pillar 1 · Habits"
            title="Your Booth Habits & Hosting Rhythm"
            description="When you perform best, how fast you turn requests into speakers, and how your room policies shape the floor."
            icon={CalendarClock}
          />

          <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <MiniStatTile
              label="Signature Night"
              value={habits.signatureDay ?? "—"}
              subtext={
                habits.peakHourLabel
                  ? `Peaks at ${habits.peakHourLabel} UTC · ${habits.chronoProfile}`
                  : habits.chronoProfile
              }
              icon={CalendarClock}
            />
            <MiniStatTile
              label="Median Drop Speed"
              value={
                habits.decisionTiming.medianMinutesToPlay !== null
                  ? `${habits.decisionTiming.medianMinutesToPlay}m`
                  : "—"
              }
              subtext={
                habits.decisionTiming.fastestDropMinutes !== null
                  ? `${habits.decisionTiming.responseStyle} · Fastest ${habits.decisionTiming.fastestDropMinutes}m`
                  : "Mark tracks played to measure latency"
              }
              icon={Zap}
            />
            <MiniStatTile
              label="Hosting Streak"
              value={`${habits.cadence.longestStreakWeeks} wk${habits.cadence.longestStreakWeeks === 1 ? "" : "s"}`}
              subtext={
                habits.cadence.avgRoomDurationMinutes
                  ? `Avg set ${formatDurationMinutes(habits.cadence.avgRoomDurationMinutes)} · Current ${habits.cadence.currentStreakWeeks}w`
                  : `Current streak ${habits.cadence.currentStreakWeeks}w`
              }
              icon={Activity}
            />
            <MiniStatTile
              label="Clean vs. Explicit"
              value={`${habits.explicitPolicy.cleanRoomsCount} / ${habits.explicitPolicy.explicitAllowedRoomsCount}`}
              subtext={`Clean play rate ${habits.explicitPolicy.cleanPlayRate}% vs explicit ${habits.explicitPolicy.explicitPlayRate}%`}
              icon={ShieldCheck}
            />
          </section>

          <section className="grid gap-4 xl:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle>Day-of-Week Activity</CardTitle>
                <CardDescription>
                  Requests received vs. played across every night of the week.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <ChartContainer config={dayOfWeekChartConfig} className="h-64 w-full">
                  <BarChart data={habits.dayOfWeek} margin={{ left: 4, right: 8 }}>
                    <CartesianGrid vertical={false} />
                    <XAxis dataKey="day" tickLine={false} axisLine={false} tickMargin={8} />
                    <YAxis allowDecimals={false} tickLine={false} axisLine={false} width={28} />
                    <ChartTooltip cursor={false} content={<ChartTooltipContent />} />
                    <Bar
                      dataKey="requestsReceived"
                      fill="var(--color-requestsReceived)"
                      radius={[5, 5, 2, 2]}
                    />
                    <Bar
                      dataKey="requestsPlayed"
                      fill="var(--color-requestsPlayed)"
                      radius={[5, 5, 2, 2]}
                    />
                  </BarChart>
                </ChartContainer>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>24-Hour Request Pulse (UTC)</CardTitle>
                <CardDescription>
                  Spot the exact hours your dancefloors ask for the most tracks.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <ChartContainer config={hourlyChartConfig} className="h-64 w-full">
                  <AreaChart data={habits.hourlyCurve} margin={{ left: 4, right: 8 }}>
                    <CartesianGrid vertical={false} />
                    <XAxis
                      dataKey="label"
                      interval={3}
                      tickLine={false}
                      axisLine={false}
                      tickMargin={8}
                    />
                    <YAxis allowDecimals={false} tickLine={false} axisLine={false} width={28} />
                    <ChartTooltip content={<ChartTooltipContent />} />
                    <Area
                      dataKey="requestsReceived"
                      type="monotone"
                      stroke="var(--color-requestsReceived)"
                      fill="var(--color-requestsReceived)"
                      fillOpacity={0.22}
                      strokeWidth={2}
                    />
                    <Area
                      dataKey="requestsPlayed"
                      type="monotone"
                      stroke="var(--color-requestsPlayed)"
                      fill="var(--color-requestsPlayed)"
                      fillOpacity={0.14}
                      strokeWidth={2}
                    />
                  </AreaChart>
                </ChartContainer>
              </CardContent>
            </Card>
          </section>

          {/* PILLAR 2: EVENTS & SET ARCHITECTURE */}
          <SectionHeading
            eyebrow="Pillar 2 · Events"
            title="Event Energy Arcs & Hall of Fame"
            description="How demand and conversion evolve from the first 25% of your set to closing time — plus your standout rooms."
            icon={Flame}
          />

          <section className="grid gap-4 xl:grid-cols-[1.15fr_0.85fr]">
            <Card>
              <CardHeader>
                <CardTitle>4-Phase Set Energy Arc</CardTitle>
                <CardDescription>
                  Share of requests arriving and your conversion rate across each quarter of a room.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <ChartContainer config={phaseChartConfig} className="h-60 w-full">
                  <BarChart data={events.setPhases} margin={{ left: 4, right: 8 }}>
                    <CartesianGrid vertical={false} />
                    <XAxis dataKey="label" tickLine={false} axisLine={false} tickMargin={8} />
                    <YAxis unit="%" domain={[0, 100]} tickLine={false} axisLine={false} width={36} />
                    <ChartTooltip cursor={false} content={<ChartTooltipContent />} />
                    <Bar
                      dataKey="requestShare"
                      fill="var(--color-requestShare)"
                      radius={[5, 5, 2, 2]}
                    />
                    <Bar
                      dataKey="playRate"
                      fill="var(--color-playRate)"
                      radius={[5, 5, 2, 2]}
                    />
                  </BarChart>
                </ChartContainer>

                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {events.setPhases.map((phase) => (
                    <div key={phase.phase} className="rounded-lg border p-2.5">
                      <div className="text-[11px] font-medium">{phase.label}</div>
                      <div className="mt-1 text-xs text-muted-foreground">
                        {phase.requestsReceived} req · {phase.playRate}% played
                      </div>
                      <div className="mt-0.5 text-[10px] text-muted-foreground">
                        {phase.avgVotes} avg votes
                        {phase.averageReleaseYear ? ` · ${phase.averageReleaseYear}` : ""}
                      </div>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Event Hall of Fame</CardTitle>
                <CardDescription>
                  Your record-setting rooms across turnout, energy, sync, and stamina.
                </CardDescription>
              </CardHeader>
              <CardContent className="grid gap-3 sm:grid-cols-2">
                {[
                  {
                    title: "Biggest Crowd",
                    item: events.highlights.biggestCrowdRoom,
                    icon: Users,
                  },
                  {
                    title: "Highest Energy",
                    item: events.highlights.highestEnergyRoom,
                    icon: Flame,
                  },
                  {
                    title: "Most In Sync",
                    item: events.highlights.mostInSyncRoom,
                    icon: HeartHandshake,
                  },
                  {
                    title: "Longest Set",
                    item: events.highlights.longestSetRoom,
                    icon: Clock,
                  },
                ].map((slot) => (
                  <div
                    key={slot.title}
                    className="flex flex-col justify-between rounded-lg border bg-muted/20 p-3.5"
                  >
                    <div className="flex items-center justify-between text-xs text-muted-foreground">
                      <span>{slot.title}</span>
                      <slot.icon className="size-3.5" />
                    </div>
                    {slot.item ? (
                      <div className="mt-2 space-y-1">
                        <div className="truncate text-sm font-semibold">{slot.item.roomName}</div>
                        <div className="text-lg font-bold tabular-nums">
                          {slot.item.metricValue.toLocaleString()}{" "}
                          <span className="text-xs font-normal text-muted-foreground">
                            {slot.item.metricLabel}
                          </span>
                        </div>
                        <div className="text-[11px] text-muted-foreground">
                          {slot.item.roomCode} · {formatDate(slot.item.date)}
                        </div>
                      </div>
                    ) : (
                      <div className="mt-4 text-xs text-muted-foreground">No milestone yet</div>
                    )}
                  </div>
                ))}
              </CardContent>
            </Card>
          </section>

          {events.roomPerformance.length > 0 ? (
            <Card>
              <CardHeader>
                <CardTitle>Room Performance Matrix</CardTitle>
                <CardDescription>
                  Side-by-side comparison of your recent rooms ranked by live telemetry.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Room</TableHead>
                      <TableHead className="hidden md:table-cell">Date</TableHead>
                      <TableHead className="text-right">Guests</TableHead>
                      <TableHead className="text-right">Played / Req</TableHead>
                      <TableHead className="hidden text-right sm:table-cell">Req / Hr</TableHead>
                      <TableHead className="text-right">Energy</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {events.roomPerformance.map((room) => (
                      <TableRow key={room.roomId}>
                        <TableCell>
                          <div className="min-w-0">
                            <div className="truncate font-medium">{room.roomName}</div>
                            <div className="text-xs text-muted-foreground">
                              {room.roomCode}
                              {room.durationMinutes
                                ? ` · ${formatDurationMinutes(room.durationMinutes)}`
                                : ""}
                            </div>
                          </div>
                        </TableCell>
                        <TableCell className="hidden text-xs text-muted-foreground md:table-cell">
                          {formatDate(room.date)}
                        </TableCell>
                        <TableCell className="text-right tabular-nums">
                          {room.uniqueGuests.toLocaleString()}
                        </TableCell>
                        <TableCell className="text-right tabular-nums">
                          {room.requestsPlayed} / {room.requestsReceived}{" "}
                          <span className="text-xs text-muted-foreground">({room.playRate}%)</span>
                        </TableCell>
                        <TableCell className="hidden text-right tabular-nums text-muted-foreground sm:table-cell">
                          {room.requestsPerHour !== null ? `${room.requestsPerHour}/hr` : "—"}
                        </TableCell>
                        <TableCell className="text-right">
                          <div className="inline-flex items-center gap-2">
                            <Progress value={room.energyScore} className="hidden h-1.5 w-16 sm:block" />
                            <span className="text-xs font-semibold tabular-nums">
                              {room.energyScore}
                            </span>
                          </div>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          ) : null}

          {/* PILLAR 3: EXPERIENCES & CROWD PSYCHOLOGY */}
          <SectionHeading
            eyebrow="Pillar 3 · Experiences"
            title="Crowd Psychology, Superfans & Sonic Era"
            description="See whether you reward crowd consensus or trust pure instinct, who keeps coming back, and the collective listening age of your rooms."
            icon={HeartHandshake}
          />

          <section className="grid gap-4 xl:grid-cols-2">
            <Card>
              <CardHeader>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <CardTitle>Crowd Consensus vs. DJ Instinct</CardTitle>
                    <CardDescription>
                      How differently you convert high-vote requests vs. solo requests.
                    </CardDescription>
                  </div>
                  <Badge variant="secondary">{experiences.consensus.biasLabel}</Badge>
                </div>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="space-y-3 rounded-lg border bg-muted/20 p-4">
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium">
                        High-Vote Picks (3+ votes · {experiences.consensus.highVoteRequestsCount} req)
                      </span>
                      <span className="font-semibold tabular-nums">
                        {experiences.consensus.highVotePlayRate}% played
                      </span>
                    </div>
                    <Progress value={experiences.consensus.highVotePlayRate} className="h-2" />
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium">
                        Single-Vote Picks (1 vote · {experiences.consensus.singleVoteRequestsCount}{" "}
                        req)
                      </span>
                      <span className="font-semibold tabular-nums">
                        {experiences.consensus.singleVotePlayRate}% played
                      </span>
                    </div>
                    <Progress value={experiences.consensus.singleVotePlayRate} className="h-2" />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                  <div className="rounded-lg border p-2.5">
                    <div className="text-[11px] text-muted-foreground">Return Rate</div>
                    <div className="mt-1 text-lg font-semibold tabular-nums">
                      {experiences.guestRetention.returnRate}%
                    </div>
                    <div className="text-[10px] text-muted-foreground">
                      {experiences.guestRetention.returningVisitors} returning
                    </div>
                  </div>
                  <div className="rounded-lg border p-2.5">
                    <div className="text-[11px] text-muted-foreground">Top Loyalist</div>
                    <div className="mt-1 text-lg font-semibold tabular-nums">
                      {experiences.guestRetention.maxRoomsByOneGuest} rooms
                    </div>
                    <div className="text-[10px] text-muted-foreground">single guest record</div>
                  </div>
                  <div className="rounded-lg border p-2.5">
                    <div className="text-[11px] text-muted-foreground">Avg Stay</div>
                    <div className="mt-1 text-lg font-semibold tabular-nums">
                      {formatDurationMinutes(experiences.guestRetention.avgDwellMinutes)}
                    </div>
                    <div className="text-[10px] text-muted-foreground">per tracked visit</div>
                  </div>
                  <div className="rounded-lg border p-2.5">
                    <div className="text-[11px] text-muted-foreground">Power Voters</div>
                    <div className="mt-1 text-lg font-semibold tabular-nums">
                      {experiences.guestRetention.powerVotersCount}
                    </div>
                    <div className="text-[10px] text-muted-foreground">5+ votes cast</div>
                  </div>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <CardTitle>Collective Listening Age &amp; Era DNA</CardTitle>
                    <CardDescription>
                      The decades your dancefloors keep pulling back to the speakers.
                    </CardDescription>
                  </div>
                  {experiences.eraProfile.listeningAge ? (
                    <div className="rounded-lg border bg-muted/40 px-3 py-1.5 text-right">
                      <div className="text-[10px] uppercase tracking-wider text-muted-foreground">
                        Listening Age
                      </div>
                      <div className="text-lg font-bold tabular-nums">
                        {experiences.eraProfile.listeningAge}
                      </div>
                    </div>
                  ) : null}
                </div>
              </CardHeader>
              <CardContent className="space-y-3">
                {experiences.eraProfile.comment ? (
                  <p className="rounded-lg border bg-muted/20 px-3.5 py-2.5 text-xs text-muted-foreground">
                    {experiences.eraProfile.comment}
                    {experiences.eraProfile.averageReleaseYear
                      ? ` (Weighted avg release year: ${experiences.eraProfile.averageReleaseYear}.)`
                      : ""}
                  </p>
                ) : null}

                {experiences.eraProfile.decades.length > 0 ? (
                  <ChartContainer config={decadeChartConfig} className="h-52 w-full">
                    <BarChart data={experiences.eraProfile.decades} margin={{ left: 4, right: 8 }}>
                      <CartesianGrid vertical={false} />
                      <XAxis dataKey="decade" tickLine={false} axisLine={false} tickMargin={8} />
                      <YAxis allowDecimals={false} tickLine={false} axisLine={false} width={28} />
                      <ChartTooltip cursor={false} content={<ChartTooltipContent />} />
                      <Bar
                        dataKey="requestCount"
                        fill="var(--color-requestCount)"
                        radius={[5, 5, 2, 2]}
                      />
                      <Bar
                        dataKey="playCount"
                        fill="var(--color-playCount)"
                        radius={[5, 5, 2, 2]}
                      />
                    </BarChart>
                  </ChartContainer>
                ) : (
                  <div className="flex min-h-44 items-center justify-center rounded-lg border border-dashed p-6 text-center text-xs text-muted-foreground">
                    Release-year era insights will appear as new tracks are requested.
                  </div>
                )}
              </CardContent>
            </Card>
          </section>

          <section className="grid gap-4 xl:grid-cols-3">
            <Card className="xl:col-span-2">
              <CardHeader>
                <CardTitle>Missed Crowd Anthems (&ldquo;The Ones That Got Away&rdquo;)</CardTitle>
                <CardDescription>
                  High-vote tracks your guests rallied behind that haven&apos;t hit your speakers
                  yet.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <TrackMiniList
                  tracks={experiences.consensus.missedAnthems}
                  metricLabel="votes"
                  getMetric={(t) => `${t.totalVotes} · ${t.requestCount}x`}
                  emptyMessage="Zero high-vote tracks left behind — you're converting crowd favorites!"
                />
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Signature Openers &amp; Closers</CardTitle>
                <CardDescription>
                  Tracks you trust to open the floor and close the night.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div>
                  <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                    Openers
                  </div>
                  <TrackMiniList
                    tracks={experiences.signatureOpeners.slice(0, 3)}
                    metricLabel="plays"
                    getMetric={(t) => `${t.playCount}x`}
                    emptyMessage="Play tracks in your rooms to surface signature openers."
                  />
                </div>
                <div>
                  <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                    Closers
                  </div>
                  <TrackMiniList
                    tracks={experiences.signatureClosers.slice(0, 3)}
                    metricLabel="plays"
                    getMetric={(t) => `${t.playCount}x`}
                    emptyMessage="Finish multi-track rooms to reveal signature closers."
                  />
                </div>
              </CardContent>
            </Card>
          </section>

          {/* PILLAR 4: MUSIC DNA & CRATE-TO-FLOOR BRIDGE */}
          <SectionHeading
            eyebrow="Pillar 4 · Music DNA & Crate Strategy"
            title="Artist Efficiency, Proven Anthems & Crate-to-Floor Overlap"
            description="Understand which artists always land, which ones get skipped, and where your Serato crates meet real dancefloor demand."
            icon={Disc3}
          />

          <section className="grid gap-4 xl:grid-cols-3">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <TrendingUp className="size-4 text-emerald-500" />
                  Most Reliable Artists
                </CardTitle>
                <CardDescription>
                  Artists with 2+ requests that convert into plays almost every time.
                </CardDescription>
              </CardHeader>
              <CardContent>
                {musicDna.mostReliableArtists.length > 0 ? (
                  <div className="space-y-2.5">
                    {musicDna.mostReliableArtists.map((artist) => (
                      <div key={artist.artist} className="space-y-1">
                        <div className="flex items-center justify-between text-xs">
                          <span className="truncate font-medium">{artist.artist}</span>
                          <span className="shrink-0 font-semibold tabular-nums">
                            {artist.playRate}% ({artist.playCount}/{artist.requestCount})
                          </span>
                        </div>
                        <Progress value={artist.playRate} className="h-1.5" />
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="flex min-h-32 items-center justify-center rounded-lg border border-dashed p-4 text-center text-xs text-muted-foreground">
                    Needs artists with 2+ requests to compute conversion efficiency.
                  </div>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <TrendingDown className="size-4 text-amber-500" />
                  Most Skipped Artists
                </CardTitle>
                <CardDescription>
                  Frequently requested artists that rarely make your cut.
                </CardDescription>
              </CardHeader>
              <CardContent>
                {musicDna.mostSkippedArtists.length > 0 ? (
                  <div className="space-y-2.5">
                    {musicDna.mostSkippedArtists.map((artist) => (
                      <div key={artist.artist} className="space-y-1">
                        <div className="flex items-center justify-between text-xs">
                          <span className="truncate font-medium">{artist.artist}</span>
                          <span className="shrink-0 font-semibold tabular-nums text-muted-foreground">
                            {artist.playRate}% ({artist.playCount}/{artist.requestCount})
                          </span>
                        </div>
                        <Progress value={artist.playRate} className="h-1.5" />
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="flex min-h-32 items-center justify-center rounded-lg border border-dashed p-4 text-center text-xs text-muted-foreground">
                    No heavily skipped artists detected yet.
                  </div>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Repeat className="size-4 text-indigo-500" />
                  Proven Multi-Room Anthems
                </CardTitle>
                <CardDescription>
                  Tracks that proved themselves across multiple nights.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <TrackMiniList
                  tracks={musicDna.provenAnthems.slice(0, 5)}
                  metricLabel="rooms"
                  getMetric={(t) => `${t.roomCount} rm · ${t.playCount}x`}
                  emptyMessage="Songs played across multiple rooms appear here."
                />
              </CardContent>
            </Card>
          </section>

          {/* DJ Crate-to-Floor Bridge */}
          <Card>
            <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <CardTitle className="flex items-center gap-2">
                  <Compass className="size-4 text-sky-500" />
                  DJ Crate × Live Floor Bridge
                </CardTitle>
                <CardDescription>
                  Cross-reference your imported DJ crates (Serato, Rekordbox, or VirtualDJ) against
                  what crowds actually request live.
                </CardDescription>
              </div>
              <Button size="sm" variant="outline" className="gap-1.5 self-start" onClick={onOpenImport}>
                <Upload className="size-3.5" />
                {musicDna.crateBridge.hasLibrary ? "Sync Crates" : "Import Crates"}
              </Button>
            </CardHeader>
            <CardContent>
              {musicDna.crateBridge.hasLibrary ? (
                <div className="space-y-4">
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                    <div className="rounded-lg border p-3">
                      <div className="text-xs text-muted-foreground">Crate Overlap</div>
                      <div className="mt-1 text-xl font-semibold tabular-nums">
                        {musicDna.crateBridge.libraryOverlapRate}%
                      </div>
                      <div className="text-[11px] text-muted-foreground">
                        of live requests already in crates
                      </div>
                    </div>
                    <div className="rounded-lg border p-3">
                      <div className="text-xs text-muted-foreground">Played From Crates</div>
                      <div className="mt-1 text-xl font-semibold tabular-nums">
                        {musicDna.crateBridge.playedInCrateRate}%
                      </div>
                      <div className="text-[11px] text-muted-foreground">
                        vs. spontaneous live pulls
                      </div>
                    </div>
                    <div className="rounded-lg border p-3">
                      <div className="text-xs text-muted-foreground">Crate Tempo / Key</div>
                      <div className="mt-1 text-xl font-semibold tabular-nums">
                        {musicDna.crateBridge.avgCrateBpm
                          ? `${Math.round(musicDna.crateBridge.avgCrateBpm)} BPM`
                          : "—"}
                        {musicDna.crateBridge.dominantCamelotKey
                          ? ` · ${musicDna.crateBridge.dominantCamelotKey}`
                          : ""}
                      </div>
                      <div className="text-[11px] text-muted-foreground">
                        {musicDna.crateBridge.totalCrates} crates ·{" "}
                        {musicDna.crateBridge.uniqueLibraryTracks.toLocaleString()} tracks
                      </div>
                    </div>
                    <div className="rounded-lg border p-3">
                      <div className="text-xs text-muted-foreground">Top Artist Concentration</div>
                      <div className="mt-1 text-xl font-semibold tabular-nums">
                        {musicDna.artistConcentrationTop5}%
                      </div>
                      <div className="text-[11px] text-muted-foreground">
                        of plays from your top 5 artists
                      </div>
                    </div>
                  </div>

                  <div>
                    <div className="mb-2 flex items-center justify-between">
                      <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                        Top Crate Gaps — Requested Live, Missing From Your Crates
                      </h3>
                      <span className="text-xs text-muted-foreground">
                        {musicDna.crateBridge.crateGaps.length} suggestions
                      </span>
                    </div>
                    {musicDna.crateBridge.crateGaps.length > 0 ? (
                      <div className="grid gap-2 sm:grid-cols-2">
                        {musicDna.crateBridge.crateGaps.map((gap) => (
                          <div
                            key={gap.spotifyTrackId}
                            className="flex items-center justify-between gap-3 rounded-lg border px-3 py-2.5"
                          >
                            <div className="min-w-0">
                              {gap.spotifyLink ? (
                                <a
                                  href={gap.spotifyLink}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="block truncate text-sm font-medium hover:underline"
                                >
                                  {gap.title}
                                </a>
                              ) : (
                                <div className="truncate text-sm font-medium">{gap.title}</div>
                              )}
                              <div className="truncate text-xs text-muted-foreground">
                                {gap.artist}
                              </div>
                            </div>
                            <Badge variant="secondary" className="shrink-0 tabular-nums">
                              {gap.totalVotes} votes · {gap.requestCount}x
                            </Badge>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="rounded-lg border border-dashed p-4 text-center text-xs text-muted-foreground">
                        Your crates already cover every live request!
                      </div>
                    )}
                  </div>
                </div>
              ) : (
                <div className="flex flex-col items-center justify-between gap-4 rounded-lg border border-dashed bg-muted/20 p-6 text-center sm:flex-row sm:text-left">
                  <div className="space-y-1">
                    <div className="flex items-center justify-center gap-2 text-sm font-semibold sm:justify-start">
                      <Music2 className="size-4 text-primary" />
                      Unlock Crate-to-Floor Intelligence
                    </div>
                    <p className="max-w-xl text-xs text-muted-foreground">
                      Import your DJ crate metadata from Serato, Rekordbox, or VirtualDJ (zero audio
                      uploaded) to measure how closely your prep matches live dancefloor demand and
                      surface top requested songs missing from your library.
                    </p>
                  </div>
                  <Button size="sm" onClick={onOpenImport} className="shrink-0 gap-1.5">
                    <Upload className="size-3.5" />
                    Import Crates
                  </Button>
                </div>
              )}
            </CardContent>
          </Card>

          {/* Lifetime Telemetry Footnote */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-muted/20 px-4 py-2.5 text-xs text-muted-foreground">
            <span className="flex items-center gap-1.5">
              <Gauge className="size-3.5" />
              Lifetime footprint: {overview.roomsHosted.toLocaleString()} rooms ·{" "}
              {overview.uniqueGuests.toLocaleString()} guests ·{" "}
              {overview.uniqueTracks.toLocaleString()} unique tracks ·{" "}
              {overview.hoursOfMusicPlayed} hrs of verified floor play.
            </span>
            <span>
              {activeReport.aiModel ? `AI model: ${activeReport.aiModel}` : "Deterministic engine"}
            </span>
          </div>
        </>
      )}
    </div>
  )
}

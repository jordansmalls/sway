import { useMemo, useState } from "react"
import { Minus, Plus } from "lucide-react"
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts"

import {
  useAccountUsageQuery,
  type AiFeatureAllowanceItem,
  type QuotaMetric,
  type UsageChartRange,
} from "@/api/usage"
import { useCurrentUser } from "@/api/users"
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
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import {
  calculateWindowEstimate,
  formatCompactCountdown,
  formatResetCountdown,
  formatUsageEventLabel,
} from "@/lib/usage-calculator"
import { cn } from "@/lib/utils"

const USAGE_RANGES: { value: UsageChartRange; label: string }[] = [
  { value: "7d", label: "7D" },
  { value: "14d", label: "14D" },
  { value: "30d", label: "30D" },
]

const shortDateFormatter = new Intl.DateTimeFormat("en", {
  month: "short",
  day: "numeric",
  timeZone: "UTC",
})

const fullDateFormatter = new Intl.DateTimeFormat("en", {
  month: "short",
  day: "numeric",
  year: "numeric",
})

const dateTimeFormatter = new Intl.DateTimeFormat("en", {
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
})

const creditsChartConfig = {
  aiCreditsUsed: {
    label: "AI Credits",
    color: "#8F8EFE",
  },
} satisfies ChartConfig

const activityChartConfig = {
  roomsCreated: {
    label: "Rooms Created",
    color: "var(--color-chart-2)",
  },
  insightsCreated: {
    label: "AI Insights",
    color: "#8F8EFE",
  },
} satisfies ChartConfig

const HATCHED_TRACK_STYLE: React.CSSProperties = {
  backgroundImage:
    "repeating-linear-gradient(-45deg, transparent 0px, transparent 5px, color-mix(in oklab, var(--foreground) 7%, transparent) 5px, color-mix(in oklab, var(--foreground) 7%, transparent) 6.5px)",
}

function getDepletingBarFillClass(
  tone: "neutral" | "indigo",
  status: QuotaMetric["status"]
) {
  if (status === "exceeded") {
    return "bg-destructive/80"
  }
  if (status === "warning") {
    return "bg-amber-500/80 dark:bg-amber-400/70"
  }
  if (tone === "neutral") {
    return "bg-zinc-500/75 dark:bg-zinc-500/70"
  }
  return "bg-[#8F8EFE]"
}

function DepletingLimitRow({
  label,
  quota,
  unit,
  tone = "indigo",
  resetLabel,
  paceMarkerPercent,
  subtext,
}: {
  label: string
  quota: QuotaMetric
  unit: string
  tone?: "neutral" | "indigo"
  resetLabel?: string | null
  paceMarkerPercent?: number | null
  subtext: string
}) {
  const percentLeft = quota.unlimited
    ? 100
    : Math.max(0, Math.min(100, 100 - quota.percentUsed))
  const showResetPill = Boolean(resetLabel) && !quota.unlimited && percentLeft < 100
  const showPaceMarker =
    typeof paceMarkerPercent === "number" &&
    Number.isFinite(paceMarkerPercent) &&
    !quota.unlimited &&
    percentLeft < 100 &&
    paceMarkerPercent > 2 &&
    paceMarkerPercent < 98

  return (
    <div className="flex flex-col gap-3 py-1 sm:flex-row sm:items-center sm:gap-6">
      <div className="shrink-0 sm:w-48">
        <div className="text-xs font-medium text-muted-foreground">{label}</div>
        <div className="mt-1 flex items-baseline gap-1.5">
          {quota.unlimited ? (
            <span className="text-2xl font-semibold tracking-tight">
              Unlimited
            </span>
          ) : (
            <>
              <span className="text-[26px] font-semibold leading-none tabular-nums tracking-tight">
                {percentLeft}%
              </span>
              <span className="text-xs text-muted-foreground">left</span>
            </>
          )}
        </div>
        <div className="mt-1 text-[11px] text-muted-foreground tabular-nums">
          {quota.unlimited || quota.limit === null
            ? `${quota.used.toLocaleString()} ${unit} used`
            : `${(quota.remaining ?? 0).toLocaleString()} of ${quota.limit.toLocaleString()} ${unit} · ${subtext}`}
        </div>
      </div>

      <div className="min-w-0 flex-1">
        <div
          className="relative h-9 w-full overflow-hidden rounded-md border border-border/70 bg-muted/35"
          style={percentLeft < 100 ? HATCHED_TRACK_STYLE : undefined}
          role="progressbar"
          aria-label={label}
          aria-valuenow={percentLeft}
          aria-valuemin={0}
          aria-valuemax={100}
        >
          {percentLeft > 0 ? (
            <div
              className={cn(
                "h-full rounded-[5px] transition-all duration-300",
                getDepletingBarFillClass(tone, quota.status)
              )}
              style={{ width: `${percentLeft}%` }}
            />
          ) : null}

          {showPaceMarker ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <div
                  className="absolute inset-y-0.5 z-10 w-[3px] -translate-x-1/2 cursor-default rounded-full bg-background/80 p-[0.5px]"
                  style={{ left: `${paceMarkerPercent}%` }}
                  aria-label="Window pace marker"
                >
                  <div className="h-full w-full rounded-full bg-foreground/90" />
                </div>
              </TooltipTrigger>
              <TooltipContent side="top" className="text-xs">
                {Math.round(paceMarkerPercent)}% of window time remaining
              </TooltipContent>
            </Tooltip>
          ) : null}

          {showResetPill ? (
            <div className="pointer-events-none absolute right-2 top-1/2 z-10 -translate-y-1/2 rounded border border-border/80 bg-background/85 px-2 py-0.5 text-[11px] font-medium tabular-nums text-foreground/90 backdrop-blur-xs">
              {resetLabel}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  )
}

function StepperRow({
  label,
  hint,
  value,
  max,
  onChange,
}: {
  label: string
  hint: string
  value: number
  max: number
  onChange: (next: number) => void
}) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-md border bg-muted/20 px-3 py-2">
      <div className="min-w-0">
        <div className="text-xs font-medium">{label}</div>
        <div className="text-[11px] text-muted-foreground">{hint}</div>
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        <Button
          type="button"
          variant="outline"
          size="icon"
          className="size-7"
          onClick={() => onChange(Math.max(0, value - 1))}
          disabled={value <= 0}
          aria-label={`Decrease ${label}`}
        >
          <Minus className="size-3" />
        </Button>
        <span className="w-7 text-center text-sm font-semibold tabular-nums">
          {value}
        </span>
        <Button
          type="button"
          variant="outline"
          size="icon"
          className="size-7"
          onClick={() => onChange(Math.min(max, value + 1))}
          disabled={value >= max}
          aria-label={`Increase ${label}`}
        >
          <Plus className="size-3" />
        </Button>
      </div>
    </div>
  )
}

function FeatureRow({ feature }: { feature: AiFeatureAllowanceItem }) {
  return (
    <div className="flex items-start justify-between gap-3 rounded-lg border bg-muted/15 p-3">
      <div className="min-w-0 space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-medium">{feature.label}</span>
          {feature.status === "live" ? (
            <Badge
              variant="secondary"
              className="h-5 border border-emerald-500/25 bg-emerald-500/10 px-1.5 text-[10px] text-emerald-700 dark:text-emerald-300"
            >
              Live
            </Badge>
          ) : (
            <Badge
              variant="secondary"
              className="h-5 px-1.5 text-[10px] text-muted-foreground"
            >
              Coming soon
            </Badge>
          )}
        </div>
        <p className="text-xs leading-relaxed text-muted-foreground">
          {feature.description}
        </p>
        <div className="flex flex-wrap items-center gap-3 pt-0.5 text-[11px] text-muted-foreground tabular-nums">
          <span>{feature.creditsPerRun} credits / run</span>
          <span>~{feature.estimatedTokensPerRun.toLocaleString()} tokens</span>
          <span>{feature.runsUsedInWindow} used in window</span>
        </div>
      </div>
      <div className="shrink-0 text-right">
        <div className="text-lg font-semibold tabular-nums">
          {feature.remainingRunsInWindow === null
            ? "∞"
            : feature.remainingRunsInWindow.toLocaleString()}
        </div>
        <div className="text-[11px] text-muted-foreground">runs left</div>
      </div>
    </div>
  )
}

export default function Usage() {
  const user = useCurrentUser()
  const [range, setRange] = useState<UsageChartRange>("14d")
  const [chartView, setChartView] = useState<"credits" | "rooms_insights">(
    "rooms_insights"
  )

  const [plannedInsights, setPlannedInsights] = useState(1)
  const [plannedDeepInsights, setPlannedDeepInsights] = useState(1)
  const [plannedSetlists, setPlannedSetlists] = useState(1)
  const [plannedCrowdBreakdowns, setPlannedCrowdBreakdowns] = useState(0)
  const [plannedRoomsMonthly, setPlannedRoomsMonthly] = useState(4)

  const usageQuery = useAccountUsageQuery(range, {
    enabled: Boolean(user?._id),
  })
  const usage = usageQuery.data?.usage

  const rangeTotals = useMemo(() => {
    const series = usage?.dailySeries ?? []
    let rooms = 0
    let insights = 0
    let credits = 0
    let peakDayLabel = "—"
    let peakCredits = 0
    for (const day of series) {
      rooms += day.roomsCreated
      insights += day.insightsCreated
      credits += day.aiCreditsUsed
      if (day.aiCreditsUsed > peakCredits) {
        peakCredits = day.aiCreditsUsed
        peakDayLabel = shortDateFormatter.format(new Date(`${day.date}T00:00:00Z`))
      }
    }
    return { rooms, insights, credits, peakDayLabel, peakCredits }
  }, [usage?.dailySeries])

  const windowEstimate = useMemo(() => {
    if (!usage) return null
    return calculateWindowEstimate(
      {
        plannedInsights,
        plannedDeepInsights,
        plannedSetlists,
        plannedCrowdBreakdowns,
        plannedRoomsMonthly,
      },
      usage.featureAllowance,
      usage.quotas.aiCredits.limit,
      usage.quotas.aiCredits.remaining,
      usage.plans
    )
  }, [
    plannedCrowdBreakdowns,
    plannedDeepInsights,
    plannedInsights,
    plannedRoomsMonthly,
    plannedSetlists,
    usage,
  ])

  const anyLimitExceeded =
    usage?.quotas.rooms.status === "exceeded" ||
    usage?.quotas.aiInsights.status === "exceeded" ||
    usage?.quotas.aiCredits.status === "exceeded"

  const billingResetCompact = usage
    ? formatCompactCountdown(usage.billingWindow.end)
    : null
  const aiResetCompact = usage
    ? formatCompactCountdown(usage.aiWindow.nextCreditRefreshAt)
    : null
  const billingTimeLeftPercent = usage
    ? Math.max(0, Math.min(100, 100 - usage.billingWindow.percentElapsed))
    : null
  const aiTimeLeftPercent =
    usage && usage.aiWindow.refreshInHours !== null && usage.aiWindow.hours > 0
      ? Math.max(
          0,
          Math.min(
            100,
            Math.round((usage.aiWindow.refreshInHours / usage.aiWindow.hours) * 100)
          )
        )
      : null

  return (
    <>
      <header className="sticky top-0 z-10 flex h-[60px] shrink-0 items-center justify-between gap-3 bg-card px-4 sm:px-6">
        <div className="flex items-center gap-3">
          <SidebarTrigger className="-ml-2" />
          <span className="text-sm font-semibold">Usage &amp; AI Limits</span>
        </div>
        {usage ? (
          <div className="flex items-center gap-2">
            <Badge variant="secondary" className="capitalize">
              {usage.plan.name} plan
            </Badge>
            <span className="hidden text-xs text-muted-foreground tabular-nums sm:inline">
              {formatResetCountdown(usage.billingWindow.daysRemaining)}
            </span>
          </div>
        ) : null}
      </header>

      <div className="flex-1 overflow-y-auto overflow-x-hidden p-4 sm:p-6">
        <div className="mx-auto max-w-5xl space-y-6">
          <section className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <h1 className="text-2xl font-semibold tracking-tight md:text-3xl">
                Usage &amp; Limits
              </h1>
              <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
                Remaining room allowance, AI insight creations, and rolling AI
                capacity across your current window.
              </p>
            </div>
            {usage ? (
              <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground tabular-nums">
                <span className="rounded-md border bg-card px-2.5 py-1">
                  Cycle resets{" "}
                  {fullDateFormatter.format(new Date(usage.billingWindow.end))}
                </span>
                <span className="rounded-md border bg-card px-2.5 py-1">
                  {usage.aiWindow.days}-day rolling AI window
                </span>
              </div>
            ) : null}
          </section>

          {usageQuery.isError ? (
            <Card className="border-destructive/30 bg-destructive/10">
              <CardContent className="flex items-center justify-between gap-4 py-4">
                <p className="text-sm text-destructive">
                  We couldn&apos;t load your account usage right now.
                </p>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => usageQuery.refetch()}
                >
                  Retry
                </Button>
              </CardContent>
            </Card>
          ) : null}

          {anyLimitExceeded ? (
            <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm">
              <div className="font-medium text-foreground">
                Limit reached on your {usage?.plan.name} plan
              </div>
              <p className="mt-0.5 text-xs text-muted-foreground">
                {usage?.quotas.rooms.status === "exceeded"
                  ? `Room creations reset on ${fullDateFormatter.format(new Date(usage.billingWindow.end))}. `
                  : ""}
                {usage?.quotas.aiInsights.status === "exceeded" ||
                usage?.quotas.aiCredits.status === "exceeded"
                  ? aiResetCompact
                    ? `Next AI credits free up in ${aiResetCompact}. `
                    : "AI usage resets with your next window. "
                  : ""}
                Higher limits will unlock once upgrades launch.
              </p>
            </div>
          ) : null}

          {/* 1. Primary Depleting Limit Bars (first thing seen, unified card) */}
          {usageQuery.isLoading || !usage ? (
            <Skeleton className="h-80 w-full rounded-xl" />
          ) : (
            <section>
              <Card className="gap-0 py-0">
                <CardContent className="space-y-7 p-5 sm:p-6">
                  <div className="space-y-3">
                    <h2 className="text-sm font-medium text-foreground">
                      Rooms
                    </h2>
                    <DepletingLimitRow
                      label="Rooms · Monthly"
                      quota={usage.quotas.rooms}
                      unit="rooms"
                      tone="neutral"
                      resetLabel={billingResetCompact}
                      paceMarkerPercent={billingTimeLeftPercent}
                      subtext={`${usage.quotas.rooms.activeRooms}/${usage.quotas.rooms.maxActiveRooms} live`}
                    />
                  </div>

                  <div className="space-y-3">
                    <h2 className="text-sm font-medium text-foreground">
                      AI Features
                    </h2>
                    <div className="space-y-4">
                      <DepletingLimitRow
                        label="AI Insights · Monthly"
                        quota={usage.quotas.aiInsights}
                        unit="insights"
                        tone="indigo"
                        resetLabel={billingResetCompact}
                        paceMarkerPercent={billingTimeLeftPercent}
                        subtext="Recaps & weekly dossiers"
                      />
                      <DepletingLimitRow
                        label={`AI Credits · ${usage.aiWindow.days}-day`}
                        quota={usage.quotas.aiCredits}
                        unit="credits"
                        tone="indigo"
                        resetLabel={aiResetCompact}
                        paceMarkerPercent={aiTimeLeftPercent}
                        subtext={`${usage.quotas.aiCredits.tokensUsed.toLocaleString()} tokens`}
                      />
                    </div>
                  </div>
                </CardContent>
              </Card>
            </section>
          )}

          {/* 2. Daily Usage Bar Chart */}
          {usageQuery.isLoading || !usage ? (
            <Skeleton className="h-96 w-full rounded-lg" />
          ) : (
            <section>
              <Card>
                <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <CardTitle className="text-base">
                      Daily Usage Breakdown
                    </CardTitle>
                    <CardDescription>
                      {chartView === "rooms_insights"
                        ? "Rooms created and AI insights generated per day."
                        : "AI feature credits consumed per day across your account."}
                    </CardDescription>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="flex rounded-md border bg-muted/30 p-0.5">
                      <Button
                        type="button"
                        size="sm"
                        variant={
                          chartView === "rooms_insights" ? "secondary" : "ghost"
                        }
                        className="h-7 px-2.5 text-xs shadow-none"
                        onClick={() => setChartView("rooms_insights")}
                      >
                        Rooms &amp; Insights
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant={chartView === "credits" ? "secondary" : "ghost"}
                        className="h-7 px-2.5 text-xs shadow-none"
                        onClick={() => setChartView("credits")}
                      >
                        AI Credits
                      </Button>
                    </div>
                    <div className="flex rounded-md border bg-muted/30 p-0.5">
                      {USAGE_RANGES.map((option) => (
                        <Button
                          key={option.value}
                          type="button"
                          size="sm"
                          variant={range === option.value ? "secondary" : "ghost"}
                          className="h-7 px-2 text-xs shadow-none"
                          onClick={() => setRange(option.value)}
                        >
                          {option.label}
                        </Button>
                      ))}
                    </div>
                  </div>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                    <div className="rounded-md border bg-muted/15 p-2.5">
                      <div className="text-[11px] text-muted-foreground">
                        Rooms ({range.toUpperCase()})
                      </div>
                      <div className="mt-0.5 text-lg font-semibold tabular-nums">
                        {rangeTotals.rooms.toLocaleString()}
                      </div>
                    </div>
                    <div className="rounded-md border bg-muted/15 p-2.5">
                      <div className="text-[11px] text-muted-foreground">
                        AI Insights ({range.toUpperCase()})
                      </div>
                      <div className="mt-0.5 text-lg font-semibold tabular-nums">
                        {rangeTotals.insights.toLocaleString()}
                      </div>
                    </div>
                    <div className="rounded-md border bg-muted/15 p-2.5">
                      <div className="text-[11px] text-muted-foreground">
                        AI Credits ({range.toUpperCase()})
                      </div>
                      <div className="mt-0.5 text-lg font-semibold tabular-nums">
                        {rangeTotals.credits.toLocaleString()}
                      </div>
                    </div>
                    <div className="rounded-md border bg-muted/15 p-2.5">
                      <div className="text-[11px] text-muted-foreground">
                        Peak AI Day
                      </div>
                      <div className="mt-0.5 truncate text-lg font-semibold tabular-nums">
                        {rangeTotals.peakCredits > 0
                          ? `${rangeTotals.peakCredits} cr`
                          : "—"}
                      </div>
                      {rangeTotals.peakCredits > 0 ? (
                        <div className="text-[10px] text-muted-foreground">
                          {rangeTotals.peakDayLabel}
                        </div>
                      ) : null}
                    </div>
                  </div>

                  {chartView === "rooms_insights" ? (
                    <ChartContainer
                      config={activityChartConfig}
                      className="h-64 w-full"
                    >
                      <BarChart
                        data={usage.dailySeries}
                        margin={{ left: 0, right: 8, top: 8 }}
                      >
                        <CartesianGrid
                          vertical={false}
                          stroke="var(--border)"
                          strokeDasharray="4 6"
                          strokeOpacity={0.5}
                        />
                        <XAxis
                          dataKey="date"
                          tickLine={false}
                          axisLine={false}
                          tickMargin={8}
                          minTickGap={20}
                          tickFormatter={(value) =>
                            shortDateFormatter.format(
                              new Date(`${value}T00:00:00Z`)
                            )
                          }
                        />
                        <YAxis
                          allowDecimals={false}
                          tickLine={false}
                          axisLine={false}
                          width={28}
                        />
                        <ChartTooltip
                          cursor={{ fill: "var(--muted)", opacity: 0.35 }}
                          content={
                            <ChartTooltipContent
                              labelFormatter={(value) =>
                                shortDateFormatter.format(
                                  new Date(`${value}T00:00:00Z`)
                                )
                              }
                            />
                          }
                        />
                        <Bar
                          dataKey="roomsCreated"
                          fill="var(--color-roomsCreated)"
                          radius={[6, 6, 2, 2]}
                          maxBarSize={26}
                        />
                        <Bar
                          dataKey="insightsCreated"
                          fill="var(--color-insightsCreated)"
                          radius={[6, 6, 2, 2]}
                          maxBarSize={26}
                        />
                      </BarChart>
                    </ChartContainer>
                  ) : (
                    <ChartContainer
                      config={creditsChartConfig}
                      className="h-64 w-full"
                    >
                      <BarChart
                        data={usage.dailySeries}
                        margin={{ left: 0, right: 8, top: 8 }}
                      >
                        <CartesianGrid
                          vertical={false}
                          stroke="var(--border)"
                          strokeDasharray="4 6"
                          strokeOpacity={0.5}
                        />
                        <XAxis
                          dataKey="date"
                          tickLine={false}
                          axisLine={false}
                          tickMargin={8}
                          minTickGap={20}
                          tickFormatter={(value) =>
                            shortDateFormatter.format(
                              new Date(`${value}T00:00:00Z`)
                            )
                          }
                        />
                        <YAxis
                          allowDecimals={false}
                          tickLine={false}
                          axisLine={false}
                          width={32}
                        />
                        <ChartTooltip
                          cursor={{ fill: "var(--muted)", opacity: 0.35 }}
                          content={
                            <ChartTooltipContent
                              labelFormatter={(value) =>
                                shortDateFormatter.format(
                                  new Date(`${value}T00:00:00Z`)
                                )
                              }
                            />
                          }
                        />
                        <Bar
                          dataKey="aiCreditsUsed"
                          fill="var(--color-aiCreditsUsed)"
                          radius={[6, 6, 2, 2]}
                          maxBarSize={28}
                        />
                      </BarChart>
                    </ChartContainer>
                  )}
                </CardContent>
              </Card>
            </section>
          )}

          {/* 3 & 4. Stacked Column: AI Window Usage Calculator first, then AI Feature Allowance */}
          {usage && windowEstimate ? (
            <section className="flex flex-col gap-5">
              <Card>
                <CardHeader>
                  <CardTitle className="text-base">
                    AI Window Usage Calculator
                  </CardTitle>
                  <CardDescription>
                    Estimate how much of your {usage.aiWindow.days}-day AI
                    allowance a planned schedule will use.
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="grid gap-2.5 sm:grid-cols-2">
                    <StepperRow
                      label="AI Room Recap Insights"
                      hint="10 credits · per 7-day window"
                      value={plannedInsights}
                      max={40}
                      onChange={setPlannedInsights}
                    />
                    <StepperRow
                      label="Weekly Deep Insights"
                      hint="15 credits · 1x per week in production"
                      value={plannedDeepInsights}
                      max={10}
                      onChange={setPlannedDeepInsights}
                    />
                    <StepperRow
                      label="AI Setlist Suggestions"
                      hint="5 credits · upcoming feature"
                      value={plannedSetlists}
                      max={40}
                      onChange={setPlannedSetlists}
                    />
                    <StepperRow
                      label="AI Crowd Vibe Breakdowns"
                      hint="15 credits · upcoming feature"
                      value={plannedCrowdBreakdowns}
                      max={40}
                      onChange={setPlannedCrowdBreakdowns}
                    />
                    <StepperRow
                      label="Rooms Hosted (Monthly)"
                      hint="Counted against monthly room cap"
                      value={plannedRoomsMonthly}
                      max={100}
                      onChange={setPlannedRoomsMonthly}
                    />
                  </div>

                  <div className="space-y-2.5 rounded-lg border bg-muted/20 p-3.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-muted-foreground">
                        Estimated window load
                      </span>
                      <span className="font-semibold tabular-nums">
                        {windowEstimate.totalCreditsNeeded.toLocaleString()} /{" "}
                        {windowEstimate.windowLimit === null
                          ? "∞"
                          : windowEstimate.windowLimit.toLocaleString()}{" "}
                        credits
                      </span>
                    </div>
                    <Progress
                      value={windowEstimate.percentOfWindowLimit}
                      className="h-2"
                      indicatorClassName={
                        !windowEstimate.fitsCurrentWindow
                          ? "bg-destructive"
                          : windowEstimate.percentOfWindowLimit >= 80
                            ? "bg-amber-500"
                            : "bg-[#8F8EFE]"
                      }
                    />
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground tabular-nums">
                      <span>
                        ~{windowEstimate.estimatedTokens.toLocaleString()} est.
                        tokens
                      </span>
                      <span>
                        {windowEstimate.fitsRemainingBudget
                          ? `${windowEstimate.remainingAfterPlan === null ? "Unlimited" : `${windowEstimate.remainingAfterPlan} cr`} left after plan`
                          : "Exceeds remaining window credits"}
                      </span>
                    </div>
                    <div className="flex items-center justify-between border-t pt-2.5 text-xs">
                      <span className="text-muted-foreground">
                        Recommended tier for this workload
                      </span>
                      <Badge variant="secondary" className="capitalize">
                        {windowEstimate.recommendedPlanName}
                      </Badge>
                    </div>
                  </div>
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle className="text-base">
                    AI Feature Allowance ({usage.aiWindow.days}-Day Window)
                  </CardTitle>
                  <CardDescription>
                    How many runs of each AI feature your remaining{" "}
                    {usage.quotas.aiCredits.remaining === null
                      ? "unlimited"
                      : `${usage.quotas.aiCredits.remaining} credits`}{" "}
                    can cover right now.
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-2.5">
                  {usage.featureAllowance.map((feature) => (
                    <FeatureRow key={feature.key} feature={feature} />
                  ))}
                </CardContent>
              </Card>
            </section>
          ) : null}

          {/* 5. Recent Metered Activity */}
          {usage ? (
            <section>
              <Card>
                <CardHeader>
                  <CardTitle className="text-base">
                    Recent Metered Activity
                  </CardTitle>
                  <CardDescription>
                    Rooms created and AI feature runs counted against your
                    account limits.
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  {usage.recentEvents.length === 0 ? (
                    <div className="flex min-h-32 items-center justify-center rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
                      Your metered room creations and AI insight generations
                      will appear here.
                    </div>
                  ) : (
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Event</TableHead>
                          <TableHead>Resource</TableHead>
                          <TableHead className="text-right">Credits</TableHead>
                          <TableHead className="hidden text-right sm:table-cell">
                            Tokens
                          </TableHead>
                          <TableHead className="text-right">Status</TableHead>
                          <TableHead className="hidden text-right md:table-cell">
                            Date
                          </TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {usage.recentEvents.map((event) => (
                          <TableRow key={event.id}>
                            <TableCell className="font-medium">
                              {formatUsageEventLabel(event.type)}
                            </TableCell>
                            <TableCell className="text-muted-foreground">
                              {event.resourceLabel ?? "—"}
                            </TableCell>
                            <TableCell className="text-right tabular-nums">
                              {event.credits > 0 ? `${event.credits} cr` : "—"}
                            </TableCell>
                            <TableCell className="hidden text-right text-muted-foreground tabular-nums sm:table-cell">
                              {event.tokensTotal > 0
                                ? event.tokensTotal.toLocaleString()
                                : "—"}
                            </TableCell>
                            <TableCell className="text-right">
                              <span
                                className={cn(
                                  "inline-flex items-center rounded border px-1.5 py-0.5 text-[11px] font-medium capitalize",
                                  event.status === "completed"
                                    ? "border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                                    : event.status === "blocked"
                                      ? "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300"
                                      : "border-destructive/30 bg-destructive/10 text-destructive"
                                )}
                              >
                                {event.status === "blocked"
                                  ? "Limit reached"
                                  : event.status}
                              </span>
                            </TableCell>
                            <TableCell className="hidden text-right text-muted-foreground md:table-cell">
                              {dateTimeFormatter.format(
                                new Date(event.createdAt)
                              )}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  )}
                </CardContent>
              </Card>
            </section>
          ) : null}
        </div>
      </div>
    </>
  )
}

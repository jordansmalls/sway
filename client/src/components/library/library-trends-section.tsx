import type * as React from "react"
import {
  Activity,
  ArrowLeftRight,
  ArrowUpRight,
  Disc3,
  FolderKanban,
  GitFork,
  KeyRound,
  Layers,
  Music2,
  Sparkles,
  Upload,
} from "lucide-react"
import { Link } from "react-router-dom"
import { Bar, BarChart, CartesianGrid, XAxis } from "recharts"

import type {
  BridgeTrackItem,
  LibraryTrends,
  TrackConnectionItem,
} from "@/api/library"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardAction,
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

export interface LibraryTrendsSectionProps {
  trends?: LibraryTrends
  isLoading?: boolean
  isError?: boolean
  onOpenImport?: () => void
  compact?: boolean
}

const bpmChartConfig = {
  count: {
    label: "Tracks",
    color: "var(--color-chart-1)",
  },
} satisfies ChartConfig

const genreChartConfig = {
  count: {
    label: "Tracks",
    color: "var(--color-chart-2)",
  },
} satisfies ChartConfig

const artistChartConfig = {
  trackCount: {
    label: "Tracks",
    color: "var(--color-chart-3)",
  },
} satisfies ChartConfig

function formatNumber(value: number | undefined | null) {
  return (value ?? 0).toLocaleString()
}

function formatPercent(value: number) {
  if (!Number.isFinite(value)) {
    return "0%"
  }

  return `${Math.round(value)}%`
}

function formatDate(value: string | null | undefined) {
  if (!value) {
    return null
  }

  const date = new Date(value)
  if (Number.isNaN(date.getTime())) {
    return null
  }

  return new Intl.DateTimeFormat("en", {
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(date)
}

function truncateLabel(value: string, maxLength: number) {
  if (value.length <= maxLength) {
    return value
  }

  return `${value.slice(0, maxLength)}...`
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

function MetricCard({
  title,
  value,
  description,
  icon: Icon,
  isLoading,
}: {
  title: string
  value: string
  description: string
  icon: React.ComponentType<{ className?: string }>
  isLoading: boolean
}) {
  return (
    <Card className="gap-3 rounded-lg bg-muted/30 p-3 py-3 shadow-none ring-1 ring-foreground/10">
      <CardHeader className="flex flex-row items-center justify-between space-y-0 px-0 pb-0">
        <CardTitle className="text-sm font-medium text-muted-foreground">
          {title}
        </CardTitle>
        <Icon className="size-4 text-muted-foreground" />
      </CardHeader>
      <CardContent className="rounded-md bg-card p-3 shadow-none ring-1 ring-foreground/10">
        {isLoading ? (
          <Skeleton className="h-9 w-24" />
        ) : (
          <div className="text-2xl font-semibold tracking-tight">{value}</div>
        )}
        <p className="mt-2 text-xs text-muted-foreground">{description}</p>
      </CardContent>
    </Card>
  )
}

function ChartEmptyState({ message }: { message: string }) {
  return (
    <div className="flex min-h-48 items-center justify-center rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
      {message}
    </div>
  )
}

function CompactHeaderBar({ onOpenImport }: { onOpenImport?: () => void }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-muted/30 px-4 py-3 ring-1 ring-foreground/10">
      <div className="flex items-center gap-2.5">
        <div className="flex size-8 items-center justify-center rounded-md bg-card ring-1 ring-foreground/10">
          <Disc3 className="size-4 text-muted-foreground" />
        </div>
        <div>
          <h2 className="text-sm font-semibold tracking-tight">
            DJ Crate &amp; Library Trends
          </h2>
          <p className="text-xs text-muted-foreground">
            Your BPM sweet spot, harmonic profile, and curated DJ track links.
          </p>
        </div>
      </div>

      <div className="flex items-center gap-2">
        <Button asChild variant="outline" size="sm">
          <Link to="/library">
            Manage Crates
            <ArrowUpRight className="size-3.5" />
          </Link>
        </Button>
        {onOpenImport ? (
          <Button size="sm" onClick={onOpenImport}>
            <Upload className="size-3.5" />
            Import Crates
          </Button>
        ) : null}
      </div>
    </div>
  )
}

function LibraryEmptyState({
  onOpenImport,
  compact,
}: {
  onOpenImport?: () => void
  compact: boolean
}) {
  return (
    <Card className="border border-dashed bg-muted/20 shadow-none ring-0">
      <CardContent
        className={cn(
          "flex flex-col items-center justify-center text-center",
          compact ? "py-10" : "py-14"
        )}
      >
        <div className="mb-4 flex items-center gap-2">
          <div className="flex size-10 items-center justify-center rounded-lg bg-card ring-1 ring-foreground/10">
            <FolderKanban className="size-5 text-muted-foreground" />
          </div>
          <div className="flex size-12 items-center justify-center rounded-xl bg-primary/10 text-primary ring-1 ring-primary/20">
            <Disc3 className="size-6" />
          </div>
          <div className="flex size-10 items-center justify-center rounded-lg bg-card ring-1 ring-foreground/10">
            <Upload className="size-5 text-muted-foreground" />
          </div>
        </div>

        <h3 className="max-w-lg text-base font-semibold tracking-tight sm:text-lg">
          Import your DJ crates to unlock personal trends
        </h3>
        <p className="mt-2 max-w-xl text-sm leading-relaxed text-muted-foreground">
          Upload your crates and library metadata from{" "}
          <span className="font-medium text-foreground">Serato</span> (
          <code className="rounded bg-muted px-1 py-0.5 font-mono text-xs">
            .crate
          </code>{" "}
          /{" "}
          <code className="rounded bg-muted px-1 py-0.5 font-mono text-xs">
            database V2
          </code>
          ), <span className="font-medium text-foreground">Rekordbox</span> (
          <code className="rounded bg-muted px-1 py-0.5 font-mono text-xs">
            rekordbox.xml
          </code>
          ), or{" "}
          <span className="font-medium text-foreground">VirtualDJ</span> (
          <code className="rounded bg-muted px-1 py-0.5 font-mono text-xs">
            database.xml
          </code>{" "}
          /{" "}
          <code className="rounded bg-muted px-1 py-0.5 font-mono text-xs">
            .vdjfolder
          </code>
          ) — metadata only, zero audio uploaded — to map your BPM sweet spot,
          Camelot keys, top genres, signature bridge tracks, and DJ-curated
          track connections.
        </p>

        <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
          <Badge variant="secondary" className="font-normal">
            BPM Sweet Spot
          </Badge>
          <Badge variant="secondary" className="font-normal">
            Camelot Harmonic Map
          </Badge>
          <Badge variant="secondary" className="font-normal">
            Signature Bridge Tracks
          </Badge>
          <Badge variant="secondary" className="font-normal">
            DJ Track Graph
          </Badge>
        </div>

        <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
          {onOpenImport ? (
            <Button onClick={onOpenImport}>
              <Upload className="size-4" />
              Import Crates
            </Button>
          ) : (
            <Button asChild>
              <Link to="/library">
                <Upload className="size-4" />
                Import Crates
              </Link>
            </Button>
          )}
        </div>
      </CardContent>
    </Card>
  )
}

function BridgeTracksTable({ tracks }: { tracks: BridgeTrackItem[] }) {
  if (tracks.length === 0) {
    return (
      <ChartEmptyState message="Bridge tracks appear when songs span two or more of your imported crates." />
    )
  }

  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Track</TableHead>
          <TableHead>BPM / Key</TableHead>
          <TableHead>Crates</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {tracks.map((track) => {
          const visibleCrates = track.crateNames.slice(0, 3)
          const overflowCount = Math.max(0, track.crateNames.length - 3)
          const hasBpm =
            track.bpm !== null &&
            track.bpm !== undefined &&
            Number.isFinite(track.bpm)

          return (
            <TableRow key={track.fingerprint}>
              <TableCell className="max-w-[230px]">
                <div className="min-w-0">
                  <div className="truncate font-medium" title={track.title}>
                    {track.title}
                  </div>
                  <div
                    className="truncate text-xs text-muted-foreground"
                    title={track.artist}
                  >
                    {track.artist || "Unknown artist"}
                  </div>
                </div>
              </TableCell>
              <TableCell>
                <div className="flex items-center gap-1.5">
                  {hasBpm ? (
                    <Badge
                      variant="secondary"
                      className="font-mono text-[11px] font-medium"
                    >
                      {Math.round(track.bpm!)} BPM
                    </Badge>
                  ) : null}
                  {track.camelotKey ? (
                    <span
                      className={cn(
                        "inline-flex h-5 items-center rounded-full border px-2 font-mono text-[11px] font-medium",
                        getCamelotBadgeClasses(track.camelotKey)
                      )}
                    >
                      {track.camelotKey}
                    </span>
                  ) : null}
                  {!hasBpm && !track.camelotKey ? (
                    <span className="text-xs text-muted-foreground">—</span>
                  ) : null}
                </div>
              </TableCell>
              <TableCell>
                <div className="flex flex-wrap items-center gap-1.5">
                  <Badge variant="outline" className="gap-1 font-medium">
                    <Layers className="size-3 text-muted-foreground" />
                    {track.crateCount}
                  </Badge>
                  {visibleCrates.map((crateName) => (
                    <Badge
                      key={crateName}
                      variant="secondary"
                      className="max-w-[120px] truncate font-normal"
                      title={crateName}
                    >
                      {crateName}
                    </Badge>
                  ))}
                  {overflowCount > 0 ? (
                    <Badge variant="outline" className="text-muted-foreground">
                      +{overflowCount}
                    </Badge>
                  ) : null}
                </div>
              </TableCell>
            </TableRow>
          )
        })}
      </TableBody>
    </Table>
  )
}

function TrackConnectionsList({
  connections,
}: {
  connections: TrackConnectionItem[]
}) {
  if (connections.length === 0) {
    return (
      <ChartEmptyState message="Track connections appear as tracks co-occur across your curated crates." />
    )
  }

  const maxWeight = Math.max(...connections.map((item) => item.weight), 1)

  return (
    <div className="divide-y divide-border/70 rounded-lg border">
      {connections.map((connection) => {
        const strengthPercent = Math.max(
          14,
          Math.min(100, Math.round((connection.weight / maxWeight) * 100))
        )
        const formattedWeight = Number.isInteger(connection.weight)
          ? String(connection.weight)
          : connection.weight.toFixed(1)

        return (
          <div
            key={connection.pairKey}
            className="flex flex-col gap-2.5 p-3 transition-colors hover:bg-muted/30"
          >
            <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2.5">
              <div className="min-w-0">
                <div
                  className="truncate text-sm font-medium"
                  title={connection.trackA.title}
                >
                  {connection.trackA.title}
                </div>
                <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <span className="truncate" title={connection.trackA.artist}>
                    {connection.trackA.artist || "Unknown artist"}
                  </span>
                  {connection.trackA.camelotKey ? (
                    <span className="shrink-0 font-mono text-[10px] opacity-80">
                      {connection.trackA.camelotKey}
                    </span>
                  ) : null}
                </div>
              </div>

              <div className="flex size-7 shrink-0 items-center justify-center rounded-full bg-muted/60 text-muted-foreground">
                <ArrowLeftRight className="size-3.5" />
              </div>

              <div className="min-w-0 text-right">
                <div
                  className="truncate text-sm font-medium"
                  title={connection.trackB.title}
                >
                  {connection.trackB.title}
                </div>
                <div className="flex items-center justify-end gap-1.5 text-xs text-muted-foreground">
                  {connection.trackB.camelotKey ? (
                    <span className="shrink-0 font-mono text-[10px] opacity-80">
                      {connection.trackB.camelotKey}
                    </span>
                  ) : null}
                  <span className="truncate" title={connection.trackB.artist}>
                    {connection.trackB.artist || "Unknown artist"}
                  </span>
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between gap-3">
              <Badge variant="secondary" className="text-[11px] font-normal">
                {connection.sharedCrateCount}{" "}
                {connection.sharedCrateCount === 1
                  ? "shared crate"
                  : "shared crates"}
              </Badge>

              <div className="flex items-center gap-2">
                <span className="text-[11px] text-muted-foreground">
                  Strength {formattedWeight}
                </span>
                <div
                  className="h-1.5 w-20 overflow-hidden rounded-full bg-muted"
                  aria-label={`Connection strength ${strengthPercent}%`}
                >
                  <div
                    className="h-full rounded-full transition-all"
                    style={{
                      width: `${strengthPercent}%`,
                      backgroundColor: "var(--color-chart-1)",
                    }}
                  />
                </div>
              </div>
            </div>
          </div>
        )
      })}
    </div>
  )
}

function LibraryTrendsSkeleton({ compact }: { compact: boolean }) {
  const chartHeight = compact ? "h-60" : "h-72"

  return (
    <div className="space-y-4">
      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <MetricCard
          title="Imported Crates"
          value="0"
          description="Loading crate library..."
          icon={FolderKanban}
          isLoading
        />
        <MetricCard
          title="Unique Tracks"
          value="0"
          description="Loading track catalog..."
          icon={Disc3}
          isLoading
        />
        <MetricCard
          title="Average BPM"
          value="—"
          description="Analyzing tempo profile..."
          icon={Activity}
          isLoading
        />
        <MetricCard
          title="Crate Connections"
          value="0"
          description="DJ-curated track links mapped"
          icon={GitFork}
          isLoading
        />
      </section>

      <section className="grid gap-4 xl:grid-cols-2">
        <Card>
          <CardHeader>
            <Skeleton className="h-5 w-40" />
            <Skeleton className="h-4 w-64" />
          </CardHeader>
          <CardContent>
            <Skeleton className={cn(chartHeight, "w-full")} />
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <Skeleton className="h-5 w-40" />
            <Skeleton className="h-4 w-64" />
          </CardHeader>
          <CardContent>
            <Skeleton className={cn(chartHeight, "w-full")} />
          </CardContent>
        </Card>
      </section>

      <section className="grid gap-4 xl:grid-cols-[1.2fr_0.8fr]">
        <Card>
          <CardHeader>
            <Skeleton className="h-5 w-40" />
            <Skeleton className="h-4 w-64" />
          </CardHeader>
          <CardContent>
            <Skeleton className={cn(chartHeight, "w-full")} />
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <Skeleton className="h-5 w-44" />
            <Skeleton className="h-4 w-60" />
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {Array.from({ length: 6 }).map((_, index) => (
                <Skeleton key={index} className="h-11 w-full rounded-md" />
              ))}
            </div>
            <Skeleton className="h-24 w-full" />
          </CardContent>
        </Card>
      </section>

      <section className="grid gap-4 xl:grid-cols-2">
        <Card>
          <CardHeader>
            <Skeleton className="h-5 w-44" />
            <Skeleton className="h-4 w-64" />
          </CardHeader>
          <CardContent>
            <Skeleton className="h-64 w-full" />
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <Skeleton className="h-5 w-48" />
            <Skeleton className="h-4 w-64" />
          </CardHeader>
          <CardContent>
            <Skeleton className="h-64 w-full" />
          </CardContent>
        </Card>
      </section>
    </div>
  )
}

export function LibraryTrendsSection({
  trends,
  isLoading = false,
  isError = false,
  onOpenImport,
  compact = false,
}: LibraryTrendsSectionProps) {
  const chartHeightClass = compact ? "h-60" : "h-72"

  if (isLoading) {
    return (
      <div className="space-y-4">
        {compact ? <CompactHeaderBar onOpenImport={onOpenImport} /> : null}
        <LibraryTrendsSkeleton compact={compact} />
      </div>
    )
  }

  if (isError && !trends) {
    return (
      <div className="space-y-4">
        {compact ? <CompactHeaderBar onOpenImport={onOpenImport} /> : null}
        <div className="rounded-lg border border-destructive/30 bg-destructive/10 p-4 text-sm text-destructive">
          Your library and crate trends could not be loaded right now. Try
          refreshing in a moment.
        </div>
      </div>
    )
  }

  if (!trends || trends.overview.totalCrates === 0) {
    return (
      <div className="space-y-4">
        {compact ? <CompactHeaderBar onOpenImport={onOpenImport} /> : null}
        {isError ? (
          <div className="rounded-lg border border-destructive/30 bg-destructive/10 p-4 text-sm text-destructive">
            Some library trends could not be refreshed. Showing latest available
            state.
          </div>
        ) : null}
        <LibraryEmptyState onOpenImport={onOpenImport} compact={compact} />
      </div>
    )
  }

  const { overview } = trends
  const lastSyncLabel = formatDate(overview.lastImportedAt)
  const bpmRangeDescription = overview.bpmRange
    ? `${Math.round(overview.bpmRange.min)} – ${Math.round(overview.bpmRange.max)} BPM range`
    : "Add BPM tags to map your tempo range."

  const bpmData = trends.bpmDistribution
  const hasBpmData = bpmData.some((bucket) => bucket.count > 0)

  const topGenres = trends.topGenres.slice(0, 8)
  const genreChartData = topGenres.map((item) => ({
    genre: truncateLabel(item.genre, 14),
    fullGenre: item.genre,
    count: item.count,
    percentage: item.percentage,
  }))

  const topArtists = trends.topArtists.slice(0, 8).map((item) => ({
    artist: truncateLabel(item.artist, 16),
    trackCount: item.trackCount,
    crateCount: item.crateCount,
  }))

  const topKeys = trends.keyDistribution.slice(0, 10)
  const maxKeyCount = Math.max(...topKeys.map((item) => item.count), 1)

  const decades = trends.decadeDistribution
  const totalDecadeTracks = decades.reduce((sum, item) => sum + item.count, 0)
  const maxDecadeCount = Math.max(...decades.map((item) => item.count), 1)

  const rowLimit = compact ? 5 : 10
  const visibleBridgeTracks = trends.bridgeTracks.slice(0, rowLimit)
  const visibleConnections = trends.topConnections.slice(0, rowLimit)

  return (
    <div className="space-y-4">
      {compact ? <CompactHeaderBar onOpenImport={onOpenImport} /> : null}

      {isError ? (
        <div className="rounded-lg border border-destructive/30 bg-destructive/10 p-4 text-sm text-destructive">
          Some library trends could not be refreshed. Try refreshing in a
          moment.
        </div>
      ) : null}

      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <MetricCard
          title="Imported Crates"
          value={formatNumber(overview.totalCrates)}
          description={
            lastSyncLabel
              ? `Last synced ${lastSyncLabel}.`
              : "Curated crates indexed in your library."
          }
          icon={FolderKanban}
          isLoading={false}
        />
        <MetricCard
          title="Unique Tracks"
          value={formatNumber(overview.uniqueTracks)}
          description={`${formatNumber(overview.totalTracks)} total crate entries mapped.`}
          icon={Disc3}
          isLoading={false}
        />
        <MetricCard
          title="Average BPM"
          value={overview.avgBpm ? `${Math.round(overview.avgBpm)} BPM` : "—"}
          description={bpmRangeDescription}
          icon={Activity}
          isLoading={false}
        />
        <MetricCard
          title="Crate Connections"
          value={formatNumber(overview.totalConnections)}
          description="DJ-curated track links mapped"
          icon={GitFork}
          isLoading={false}
        />
      </section>

      <section className="grid gap-4 xl:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>BPM Energy Profile</CardTitle>
            <CardDescription>
              Tempo distribution across your imported crates to spot your energy
              sweet spot.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {hasBpmData ? (
              <ChartContainer
                config={bpmChartConfig}
                className={cn(chartHeightClass, "w-full")}
              >
                <BarChart data={bpmData} margin={{ left: 8, right: 8 }}>
                  <CartesianGrid vertical={false} />
                  <XAxis
                    dataKey="bucket"
                    tickLine={false}
                    axisLine={false}
                    tickMargin={10}
                  />
                  <ChartTooltip
                    cursor={false}
                    content={<ChartTooltipContent />}
                  />
                  <Bar
                    dataKey="count"
                    fill="var(--color-count)"
                    radius={[6, 6, 2, 2]}
                  />
                </BarChart>
              </ChartContainer>
            ) : (
              <ChartEmptyState message="No BPM tags detected yet. Analyze tracks in Serato, Rekordbox, or VirtualDJ and re-import to unlock your tempo profile." />
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Top Crate Genres</CardTitle>
            <CardDescription>
              The dominant sound signatures across your personal crates.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {genreChartData.length > 0 ? (
              <div className="space-y-4">
                <ChartContainer
                  config={genreChartConfig}
                  className={cn(compact ? "h-48" : "h-56", "w-full")}
                >
                  <BarChart data={genreChartData} margin={{ left: 8, right: 8 }}>
                    <CartesianGrid vertical={false} />
                    <XAxis
                      dataKey="genre"
                      tickLine={false}
                      axisLine={false}
                      tickMargin={10}
                    />
                    <ChartTooltip
                      cursor={false}
                      content={<ChartTooltipContent />}
                    />
                    <Bar
                      dataKey="count"
                      fill="var(--color-count)"
                      radius={[6, 6, 2, 2]}
                    />
                  </BarChart>
                </ChartContainer>

                <div className="flex flex-wrap gap-1.5">
                  {topGenres.map((item) => (
                    <Badge
                      key={item.genre}
                      variant="secondary"
                      className="gap-1.5 font-normal"
                    >
                      <span className="max-w-[140px] truncate">
                        {item.genre}
                      </span>
                      <span className="font-mono text-[11px] text-muted-foreground">
                        {formatPercent(item.percentage)}
                      </span>
                    </Badge>
                  ))}
                </div>
              </div>
            ) : (
              <ChartEmptyState message="Genre breakdown will appear once tracks include genre metadata." />
            )}
          </CardContent>
        </Card>
      </section>

      <section className="grid gap-4 xl:grid-cols-[1.2fr_0.8fr]">
        <Card>
          <CardHeader>
            <CardTitle>Top Crate Artists</CardTitle>
            <CardDescription>
              Core artists anchoring your library across curated crates.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {topArtists.length > 0 ? (
              <ChartContainer
                config={artistChartConfig}
                className={cn(chartHeightClass, "w-full")}
              >
                <BarChart data={topArtists} margin={{ left: 8, right: 8 }}>
                  <CartesianGrid vertical={false} />
                  <XAxis
                    dataKey="artist"
                    tickLine={false}
                    axisLine={false}
                    tickMargin={10}
                  />
                  <ChartTooltip
                    cursor={false}
                    content={<ChartTooltipContent />}
                  />
                  <Bar
                    dataKey="trackCount"
                    fill="var(--color-trackCount)"
                    radius={[6, 6, 2, 2]}
                  />
                </BarChart>
              </ChartContainer>
            ) : (
              <ChartEmptyState message="Top artists will appear once artist metadata is imported from your crates." />
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <KeyRound className="size-4 text-muted-foreground" />
              Harmonic Key Profile &amp; Era Mix
            </CardTitle>
            <CardDescription>
              Camelot wheel concentration (A minor · B major) and decade spread.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
            {topKeys.length === 0 && decades.length === 0 ? (
              <ChartEmptyState message="Import tracks with musical key or release year tags to map harmonic and era balance." />
            ) : (
              <>
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between text-xs text-muted-foreground">
                    <span className="font-medium text-foreground">
                      Camelot Keys
                    </span>
                    <div className="flex items-center gap-2">
                      <span className="inline-flex items-center gap-1">
                        <span className="size-2 rounded-full bg-indigo-500/70" />
                        Minor (A)
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <span className="size-2 rounded-full bg-emerald-500/70" />
                        Major (B)
                      </span>
                    </div>
                  </div>

                  {topKeys.length > 0 ? (
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-2 xl:grid-cols-2">
                      {topKeys.map((entry) => {
                        const widthPercent = Math.max(
                          12,
                          Math.round((entry.count / maxKeyCount) * 100)
                        )

                        return (
                          <div
                            key={entry.camelotKey}
                            className="flex flex-col gap-1.5 rounded-lg border bg-muted/20 p-2"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span
                                className={cn(
                                  "inline-flex h-5 items-center rounded-full border px-2 font-mono text-[11px] font-semibold",
                                  getCamelotBadgeClasses(entry.camelotKey)
                                )}
                              >
                                {entry.camelotKey}
                              </span>
                              <span className="font-mono text-xs font-medium text-muted-foreground">
                                {formatNumber(entry.count)}
                              </span>
                            </div>
                            <div className="h-1 w-full overflow-hidden rounded-full bg-muted">
                              <div
                                className={cn(
                                  "h-full rounded-full",
                                  entry.camelotKey.toUpperCase().endsWith("A")
                                    ? "bg-indigo-500/70 dark:bg-indigo-400/70"
                                    : entry.camelotKey
                                          .toUpperCase()
                                          .endsWith("B")
                                      ? "bg-emerald-500/70 dark:bg-emerald-400/70"
                                      : "bg-muted-foreground/50"
                                )}
                                style={{ width: `${widthPercent}%` }}
                              />
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  ) : (
                    <p className="rounded-lg border border-dashed p-3 text-center text-xs text-muted-foreground">
                      No Camelot key tags detected in your crates yet.
                    </p>
                  )}
                </div>

                {decades.length > 0 ? (
                  <div className="space-y-2.5 border-t pt-4">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-foreground">
                        Era / Decade Mix
                      </span>
                      <span className="text-muted-foreground">
                        {formatNumber(totalDecadeTracks)} tagged tracks
                      </span>
                    </div>
                    <div className="space-y-2">
                      {decades.map((bucket) => {
                        const barWidth = Math.max(
                          6,
                          Math.round((bucket.count / maxDecadeCount) * 100)
                        )
                        const share =
                          totalDecadeTracks > 0
                            ? (bucket.count / totalDecadeTracks) * 100
                            : 0

                        return (
                          <div
                            key={bucket.decade}
                            className="grid grid-cols-[52px_1fr_auto] items-center gap-2.5 text-xs"
                          >
                            <span className="font-mono font-medium text-muted-foreground">
                              {bucket.decade}
                            </span>
                            <div className="h-2 overflow-hidden rounded-full bg-muted">
                              <div
                                className="h-full rounded-full"
                                style={{
                                  width: `${barWidth}%`,
                                  backgroundColor: "var(--color-chart-4)",
                                }}
                              />
                            </div>
                            <span className="min-w-16 text-right font-mono text-muted-foreground">
                              {formatNumber(bucket.count)}{" "}
                              <span className="opacity-70">
                                ({formatPercent(share)})
                              </span>
                            </span>
                          </div>
                        )
                      })}
                    </div>
                  </div>
                ) : null}
              </>
            )}
          </CardContent>
        </Card>
      </section>

      <section className="grid gap-4 xl:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Music2 className="size-4 text-muted-foreground" />
              Signature Bridge Tracks
            </CardTitle>
            <CardDescription>
              Versatile tracks appearing across multiple crates that tie sets
              together.
            </CardDescription>
            {compact && trends.bridgeTracks.length > rowLimit ? (
              <CardAction>
                <Button asChild variant="ghost" size="xs">
                  <Link to="/library">
                    View all
                    <ArrowUpRight className="size-3" />
                  </Link>
                </Button>
              </CardAction>
            ) : null}
          </CardHeader>
          <CardContent>
            <BridgeTracksTable tracks={visibleBridgeTracks} />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Sparkles className="size-4 text-muted-foreground" />
              Strongest DJ Track Connections
            </CardTitle>
            <CardDescription>
              Human-curated track pairings linked across your crates — the
              foundation of Sway&apos;s future DJ recommendation graph.
            </CardDescription>
            {compact && trends.topConnections.length > rowLimit ? (
              <CardAction>
                <Button asChild variant="ghost" size="xs">
                  <Link to="/library">
                    Explore graph
                    <ArrowUpRight className="size-3" />
                  </Link>
                </Button>
              </CardAction>
            ) : null}
          </CardHeader>
          <CardContent>
            <TrackConnectionsList connections={visibleConnections} />
          </CardContent>
        </Card>
      </section>
    </div>
  )
}

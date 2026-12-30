import { lazy, Suspense, useState } from "react"
import { Link, useSearchParams } from "react-router-dom"
import {
  BarChart3,
  CalendarDays,
  CheckCheck,
  CheckCircle2,
  Clock,
  Disc3,
  Download,
  FileDown,
  ListOrdered,
  Sparkles,
  Upload,
} from "lucide-react"
import { Bar, BarChart, CartesianGrid, Cell, Pie, PieChart, XAxis } from "recharts"

import {
  formatAnalyticsPlaytime,
  useAnalyticsSummaryQuery,
  useAttendanceAnalyticsQuery,
  useGlobalArtistsQuery,
  useGlobalTotalsQuery,
  useGlobalTracksQuery,
  type GlobalTrack,
  type AnalyticsSong,
} from "@/api/analytics"
import { useLibraryTrendsQuery } from "@/api/library"
import { TracklistExportDropdown } from "@/components/dropdowns/tracklist-export-dropdown"
import { DeepInsightsStudio } from "@/components/insights/deep-insights-studio"
import { LibraryTrendsSection } from "@/components/library/library-trends-section"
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
import { useCurrentUser, useInactiveRoomsQuery } from "@/api/users"

const LibraryImportDialog = lazy(() =>
  import("@/components/library/library-import-dialog").then((m) => ({
    default: m.LibraryImportDialog,
  }))
)

const dateFormatter = new Intl.DateTimeFormat("en", {
  month: "short",
  day: "numeric",
  year: "numeric",
})

const artistChartConfig = {
  playCount: {
    label: "Plays",
    color: "var(--color-chart-1)",
  },
} satisfies ChartConfig

const requestMixChartConfig = {
  played: {
    label: "Played",
    color: "var(--color-chart-4)",
  },
  notPlayed: {
    label: "Not played",
    color: "var(--color-chart-1)",
  },
} satisfies ChartConfig

const globalArtistChartConfig = {
  requests: {
    label: "Requests",
    color: "var(--color-chart-3)",
  },
} satisfies ChartConfig

const attendanceChartConfig = {
  uniqueGuests: {
    label: "Unique guests",
    color: "var(--color-chart-2)",
  },
  requestsReceived: {
    label: "Requests",
    color: "var(--color-chart-1)",
  },
} satisfies ChartConfig

function formatNumber(value: number | undefined) {
  return (value ?? 0).toLocaleString()
}

function formatPercent(value: number) {
  if (!Number.isFinite(value)) {
    return "0%"
  }

  return `${Math.round(value)}%`
}

function formatDate(value: string | null) {
  if (!value) {
    return "Not played"
  }

  return dateFormatter.format(new Date(value))
}

function getInitials(title: string) {
  return title
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0]?.toUpperCase())
    .join("")
}

function getGlobalCount(
  item: Pick<
    GlobalTrack,
    "requestCount" | "totalRequests" | "totalSongRequests" | "count"
  >
) {
  return (
    item.requestCount ?? item.totalSongRequests ?? item.totalRequests ?? item.count ?? 0
  )
}

function getGlobalTrackTitle(track: GlobalTrack) {
  if (typeof track._id === "object") {
    return track._id.title ?? "Unknown track"
  }

  return track.title ?? track.name ?? track._id ?? "Unknown track"
}

function getGlobalTrackArtist(track: GlobalTrack) {
  if (typeof track._id === "object") {
    return track._id.artist ?? "Unknown artist"
  }

  return track.artist ?? "Unknown artist"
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
  description: React.ReactNode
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

function GlobalTracksTable({
  tracks,
  emptyMessage,
}: {
  tracks: GlobalTrack[]
  emptyMessage: string
}) {
  if (tracks.length === 0) {
    return <EmptyState message={emptyMessage} />
  }

  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead className="w-12">#</TableHead>
          <TableHead>Track</TableHead>
          <TableHead className="text-right">Requests</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {tracks.slice(0, 10).map((track, index) => {
          const title = getGlobalTrackTitle(track)
          const artist = getGlobalTrackArtist(track)
          const spotifyLink = track.spotifyLink

          return (
            <TableRow key={`${track.spotifyTrackId ?? title}-${index}`}>
              <TableCell className="text-muted-foreground">
                {index + 1}
              </TableCell>
              <TableCell>
                <div className="flex min-w-56 items-center gap-3">
                  {track.albumArtUrl ? (
                    <img
                      src={track.albumArtUrl}
                      alt=""
                      loading="lazy"
                      decoding="async"
                      className="size-10 rounded-md object-cover"
                    />
                  ) : (
                    <div className="flex size-10 items-center justify-center rounded-md bg-muted text-xs font-medium text-muted-foreground">
                      {getInitials(title)}
                    </div>
                  )}
                  <div className="min-w-0">
                    {spotifyLink ? (
                      <a
                        href={spotifyLink}
                        target="_blank"
                        rel="noreferrer"
                        className="block truncate font-medium hover:underline"
                      >
                        {title}
                      </a>
                    ) : (
                      <div className="truncate font-medium">{title}</div>
                    )}
                    <div className="truncate text-xs text-muted-foreground">
                      {artist}
                    </div>
                  </div>
                </div>
              </TableCell>
              <TableCell className="text-right font-medium">
                {formatNumber(getGlobalCount(track))}
              </TableCell>
            </TableRow>
          )
        })}
      </TableBody>
    </Table>
  )
}

function EmptyState({ message }: { message: string }) {
  return (
    <div className="flex min-h-48 items-center justify-center rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
      {message}
    </div>
  )
}

function SongsTable({
  songs,
  metricLabel,
  getMetricValue,
  emptyMessage,
}: {
  songs: AnalyticsSong[]
  metricLabel: string
  getMetricValue: (song: AnalyticsSong) => number
  emptyMessage: string
}) {
  if (songs.length === 0) {
    return <EmptyState message={emptyMessage} />
  }

  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead className="w-12">#</TableHead>
          <TableHead>Track</TableHead>
          <TableHead className="text-right">{metricLabel}</TableHead>
          <TableHead className="hidden text-right md:table-cell">
            Last activity
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {songs.slice(0, 8).map((song, index) => (
          <TableRow key={`${song.spotifyTrackId}-${index}`}>
            <TableCell className="text-muted-foreground">
              {index + 1}
            </TableCell>
            <TableCell>
              <div className="flex min-w-56 items-center gap-3">
                {song.albumArtUrl ? (
                  <img
                    src={song.albumArtUrl}
                    alt=""
                    loading="lazy"
                    decoding="async"
                    className="size-10 rounded-md object-cover"
                  />
                ) : (
                  <div className="flex size-10 items-center justify-center rounded-md bg-muted text-xs font-medium text-muted-foreground">
                    {getInitials(song.title)}
                  </div>
                )}
                <div className="min-w-0">
                  <a
                    href={song.spotifyLink}
                    target="_blank"
                    rel="noreferrer"
                    className="block truncate font-medium hover:underline"
                  >
                    {song.title}
                  </a>
                  <div className="truncate text-xs text-muted-foreground">
                    {song.artist}
                  </div>
                </div>
              </div>
            </TableCell>
            <TableCell className="text-right font-medium">
              {formatNumber(getMetricValue(song))}
            </TableCell>
            <TableCell className="hidden text-right text-muted-foreground md:table-cell">
              {formatDate(song.latestPlayedAt ?? song.latestRequestedAt)}
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  )
}

export default function Insights() {
  const user = useCurrentUser()
  const userId = user?._id ?? ""
  const [searchParams, setSearchParams] = useSearchParams()
  const activeView: "deep" | "live" =
    searchParams.get("view") === "live" ? "live" : "deep"
  const [importDialogOpen, setImportDialogOpen] = useState(false)
  const [hasOpenedImport, setHasOpenedImport] = useState(false)

  const openImportDialog = () => {
    setHasOpenedImport(true)
    setImportDialogOpen(true)
  }

  const setActiveView = (view: "deep" | "live") => {
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev)
        if (view === "deep") next.delete("view")
        else next.set("view", "live")
        return next
      },
      { replace: true }
    )
  }
  const summaryQuery = useAnalyticsSummaryQuery(userId)
  const attendanceQuery = useAttendanceAnalyticsQuery(userId)
  const inactiveRoomsQuery = useInactiveRoomsQuery(userId)
  const globalTotalsQuery = useGlobalTotalsQuery()
  const globalTracksQuery = useGlobalTracksQuery()
  const globalArtistsQuery = useGlobalArtistsQuery()
  const libraryTrendsQuery = useLibraryTrendsQuery({ enabled: Boolean(userId) })

  const summary = summaryQuery.data
  const totals = summary?.totals
  const globalTotals = globalTotalsQuery.data
  const received = totals?.requestsReceived ?? 0
  const played = Math.min(totals?.requestsPlayed ?? 0, received)
  const notPlayed = Math.max(received - played, 0)
  const requestPlayRate =
    received > 0 ? (played / received) * 100 : 0
  const averageRequestsPerRoom =
    totals?.roomsHosted && totals.roomsHosted > 0
      ? totals.requestsReceived / totals.roomsHosted
      : 0
  const artists =
    summary?.mostPlayedArtists
      .slice(0, 8)
      .map((artist) => ({
        artist:
          artist.artist.length > 16
            ? `${artist.artist.slice(0, 16)}...`
            : artist.artist,
        playCount: artist.playCount,
      })) ?? []
  const requestMixData = [
    {
      name: "Played",
      value: played,
      fill: "var(--color-played)",
    },
    {
      name: "Not played",
      value: notPlayed,
      fill: "var(--color-notPlayed)",
    },
  ]
  const globalArtists =
    globalArtistsQuery.data?.data
      .slice(0, 10)
      .map((artist) => {
        const artistName = artist.artist ?? artist.name ?? artist._id ?? "Unknown"

        return {
          artist:
            artistName.length > 16
              ? `${artistName.slice(0, 16)}...`
              : artistName,
          requests: getGlobalCount(artist),
        }
      }) ?? []
  const attendanceSummary = attendanceQuery.data?.summary
  const attendanceRooms = (attendanceQuery.data?.rooms ?? []).map((room) => ({
    room:
      room.roomName.length > 14
        ? `${room.roomName.slice(0, 14)}...`
        : room.roomName,
    uniqueGuests: room.uniqueGuests,
    requestsReceived: room.requestsReceived,
    peakConcurrentGuests: room.peakConcurrentGuests,
  }))
  const recentCompletedRooms = (
    inactiveRoomsQuery.data?.inactiveRooms ?? []
  ).slice(0, 6)
  const isLoadingSummary = summaryQuery.isLoading && Boolean(userId)
  const isLoadingInactiveRooms = inactiveRoomsQuery.isLoading && Boolean(userId)
  const hasError =
    summaryQuery.isError ||
    attendanceQuery.isError ||
    globalTotalsQuery.isError ||
    globalTracksQuery.isError ||
    globalArtistsQuery.isError

  const handleDownloadInsightsJson = () => {
    if (!summary) return

    const payload = {
      exportedAt: new Date().toISOString(),
      user: {
        id: userId,
        username: user?.username ?? null,
      },
      totals: summary.totals,
      mostPlayedArtists: summary.mostPlayedArtists,
      mostRequestedSongs: summary.mostRequestedSongs,
      mostPlayedSongs: summary.mostPlayedSongs,
      mostUpvotedSongs: summary.mostUpvotedSongs,
    }

    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: "application/json",
    })
    const url = window.URL.createObjectURL(blob)
    const link = document.createElement("a")
    const safeUser =
      (user?.username ?? "dj")
        .trim()
        .replace(/[^a-z0-9-_]+/gi, "_")
        .replace(/^_+|_+$/g, "") || "dj"

    link.href = url
    link.download = `${safeUser}_insights.json`
    document.body.appendChild(link)
    link.click()
    link.remove()
    window.URL.revokeObjectURL(url)
  }

  return (
    <>
        <header className="sticky top-0 z-10 flex h-[60px] shrink-0 items-center justify-between gap-2 bg-card px-4 sm:px-6">
          <div className="flex items-center gap-3">
            <SidebarTrigger className="-ml-2" />
            <div className="flex items-center gap-2">
              <FileDown className="size-4 text-pink-500 dark:text-icon-indigo" />
              <span className="text-sm font-semibold">Insights &amp; Exports</span>
            </div>
          </div>
          {userId ? (
            <div className="flex items-center gap-2">
              <div className="flex rounded-md border bg-muted/40 p-0.5">
                <Button
                  size="sm"
                  variant={activeView === "deep" ? "secondary" : "ghost"}
                  className="h-7 gap-1.5 px-2.5 text-xs shadow-none"
                  onClick={() => setActiveView("deep")}
                >
                  <Sparkles className="size-3.5" />
                  <span className="hidden sm:inline">Deep Insights</span>
                  <span className="sm:hidden">Deep</span>
                </Button>
                <Button
                  size="sm"
                  variant={activeView === "live" ? "secondary" : "ghost"}
                  className="h-7 gap-1.5 px-2.5 text-xs shadow-none"
                  onClick={() => setActiveView("live")}
                >
                  <BarChart3 className="size-3.5" />
                  <span className="hidden sm:inline">Live Analytics &amp; Exports</span>
                  <span className="sm:hidden">Live</span>
                </Button>
              </div>
              <Button
                size="sm"
                variant="outline"
                className="hidden gap-1.5 md:inline-flex"
                onClick={openImportDialog}
              >
                <Upload className="size-3.5" />
                Import Crates
              </Button>
            </div>
          ) : null}
        </header>

        <div className="flex-1 space-y-4 overflow-y-auto overflow-x-hidden p-4">
          {!userId ? (
            <Card>
              <CardContent className="py-10 text-center text-muted-foreground">
                Sign in to view your analytics dashboard.
              </CardContent>
            </Card>
          ) : activeView === "deep" ? (
            <DeepInsightsStudio
              userId={userId}
              username={user?.username}
              onOpenImport={openImportDialog}
            />
          ) : (
            <>
              {hasError ? (
                <div className="rounded-lg border border-destructive/30 bg-destructive/10 p-4 text-sm text-destructive">
                  Some analytics could not be loaded. Try refreshing in a
                  moment.
                </div>
              ) : null}

              <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                <MetricCard
                  title="Rooms Hosted"
                  value={formatNumber(totals?.roomsHosted)}
                  description="Events with measurable request activity."
                  icon={CalendarDays}
                  isLoading={isLoadingSummary}
                />
                <MetricCard
                  title="Requests Received"
                  value={formatNumber(totals?.requestsReceived)}
                  description="Total requests received all time."
                  icon={CheckCheck}
                  isLoading={isLoadingSummary}
                />
                <MetricCard
                  title="Requests Played"
                  value={formatNumber(totals?.requestsPlayed)}
                  description={`You've played ${formatPercent(requestPlayRate)} of all received requests.`}
                  icon={CheckCircle2}
                  isLoading={isLoadingSummary}
                />
                <MetricCard
                  title="Average Requests per Room"
                  value={averageRequestsPerRoom.toFixed(1)}
                  description="How engaged your audiences are."
                  icon={ListOrdered}
                  isLoading={isLoadingSummary}
                />
                <MetricCard
                  title="Music Played"
                  value={formatAnalyticsPlaytime(totals)}
                  description={
                    isLoadingSummary
                      ? "Calculating tracked playtime."
                      : (totals?.trackedPlayedCount ?? 0) > 0
                        ? `${formatNumber(totals?.trackedPlayedCount)} of ${formatNumber(totals?.requestsPlayed)} played tracks with tracked duration.`
                        : "Capture starts with new requests"
                  }
                  icon={Clock}
                  isLoading={isLoadingSummary}
                />
                <MetricCard
                  title="From Your Crates"
                  value={
                    totals?.crateOverlap?.hasLibrary &&
                    totals.crateOverlap.percentage !== null
                      ? `${Number(totals.crateOverlap.percentage.toFixed(1))}%`
                      : "—"
                  }
                  description={
                    isLoadingSummary ? (
                      "Checking crate overlap."
                    ) : totals?.crateOverlap?.hasLibrary ? (
                      totals.crateOverlap.percentage !== null ? (
                        `${formatNumber(totals.crateOverlap.matchedPlayedCount)} of ${formatNumber(totals.crateOverlap.totalPlayedCount)} played tracks matched`
                      ) : (
                        "Play requested tracks to track crate overlap."
                      )
                    ) : (
                      <Link
                        to="/library"
                        className="font-medium text-foreground underline underline-offset-4 hover:text-primary"
                      >
                        Import crates to track overlap
                      </Link>
                    )
                  }
                  icon={Disc3}
                  isLoading={isLoadingSummary}
                />
              </section>

              <section className="grid gap-4 xl:grid-cols-[1.35fr_0.65fr]">
                <Card>
                  <CardHeader>
                    <CardTitle>Most Played Artists</CardTitle>
                    <CardDescription>
                      Artists you repeatedly convert from room energy into
                      actual plays.
                    </CardDescription>
                  </CardHeader>
                  <CardContent>
                    {isLoadingSummary ? (
                      <Skeleton className="h-72 w-full" />
                    ) : artists.length > 0 ? (
                      <ChartContainer
                        config={artistChartConfig}
                        className="h-72 w-full"
                      >
                        <BarChart data={artists} margin={{ left: 8, right: 8 }}>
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
                            dataKey="playCount"
                            fill="var(--color-playCount)"
                            radius={[6, 6, 2, 2]}
                          />
                        </BarChart>
                      </ChartContainer>
                    ) : (
                      <EmptyState message="Played artist data will appear after requests are completed." />
                    )}
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader>
                    <CardTitle>Request Conversion</CardTitle>
                    <CardDescription>
                      Share how often audience requests become part of the set.
                    </CardDescription>
                  </CardHeader>
                  <CardContent>
                    {isLoadingSummary ? (
                      <Skeleton className="h-72 w-full" />
                    ) : received > 0 ? (
                      <div className="grid gap-4">
                        <ChartContainer
                          config={requestMixChartConfig}
                          className="mx-auto h-56 w-full max-w-72"
                        >
                          <PieChart>
                            <ChartTooltip
                              cursor={false}
                              content={<ChartTooltipContent />}
                            />
                            <Pie
                              data={requestMixData}
                              dataKey="value"
                              nameKey="name"
                              innerRadius={54}
                              outerRadius={84}
                              paddingAngle={3}
                            >
                              {requestMixData.map((entry) => (
                                <Cell key={entry.name} fill={entry.fill} />
                              ))}
                            </Pie>
                          </PieChart>
                        </ChartContainer>
                        <div className="grid grid-cols-2 gap-3">
                          <div className="rounded-lg border p-3">
                            <div className="text-xs text-muted-foreground">
                              Played
                            </div>
                            <div className="mt-1 text-xl font-semibold">
                              {formatNumber(played)}
                            </div>
                          </div>
                          <div className="rounded-lg border p-3">
                            <div className="text-xs text-muted-foreground">
                              Not played
                            </div>
                            <div className="mt-1 text-xl font-semibold">
                              {formatNumber(notPlayed)}
                            </div>
                          </div>
                        </div>
                        <p className="text-center text-xs text-muted-foreground">
                          {formatNumber(played)} of {formatNumber(received)} requests played ({formatPercent(requestPlayRate)}).
                        </p>
                      </div>
                    ) : (
                      <EmptyState message="Request conversion appears once rooms start receiving requests." />
                    )}
                  </CardContent>
                </Card>
              </section>

              <section className="grid gap-4">
                <Card>
                  <CardHeader>
                    <CardTitle>Audience Turnout &amp; Engagement</CardTitle>
                    <CardDescription>
                      Compare unique guests who joined your recent rooms against the
                      song requests they generated.
                    </CardDescription>
                  </CardHeader>
                  <CardContent>
                    {attendanceQuery.isLoading && Boolean(userId) ? (
                      <Skeleton className="h-80 w-full" />
                    ) : attendanceSummary && attendanceSummary.trackedRooms > 0 ? (
                      <div className="space-y-4">
                        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                          <div className="rounded-lg border p-3">
                            <div className="text-xs text-muted-foreground">
                              Unique Guests
                            </div>
                            <div className="mt-1 text-xl font-semibold tabular-nums">
                              {formatNumber(attendanceSummary.totalUniqueGuests)}
                            </div>
                          </div>
                          <div className="rounded-lg border p-3">
                            <div className="text-xs text-muted-foreground">
                              Avg Guests / Room
                            </div>
                            <div className="mt-1 text-xl font-semibold tabular-nums">
                              {attendanceSummary.averageGuestsPerRoom.toFixed(1)}
                            </div>
                          </div>
                          <div className="rounded-lg border p-3">
                            <div className="text-xs text-muted-foreground">
                              Peak Concurrent
                            </div>
                            <div className="mt-1 text-xl font-semibold tabular-nums">
                              {formatNumber(attendanceSummary.highestPeakConcurrent)}
                            </div>
                          </div>
                          <div className="rounded-lg border p-3">
                            <div className="text-xs text-muted-foreground">
                              Crowd Engagement
                            </div>
                            <div className="mt-1 text-xl font-semibold tabular-nums">
                              {attendanceSummary.engagementRate}%
                            </div>
                            <div className="mt-0.5 text-[11px] text-muted-foreground">
                              {attendanceSummary.requestsPerGuest.toFixed(2)} req/guest
                            </div>
                          </div>
                        </div>
                        <ChartContainer
                          config={attendanceChartConfig}
                          className="h-72 w-full"
                        >
                          <BarChart
                            data={attendanceRooms}
                            margin={{ left: 8, right: 8 }}
                          >
                            <CartesianGrid vertical={false} />
                            <XAxis
                              dataKey="room"
                              tickLine={false}
                              axisLine={false}
                              tickMargin={10}
                            />
                            <ChartTooltip
                              cursor={false}
                              content={<ChartTooltipContent />}
                            />
                            <Bar
                              dataKey="uniqueGuests"
                              fill="var(--color-uniqueGuests)"
                              radius={[6, 6, 2, 2]}
                            />
                            <Bar
                              dataKey="requestsReceived"
                              fill="var(--color-requestsReceived)"
                              radius={[6, 6, 2, 2]}
                            />
                          </BarChart>
                        </ChartContainer>
                      </div>
                    ) : (
                      <EmptyState message="Audience turnout and engagement will appear once guests join your rooms." />
                    )}
                  </CardContent>
                </Card>
              </section>

              <section className="grid gap-4">
                <Card>
                  <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <div>
                      <CardTitle>Exports</CardTitle>
                      <CardDescription>
                        Download a JSON snapshot of your analytics or export
                        tracklists from recent completed rooms.
                      </CardDescription>
                    </div>
                    <Button
                      size="sm"
                      variant="outline"
                      className="gap-1.5 self-start sm:self-auto"
                      disabled={!summary}
                      onClick={handleDownloadInsightsJson}
                    >
                      <Download className="size-3.5" />
                      Download Insights JSON
                    </Button>
                  </CardHeader>
                  <CardContent>
                    {isLoadingInactiveRooms ? (
                      <Skeleton className="h-44 w-full" />
                    ) : inactiveRoomsQuery.isError ? (
                      <div className="rounded-lg border border-destructive/30 bg-destructive/10 p-4 text-sm text-destructive">
                        Completed rooms could not be loaded for tracklist export.
                      </div>
                    ) : recentCompletedRooms.length > 0 ? (
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead>Room</TableHead>
                            <TableHead className="hidden sm:table-cell">
                              Completed
                            </TableHead>
                            <TableHead className="text-right">Played</TableHead>
                            <TableHead className="text-right">Export</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {recentCompletedRooms.map((room) => (
                            <TableRow key={room._id}>
                              <TableCell>
                                <div className="min-w-0">
                                  <div className="truncate font-medium">
                                    {room.roomName}
                                  </div>
                                  <div className="truncate text-xs text-muted-foreground">
                                    {room.roomCode}
                                  </div>
                                </div>
                              </TableCell>
                              <TableCell className="hidden text-muted-foreground sm:table-cell">
                                {formatDate(room.updatedAt ?? room.createdAt)}
                              </TableCell>
                              <TableCell className="text-right tabular-nums">
                                {formatNumber(room.requestsPlayed)} /{" "}
                                {formatNumber(room.requestsTotal)}
                              </TableCell>
                              <TableCell className="text-right">
                                <TracklistExportDropdown
                                  roomId={room._id}
                                  roomName={room.roomName}
                                  variant="outline"
                                />
                              </TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    ) : (
                      <EmptyState message="Completed rooms will appear here for one-click tracklist export." />
                    )}
                  </CardContent>
                </Card>
              </section>

              <section className="grid gap-4">
                <LibraryTrendsSection
                  trends={libraryTrendsQuery.data?.trends}
                  isLoading={libraryTrendsQuery.isLoading && Boolean(userId)}
                  isError={libraryTrendsQuery.isError}
                  onOpenImport={openImportDialog}
                  compact
                />
              </section>

              <section className="grid gap-4 xl:grid-cols-2">
                <Card>
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                      Most Requested Songs
                    </CardTitle>
                    <CardDescription>
                      Crowd favorites clients can recognize immediately.
                    </CardDescription>
                  </CardHeader>
                  <CardContent>
                    {isLoadingSummary ? (
                      <Skeleton className="h-80 w-full" />
                    ) : (
                      <SongsTable
                        songs={summary?.mostRequestedSongs ?? []}
                        metricLabel="Requests"
                        getMetricValue={(song) => song.requestCount}
                        emptyMessage="Requested songs will appear after guests submit tracks."
                      />
                    )}
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                      Most Played Songs
                    </CardTitle>
                    <CardDescription>
                      Tracks that made it into the room and proved demand.
                    </CardDescription>
                  </CardHeader>
                  <CardContent>
                    {isLoadingSummary ? (
                      <Skeleton className="h-80 w-full" />
                    ) : (
                      <SongsTable
                        songs={summary?.mostPlayedSongs ?? []}
                        metricLabel="Plays"
                        getMetricValue={(song) => song.playCount}
                        emptyMessage="Played songs will appear once requests are marked played."
                      />
                    )}
                  </CardContent>
                </Card>
              </section>

              <section className="grid gap-4">
                <Card>
                  <CardHeader>
                    <CardTitle>Most Upvoted Songs</CardTitle>
                    <CardDescription>
                      The strongest negotiation-ready signal of crowd consensus.
                    </CardDescription>
                  </CardHeader>
                  <CardContent>
                    {isLoadingSummary ? (
                      <Skeleton className="h-80 w-full" />
                    ) : (
                      <SongsTable
                        songs={summary?.mostUpvotedSongs ?? []}
                        metricLabel="Votes"
                        getMetricValue={(song) => song.totalVotes}
                        emptyMessage="Upvoted songs will appear as guests vote on requests."
                      />
                    )}
                  </CardContent>
                </Card>
              </section>

              <section className="grid gap-4 xl:grid-cols-2">
                <Card>
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                      Top Requested Artists
                    </CardTitle>
                    <CardDescription>
                      The most requested artists on Sway across all rooms.
                    </CardDescription>
                  </CardHeader>
                  <CardContent>
                    {globalArtistsQuery.isLoading ? (
                      <Skeleton className="h-80 w-full" />
                    ) : globalArtists.length > 0 ? (
                      <div className="space-y-4">
                        <div className="grid grid-cols-2 gap-3">
                          <div className="rounded-lg border p-3">
                            <div className="text-xs text-muted-foreground">
                              Global Sway Requests
                            </div>
                            <div className="mt-1 text-xl font-semibold">
                              {formatNumber(globalTotals?.totalRequests)}
                            </div>
                          </div>
                          <div className="rounded-lg border p-3">
                            <div className="text-xs text-muted-foreground">
                              Global Sway Rooms
                            </div>
                            <div className="mt-1 text-xl font-semibold">
                              {formatNumber(globalTotals?.totalRooms)}
                            </div>
                          </div>
                        </div>
                        <ChartContainer
                          config={globalArtistChartConfig}
                          className="h-64 w-full"
                        >
                          <BarChart
                            data={globalArtists}
                            margin={{ left: 8, right: 8 }}
                          >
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
                              dataKey="requests"
                              fill="var(--color-requests)"
                              radius={[6, 6, 2, 2]}
                            />
                          </BarChart>
                        </ChartContainer>
                      </div>
                    ) : (
                      <EmptyState message="Global artist trends will appear once Sway has request activity." />
                    )}
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                      Top Requested Tracks
                    </CardTitle>
                    <CardDescription>
                      The tracks that the crowds are asking for the most across
                      all rooms on Sway.
                    </CardDescription>
                  </CardHeader>
                  <CardContent>
                    {globalTracksQuery.isLoading ? (
                      <Skeleton className="h-80 w-full" />
                    ) : (
                      <GlobalTracksTable
                        tracks={globalTracksQuery.data?.data ?? []}
                        emptyMessage="Global track trends will appear once Sway has request activity."
                      />
                    )}
                  </CardContent>
                </Card>
              </section>
            </>
          )}
        </div>
        {(hasOpenedImport || importDialogOpen) && (
          <Suspense fallback={null}>
            <LibraryImportDialog
              open={importDialogOpen}
              onOpenChange={(open) => {
                if (open) setHasOpenedImport(true)
                setImportDialogOpen(open)
              }}
            />
          </Suspense>
        )}
    </>
  );
}

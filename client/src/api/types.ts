export type ApiMessageResponse = {
  success: true
  message: string
}

export type PlanId = "free" | "pro" | "studio"

export type User = {
  _id: string
  username?: string
  email: string
  plan?: PlanId
  active?: boolean
  hasActiveRoom: boolean
  hasUsername: boolean
  admin?: boolean
  createdAt: string
  updatedAt: string
}

export type Room = {
  _id: string
  roomName: string
  roomDescription: string
  roomCode: string
  roomQr?: string
  roomCreator?: string | User
  active: boolean
  allowExplicit: boolean
  liveGuests?: number
  uniqueGuests?: number
  peakConcurrentGuests?: number
  scheduledAt?: string | null
  endedAt?: string | null
  djUsername?: string | null
  createdAt: string
  updatedAt: string
}

export type RequestStatus = "pending" | "playing" | "played" | "rejected"

export type RequestTrack = {
  spotifyTrackId: string
  title: string
  artist: string
  albumArtUrl?: string
  spotifyLink: string
  spotifyURI: string
  explicit?: boolean
  durationMs?: number
}

export type CreateRequestTrack = RequestTrack & {
  id: string
  name: string
  albumImage?: string
  uri: string
  spotifyUri: string
  duration_ms?: number
}

export type SongRequest = {
  hasVoted?: boolean
  replayOf?: string
  _id: string
  roomId: string | Room
  status: RequestStatus
  votes: number
  playedAt: string | null
  requestedBy?: string
  completedAt: string | null
  track: RequestTrack
  createdAt: string
  updatedAt: string
}

export type QueueRequest = {
  id: string
  title: string
  artist: string
  albumArtUrl?: string
  spotifyUri: string
  spotifyLink: string
  status: RequestStatus
  votes: number
  requestedAt: string
  requestedBy?: string
  playedAt: string | null
  explicit?: boolean
}

export type SpotifyTrack = {
  id: string
  name: string
  artist: string
  duration_ms: number
  albumImage?: string
  uri: string
  explicit?: boolean
}

export type SpotifyTrackDetails = SpotifyTrack & {
  album: string
  popularity: number
  previewUrl?: string | null
}

export type TracklistExportItem = {
  title: string
  artist: string
  playedAt: string
}

export type RequestsExportItem = {
  title: string
  artist: string
  votes: number
  status: RequestStatus
  playedAt: string
  requestedAt: string
  requestedBy?: string
}

export type RecapThemeVariant = "yellow" | "periwinkle" | "vermilion" | "lime"
export type RecapAiStatus = "pending" | "ready" | "failed" | "disabled" | "limit_reached"

export type RecapTrackSummary = {
  spotifyTrackId: string
  title: string
  artist: string
  albumArtUrl?: string
  spotifyLink: string
  votes: number
  playCount: number
  requestCount: number
  played: boolean
  durationMs?: number
  playedAt?: string | null
}

export type RecapArtistSummary = {
  artist: string
  playCount: number
  requestCount: number
  totalVotes: number
  albumArtUrl?: string
}

export type RecapPeakMoment = {
  windowStart: string
  windowEnd: string
  activityCount: number
  topTrackTitle?: string
  topTrackArtist?: string
}

export type RecapListeningAge = {
  age: number
  averageReleaseYear: number | null
  comment: string
}

export type RecapSoundStatusBadge =
  | "heart-lock"
  | "orbit"
  | "spark"
  | "vinyl"
  | "waves"

export type RecapGroupSoundStatus = {
  title: string
  description: string
  badge: RecapSoundStatusBadge
}

export type RoomRecapStats = {
  totalRequests: number
  totalPlayed: number
  totalVotes: number
  uniqueParticipants: number
  durationMinutes: number | null
  minutesOfMusicPlayed: number | null
  topSongs: RecapTrackSummary[]
  topArtists: RecapArtistSummary[]
  mostWantedTrack: RecapTrackSummary | null
  openerTrack: RecapTrackSummary | null
  closerTrack: RecapTrackSummary | null
  peakMoment: RecapPeakMoment | null
  listeningAge?: RecapListeningAge | null
  soundStatus?: RecapGroupSoundStatus | null
}

export type RoomRecapAiInsight = {
  vibeTitle: string
  topGenre: string
  headline: string
  connection: {
    tracks: string[]
    insight: string
  }
  crowdNote: string
}

export type RoomRecap = {
  roomId: string
  roomCode: string
  roomName: string
  roomDescription: string
  djUsername: string | null
  roomCreatorId: string
  startedAt: string | null
  endedAt: string | null
  themeVariant: RecapThemeVariant
  stats: RoomRecapStats
  aiStatus: RecapAiStatus
  aiInsight: RoomRecapAiInsight | null
  generatedAt: string
}

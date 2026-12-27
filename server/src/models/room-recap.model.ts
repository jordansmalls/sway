import mongoose, { Schema, type Types } from "mongoose";

export const RECAP_THEME_VARIANTS = ["yellow", "periwinkle", "vermilion", "lime"] as const;
export type RecapThemeVariant = (typeof RECAP_THEME_VARIANTS)[number];

export type RecapAiStatus = "pending" | "ready" | "failed" | "disabled" | "limit_reached";

export interface RecapTrackSummary {
    spotifyTrackId: string;
    title: string;
    artist: string;
    albumArtUrl?: string;
    spotifyLink: string;
    votes: number;
    playCount: number;
    requestCount: number;
    played: boolean;
    durationMs?: number;
    playedAt?: string | null;
}

export interface RecapArtistSummary {
    artist: string;
    playCount: number;
    requestCount: number;
    totalVotes: number;
    albumArtUrl?: string;
}

export interface RecapPeakMoment {
    windowStart: string;
    windowEnd: string;
    activityCount: number;
    topTrackTitle?: string;
    topTrackArtist?: string;
}

export interface RecapListeningAge {
    age: number;
    averageReleaseYear: number | null;
    comment: string;
}

export type RecapSoundStatusBadge = "heart-lock" | "orbit" | "spark" | "vinyl" | "waves";

export interface RecapGroupSoundStatus {
    title: string;
    description: string;
    badge: RecapSoundStatusBadge;
}

export interface RoomRecapStats {
    totalRequests: number;
    totalPlayed: number;
    totalVotes: number;
    uniqueParticipants: number;
    durationMinutes: number | null;
    minutesOfMusicPlayed: number | null;
    topSongs: RecapTrackSummary[];
    topArtists: RecapArtistSummary[];
    mostWantedTrack: RecapTrackSummary | null;
    openerTrack: RecapTrackSummary | null;
    closerTrack: RecapTrackSummary | null;
    peakMoment: RecapPeakMoment | null;
    listeningAge: RecapListeningAge | null;
    soundStatus: RecapGroupSoundStatus | null;
}

export interface RoomRecapAiInsight {
    vibeTitle: string;
    topGenre: string;
    headline: string;
    connection: {
        tracks: string[];
        insight: string;
    };
    crowdNote: string;
    estimatedListeningAge?: number;
    listeningAgeComment?: string;
}

export interface RoomRecapRecord {
    roomId: Types.ObjectId;
    roomCode: string;
    themeVariant: RecapThemeVariant;
    stats: RoomRecapStats;
    aiStatus: RecapAiStatus;
    aiInsight: RoomRecapAiInsight | null;
    aiModel: string | null;
    aiError: string | null;
    generatedAt: Date;
    createdAt?: Date;
    updatedAt?: Date;
}

const roomRecapSchema = new Schema<RoomRecapRecord>(
    {
        roomId: {
            type: Schema.Types.ObjectId,
            ref: "Room",
            required: true,
            unique: true,
        },
        roomCode: {
            type: String,
            required: true,
            index: true,
        },
        themeVariant: {
            type: String,
            enum: ["yellow", "periwinkle", "vermilion", "lime"],
            required: true,
        },
        stats: {
            type: Schema.Types.Mixed,
            required: true,
        },
        aiStatus: {
            type: String,
            enum: ["pending", "ready", "failed", "disabled", "limit_reached"],
            default: "disabled",
        },
        aiInsight: {
            type: Schema.Types.Mixed,
            default: null,
        },
        aiModel: {
            type: String,
            default: null,
        },
        aiError: {
            type: String,
            default: null,
        },
        generatedAt: {
            type: Date,
            default: Date.now,
        },
    },
    {
        timestamps: true,
    },
);

const RoomRecap = mongoose.model<RoomRecapRecord>("RoomRecap", roomRecapSchema);
export default RoomRecap;

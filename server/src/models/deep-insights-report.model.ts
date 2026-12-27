import mongoose, { Schema, type Types } from "mongoose";

export type DeepInsightsAiStatus = "ready" | "failed" | "disabled" | "limit_reached";

export type MomentumLabel =
    | "Surging"
    | "Growing"
    | "Steady"
    | "Cooling"
    | "Just Getting Started";

export type ResponseStyle =
    | "Instant Responder"
    | "Strategic Weaver"
    | "Slow Burn Builder"
    | "Not Enough Data";

export type ChronoProfile =
    | "Late-Night Headliner"
    | "Prime-Time Driver"
    | "Sunset Selector"
    | "Daytime Groover"
    | "Emerging Schedule";

export type ConsensusBiasLabel =
    | "Crowd-First Selector"
    | "Balanced Tastemaker"
    | "Instinct-Led Curator"
    | "Emerging Style";

export interface DeepInsightsTrackItem {
    spotifyTrackId: string;
    title: string;
    artist: string;
    albumArtUrl?: string;
    spotifyLink?: string;
    requestCount: number;
    playCount: number;
    totalVotes: number;
    roomCount: number;
    releaseYear?: number | null;
}

export interface DeepInsightsArtistEfficiency {
    artist: string;
    requestCount: number;
    playCount: number;
    totalVotes: number;
    playRate: number;
}

export interface DeepInsightsDayBucket {
    dayIndex: number; // 0 = Sun ... 6 = Sat
    day: string;
    roomsHosted: number;
    requestsReceived: number;
    requestsPlayed: number;
    playRate: number;
}

export interface DeepInsightsHourBucket {
    hour: number; // 0..23 UTC
    label: string;
    requestsReceived: number;
    requestsPlayed: number;
}

export interface DeepInsightsSetPhase {
    phase: "warmup" | "rising" | "peak" | "closing";
    label: string;
    windowLabel: string;
    requestsReceived: number;
    requestsPlayed: number;
    requestShare: number;
    playRate: number;
    avgVotes: number;
    averageReleaseYear: number | null;
}

export interface DeepInsightsRoomHighlight {
    roomId: string;
    roomName: string;
    roomCode: string;
    date: string;
    metricValue: number;
    metricLabel: string;
}

export interface DeepInsightsRoomPerformance {
    roomId: string;
    roomName: string;
    roomCode: string;
    date: string;
    active: boolean;
    durationMinutes: number | null;
    uniqueGuests: number;
    peakConcurrentGuests: number;
    requestsReceived: number;
    requestsPlayed: number;
    playRate: number;
    totalVotes: number;
    votesPerRequest: number;
    requestsPerHour: number | null;
    energyScore: number;
}

export interface DeepInsightsDecadeBucket {
    decade: string;
    requestCount: number;
    playCount: number;
    playRate: number;
    share: number;
}

export interface DeepInsightsCrateGapItem {
    title: string;
    artist: string;
    spotifyTrackId: string;
    spotifyLink?: string;
    albumArtUrl?: string;
    requestCount: number;
    totalVotes: number;
}

export interface DeepInsightsArchetype {
    id: string;
    title: string;
    tagline: string;
    reason: string;
}

export interface DeepInsightsScorecard {
    crowdSync: number;
    exploration: number;
    engagement: number;
    consistency: number;
    curation: number;
    overall: number;
}

export interface DeepInsightsMomentum {
    recentRooms: number;
    priorRooms: number;
    roomsDelta: number;
    recentRequests: number;
    priorRequests: number;
    requestsDelta: number;
    recentGuests: number;
    priorGuests: number;
    guestsDelta: number;
    recentPlayRate: number;
    priorPlayRate: number;
    playRateDelta: number;
    label: MomentumLabel;
}

export interface DeepInsightsMetrics {
    overview: {
        roomsHosted: number;
        completedRooms: number;
        requestsReceived: number;
        requestsPlayed: number;
        requestsRejected: number;
        totalVotes: number;
        uniqueGuests: number;
        uniqueTracks: number;
        uniqueArtists: number;
        hoursOfMusicPlayed: number;
        playRate: number;
        rejectionRate: number;
        avgRequestsPerRoom: number;
        avgVotesPerRequest: number;
        avgGuestsPerRoom: number;
        crowdParticipationRate: number;
        momentum: DeepInsightsMomentum;
        archetype: DeepInsightsArchetype;
        scorecard: DeepInsightsScorecard;
    };
    habits: {
        signatureDay: string | null;
        dayOfWeek: DeepInsightsDayBucket[];
        peakHourUtc: number | null;
        peakHourLabel: string | null;
        chronoProfile: ChronoProfile;
        hourlyCurve: DeepInsightsHourBucket[];
        decisionTiming: {
            sampleSize: number;
            medianMinutesToPlay: number | null;
            p75MinutesToPlay: number | null;
            fastestDropMinutes: number | null;
            slowestDropMinutes: number | null;
            responseStyle: ResponseStyle;
        };
        cadence: {
            avgDaysBetweenRooms: number | null;
            currentStreakWeeks: number;
            longestStreakWeeks: number;
            avgRoomDurationMinutes: number | null;
            longestRoomMinutes: number | null;
            shortestRoomMinutes: number | null;
        };
        explicitPolicy: {
            cleanRoomsCount: number;
            explicitAllowedRoomsCount: number;
            explicitTrackShare: number;
            explicitPlayRate: number;
            cleanPlayRate: number;
        };
        replays: {
            replayRequestsCount: number;
            multiRoomTracksCount: number;
            topReplayedTracks: DeepInsightsTrackItem[];
        };
    };
    events: {
        setPhases: DeepInsightsSetPhase[];
        highlights: {
            biggestCrowdRoom: DeepInsightsRoomHighlight | null;
            highestEnergyRoom: DeepInsightsRoomHighlight | null;
            mostInSyncRoom: DeepInsightsRoomHighlight | null;
            longestSetRoom: DeepInsightsRoomHighlight | null;
        };
        roomPerformance: DeepInsightsRoomPerformance[];
    };
    experiences: {
        consensus: {
            highVoteRequestsCount: number;
            highVotePlayRate: number;
            singleVoteRequestsCount: number;
            singleVotePlayRate: number;
            biasLabel: ConsensusBiasLabel;
            missedAnthems: DeepInsightsTrackItem[];
            hiddenGemsChampioned: DeepInsightsTrackItem[];
        };
        guestRetention: {
            totalUniqueVisitors: number;
            returningVisitors: number;
            returnRate: number;
            maxRoomsByOneGuest: number;
            avgDwellMinutes: number | null;
            activeVotersCount: number;
            avgVotesPerActiveGuest: number;
            powerVotersCount: number;
        };
        eraProfile: {
            listeningAge: number | null;
            averageReleaseYear: number | null;
            sweetSpotDecade: string | null;
            comment: string | null;
            decades: DeepInsightsDecadeBucket[];
        };
        signatureOpeners: DeepInsightsTrackItem[];
        signatureClosers: DeepInsightsTrackItem[];
    };
    musicDna: {
        artistConcentrationTop5: number;
        oneHitArtistsShare: number;
        mostReliableArtists: DeepInsightsArtistEfficiency[];
        mostSkippedArtists: DeepInsightsArtistEfficiency[];
        provenAnthems: DeepInsightsTrackItem[];
        risingDemand: DeepInsightsTrackItem[];
        crateBridge: {
            hasLibrary: boolean;
            totalCrates: number;
            uniqueLibraryTracks: number;
            matchedRequestCount: number;
            libraryOverlapRate: number;
            playedInCrateRate: number;
            avgCrateBpm: number | null;
            dominantCamelotKey: string | null;
            topCrateGenres: Array<{ genre: string; count: number }>;
            crateGaps: DeepInsightsCrateGapItem[];
            tracklistCount: number;
        };
    };
}

export interface DeepInsightsDiscovery {
    category: "Habits" | "Events" | "Experiences" | "Music DNA" | "Crate Strategy";
    title: string;
    insight: string;
    impact: "high" | "medium";
}

export interface DeepInsightsPlaybookStep {
    step: string;
    rationale: string;
}

export interface DeepInsightsAiSynthesis {
    headline: string;
    archetypeNarrative: string;
    keyDiscoveries: DeepInsightsDiscovery[];
    blindSpots: string[];
    nextSetPlaybook: DeepInsightsPlaybookStep[];
    bookingPitch: string;
}

export interface DeepInsightsWindow {
    periodStart: Date | null;
    periodEnd: Date;
    recentDays: number;
    totalRoomsAnalyzed: number;
    totalRequestsAnalyzed: number;
    totalVotesAnalyzed: number;
}

export interface DeepInsightsReportRecord {
    userId: Types.ObjectId;
    version: number;
    generatedAt: Date;
    window: DeepInsightsWindow;
    metrics: DeepInsightsMetrics;
    aiStatus: DeepInsightsAiStatus;
    aiInsight: DeepInsightsAiSynthesis | null;
    fallbackNarrative: DeepInsightsAiSynthesis;
    aiModel: string | null;
    aiError: string | null;
    createdAt?: Date;
    updatedAt?: Date;
}

export interface DeepInsightsCooldownState {
    enforced: boolean;
    cooldownDays: number;
    canGenerate: boolean;
    lastGeneratedAt: string | null;
    nextAvailableAt: string | null;
    remainingMs: number;
}

const deepInsightsReportSchema = new Schema<DeepInsightsReportRecord>(
    {
        userId: {
            type: Schema.Types.ObjectId,
            ref: "User",
            required: true,
        },
        version: {
            type: Number,
            default: 1,
        },
        generatedAt: {
            type: Date,
            default: Date.now,
            required: true,
        },
        window: {
            type: Schema.Types.Mixed,
            required: true,
        },
        metrics: {
            type: Schema.Types.Mixed,
            required: true,
        },
        aiStatus: {
            type: String,
            enum: ["ready", "failed", "disabled", "limit_reached"],
            default: "disabled",
        },
        aiInsight: {
            type: Schema.Types.Mixed,
            default: null,
        },
        fallbackNarrative: {
            type: Schema.Types.Mixed,
            required: true,
        },
        aiModel: {
            type: String,
            default: null,
        },
        aiError: {
            type: String,
            default: null,
        },
    },
    {
        timestamps: true,
    },
);

deepInsightsReportSchema.index({ userId: 1, generatedAt: -1 });

const DeepInsightsReport = mongoose.model<DeepInsightsReportRecord>(
    "DeepInsightsReport",
    deepInsightsReportSchema,
);

export default DeepInsightsReport;

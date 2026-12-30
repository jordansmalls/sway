import mongoose, { Schema } from "mongoose";

export type ConnectionSourceType =
    | "serato_crate"
    | "rekordbox_playlist"
    | "virtualdj_crate"
    | "tracklist";

const connectionTrackSchema = new Schema(
    {
        fingerprint: {
            type: String,
            required: true,
            trim: true,
            lowercase: true,
        },
        title: {
            type: String,
            required: true,
            trim: true,
        },
        artist: {
            type: String,
            required: true,
            trim: true,
        },
        genre: {
            type: String,
            trim: true,
            default: null,
        },
        bpm: {
            type: Number,
            default: null,
        },
        camelotKey: {
            type: String,
            trim: true,
            uppercase: true,
            default: null,
        },
    },
    { _id: false },
);

const trackConnectionSchema = new Schema(
    {
        userId: {
            type: Schema.Types.ObjectId,
            ref: "User",
            required: true,
        },
        sourceType: {
            type: String,
            enum: ["serato_crate", "rekordbox_playlist", "virtualdj_crate", "tracklist"],
            default: "serato_crate",
        },
        pairKey: {
            type: String,
            required: true,
            trim: true,
            lowercase: true,
        },
        trackA: {
            type: connectionTrackSchema,
            required: true,
        },
        trackB: {
            type: connectionTrackSchema,
            required: true,
        },
        sharedCrateIds: {
            type: [{ type: Schema.Types.ObjectId, ref: "Crate" }],
            default: [],
        },
        sharedCrateCount: {
            type: Number,
            required: true,
            default: 1,
            min: 1,
        },
        weight: {
            type: Number,
            required: true,
            default: 1,
            min: 0,
        },
    },
    {
        timestamps: true,
    },
);

trackConnectionSchema.index({ userId: 1, pairKey: 1 }, { unique: true });
trackConnectionSchema.index({ pairKey: 1 });
trackConnectionSchema.index({ userId: 1, sharedCrateCount: -1, weight: -1 });
trackConnectionSchema.index({ userId: 1, sharedCrateIds: 1 });

const TrackConnection = mongoose.model("TrackConnection", trackConnectionSchema);
export default TrackConnection;

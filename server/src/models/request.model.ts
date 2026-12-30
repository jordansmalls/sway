import mongoose, { Schema } from "mongoose";

// No `_id`, so stored requests keep the same shape as when `track` was a nested path.
const trackSchema = new Schema(
    {
        spotifyTrackId: {
            type: String,
            required: true,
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
        albumArtUrl: {
            type: String,
            required: false,
        },
        spotifyLink: {
            type: String,
            required: true,
        },
        spotifyURI: {
            type: String,
            required: true,
        },
        // No default: undefined means Spotify never confirmed it (legacy rows, outage fallback).
        explicit: {
            type: Boolean,
            required: false,
        },
        durationMs: {
            type: Number,
            required: false,
            min: 0,
        },
        releaseYear: {
            type: Number,
            required: false,
        },
        previewUrl: {
            type: String,
            default: null,
        },
    },
    { _id: false },
);

const requestSchema = new Schema(
    {
        roomId: {
            type: Schema.Types.ObjectId,
            ref: "Room",
            required: true,
        },
        status: {
            type: String,
            enum: ["pending", "playing", "played", "rejected"],
            default: "pending",
        },
        votes: {
            type: Number,
            default: 1,
            min: 0,
        },
        playedAt: {
            type: Date,
            default: null,
        },
        requestedBy: {
            type: String,
            required: false,
        },
        guestId: { type: String, select: false },
        replayOf: {
            type: Schema.Types.ObjectId,
            ref: "Request",
        },
        completedAt: {
            type: Date,
            default: null,
        },
        rejectedReason: {
            type: String,
            default: null,
            maxLength: 200,
        },
        rejectedAt: {
            type: Date,
            default: null,
        },
        dedication: {
            type: String,
            default: null,
            maxLength: 140,
        },
        // Internal link to the playing row demoted when this row started playing.
        // Hidden from default queries and JSON serialization; undo selects it explicitly.
        demotedRequestId: {
            type: Schema.Types.ObjectId,
            ref: "Request",
            select: false,
        },
        // Private booth-only note & priority flag visible only to the host and accepted moderators.
        boothNote: {
            type: String,
            trim: true,
            maxLength: 200,
            default: null,
            select: false,
        },
        boothNoteBy: {
            type: String,
            trim: true,
            maxLength: 40,
            default: null,
            select: false,
        },
        boothFlagged: {
            type: Boolean,
            default: false,
            select: false,
        },
        // A required subdocument (not a nested path) so `track` is typed as always present.
        track: { type: trackSchema, required: true },
    },
    {
        timestamps: true,
    },
);

const hideInternalFields = (_doc: unknown, ret: Record<string, unknown>) => {
    delete ret.guestId;
    delete ret.demotedRequestId;
    delete ret.boothNote;
    delete ret.boothNoteBy;
    delete ret.boothFlagged;
    return ret;
};
requestSchema.set("toJSON", { transform: hideInternalFields });
requestSchema.set("toObject", { transform: hideInternalFields });

requestSchema.index({ "track.spotifyTrackId": 1 });
requestSchema.index({ roomId: 1 }, {
    name: "one_playing_per_room",
    unique: true,
    partialFilterExpression: { status: "playing" },
});
requestSchema.index({ status: 1 });
requestSchema.index({ roomId: 1, "track.spotifyTrackId": 1 }, {
    name: "unique_active_track_per_room",
    unique: true,
    partialFilterExpression: { status: { $in: ["pending", "playing"] } },
});
requestSchema.index({ roomId: 1, votes: -1, createdAt: 1, _id: 1 });
requestSchema.index({ roomId: 1, status: 1, guestId: 1 });
requestSchema.index({ roomId: 1, status: 1, playedAt: 1 });
requestSchema.index({ roomId: 1, createdAt: -1 });

requestSchema.pre("save", function () {
    if (this.status === "played" && this.playedAt === null) {
        this.playedAt = new Date();
    }
});

const Request = mongoose.model("Request", requestSchema);
export default Request;

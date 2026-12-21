import mongoose, { Schema } from "mongoose";

const crateTrackSchema = new Schema(
    {
        userId: {
            type: Schema.Types.ObjectId,
            ref: "User",
            required: true,
        },
        crateId: {
            type: Schema.Types.ObjectId,
            ref: "Crate",
            required: true,
        },
        importId: {
            type: Schema.Types.ObjectId,
            ref: "LibraryImport",
            required: true,
        },
        position: {
            type: Number,
            required: true,
            min: 0,
        },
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
            maxlength: 300,
        },
        artist: {
            type: String,
            required: true,
            trim: true,
            maxlength: 300,
            default: "Unknown Artist",
        },
        normalizedArtist: {
            type: String,
            required: true,
            trim: true,
            lowercase: true,
            maxlength: 300,
        },
        album: {
            type: String,
            trim: true,
            default: null,
        },
        genre: {
            type: String,
            trim: true,
            default: null,
        },
        normalizedGenre: {
            type: String,
            trim: true,
            lowercase: true,
            default: null,
        },
        bpm: {
            type: Number,
            default: null,
        },
        musicalKey: {
            type: String,
            trim: true,
            default: null,
        },
        camelotKey: {
            type: String,
            trim: true,
            uppercase: true,
            default: null,
        },
        year: {
            type: Number,
            default: null,
        },
        durationSeconds: {
            type: Number,
            default: null,
        },
        label: {
            type: String,
            trim: true,
            default: null,
        },
        remixer: {
            type: String,
            trim: true,
            default: null,
        },
        comment: {
            type: String,
            trim: true,
            default: null,
        },
        grouping: {
            type: String,
            trim: true,
            default: null,
        },
        fileExtension: {
            type: String,
            trim: true,
            lowercase: true,
            default: null,
        },
        sourcePathHash: {
            type: String,
            trim: true,
            default: null,
        },
        addedAt: {
            type: Date,
            default: null,
        },
        spotifyTrackId: {
            type: String,
            trim: true,
            default: null,
        },
    },
    {
        timestamps: true,
    },
);

crateTrackSchema.index({ crateId: 1, position: 1 });
crateTrackSchema.index({ userId: 1, fingerprint: 1 });
crateTrackSchema.index({ userId: 1, normalizedArtist: 1 });
crateTrackSchema.index({ userId: 1, normalizedGenre: 1 });
crateTrackSchema.index({ fingerprint: 1 });

const CrateTrack = mongoose.model("CrateTrack", crateTrackSchema);
export default CrateTrack;

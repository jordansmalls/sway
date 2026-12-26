import mongoose, { Schema } from "mongoose";

export type LibraryImportSource =
    | "serato"
    | "rekordbox"
    | "virtualdj"
    | "csv"
    | "m3u"
    | "mixed"
    | "tracklist";

export type LibraryImportStatus = "scanning" | "completed" | "failed";

const genreCountSchema = new Schema(
    {
        genre: {
            type: String,
            required: true,
        },
        count: {
            type: Number,
            required: true,
        },
    },
    { _id: false },
);

const artistCountSchema = new Schema(
    {
        artist: {
            type: String,
            required: true,
        },
        count: {
            type: Number,
            required: true,
        },
    },
    { _id: false },
);

const bpmRangeSchema = new Schema(
    {
        min: {
            type: Number,
            required: true,
        },
        max: {
            type: Number,
            required: true,
        },
    },
    { _id: false },
);

const libraryImportSummarySchema = new Schema(
    {
        topGenres: {
            type: [genreCountSchema],
            default: [],
        },
        topArtists: {
            type: [artistCountSchema],
            default: [],
        },
        avgBpm: {
            type: Number,
            default: null,
        },
        bpmRange: {
            type: bpmRangeSchema,
            default: null,
        },
    },
    { _id: false },
);

const libraryImportSchema = new Schema(
    {
        userId: {
            type: Schema.Types.ObjectId,
            ref: "User",
            required: true,
            index: true,
        },
        source: {
            type: String,
            enum: ["serato", "rekordbox", "virtualdj", "csv", "m3u", "mixed", "tracklist"],
            default: "serato",
        },
        status: {
            type: String,
            enum: ["scanning", "completed", "failed"],
            default: "completed",
        },
        replaceExisting: {
            type: Boolean,
            default: false,
        },
        fileNames: {
            type: [String],
            default: [],
        },
        crateCount: {
            type: Number,
            default: 0,
            min: 0,
        },
        trackCount: {
            type: Number,
            default: 0,
            min: 0,
        },
        uniqueTrackCount: {
            type: Number,
            default: 0,
            min: 0,
        },
        connectionCount: {
            type: Number,
            default: 0,
            min: 0,
        },
        skippedAudioFiles: {
            type: Number,
            default: 0,
            min: 0,
        },
        summary: {
            type: libraryImportSummarySchema,
            default: () => ({}),
        },
        importedAt: {
            type: Date,
            default: Date.now,
        },
    },
    {
        timestamps: true,
    },
);

libraryImportSchema.index({ userId: 1, importedAt: -1 });

const LibraryImport = mongoose.model("LibraryImport", libraryImportSchema);
export default LibraryImport;

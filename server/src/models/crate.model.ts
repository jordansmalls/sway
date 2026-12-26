import mongoose, { Schema } from "mongoose";

export type CrateSource =
    | "serato_crate"
    | "serato_library"
    | "rekordbox_playlist"
    | "rekordbox_library"
    | "rekordbox_xml"
    | "virtualdj_crate"
    | "virtualdj_library"
    | "csv"
    | "m3u"
    | "tracklist";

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

const topGenreSchema = new Schema(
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

const topKeySchema = new Schema(
    {
        key: {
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

const topArtistSchema = new Schema(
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

const crateSchema = new Schema(
    {
        userId: {
            type: Schema.Types.ObjectId,
            ref: "User",
            required: true,
        },
        importId: {
            type: Schema.Types.ObjectId,
            ref: "LibraryImport",
            required: true,
        },
        source: {
            type: String,
            enum: [
                "serato_crate",
                "serato_library",
                "rekordbox_playlist",
                "rekordbox_library",
                "rekordbox_xml",
                "virtualdj_crate",
                "virtualdj_library",
                "csv",
                "m3u",
                "tracklist",
            ],
            default: "serato_crate",
        },
        name: {
            type: String,
            required: true,
            trim: true,
            maxlength: 200,
        },
        slug: {
            type: String,
            required: true,
            trim: true,
            lowercase: true,
            maxlength: 400,
        },
        parentPath: {
            type: [String],
            default: [],
        },
        sourceFileName: {
            type: String,
            trim: true,
            default: null,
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
        avgBpm: {
            type: Number,
            default: null,
        },
        bpmRange: {
            type: bpmRangeSchema,
            default: null,
        },
        topGenres: {
            type: [topGenreSchema],
            default: [],
        },
        topKeys: {
            type: [topKeySchema],
            default: [],
        },
        topArtists: {
            type: [topArtistSchema],
            default: [],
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

crateSchema.index({ userId: 1, slug: 1 }, { unique: true });
crateSchema.index({ userId: 1, importedAt: -1 });
crateSchema.index({ importId: 1 });

const Crate = mongoose.model("Crate", crateSchema);
export default Crate;

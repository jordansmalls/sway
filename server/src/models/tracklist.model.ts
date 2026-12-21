import mongoose, { Schema } from "mongoose";

const trackSchema = new Schema(
    {
        title: { type: String, required: true, trim: true, maxlength: 200 },
        artist: { type: String, required: true, trim: true, maxlength: 200 },
        bpm: { type: Number, default: null },
        key: { type: String, default: null, trim: true, maxlength: 16 },
        note: { type: String, default: null, trim: true, maxlength: 500 },
        spotifyTrackId: { type: String, default: null, trim: true, maxlength: 64 },
        spotifyLink: { type: String, default: null, trim: true, maxlength: 2048 },
        albumArtUrl: { type: String, default: null, trim: true, maxlength: 2048 },
    },
    { _id: false },
);

const tracklistSchema = new Schema(
    {
        userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
        title: { type: String, required: true, trim: true, maxlength: 120 },
        description: { type: String, default: "", trim: true, maxlength: 1000 },
        visibility: { type: String, enum: ["private", "public"], default: "private" },
        tracks: { type: [trackSchema], default: [] },
    },
    { timestamps: true },
);

tracklistSchema.index({ userId: 1, updatedAt: -1 });
tracklistSchema.index({ visibility: 1, updatedAt: -1 });
tracklistSchema.index({ visibility: 1, userId: 1, updatedAt: -1 });
tracklistSchema.index({ "tracks.spotifyTrackId": 1 }, { sparse: true });

const Tracklist = mongoose.model("Tracklist", tracklistSchema);
export default Tracklist;

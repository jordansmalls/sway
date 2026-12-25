import mongoose, { Schema } from "mongoose";

const roomVisitSchema = new Schema({
    roomId: { type: Schema.Types.ObjectId, ref: "Room", required: true },
    guestId: { type: String, required: true },
    firstJoinedAt: { type: Date, default: Date.now },
    lastSeenAt: { type: Date, default: Date.now },
});

// One visit record per guest cookie per room so refreshes never inflate unique joins.
roomVisitSchema.index({ roomId: 1, guestId: 1 }, { unique: true });
roomVisitSchema.index({ roomId: 1, firstJoinedAt: 1 });

export default mongoose.model("RoomVisit", roomVisitSchema);

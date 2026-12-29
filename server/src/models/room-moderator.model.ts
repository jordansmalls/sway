import mongoose, { Schema } from "mongoose";

export type RoomModeratorStatus = "pending" | "accepted";

const roomModeratorSchema = new Schema(
    {
        roomId: {
            type: Schema.Types.ObjectId,
            ref: "Room",
            required: true,
            index: true,
        },
        userId: {
            type: Schema.Types.ObjectId,
            ref: "User",
            required: true,
            index: true,
        },
        invitedBy: {
            type: Schema.Types.ObjectId,
            ref: "User",
            required: true,
        },
        status: {
            type: String,
            enum: ["pending", "accepted"],
            default: "pending",
            required: true,
        },
        acceptedAt: {
            type: Date,
            default: null,
        },
    },
    {
        timestamps: true,
    },
);

roomModeratorSchema.index({ roomId: 1, userId: 1 }, { unique: true });
roomModeratorSchema.index({ userId: 1, status: 1, updatedAt: -1 });

const RoomModerator = mongoose.model("RoomModerator", roomModeratorSchema);
export default RoomModerator;

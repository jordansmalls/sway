import mongoose, { Schema } from "mongoose";

export type ModeratorSenderRole = "owner" | "moderator";

const moderatorMessageSchema = new Schema(
    {
        roomId: {
            type: Schema.Types.ObjectId,
            ref: "Room",
            required: true,
            index: true,
        },
        senderId: {
            type: Schema.Types.ObjectId,
            ref: "User",
            required: true,
        },
        senderUsername: {
            type: String,
            required: true,
            trim: true,
            maxLength: 40,
        },
        senderRole: {
            type: String,
            enum: ["owner", "moderator"],
            required: true,
        },
        body: {
            type: String,
            required: true,
            trim: true,
            minLength: 1,
            maxLength: 500,
        },
    },
    {
        timestamps: true,
    },
);

moderatorMessageSchema.index({ roomId: 1, createdAt: 1 });

const ModeratorMessage = mongoose.model("ModeratorMessage", moderatorMessageSchema);
export default ModeratorMessage;

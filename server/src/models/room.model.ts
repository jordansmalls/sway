import mongoose, { Schema, type Types } from "mongoose";
import { generateRoomQr } from "../utils/room.qr";

const roomSchema = Schema.create(
    {
        roomName: {
            type: String,
            required: [true, "A room name is required"],
            trim: true,
            maxLength: [100, "Room names cannot exceed 100 characters"],
        },
        roomDescription: {
            type: String,
            required: [true, "Room descriptions are required"],
            trim: true,
            maxLength: [450, "Room descriptions cannot exceed 450 characters"],
        },
        roomCode: {
            type: String,
            unique: true,
            required: [true, "A room code is required"],
            maxLength: 5,
            trim: true,
            index: 1,
        },
        // Not `select: false`: room-qr tests read it from `findById` and
        // `Room.generateRoomQr`; sensitive/inactive room endpoints exclude it explicitly.
        roomQr: {
            type: String,
            required: false,
        },
        roomCreator: {
            type: Schema.Types.ObjectId,
            required: true,
            ref: "User",
        },
        active: {
            type: Boolean,
            default: true,
        },
        endedAt: {
            type: Date,
            default: null,
        },
        scheduledAt: {
            type: Date,
            default: null,
        },
        preEventMode: {
            type: Boolean,
            default: false,
        },
        crateOnlyMode: {
            type: Boolean,
            default: false,
        },
        doNotPlay: {
            tracks: {
                type: [
                    {
                        spotifyTrackId: { type: String, trim: true, default: null },
                        title: { type: String, trim: true, required: true, maxlength: 200 },
                        artist: { type: String, trim: true, default: "", maxlength: 200 },
                    },
                ],
                default: [],
            },
            artists: {
                type: [{ type: String, trim: true, maxlength: 120 }],
                default: [],
            },
        },
        allowExplicit: {
            type: Boolean,
            default: true,
        },
        acceptingRequests: {
            type: Boolean,
            default: true,
        },
        maxPendingPerGuest: {
            type: Number,
            default: 5,
            min: 1,
            max: 50,
        },
        uniqueGuests: {
            type: Number,
            default: 0,
            min: 0,
        },
        peakConcurrentGuests: {
            type: Number,
            default: 0,
            min: 0,
        },
    },
    {
        timestamps: true,
        statics: {
            async generateRoomQr(roomId: Types.ObjectId | string) {
                const room = await this.findById(roomId);

                if (!room) throw new Error("Room not found");

                const qrDataUrl = await generateRoomQr(room.roomCode);

                // save the generated QR code to the model
                room.roomQr = qrDataUrl;
                await room.save();

                return room;
            },
        },
    },
);

// At most one active room per DJ, enforced by Mongo.
roomSchema.index({ roomCreator: 1, active: 1 }, {
    name: "one_active_room_per_creator",
    unique: true,
    partialFilterExpression: { active: true },
});
roomSchema.index({ roomCreator: 1, active: -1, createdAt: -1 });

const Room = mongoose.model("Room", roomSchema);
export default Room;

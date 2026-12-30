import { randomInt } from "node:crypto";
import Room from "../models/room.model";

const ROOM_CODE_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
const ROOM_CODE_LENGTH = 5;

/**
 * @desc    Generate Room Code
 * @returns {string} - Room Code (5 length string composed of randomized chars A-Z0-9)
 */

const generateRoomCode = () => {
    let code = "";
    for (let i = 0; i < ROOM_CODE_LENGTH; ++i) {
        code += ROOM_CODE_CHARS.charAt(randomInt(ROOM_CODE_CHARS.length));
    }
    return code;
};

/**
 * @desc    Check if Room Code is available for use
 * @returns {string} - Room code available for use
 */

export async function getUniqueRoomCode() {
    let code;
    let existingRoom;

    do {
        code = generateRoomCode();
        existingRoom = await Room.exists({ roomCode: code });
    } while (existingRoom);
    return code;
}

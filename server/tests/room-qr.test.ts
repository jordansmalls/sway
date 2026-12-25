import { beforeEach, describe, expect, it, vi } from "vitest";
import mongoose from "mongoose";
import request from "supertest";
import QRCode from "qrcode";
import { app } from "../src/app";
import config from "../src/config/config";
import Room from "../src/models/room.model";
import { clearRoomQrCache } from "../src/utils/room.qr";

const createRoom = (roomCode: string) => Room.create({
    roomName: `Room ${roomCode}`,
    roomDescription: "QR tests",
    roomCode,
    roomCreator: new mongoose.Types.ObjectId(),
});

describe("Public room QR links", () => {
    beforeEach(() => {
        clearRoomQrCache();
    });

    it("uses the public app for new rooms and replaces stale images in room details", async () => {
        const previousOrigin = config.frontend_url;
        config.frontend_url = "http://localhost:3000";
        const qrSpy = vi.spyOn(QRCode, "toDataURL");

        try {
            const room = await createRoom("ABCDE");
            await Room.generateRoomQr(room._id);
            expect(qrSpy).toHaveBeenLastCalledWith("https://app.sway.onl/room/ABCDE", expect.any(Object));
            const generated = await Room.findById(room._id);
            expect(generated?.roomQr).toMatch(/^data:image\/png;base64,/);

            // Simulate a room created before the fix, with a stored local QR.
            const staleQr = await QRCode.toDataURL("http://localhost:3000/room/ABCDE");
            await Room.updateOne({ _id: room._id }, { roomQr: staleQr });
            const response = await request(app).get("/api/rooms/ABCDE");

            expect(response.status).toBe(200);
            expect(response.body.roomDetails.roomQr).toBe(generated?.roomQr);
            expect(response.body.roomDetails.roomQr).not.toBe(staleQr);
            expect(qrSpy).toHaveBeenCalledWith("https://app.sway.onl/room/ABCDE", expect.any(Object));
        } finally {
            config.frontend_url = previousOrigin;
            qrSpy.mockRestore();
        }
    });

    it("serves repeated room detail reads from the QR cache without regenerating", async () => {
        await createRoom("CACHE");
        const qrSpy = vi.spyOn(QRCode, "toDataURL");

        try {
            const first = await request(app).get("/api/rooms/CACHE");
            expect(first.status).toBe(200);
            expect(first.body.roomDetails.roomQr).toMatch(/^data:image\/png;base64,/);
            expect(qrSpy).toHaveBeenCalledTimes(1);

            const second = await request(app).get("/api/rooms/CACHE");
            expect(second.status).toBe(200);
            expect(second.body.roomDetails.roomQr).toBe(first.body.roomDetails.roomQr);
            expect(qrSpy).toHaveBeenCalledTimes(1);
        } finally {
            qrSpy.mockRestore();
        }
    });

    it("omits the QR when includeQr=false is requested", async () => {
        await createRoom("NOQRS");
        const qrSpy = vi.spyOn(QRCode, "toDataURL");

        try {
            const response = await request(app).get("/api/rooms/NOQRS?includeQr=false");
            expect(response.status).toBe(200);
            expect(response.body.roomDetails).not.toHaveProperty("roomQr");
            expect(qrSpy).not.toHaveBeenCalled();
        } finally {
            qrSpy.mockRestore();
        }
    });

    it("serves the QR PNG directly with long-lived caching", async () => {
        await createRoom("PNGQR");

        const response = await request(app).get("/api/rooms/PNGQR/qr.png");
        expect(response.status).toBe(200);
        expect(response.headers["content-type"]).toMatch(/^image\/png/);
        expect(response.headers["cache-control"]).toBe("public, max-age=86400");
        expect(Buffer.isBuffer(response.body)).toBe(true);
        expect(response.body.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe(true);

        await request(app).get("/api/rooms/MISSING/qr.png").expect(404);
    });
});

describe("Response compression", () => {
    it("compresses large JSON responses with gzip and sets Vary: Accept-Encoding", async () => {
        await createRoom("COMPR");

        const response = await request(app)
            .get("/api/rooms/COMPR")
            .set("Accept-Encoding", "gzip");

        expect(response.status).toBe(200);
        expect(response.headers["content-encoding"]).toBe("gzip");
        expect(response.headers["vary"]).toContain("Accept-Encoding");
        expect(response.body.roomDetails.roomQr).toMatch(/^data:image\/png;base64,/);
    });
});

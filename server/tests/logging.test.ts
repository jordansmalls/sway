import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";
import { app } from "../src/app";
import { enrichLog, httpLogger, logger, trackEvent } from "../src/config/logger";
import { formatPrettyLogLine } from "../src/config/log-formatter";
import { createPostHogLogShipper } from "../src/config/posthog-logs";
import * as posthog from "../src/config/posthog";
import { errorHandler } from "../src/middlewares/error.middleware";

type Line = Record<string, any>;
let lines: Line[];

// Logs are silent in tests by default; capture them as parsed JSON for this suite.
beforeEach(() => {
    lines = [];
    logger.level = "info";
    vi.spyOn(process.stdout, "write").mockImplementation((chunk: any) => {
        for (const text of String(chunk).split("\n").filter(Boolean)) {
            try { lines.push(JSON.parse(text)); } catch { /* not a log line */ }
        }
        return true;
    });
});

afterEach(() => {
    logger.level = "silent";
    vi.restoreAllMocks();
});

const completed = (method: string, url: string) => {
    const found = lines.filter((line) => line.req?.method === method && line.req?.url === url && line.res);
    expect(found).toHaveLength(1);
    return found[0]!;
};
const register = async (email = "dj@example.com") => {
    const response = await request(app).post("/api/auth").send({ email, password: "password123" }).expect(201);
    return { id: String(response.body.user._id), cookie: String(response.headers["set-cookie"]![0]).split(";")[0]! };
};

describe("Request logging", () => {
    it("does not log password-reset tokens or new passwords from request bodies", async () => {
        const token = "a".repeat(64);
        const password = "sensitive-reset-password";
        await request(app).post("/api/auth/reset-password").send({ token, newPassword: password }).expect(400);
        expect(completed("POST", "/api/auth/reset-password")).toMatchObject({ res: { statusCode: 400 } });
        expect(JSON.stringify(lines)).not.toContain(token);
        expect(JSON.stringify(lines)).not.toContain(password);
    });
    it("logs one JSON line per request with a request ID that is returned to the client", async () => {
        const response = await request(app).get("/health/ready").expect(200);

        const id = response.headers["x-request-id"];
        expect(id).toMatch(/^[0-9a-f-]{36}$/);
        const line = completed("GET", "/health/ready");
        expect(line).toMatchObject({ level: "info", service: "sway-api", req: { id }, requestId: id, res: { statusCode: 200 } });
        expect(line.message).toBe("request completed");
        expect(line.responseTime).toEqual(expect.any(Number));
    });

    it("reuses a well-formed upstream request ID and replaces a malformed one", async () => {
        const reused = await request(app).get("/").set("X-Request-Id", "railway-abc.123").expect(200);
        expect(reused.headers["x-request-id"]).toBe("railway-abc.123");

        const replaced = await request(app).get("/").set("X-Request-Id", "bad id\" injected").expect(200);
        expect(replaced.headers["x-request-id"]).toMatch(/^[0-9a-f-]{36}$/);
        expect(lines.map((line) => line.req?.id)).toEqual(expect.arrayContaining(["railway-abc.123", replaced.headers["x-request-id"]]));
    });

    it("redacts cookies, authorization headers and Set-Cookie", async () => {
        const dj = await register();
        const token = dj.cookie.slice("jwt=".length);

        await request(app).get("/api/users/me").set("Cookie", dj.cookie).set("Authorization", `Bearer ${token}`).expect(200);
        await request(app).post("/api/auth/login").send({ identifier: "dj@example.com", password: "password123" }).expect(200);

        const me = completed("GET", "/api/users/me");
        expect(me.req.headers).toMatchObject({ cookie: "[Redacted]", authorization: "[Redacted]" });
        expect(completed("POST", "/api/auth/login").res.headers["set-cookie"]).toBe("[Redacted]");
        const output = JSON.stringify(lines);
        expect(output).not.toContain(token);
        expect(output).not.toContain("password123");
    });

    it("logs malformed and oversized JSON bodies with a request ID", async () => {
        const malformed = await request(app).post("/api/auth/login")
            .set("Content-Type", "application/json").send('{"identifier": "dj@example.com",').expect(400);
        const oversized = await request(app).post("/api/auth/login")
            .set("Content-Type", "application/json").send(JSON.stringify({ identifier: "x".repeat(200_000) })).expect(413);

        for (const response of [malformed, oversized]) {
            const id = response.headers["x-request-id"];
            expect(id).toMatch(/^[0-9a-f-]{36}$/);
            const found = lines.filter((line) => line.req?.id === id && line.res);
            expect(found).toHaveLength(1);
            expect(found[0]).toMatchObject({ level: "warn", res: { statusCode: response.status } });
        }
    });

    it("redacts demo session tokens", async () => {
        const token = "demo-session-token-should-not-be-logged";
        await request(app).get("/api/users/me").set("X-Demo-Token", token).expect(403);

        expect(completed("GET", "/api/users/me").req.headers["x-demo-token"]).toBe("[Redacted]");
        expect(JSON.stringify(lines)).not.toContain(token);
    });

    it("redacts demo tokens in logged header objects", () => {
        const token = "demo-header-token-should-not-be-logged";
        logger.info({ headers: { "x-demo-token": token } }, "headers");

        expect(lines.at(-1)!.headers["x-demo-token"]).toBe("[Redacted]");
        expect(JSON.stringify(lines)).not.toContain(token);
    });

    it("attaches userId, roomId, route, and guestId on wide events for reads and mutations", async () => {
        const dj = await register();
        const created = await request(app).post("/api/rooms").set("Cookie", dj.cookie)
            .send({ roomName: "Live", roomDescription: "Logged" }).expect(201);
        const roomId = String(created.body.newRoom._id);
        await request(app).put(`/api/rooms/${roomId}`).set("Cookie", dj.cookie).send({ roomName: "Renamed" }).expect(200);
        await request(app).put("/api/rooms/end").set("Cookie", dj.cookie).send({ roomId }).expect(200);
        await request(app).put("/api/rooms/end").set("Cookie", dj.cookie).send({ roomId }).expect(409);
        await request(app).get("/api/rooms/recent").set("Cookie", dj.cookie).expect(200);

        expect(completed("POST", "/api/rooms")).toMatchObject({ userId: dj.id, roomId, route: "/api/rooms/" });
        expect(completed("PUT", `/api/rooms/${roomId}`)).toMatchObject({ userId: dj.id, roomId, route: "/api/rooms/:roomId" });
        const ends = lines.filter((line) => line.req?.url === "/api/rooms/end" && line.res);
        expect(ends.map((line) => [line.res.statusCode, line.level, line.userId, line.roomId]))
            .toEqual([[200, "info", dj.id, roomId], [409, "warn", dj.id, roomId]]);
        const read = completed("GET", "/api/rooms/recent");
        expect(read).toMatchObject({ userId: dj.id, route: "/api/rooms/recent" });
        expect(read.roomId).toBeUndefined();
        // Guest writes carry the room and guestId without a user.
        await request(app).post("/api/requests").send({ roomId, track: { id: "t", name: "Song", artist: "Artist" } });
        const guestWrite = completed("POST", "/api/requests");
        expect(guestWrite).toMatchObject({ roomId, guestId: expect.stringMatching(/^[0-9a-f-]{36}$/) });
        expect(guestWrite.userId).toBeUndefined();
    });

    it("adds roomId to request mutations whose URL and body carry only a request ID", async () => {
        const dj = await register();
        const created = await request(app).post("/api/rooms").set("Cookie", dj.cookie)
            .send({ roomName: "Live", roomDescription: "Logged" }).expect(201);
        const roomId = String(created.body.newRoom._id);
        const submitted = await request(app).post("/api/requests").send({ roomId, track: { id: "t", name: "Song", artist: "Artist" } }).expect(201);
        const requestId = String(submitted.body.request._id);

        await request(app).put("/api/requests/vote").send({ requestId }).expect(200);
        await request(app).put(`/api/requests/${requestId}/mark-playing`).set("Cookie", dj.cookie).expect(200);
        await request(app).put(`/api/requests/${requestId}/mark-played`).set("Cookie", dj.cookie).expect(200);
        await request(app).delete(`/api/requests/${requestId}/delete`).set("Cookie", dj.cookie).expect(200);

        expect(completed("PUT", "/api/requests/vote")).toMatchObject({ roomId });
        for (const [method, url] of [["PUT", `/api/requests/${requestId}/mark-playing`], ["PUT", `/api/requests/${requestId}/mark-played`], ["DELETE", `/api/requests/${requestId}/delete`]]) {
            expect(completed(method!, url!)).toMatchObject({ userId: dj.id, roomId });
        }
    });

    it("logs Spotify failures through the request logger, so they share the request ID", async () => {
        // The shared test setup fails every track lookup with a 503.
        const response = await request(app).get("/api/spotify/tracks/4uLU6hMCjMI75M1A2tKUQC");

        const failure = lines.find((line) => line.message === "Spotify request failed");
        expect(failure).toMatchObject({ level: "error", endpoint: "/v1/tracks/:id" });
        expect(failure!.req.id).toBe(response.headers["x-request-id"]);
        expect(failure!.requestId).toBe(response.headers["x-request-id"]);
    });

    it("logs unexpected errors once at error level with the stack, while the response stays generic", async () => {
        const boom = express();
        boom.use(httpLogger);
        boom.get("/boom", () => { throw new Error("database exploded"); });
        boom.use(errorHandler);

        const response = await request(boom).get("/boom").expect(500);

        expect(response.body.message).not.toContain("exploded");
        const errors = lines.filter((line) => line.level === "error");
        expect(errors).toHaveLength(1);
        expect(errors[0]).toMatchObject({ req: { url: "/boom" }, res: { statusCode: 500 }, err: { message: "database exploded" } });
        expect(errors[0]!.err.stack).toContain("database exploded");
    });

    it("enriches the canonical wide event from deep async calls and inherits context on intermediate logs", async () => {
        const traced = express();
        traced.use(httpLogger);
        traced.get("/traced/:roomId", async (req, res) => {
            enrichLog({ userId: "user-42", roomId: req.params.roomId, action: "queue.inspect" });
            await Promise.resolve();
            enrichLog({ secret: "never-log", spotifyMs: 85 });
            logger.warn("Slow upstream response");
            res.status(200).json({ ok: true });
        });

        const response = await request(traced)
            .get("/traced/room-99")
            .set("X-PostHog-Distinct-Id", "ph-user-42")
            .set("X-PostHog-Session-Id", "ph-session-77")
            .expect(200);

        const id = response.headers["x-request-id"];
        const intermediate = lines.find((line) => line.message === "Slow upstream response");
        expect(intermediate).toMatchObject({
            level: "warn",
            requestId: id,
            userId: "user-42",
            roomId: "room-99",
        });

        const done = completed("GET", "/traced/room-99");
        expect(done).toMatchObject({
            level: "info",
            requestId: id,
            userId: "user-42",
            roomId: "room-99",
            route: "/traced/:roomId",
            action: "queue.inspect",
            spotifyMs: 85,
            distinctId: "ph-user-42",
            sessionId: "ph-session-77",
        });
        expect(done.secret).toBeUndefined();
    });

    it("tracks named product events on wide events and forwards merged context to PostHog", async () => {
        const captureSpy = vi.spyOn(posthog, "captureServerEvent");
        const dj = await register();
        expect(completed("POST", "/api/auth")).toMatchObject({ action: "user_signed_up", userId: dj.id });

        await request(app)
            .post("/api/auth/login")
            .set("X-PostHog-Session-Id", "sess-login-1")
            .send({ identifier: "dj@example.com", password: "password123" })
            .expect(200);
        expect(completed("POST", "/api/auth/login")).toMatchObject({
            action: "user_logged_in",
            userId: dj.id,
            sessionId: "sess-login-1",
        });

        const created = await request(app)
            .post("/api/rooms")
            .set("Cookie", dj.cookie)
            .send({ roomName: "Club", roomDescription: "Tracked" })
            .expect(201);
        const roomId = String(created.body.newRoom._id);
        expect(completed("POST", "/api/rooms")).toMatchObject({ action: "room_created", userId: dj.id, roomId });

        const submitted = await request(app)
            .post("/api/requests")
            .send({ roomId, track: { id: "t", name: "Song", artist: "Artist" } })
            .expect(201);
        const requestId = String(submitted.body.request._id);
        expect(completed("POST", "/api/requests")).toMatchObject({ action: "request_submitted", roomId });

        await request(app).put("/api/requests/vote").send({ requestId }).expect(200);
        expect(completed("PUT", "/api/requests/vote")).toMatchObject({ action: "request_upvoted", roomId });

        await request(app).put(`/api/requests/${requestId}/mark-playing`).set("Cookie", dj.cookie).expect(200);
        expect(completed("PUT", `/api/requests/${requestId}/mark-playing`)).toMatchObject({ action: "request_marked_playing", roomId });

        await request(app).put(`/api/requests/${requestId}/mark-played`).set("Cookie", dj.cookie).expect(200);
        expect(completed("PUT", `/api/requests/${requestId}/mark-played`)).toMatchObject({ action: "request_marked_played", roomId });

        await request(app).delete(`/api/requests/${requestId}/delete`).set("Cookie", dj.cookie).expect(200);
        expect(completed("DELETE", `/api/requests/${requestId}/delete`)).toMatchObject({ action: "request_deleted", roomId });

        await request(app).put("/api/rooms/end").set("Cookie", dj.cookie).send({ roomId }).expect(200);
        expect(completed("PUT", "/api/rooms/end")).toMatchObject({ action: "room_ended", roomId });

        expect(captureSpy).toHaveBeenCalledWith(
            "user_logged_in",
            undefined,
            expect.objectContaining({
                userId: dj.id,
                sessionId: "sess-login-1",
                requestId: expect.any(String),
            }),
        );
        expect(captureSpy).toHaveBeenCalledWith(
            "request_marked_played",
            { demotedCount: 0 },
            expect.objectContaining({
                userId: dj.id,
                roomId,
                requestId: expect.any(String),
            }),
        );

        const customApp = express();
        customApp.use(httpLogger);
        customApp.post("/custom", (_req, res) => {
            trackEvent("custom_action", { count: 2 }, { userId: "u-1", roomId: "r-1" });
            res.status(200).json({ ok: true });
        });
        const customRes = await request(customApp)
            .post("/custom")
            .set("X-PostHog-Session-Id", "sess-custom")
            .expect(200);
        expect(captureSpy).toHaveBeenCalledWith(
            "custom_action",
            { count: 2 },
            expect.objectContaining({
                requestId: customRes.headers["x-request-id"],
                userId: "u-1",
                roomId: "r-1",
                sessionId: "sess-custom",
            }),
        );
    });
});

describe("Pretty console log formatter", () => {
    it("formats HTTP wide events, non-HTTP messages, and error stacks cleanly", () => {
        const httpJson = JSON.stringify({
            level: "info",
            time: Date.UTC(2026, 0, 1, 12, 5, 9, 42),
            req: { id: "12345678-1234-4123-8123-1234567890ab", method: "POST", url: "/api/requests" },
            res: { statusCode: 201 },
            responseTime: 18.4,
            roomId: "room-1",
            userId: "user-1",
            action: "request.create",
        });

        const plain = formatPrettyLogLine(httpJson, { color: false });
        expect(plain).toContain("INFO ");
        expect(plain).toContain("POST   /api/requests 201 18ms");
        expect(plain).toContain("req=12345678");
        expect(plain).toContain("user=user-1");
        expect(plain).toContain("room=room-1");
        expect(plain).toContain("action=request.create");
        expect(plain).not.toContain("\u001b[");

        const colored = formatPrettyLogLine(httpJson, { color: true });
        expect(colored).toContain("\u001b[");

        const errPlain = formatPrettyLogLine(
            JSON.stringify({
                level: "error",
                time: Date.UTC(2026, 0, 1, 12, 5, 9, 42),
                message: "Boom",
                err: { type: "Error", message: "db down", stack: "Error: db down\n    at query (db.ts:10:5)" },
            }),
            { color: false },
        );
        expect(errPlain).toContain("ERROR  Boom");
        expect(errPlain).toContain("↳ Error: db down");
        expect(errPlain).toContain("at query (db.ts:10:5)");
    });
});

describe("PostHog OTLP/JSON log shipper", () => {
    it("batches safe attributes, correlates distinct_id/session_id, strips sensitive keys, and caps queue size", async () => {
        const requests: Array<{ url: string; init?: RequestInit }> = [];
        const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
            requests.push({ url: input, init });
            return new Response(null, { status: 200 });
        });

        const shipper = createPostHogLogShipper({
            apiKey: "phc_test_key",
            host: "https://us.i.posthog.com/",
            serviceName: "sway-api",
            fetchImpl: fetchMock,
            flushIntervalMs: 0,
            maxBatchSize: 5,
            maxQueueSize: 3,
        });

        shipper.enqueue(JSON.stringify({
            level: "warn",
            time: 1_700_000_000_123,
            message: "request completed",
            requestId: "req-1",
            req: {
                id: "req-1",
                method: "POST",
                url: "/api/rooms",
                headers: { cookie: "jwt=secret" },
            },
            res: { statusCode: 409 },
            responseTime: 22,
            route: "/api/rooms",
            userId: "user-1",
            roomId: "room-1",
            sessionId: "sess-1",
            apiToken: "should-be-stripped",
            action: "room.end",
        }));

        await shipper.flush();

        expect(requests).toHaveLength(1);
        expect(requests[0]!.url).toBe("https://us.i.posthog.com/i/v1/logs");
        expect(requests[0]!.init?.headers).toMatchObject({
            "Content-Type": "application/json",
            Authorization: "Bearer phc_test_key",
        });

        const payload = JSON.parse(String(requests[0]!.init?.body));
        const record = payload.resourceLogs[0].scopeLogs[0].logRecords[0];
        expect(record.timeUnixNano).toBe("1700000000123000000");
        expect(record.severityText).toBe("WARN");
        expect(record.severityNumber).toBe(13);

        const attrMap = Object.fromEntries(
            record.attributes.map((attr: { key: string; value: Record<string, unknown> }) => [
                attr.key,
                Object.values(attr.value)[0],
            ]),
        );
        expect(attrMap).toMatchObject({
            "request.id": "req-1",
            "http.method": "POST",
            "http.url": "/api/rooms",
            "http.route": "/api/rooms",
            "http.status_code": 409,
            "http.duration_ms": 22,
            "user.id": "user-1",
            "room.id": "room-1",
            distinct_id: "user-1",
            session_id: "sess-1",
            action: "room.end",
        });
        expect(attrMap.apiToken).toBeUndefined();
        expect(String(requests[0]!.init?.body)).not.toContain("jwt=secret");
        expect(String(requests[0]!.init?.body)).not.toContain("should-be-stripped");

        // Failing fetches are swallowed and queue caps at maxQueueSize (dropping oldest).
        fetchMock.mockRejectedValueOnce(new Error("network down"));
        for (let i = 1; i <= 4; i++) {
            shipper.enqueue(JSON.stringify({ level: "info", time: i, message: `m${i}` }));
        }
        await expect(shipper.flush()).resolves.toBeUndefined();
        const secondPayload = JSON.parse(String(fetchMock.mock.calls[1]![1]?.body));
        const messages = secondPayload.resourceLogs[0].scopeLogs[0].logRecords.map(
            (r: { body: { stringValue: string } }) => r.body.stringValue,
        );
        expect(messages).toEqual(["m2", "m3", "m4"]);
    });
});

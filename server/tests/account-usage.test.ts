import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import mongoose from "mongoose";
import request from "supertest";
import { app } from "../src/app";
import config from "../src/config/config";
import Room from "../src/models/room.model";
import RoomRecap from "../src/models/room-recap.model";
import SongRequest from "../src/models/request.model";
import UsageEvent from "../src/models/usage-event.model";
import User from "../src/models/user.model";
import { initSocketIO } from "../src/controllers/request.controller";
import {
    computeQuotaMetric,
    getAccountUsageSummary,
    resolveBillingWindow,
} from "../src/services/usage.service";

const emit = vi.fn();

const register = async (email: string, username = "dj_usage") => {
    const response = await request(app)
        .post("/api/auth")
        .send({ email, password: "password123" });
    expect(response.status).toBe(201);
    const cookies = response.headers["set-cookie"];
    const cookie = (Array.isArray(cookies) ? cookies[0] : cookies)?.split(";")[0];
    if (!cookie) throw new Error("Registration did not set an auth cookie.");
    await User.findByIdAndUpdate(response.body.user._id, {
        username,
        hasUsername: true,
    });
    return { id: response.body.user._id as string, cookie, username };
};

const createRoomReq = (cookie: string, roomName: string) =>
    request(app)
        .post("/api/rooms")
        .set("Cookie", cookie)
        .send({ roomName, roomDescription: `${roomName} description` });

const endRoomReq = (cookie: string, roomId: string) =>
    request(app).put("/api/rooms/end").set("Cookie", cookie).send({ roomId });

const originalOpenAiKey = process.env.OPENAI_API_KEY;
const originalConfigOpenAiKey = config.openai_api_key;

beforeEach(async () => {
    await Promise.all([
        Room.init(),
        RoomRecap.init(),
        SongRequest.init(),
        UsageEvent.init(),
    ]);
    emit.mockClear();
    initSocketIO({ to: () => ({ emit }) });
    delete process.env.OPENAI_API_KEY;
    config.openai_api_key = undefined;
});

afterEach(() => {
    vi.restoreAllMocks();
    if (originalOpenAiKey === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = originalOpenAiKey;
    config.openai_api_key = originalConfigOpenAiKey;
});

describe("Account Usage & Limits API", () => {
    it("requires authentication and validates chart range parameter", async () => {
        await request(app).get("/api/usage/summary").expect(401);
        await request(app).get("/api/usage/plans").expect(401);

        const dj = await register("auth-usage@example.com", "dj_auth_u");
        const badRange = await request(app)
            .get("/api/usage/summary?range=999d")
            .set("Cookie", dj.cookie)
            .expect(400);
        expect(badRange.body.success).toBe(false);
    });

    it("returns Free plan defaults, zero-filled daily bar-graph series, and AI window feature allowances", async () => {
        const dj = await register("fresh-usage@example.com", "dj_fresh");

        const [summary7, summary14, plansRes, meRes] = await Promise.all([
            request(app).get("/api/usage/summary?range=7d").set("Cookie", dj.cookie).expect(200),
            request(app).get("/api/usage/summary?range=14d").set("Cookie", dj.cookie).expect(200),
            request(app).get("/api/usage/plans").set("Cookie", dj.cookie).expect(200),
            request(app).get("/api/users/me").set("Cookie", dj.cookie).expect(200),
        ]);

        expect(meRes.body.user.plan).toBe("free");

        const usage = summary7.body.usage;
        expect(usage.plan.id).toBe("free");
        expect(usage.billing.paymentsEnabled).toBe(false);
        expect(usage.quotas.rooms).toMatchObject({
            used: 0,
            limit: 5,
            remaining: 5,
            percentUsed: 0,
            unlimited: false,
            activeRooms: 0,
            maxActiveRooms: 1,
            status: "ok",
        });
        expect(usage.quotas.aiInsights).toMatchObject({
            used: 0,
            limit: 3,
            remaining: 3,
            percentUsed: 0,
            status: "ok",
        });
        expect(usage.quotas.aiCredits).toMatchObject({
            used: 0,
            limit: 30,
            remaining: 30,
            percentUsed: 0,
            tokensUsed: 0,
            status: "ok",
        });

        expect(usage.dailySeries).toHaveLength(7);
        expect(summary14.body.usage.dailySeries).toHaveLength(14);

        const recapFeature = usage.featureAllowance.find(
            (f: { key: string }) => f.key === "recap_ai_insight",
        );
        const setlistFeature = usage.featureAllowance.find(
            (f: { key: string }) => f.key === "ai_setlist_builder",
        );
        expect(recapFeature).toMatchObject({
            creditsPerRun: 10,
            runsUsedInWindow: 0,
            remainingRunsInWindow: 3,
            status: "live",
        });
        expect(setlistFeature).toMatchObject({
            creditsPerRun: 5,
            runsUsedInWindow: 0,
            remainingRunsInWindow: 6,
            status: "coming_soon",
        });

        expect(plansRes.body.currentPlanId).toBe("free");
        expect(plansRes.body.plans.map((p: { id: string }) => p.id)).toEqual([
            "free",
            "pro",
            "studio",
        ]);
    });

    it("enforces Free account room creation limit, resists delete-to-reset gaming, and unlocks on plan upgrade", async () => {
        const dj = await register("room-cap@example.com", "dj_room_cap");

        const createdIds: string[] = [];
        for (let i = 1; i <= 5; i++) {
            const res = await createRoomReq(dj.cookie, `Night ${i}`).expect(201);
            const roomId = String(res.body.newRoom._id);
            createdIds.push(roomId);
            if (i < 5) {
                await endRoomReq(dj.cookie, roomId).expect(200);
            }
        }

        // While the 5th room is still live, active-room conflict still returns 409.
        const activeConflict = await createRoomReq(dj.cookie, "While Live").expect(409);
        expect(activeConflict.body.message).toBe("You already have an active room.");

        // End the 5th room — now 5/5 rooms are used this billing cycle.
        await endRoomReq(dj.cookie, createdIds[4]!).expect(200);

        const blocked = await createRoomReq(dj.cookie, "Sixth Room").expect(403);
        expect(blocked.body).toMatchObject({
            success: false,
            code: "ROOM_LIMIT_REACHED",
            usage: {
                used: 5,
                limit: 5,
                remaining: 0,
                plan: "free",
            },
        });

        // Deleting a room from this cycle must not free up room creation quota.
        await request(app)
            .delete(`/api/rooms/${createdIds[0]}`)
            .set("Cookie", dj.cookie)
            .expect(200);
        await createRoomReq(dj.cookie, "Still Blocked").expect(403);

        // Usage summary reflects 5/5 rooms used and 5 rooms in today's bar-graph bucket.
        const summary = await request(app)
            .get("/api/usage/summary?range=7d")
            .set("Cookie", dj.cookie)
            .expect(200);
        expect(summary.body.usage.quotas.rooms).toMatchObject({
            used: 5,
            limit: 5,
            remaining: 0,
            percentUsed: 100,
            status: "exceeded",
        });
        const totalChartRooms = summary.body.usage.dailySeries.reduce(
            (sum: number, day: { roomsCreated: number }) => sum + day.roomsCreated,
            0,
        );
        expect(totalChartRooms).toBe(5);

        // Upgrading to Pro immediately allows creating another room.
        await User.findByIdAndUpdate(dj.id, { plan: "pro" });
        await createRoomReq(dj.cookie, "Pro Night 6").expect(201);
        const proSummary = await request(app)
            .get("/api/usage/summary?range=7d")
            .set("Cookie", dj.cookie)
            .expect(200);
        expect(proSummary.body.usage.quotas.rooms).toMatchObject({
            used: 6,
            limit: 30,
            remaining: 24,
            status: "ok",
        });

        // Studio plan reports unlimited rooms.
        await User.findByIdAndUpdate(dj.id, { plan: "studio" });
        const studioSummary = await request(app)
            .get("/api/usage/summary?range=7d")
            .set("Cookie", dj.cookie)
            .expect(200);
        expect(studioSummary.body.usage.quotas.rooms).toMatchObject({
            used: 6,
            limit: null,
            remaining: null,
            unlimited: true,
            status: "ok",
        });
    });

    it("tracks AI recap insight credits & tokens and enforces Free account AI limits", async () => {
        process.env.OPENAI_API_KEY = "sk-test-usage-key";
        const fakeInsight = {
            vibeTitle: "Sunset Groove",
            topGenre: "Nu-Disco",
            headline: "A seamless ride from warm-up classics to peak-hour hooks.",
            connection: {
                tracks: ["Track One", "Track Two"],
                insight: "Both share driving basslines and lush vocal harmonies.",
            },
            crowdNote: "The floor stayed locked in all night.",
            estimatedListeningAge: 28,
            listeningAgeComment: "This crowd has immaculate crate discipline.",
        };

        const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
            new Response(
                JSON.stringify({
                    model: "gpt-5-mini",
                    output_text: JSON.stringify(fakeInsight),
                    usage: {
                        input_tokens: 420,
                        output_tokens: 180,
                        total_tokens: 600,
                    },
                }),
                { status: 200, headers: { "Content-Type": "application/json" } },
            ),
        );

        const dj = await register("ai-cap@example.com", "dj_ai_cap");

        const createEndedRoomWithTracks = async (code: string, name: string) => {
            const room = await Room.create({
                roomName: name,
                roomDescription: "Test set",
                roomCode: code,
                roomCreator: new mongoose.Types.ObjectId(dj.id),
                active: false,
                endedAt: new Date(),
            });
            await SongRequest.create([
                {
                    roomId: room._id,
                    status: "played",
                    votes: 4,
                    playedAt: new Date(),
                    track: {
                        spotifyTrackId: `${code}track100000000001`,
                        title: "Track One",
                        artist: "Artist A",
                        spotifyLink: "https://open.spotify.com/track/1",
                        spotifyURI: "spotify:track:1",
                    },
                },
                {
                    roomId: room._id,
                    status: "played",
                    votes: 6,
                    playedAt: new Date(),
                    track: {
                        spotifyTrackId: `${code}track200000000002`,
                        title: "Track Two",
                        artist: "Artist B",
                        spotifyLink: "https://open.spotify.com/track/2",
                        spotifyURI: "spotify:track:2",
                    },
                },
            ]);
            return room;
        };

        // Run 3 AI insights (the Free plan limit: 3 insights / 30 AI credits).
        for (const [code, name] of [
            ["AI001", "Set One"],
            ["AI002", "Set Two"],
            ["AI003", "Set Three"],
        ] as const) {
            const room = await createEndedRoomWithTracks(code, name);
            await request(app).get(`/api/rooms/${code}/recap`).expect(200);
            await vi.waitFor(async () => {
                const doc = await RoomRecap.findOne({ roomId: room._id }).lean();
                expect(doc?.aiStatus).toBe("ready");
            });
        }

        expect(fetchSpy).toHaveBeenCalledTimes(3);

        // Verify usage summary reflects 3/3 insights, 30/30 AI credits, and 1,800 tokens.
        const atLimit = await request(app)
            .get("/api/usage/summary?range=7d")
            .set("Cookie", dj.cookie)
            .expect(200);
        expect(atLimit.body.usage.quotas.aiInsights).toMatchObject({
            used: 3,
            limit: 3,
            remaining: 0,
            percentUsed: 100,
            status: "exceeded",
        });
        expect(atLimit.body.usage.quotas.aiCredits).toMatchObject({
            used: 30,
            limit: 30,
            remaining: 0,
            percentUsed: 100,
            tokensUsed: 1800,
            inputTokens: 1260,
            outputTokens: 540,
            status: "exceeded",
        });
        expect(atLimit.body.usage.aiWindow.nextCreditRefreshAt).toBeTruthy();
        expect(atLimit.body.usage.aiWindow.refreshInHours).toBeGreaterThan(0);

        const recapFeature = atLimit.body.usage.featureAllowance.find(
            (f: { key: string }) => f.key === "recap_ai_insight",
        );
        expect(recapFeature.remainingRunsInWindow).toBe(0);

        // 4th room recap must NOT invoke OpenAI and transitions to limit_reached.
        const room4 = await createEndedRoomWithTracks("AI004", "Set Four");
        await request(app).get("/api/rooms/AI004/recap").expect(200);
        await vi.waitFor(async () => {
            const doc = await RoomRecap.findOne({ roomId: room4._id }).lean();
            expect(doc?.aiStatus).toBe("limit_reached");
        });
        expect(fetchSpy).toHaveBeenCalledTimes(3);

        // Direct POST /api/rooms/:roomCode/recap/ai also rejects with 403 AI_LIMIT_REACHED.
        const retryRes = await request(app)
            .post("/api/rooms/AI004/recap/ai")
            .set("Cookie", dj.cookie)
            .expect(403);
        expect(retryRes.body).toMatchObject({
            success: false,
            code: "AI_LIMIT_REACHED",
        });
    });

    it("excludes aged-out AI usage outside the rolling 7-day window and respects custom billing periods", async () => {
        const now = new Date("2026-06-15T12:00:00.000Z");
        const periodStart = new Date("2026-06-05T00:00:00.000Z");
        const periodEnd = new Date("2026-07-05T00:00:00.000Z");

        const user = await User.create({
            email: "window-math@example.com",
            password: "password123",
            username: "dj_window",
            hasUsername: true,
            plan: "free",
            billing: {
                status: "active",
                provider: "stripe",
                currentPeriodStart: periodStart,
                currentPeriodEnd: periodEnd,
            },
        });

        // 1 AI insight 9 days ago (inside billing cycle, OUTSIDE 7-day rolling AI window)
        await UsageEvent.create({
            userId: user._id,
            type: "ai_recap_insight",
            category: "ai",
            credits: 10,
            tokens: { input: 300, output: 100, total: 400 },
            status: "completed",
            planAtEvent: "free",
            resourceLabel: "Old Set",
            createdAt: new Date("2026-06-06T12:00:00.000Z"),
        });

        // 1 AI insight 2 days ago (inside BOTH billing cycle and 7-day rolling AI window)
        await UsageEvent.create({
            userId: user._id,
            type: "ai_recap_insight",
            category: "ai",
            credits: 10,
            tokens: { input: 500, output: 200, total: 700 },
            status: "completed",
            planAtEvent: "free",
            resourceLabel: "Recent Set",
            createdAt: new Date("2026-06-13T12:00:00.000Z"),
        });

        const summary = await getAccountUsageSummary(user._id, "14d", now);

        expect(summary.billingWindow.source).toBe("billing_period");
        expect(summary.billingWindow.start).toBe(periodStart.toISOString());
        expect(summary.billingWindow.end).toBe(periodEnd.toISOString());

        // Billing cycle has 2 insights, but 7-day rolling AI credit window only counts the 1 recent run (10/30).
        expect(summary.quotas.aiInsights.used).toBe(2);
        expect(summary.quotas.aiInsights.remaining).toBe(1);
        expect(summary.quotas.aiCredits.used).toBe(10);
        expect(summary.quotas.aiCredits.remaining).toBe(20);
        expect(summary.quotas.aiCredits.tokensUsed).toBe(700);

        // Next credit refresh is 7 days after the recent event (2026-06-20T12:00:00Z).
        expect(summary.aiWindow.nextCreditRefreshAt).toBe("2026-06-20T12:00:00.000Z");

        // Recap insight remaining runs is capped by min(credits/10 = 2, monthly insights remaining = 1) = 1.
        const recapAllowance = summary.featureAllowance.find(
            (f) => f.key === "recap_ai_insight",
        );
        expect(recapAllowance?.remainingRunsInWindow).toBe(1);
    });
});

describe("Usage helper unit tests", () => {
    it("computes quota thresholds accurately", () => {
        expect(computeQuotaMetric(0, 5)).toMatchObject({ percentUsed: 0, status: "ok", remaining: 5 });
        expect(computeQuotaMetric(4, 5)).toMatchObject({ percentUsed: 80, status: "warning", remaining: 1 });
        expect(computeQuotaMetric(5, 5)).toMatchObject({ percentUsed: 100, status: "exceeded", remaining: 0 });
        expect(computeQuotaMetric(12, null)).toMatchObject({ unlimited: true, status: "ok", limit: null });
    });

    it("falls back to UTC calendar month when no active billing period is stored", () => {
        const now = new Date("2026-04-10T15:00:00.000Z");
        const resolved = resolveBillingWindow({ plan: "free" }, now);
        expect(resolved.info.source).toBe("calendar_month");
        expect(resolved.info.start).toBe("2026-04-01T00:00:00.000Z");
        expect(resolved.info.end).toBe("2026-05-01T00:00:00.000Z");
    });
});

import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import axios from "axios";
import mongoose from "mongoose";
import request from "supertest";
import { app } from "../src/app";
import Room from "../src/models/room.model";
import {
    buildVibeCacheKey,
    clearVibeSearchCache,
    normalizeVibePrompt,
    resetVibeSearchQuotas,
    resolveVibeQueries,
    runVibeSearch,
    sanitizeVibeQueries,
    translateVibeToQueries,
    VIBE_SEARCH_PUBLIC_GUEST_LIMIT,
    VIBE_SEARCH_ROOM_GUEST_LIMIT,
    VibeSearchError,
} from "../src/services/vibe-search.service";
import type { SpotifyCatalogTrack } from "../src/services/spotify-client";

vi.unmock("../src/services/spotify-client.ts");
vi.mock("../src/services/spotify-token", () => ({ getAccessToken: vi.fn().mockResolvedValue("test-token") }));
vi.mock("axios", async (importOriginal) => {
    const original = await importOriginal<typeof import("axios")>();
    return { ...original, default: { ...original.default, get: vi.fn() } };
});

function makeRawTrack(
    id: string,
    name: string,
    artist: string,
    explicit: boolean,
) {
    return {
        id,
        name,
        artists: [{ name: artist }],
        album: {
            name: `${name} Album`,
            images: [{ url: `https://i.scdn.co/image/${id}` }],
            release_date: "2007-01-01",
        },
        duration_ms: 215000,
        popularity: 80,
        preview_url: null,
        explicit,
    };
}

function makeCatalogTrack(
    id: string,
    name: string,
    artist: string,
    explicit?: boolean,
): SpotifyCatalogTrack {
    return {
        id,
        name,
        artist,
        duration_ms: 215000,
        albumImage: `https://i.scdn.co/image/${id}`,
        uri: `spotify:track:${id}`,
        ...(explicit === undefined ? {} : { explicit }),
    };
}

function mockOpenAiJson(queries: string[], status = 200) {
    return vi.fn<typeof fetch>().mockResolvedValue({
        ok: status >= 200 && status < 300,
        status,
        json: async () =>
            status >= 200 && status < 300
                ? { output_text: JSON.stringify({ queries }) }
                : { error: { message: "Upstream error" } },
    } as unknown as Response);
}

const originalOpenAiKey = process.env.OPENAI_API_KEY;
const originalVibeModel = process.env.OPENAI_VIBE_MODEL;

beforeEach(() => {
    clearVibeSearchCache();
    resetVibeSearchQuotas();
    vi.mocked(axios.get).mockReset();
    delete process.env.OPENAI_API_KEY;
    delete process.env.OPENAI_VIBE_MODEL;
});

afterEach(() => {
    if (originalOpenAiKey === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = originalOpenAiKey;
    if (originalVibeModel === undefined) delete process.env.OPENAI_VIBE_MODEL;
    else process.env.OPENAI_VIBE_MODEL = originalVibeModel;
    vi.restoreAllMocks();
});

describe("Vibe Search helpers & translation", () => {
    it("normalizes prompts consistently for cache keys and isolates room/explicit context", () => {
        expect(normalizeVibePrompt('  "That 2000s song where they spell G-L-A-M-O-R-O-U-S!!!"  ')).toBe(
            "that 2000s song where they spell g-l-a-m-o-r-o-u-s",
        );

        const a = buildVibeCacheKey("That 2000s club song!", true, "Rooftop House");
        const b = buildVibeCacheKey("  that 2000s   club song  ", true, "rooftop house!");
        const c = buildVibeCacheKey("That 2000s club song!", false, "Rooftop House");
        const d = buildVibeCacheKey("That 2000s club song!", true, "Wedding Reception");

        expect(a).toBe(b);
        expect(a).not.toBe(c);
        expect(a).not.toBe(d);
    });

    it("sanitizes, strips numbering, deduplicates, and caps translated queries at 5", () => {
        const cleaned = sanitizeVibeQueries({
            queries: [
                '1. "Glamorous - Fergie"',
                "2) Fergalicious - Fergie",
                "glamorous - fergie",
                "3 - Hollaback Girl - Gwen Stefani",
                "Promiscuous - Nelly Furtado",
                "Crazy In Love - Beyoncé",
                "Extra Track - Should Be Trimmed",
            ],
        });
        expect(cleaned).toEqual([
            "Glamorous - Fergie",
            "Fergalicious - Fergie",
            "Hollaback Girl - Gwen Stefani",
            "Promiscuous - Nelly Furtado",
            "Crazy In Love - Beyoncé",
        ]);
    });

    it("translates with the small OpenAI model, caches normalized prompts, and passes room context", async () => {
        const fetchMock = mockOpenAiJson([
            "Glamorous - Fergie",
            "Fergalicious - Fergie",
            "Promiscuous - Nelly Furtado",
        ]);

        const first = await translateVibeToQueries(
            "that spelling glamorous track from the 2000s",
            false,
            "Clean wedding reception",
            { apiKey: "sk-test-key", fetchImpl: fetchMock, bypassPresets: true },
        );

        expect(first.cached).toBe(false);
        expect(first.queries).toEqual([
            "Glamorous - Fergie",
            "Fergalicious - Fergie",
            "Promiscuous - Nelly Furtado",
        ]);
        expect(fetchMock).toHaveBeenCalledTimes(1);

        const requestInit = fetchMock.mock.calls[0]![1]!;
        const parsedBody = JSON.parse(String(requestInit.body)) as {
            model: string;
            input: Array<{ role: string; content: string }>;
        };
        expect(parsedBody.model).toBe("gpt-4.1-nano");
        expect(parsedBody.input[1]!.content).toContain('"allowExplicit":false');
        expect(parsedBody.input[1]!.content).toContain("Clean wedding reception");

        // Second call with different casing/punctuation hits cache with 0 AI calls.
        const second = await translateVibeToQueries(
            "  THAT SPELLING GLAMOROUS TRACK FROM THE 2000s!!! ",
            false,
            "clean wedding reception",
            { apiKey: "sk-test-key", fetchImpl: fetchMock, bypassPresets: true },
        );
        expect(second.cached).toBe(true);
        expect(second.queries).toEqual(first.queries);
        expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it("resolves queries through Spotify, deduplicates tracks, and strictly enforces Clean Only", async () => {
        const searchFn = vi.fn(async (query: string): Promise<SpotifyCatalogTrack[]> => {
            if (query === "Glamorous - Fergie") {
                return [
                    makeCatalogTrack("exp1", "Glamorous", "Fergie", true),
                    makeCatalogTrack("cln1", "Glamorous (Clean)", "Fergie", false),
                ];
            }
            if (query === "Explicit Only - Artist") {
                return [makeCatalogTrack("exp2", "Explicit Only", "Artist", true)];
            }
            if (query === "Unknown Flag - Artist") {
                return [makeCatalogTrack("unk1", "Unknown Flag", "Artist", undefined)];
            }
            if (query === "Duplicate Clean - Fergie") {
                return [makeCatalogTrack("cln1dup", "Glamorous (Radio Edit)", "Fergie", false)];
            }
            return [makeCatalogTrack("cln2", "September", "Earth, Wind & Fire", false)];
        });

        const cleanResult = await resolveVibeQueries(
            [
                "Glamorous - Fergie",
                "Explicit Only - Artist",
                "Unknown Flag - Artist",
                "Duplicate Clean - Fergie",
                "September - Earth, Wind & Fire",
            ],
            false,
            searchFn,
        );

        expect(cleanResult.tracks.map((t) => t.id)).toEqual(["cln1", "cln2"]);
        expect(cleanResult.tracks.every((t) => t.explicit === false)).toBe(true);
        expect(cleanResult.filteredExplicitCount).toBe(1);

        const explicitAllowed = await resolveVibeQueries(
            ["Glamorous - Fergie", "Explicit Only - Artist"],
            true,
            searchFn,
        );
        expect(explicitAllowed.tracks.map((t) => t.id)).toEqual(["exp1", "exp2"]);
        expect(explicitAllowed.filteredExplicitCount).toBe(0);
    });

    it("refunds guest quota when OpenAI fails with a 5xx error so outages do not consume attempts", async () => {
        const failingFetch = mockOpenAiJson([], 500);
        const succeedingFetch = mockOpenAiJson([
            "One More Time - Daft Punk",
            "Levitating - Dua Lipa",
            "Get Lucky - Daft Punk",
        ]);
        const searchFn = vi.fn(async (q: string) => [
            makeCatalogTrack(`id-${q.slice(0, 4)}`, q, "Artist", false),
        ]);

        await expect(
            runVibeSearch(
                {
                    prompt: "french robot disco anthem",
                    allowExplicit: true,
                    guestId: "guest-refund",
                    scopeKey: "room:r1",
                    limit: 1,
                },
                { apiKey: "sk-test", fetchImpl: failingFetch, searchFn, bypassPresets: true },
            ),
        ).rejects.toBeInstanceOf(VibeSearchError);

        // Because the 503 refunded the single slot, the retry succeeds!
        const retry = await runVibeSearch(
            {
                prompt: "french robot disco anthem",
                allowExplicit: true,
                guestId: "guest-refund",
                scopeKey: "room:r1",
                limit: 1,
            },
            { apiKey: "sk-test", fetchImpl: succeedingFetch, searchFn, bypassPresets: true },
        );
        expect(retry.tracks).toHaveLength(3);
        expect(retry.remaining).toBe(0);
    });
});

describe("Vibe Search API routes", () => {
    it("regular literal Spotify search never touches OpenAI ($0 AI cost)", async () => {
        const fetchSpy = vi.spyOn(globalThis, "fetch");
        vi.mocked(axios.get).mockResolvedValueOnce({
            data: { tracks: { items: [makeRawTrack("t1", "Levitating", "Dua Lipa", false)] } },
        });

        const res = await request(app).get("/api/spotify/search?q=Levitating").expect(200);
        expect(res.body.tracks).toHaveLength(1);
        expect(fetchSpy).not.toHaveBeenCalled();
    });

    it("resolves curated landing-page preset chips with Clean Only toggle even without an OpenAI key", async () => {
        vi.mocked(axios.get).mockImplementation(async (_url, cfg) => {
            const q = String((cfg as { params?: { q?: string } })?.params?.q ?? "");
            if (q.includes("Whistle")) {
                return { data: { tracks: { items: [makeRawTrack("whistle-exp", "Whistle", "Flo Rida", true)] } } };
            }
            if (q.includes("Yeah!")) {
                return { data: { tracks: { items: [makeRawTrack("yeah-clean", "Yeah!", "Usher", false)] } } };
            }
            return {
                data: {
                    tracks: {
                        items: [makeRawTrack(`trk-${q.length}`, q.split(" - ")[0] || q, "Artist", false)],
                    },
                },
            };
        });

        const guest = randomUUID();
        const openRes = await request(app)
            .post("/api/spotify/vibe-search")
            .set("Cookie", `sway_guest=${guest}`)
            .send({ prompt: "that 2000s club song with the whistle", allowExplicit: true })
            .expect(200);

        expect(openRes.body.success).toBe(true);
        expect(openRes.body.cached).toBe(true);
        expect(openRes.body.allowExplicit).toBe(true);
        expect(openRes.body.tracks[0].id).toBe("whistle-exp");
        expect(openRes.body.remaining).toBe(VIBE_SEARCH_PUBLIC_GUEST_LIMIT - 1);

        const cleanRes = await request(app)
            .post("/api/spotify/vibe-search")
            .set("Cookie", `sway_guest=${guest}`)
            .send({ prompt: "that 2000s club song with the whistle", allowExplicit: false })
            .expect(200);

        expect(cleanRes.body.allowExplicit).toBe(false);
        expect(cleanRes.body.tracks.every((t: { explicit?: boolean }) => t.explicit === false)).toBe(true);
        expect(cleanRes.body.tracks.some((t: { id: string }) => t.id === "whistle-exp")).toBe(false);
    });

    it("uses authoritative room allowExplicit & roomDescription and enforces 5 vibe searches per guestId per room", async () => {
        process.env.OPENAI_API_KEY = "sk-test-room";
        let openAiCalls = 0;
        vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, init) => {
            openAiCalls += 1;
            const body = JSON.parse(String(init?.body ?? "{}")) as {
                input: Array<{ content: string }>;
            };
            // Verify room's allowExplicit=false overrides client's spoofed allowExplicit=true.
            expect(body.input[1]!.content).toContain('"allowExplicit":false');
            expect(body.input[1]!.content).toContain("Grandma-friendly wedding dancefloor");
            return {
                ok: true,
                status: 200,
                json: async () => ({
                    output_text: JSON.stringify({
                        queries: [
                            `Wedding Hit ${openAiCalls} - Clean Artist`,
                            `Party Hit ${openAiCalls} - Explicit Artist`,
                            `Classic Hit ${openAiCalls} - Clean Band`,
                        ],
                    }),
                }),
            } as unknown as Response;
        });

        vi.mocked(axios.get).mockImplementation(async (_url, cfg) => {
            const q = String((cfg as { params?: { q?: string } })?.params?.q ?? "");
            const isExplicit = q.includes("Explicit Artist");
            return {
                data: {
                    tracks: {
                        items: [
                            makeRawTrack(
                                `id-${Buffer.from(q).toString("hex").slice(0, 12)}`,
                                q.split(" - ")[0] || q,
                                q.split(" - ")[1] || "Artist",
                                isExplicit,
                            ),
                        ],
                    },
                },
            };
        });

        const roomA = await Room.create({
            roomName: "Wedding A",
            roomDescription: "Grandma-friendly wedding dancefloor",
            roomCode: "WEDDA",
            roomCreator: new mongoose.Types.ObjectId(),
            allowExplicit: false,
        });
        const roomB = await Room.create({
            roomName: "Wedding B",
            roomDescription: "Grandma-friendly wedding dancefloor",
            roomCode: "WEDDB",
            roomCreator: new mongoose.Types.ObjectId(),
            allowExplicit: false,
        });

        const guest1 = randomUUID();
        const guest2 = randomUUID();

        for (let i = 1; i <= VIBE_SEARCH_ROOM_GUEST_LIMIT; i++) {
            const res = await request(app)
                .post("/api/spotify/vibe-search")
                .set("Cookie", `sway_guest=${guest1}`)
                .send({
                    prompt: `unique grandma banger prompt ${i}`,
                    roomId: String(roomA._id),
                    allowExplicit: true, // Client tries to spoof explicit=true; server must ignore.
                })
                .expect(200);

            expect(res.body.allowExplicit).toBe(false);
            expect(res.body.filteredExplicitCount).toBe(1);
            expect(res.body.tracks.every((t: { explicit?: boolean }) => t.explicit === false)).toBe(true);
            expect(res.body.remaining).toBe(VIBE_SEARCH_ROOM_GUEST_LIMIT - i);
            expect(res.body.limit).toBe(VIBE_SEARCH_ROOM_GUEST_LIMIT);
        }

        // 6th vibe search by guest1 in roomA is rate-limited (429).
        const blocked = await request(app)
            .post("/api/spotify/vibe-search")
            .set("Cookie", `sway_guest=${guest1}`)
            .send({
                prompt: "sixth prompt in same room",
                roomId: String(roomA._id),
            })
            .expect(429);

        expect(blocked.body).toMatchObject({
            success: false,
            remaining: 0,
            limit: VIBE_SEARCH_ROOM_GUEST_LIMIT,
        });
        expect(blocked.headers["retry-after"]).toBeTruthy();

        // Another guest in roomA still has their own allowance.
        await request(app)
            .post("/api/spotify/vibe-search")
            .set("Cookie", `sway_guest=${guest2}`)
            .send({
                prompt: "unique grandma banger prompt 1",
                roomId: String(roomA._id),
            })
            .expect(200);

        // guest1 in a DIFFERENT room (roomB) also has a fresh allowance.
        await request(app)
            .post("/api/spotify/vibe-search")
            .set("Cookie", `sway_guest=${guest1}`)
            .send({
                prompt: "unique grandma banger prompt 1",
                roomId: String(roomB._id),
            })
            .expect(200);
    });

    it("rejects invalid prompts, unknown rooms, and non-boolean allowExplicit cleanly", async () => {
        await request(app)
            .post("/api/spotify/vibe-search")
            .send({ prompt: "hi" })
            .expect(400);

        await request(app)
            .post("/api/spotify/vibe-search")
            .send({ prompt: "a".repeat(241) })
            .expect(400);

        await request(app)
            .post("/api/spotify/vibe-search")
            .send({ prompt: "valid song vibe", allowExplicit: "nope" })
            .expect(400);

        await request(app)
            .post("/api/spotify/vibe-search")
            .send({ prompt: "valid song vibe", roomId: new mongoose.Types.ObjectId().toString() })
            .expect(404);
    });

    it("supports Vibe Search inside the isolated /api/demo sandbox", async () => {
        vi.mocked(axios.get).mockResolvedValue({
            data: {
                tracks: {
                    items: [makeRawTrack("demo-vibe-1", "Mr. Brightside", "The Killers", false)],
                },
            },
        });

        const sessionRes = await request(app).post("/api/demo/session").expect(201);
        const { guestToken } = sessionRes.body as { guestToken: string };

        // Set OpenAI key + mock fetch since demo room has a roomDescription.
        process.env.OPENAI_API_KEY = "sk-demo-vibe";
        vi.spyOn(globalThis, "fetch").mockResolvedValue({
            ok: true,
            status: 200,
            json: async () => ({
                output_text: JSON.stringify({
                    queries: [
                        "Mr. Brightside - The Killers",
                        "Dancing Queen - ABBA",
                        "September - Earth, Wind & Fire",
                    ],
                }),
            }),
        } as unknown as Response);

        const res = await request(app)
            .post("/api/demo/api/spotify/vibe-search")
            .set("X-Demo-Token", guestToken)
            .send({ prompt: "clean wedding banger everyone screams" })
            .expect(200);

        expect(res.body.success).toBe(true);
        expect(res.body.tracks.length).toBeGreaterThan(0);
        expect(res.body.limit).toBe(VIBE_SEARCH_ROOM_GUEST_LIMIT);
        expect(res.body.remaining).toBe(VIBE_SEARCH_ROOM_GUEST_LIMIT - 1);
    });
});

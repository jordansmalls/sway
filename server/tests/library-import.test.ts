import { describe, expect, it } from "vitest";
import request from "supertest";
import { Types } from "mongoose";
import { app } from "../src/app";
import Crate from "../src/models/crate.model";
import CrateTrack from "../src/models/crate-track.model";
import TrackConnection from "../src/models/track-connection.model";
import LibraryImport from "../src/models/library-import.model";
import { buildTrackFingerprint } from "../src/utils/serato-parser";
import { authCookie } from "./cookies";

async function registerUser(email: string): Promise<{ userId: string; cookie: string }> {
    const res = await request(app)
        .post("/api/auth")
        .send({ email, password: "password123" });
    expect(res.status).toBe(201);
    return {
        userId: String(res.body.user._id),
        cookie: authCookie(res),
    };
}

function buildSampleImportPayload() {
    return {
        source: "serato" as const,
        fileNames: ["Peak Hour.crate", "Warmup%%Afro.crate", "database V2"],
        skippedAudioFiles: 4,
        crates: [
            {
                name: "Peak Hour",
                parentPath: ["Club Sets"],
                source: "serato_crate" as const,
                sourceFileName: "Club Sets%%Peak Hour.crate",
                tracks: [
                    {
                        title: "One More Time",
                        artist: "Daft Punk",
                        album: "Discovery",
                        genre: "French House",
                        bpm: 123,
                        musicalKey: "Dmaj",
                        year: 2000,
                        durationSeconds: 320,
                        fileExtension: "mp3",
                    },
                    {
                        title: "Delilah (pull me out of this)",
                        artist: "Fred again..",
                        genre: "House",
                        bpm: 134,
                        camelotKey: "8A",
                        year: 2022,
                        durationSeconds: 250,
                    },
                    {
                        title: "Latch (Clean)",
                        artist: "Disclosure",
                        genre: "UK Garage",
                        bpm: 122,
                        musicalKey: "Fm",
                        year: 2012,
                        durationSeconds: 256,
                    },
                    // Duplicate inside same crate to verify deduplication in stats and connections
                    {
                        title: "One More Time",
                        artist: "Daft Punk",
                        genre: "French House",
                        bpm: 123,
                        musicalKey: "Dmaj",
                        year: 2000,
                    },
                ],
            },
            {
                name: "Afro",
                parentPath: ["Warmup"],
                source: "serato_crate" as const,
                sourceFileName: "Warmup%%Afro.crate",
                tracks: [
                    {
                        title: "One More Time",
                        artist: "Daft Punk",
                        genre: "French House",
                        bpm: 123,
                        musicalKey: "Dmaj",
                        year: 2000,
                    },
                    {
                        title: "Delilah (pull me out of this)",
                        artist: "Fred again..",
                        genre: "House",
                        bpm: 134,
                        camelotKey: "8A",
                        year: 2022,
                    },
                    {
                        title: "Last Last",
                        artist: "Burna Boy",
                        genre: "Afrobeats",
                        bpm: 108,
                        musicalKey: "Am",
                        year: 2022,
                    },
                ],
            },
            {
                name: "All Library",
                parentPath: [],
                source: "serato_library" as const,
                sourceFileName: "database V2",
                tracks: [
                    {
                        title: "Library Only Track A",
                        artist: "Solange",
                        genre: "R&B",
                        bpm: 84,
                        musicalKey: "Cm",
                        year: 2016,
                    },
                    {
                        title: "Library Only Track B",
                        artist: "Outkast",
                        genre: "Hip-Hop",
                        bpm: 158,
                        musicalKey: "Em",
                        year: 1998,
                    },
                    {
                        title: "Billie Jean",
                        artist: "Michael Jackson",
                        genre: "Pop",
                        bpm: 117,
                        musicalKey: "F#m",
                        year: 1982,
                    },
                    {
                        title: "God's Plan",
                        artist: "Drake",
                        genre: "Hip-Hop",
                        bpm: 77,
                        musicalKey: "Em",
                        year: 2018,
                    },
                ],
            },
        ],
    };
}

describe("Library Import & Crate API", () => {
    describe("Authentication and Demo Token Guard", () => {
        const fakeId = new Types.ObjectId().toString();

        it("returns 401 on all /api/library endpoints when unauthenticated", async () => {
            await request(app).post("/api/library/import").send(buildSampleImportPayload()).expect(401);
            await request(app).get("/api/library/trends").expect(401);
            await request(app).get("/api/library/crates").expect(401);
            await request(app).get(`/api/library/crates/${fakeId}`).expect(401);
            await request(app).post("/api/library/match").send({ tracks: [] }).expect(401);
            await request(app).delete(`/api/library/crates/${fakeId}`).expect(401);
            await request(app).delete("/api/library").expect(401);
        });

        it("returns 403 when X-Demo-Token header is present on /api/library endpoints", async () => {
            const { cookie } = await registerUser("demo-guard@example.com");

            const importRes = await request(app)
                .post("/api/library/import")
                .set("Cookie", cookie)
                .set("X-Demo-Token", "demo-session-token")
                .send(buildSampleImportPayload());
            expect(importRes.status).toBe(403);

            const trendsRes = await request(app)
                .get("/api/library/trends")
                .set("Cookie", cookie)
                .set("X-Demo-Token", "demo-session-token");
            expect(trendsRes.status).toBe(403);

            const cratesRes = await request(app)
                .get("/api/library/crates")
                .set("Cookie", cookie)
                .set("X-Demo-Token", "demo-session-token");
            expect(cratesRes.status).toBe(403);

            const matchRes = await request(app)
                .post("/api/library/match")
                .set("Cookie", cookie)
                .set("X-Demo-Token", "demo-session-token")
                .send({ tracks: [] });
            expect(matchRes.status).toBe(403);

            const clearRes = await request(app)
                .delete("/api/library")
                .set("Cookie", cookie)
                .set("X-Demo-Token", "demo-session-token");
            expect(clearRes.status).toBe(403);
        });
    });

    describe("Import, Stats, Connections & Trends", () => {
        it("imports crates + serato_library, computes stats, bridge tracks, and curated-only connections", async () => {
            const { userId, cookie } = await registerUser("dj-alpha@example.com");

            const res = await request(app)
                .post("/api/library/import")
                .set("Cookie", cookie)
                .send(buildSampleImportPayload())
                .expect(201);

            expect(res.body.success).toBe(true);
            expect(res.body.import).toMatchObject({
                source: "serato",
                status: "completed",
                replaceExisting: false,
                crateCount: 3,
                trackCount: 11,
                uniqueTrackCount: 8,
                skippedAudioFiles: 4,
            });
            expect(res.body.import.connectionCount).toBeGreaterThan(0);

            // Crates list & stats
            expect(res.body.crates).toHaveLength(3);
            const peakHour = res.body.crates.find(
                (c: { slug: string }) => c.slug === "club sets/peak hour",
            );
            expect(peakHour).toBeDefined();
            expect(peakHour.trackCount).toBe(4);
            expect(peakHour.uniqueTrackCount).toBe(3);
            expect(peakHour.avgBpm).toBe(126.3);
            expect(peakHour.bpmRange).toEqual({ min: 122, max: 134 });
            expect(peakHour.topGenres.length).toBeGreaterThan(0);
            expect(peakHour.topKeys.map((k: { key: string }) => k.key)).toEqual(
                expect.arrayContaining(["10B", "8A", "4A"]),
            );

            // Verify TrackConnections excluded serato_library pairs
            const connections = await TrackConnection.find({ userId }).lean();
            const hasLibraryTrackConnection = connections.some(
                (c) =>
                    c.pairKey.includes("library only track a") ||
                    c.pairKey.includes("library only track b"),
            );
            expect(hasLibraryTrackConnection).toBe(false);

            // Daft Punk::One More Time + Fred again..::Delilah appear adjacent in BOTH curated crates
            const oneMoreTimeFp = buildTrackFingerprint("Daft Punk", "One More Time");
            const delilahFp = buildTrackFingerprint("Fred again..", "Delilah (pull me out of this)");
            const sharedPair = connections.find(
                (c) => c.pairKey.includes(oneMoreTimeFp) && c.pairKey.includes(delilahFp),
            );
            expect(sharedPair).toBeDefined();
            expect(sharedPair?.sharedCrateCount).toBe(2);
            expect(sharedPair?.weight).toBe(3); // 1.5 + 1.5

            // Verify GET /api/library/trends matches complete LibraryTrends contract
            const trendsRes = await request(app)
                .get("/api/library/trends")
                .set("Cookie", cookie)
                .expect(200);

            expect(trendsRes.body.success).toBe(true);
            const { trends } = trendsRes.body;
            expect(trends.overview).toMatchObject({
                totalCrates: 3,
                totalTracks: 11,
                uniqueTracks: 8,
                totalConnections: connections.length,
                importCount: 1,
            });
            expect(trends.overview.avgBpm).toBeTypeOf("number");
            expect(trends.overview.bpmRange).toEqual({ min: 77, max: 158 });
            expect(trends.overview.lastImportedAt).toBeTypeOf("string");

            // Fixed 7 BPM buckets
            expect(trends.bpmDistribution.map((b: { bucket: string }) => b.bucket)).toEqual([
                "<90",
                "90–104",
                "105–114",
                "115–124",
                "125–134",
                "135–149",
                "150+",
            ]);
            const bucketCounts = Object.fromEntries(
                trends.bpmDistribution.map((b: { bucket: string; count: number }) => [
                    b.bucket,
                    b.count,
                ]),
            );
            expect(bucketCounts["<90"]).toBe(2); // 77, 84
            expect(bucketCounts["105–114"]).toBe(1); // 108
            expect(bucketCounts["115–124"]).toBe(3); // 117, 122, 123
            expect(bucketCounts["125–134"]).toBe(1); // 134
            expect(bucketCounts["150+"]).toBe(1); // 158

            // Key distribution (Camelot keys normalized from musical keys)
            expect(trends.keyDistribution.length).toBeGreaterThan(0);
            expect(
                trends.keyDistribution.some((k: { camelotKey: string }) => k.camelotKey === "9A"),
            ).toBe(true); // Em -> 9A

            // Decade distribution chronologically ordered
            expect(trends.decadeDistribution.map((d: { decade: string }) => d.decade)).toEqual([
                "1980s",
                "1990s",
                "2000s",
                "2010s",
                "2020s",
            ]);

            // Bridge tracks across curated crates
            expect(trends.bridgeTracks).toHaveLength(2);
            const bridgeTitles = trends.bridgeTracks.map((t: { title: string }) => t.title);
            expect(bridgeTitles).toEqual(
                expect.arrayContaining(["One More Time", "Delilah (pull me out of this)"]),
            );
            expect(trends.bridgeTracks[0].crateCount).toBe(2);
            expect(trends.bridgeTracks[0].crateNames).toEqual(["Afro", "Peak Hour"]);

            // Top connections ordered with sharedCrateCount=2 pair first
            expect(trends.topConnections[0].sharedCrateCount).toBe(2);
            expect(trends.recentImports).toHaveLength(1);
        });

        it("upserts existing crate slugs without duplication and supports replaceExisting: true", async () => {
            const { userId, cookie } = await registerUser("upsert-dj@example.com");

            // First import
            await request(app)
                .post("/api/library/import")
                .set("Cookie", cookie)
                .send({
                    crates: [
                        {
                            name: "House",
                            tracks: [
                                { title: "Track One", artist: "Artist A", bpm: 124 },
                                { title: "Track Two", artist: "Artist B", bpm: 126 },
                            ],
                        },
                        {
                            name: "Techno",
                            tracks: [{ title: "Track Three", artist: "Artist C", bpm: 136 }],
                        },
                    ],
                })
                .expect(201);

            expect(await Crate.countDocuments({ userId })).toBe(2);
            expect(await CrateTrack.countDocuments({ userId })).toBe(3);

            // Re-import "House" with different tracks (upsert, not duplicate)
            await request(app)
                .post("/api/library/import")
                .set("Cookie", cookie)
                .send({
                    crates: [
                        {
                            name: "House",
                            tracks: [
                                { title: "Track One", artist: "Artist A", bpm: 124 },
                                { title: "Track Four", artist: "Artist D", bpm: 128 },
                            ],
                        },
                    ],
                })
                .expect(201);

            expect(await Crate.countDocuments({ userId })).toBe(2);
            expect(await CrateTrack.countDocuments({ userId })).toBe(3);
            const houseConnections = await TrackConnection.find({ userId }).lean();
            expect(houseConnections).toHaveLength(1);
            expect(houseConnections[0]?.pairKey).toContain("track four");
            expect(houseConnections[0]?.pairKey).not.toContain("track two");

            // Now replaceExisting: true wipes Techno and keeps only the new crate
            const replaceRes = await request(app)
                .post("/api/library/import")
                .set("Cookie", cookie)
                .send({
                    replaceExisting: true,
                    crates: [
                        {
                            name: "Fresh Set",
                            tracks: [{ title: "Solo Opener", artist: "Artist Z", bpm: 118 }],
                        },
                    ],
                })
                .expect(201);

            expect(replaceRes.body.crates).toHaveLength(1);
            expect(replaceRes.body.crates[0].name).toBe("Fresh Set");
            expect(await Crate.countDocuments({ userId })).toBe(1);
            expect(await CrateTrack.countDocuments({ userId })).toBe(1);
            expect(await TrackConnection.countDocuments({ userId })).toBe(0);
            expect(await LibraryImport.countDocuments({ userId })).toBe(3);
        });
    });

    describe("Crate Listing, Search, Pagination & Detail", () => {
        it("lists crates with optional search and returns paginated crate detail with track search", async () => {
            const { cookie } = await registerUser("browse-dj@example.com");

            const importRes = await request(app)
                .post("/api/library/import")
                .set("Cookie", cookie)
                .send(buildSampleImportPayload())
                .expect(201);

            // Search crates by parentPath ("Warmup")
            const warmupRes = await request(app)
                .get("/api/library/crates")
                .query({ q: "Warmup" })
                .set("Cookie", cookie)
                .expect(200);
            expect(warmupRes.body.crates).toHaveLength(1);
            expect(warmupRes.body.crates[0].name).toBe("Afro");

            // Search crates with regex special characters safely escaped
            const regexRes = await request(app)
                .get("/api/library/crates")
                .query({ q: "Peak (Hour).*" })
                .set("Cookie", cookie)
                .expect(200);
            expect(regexRes.body.crates).toHaveLength(0);

            const peakCrate = importRes.body.crates.find(
                (c: { name: string }) => c.name === "Peak Hour",
            );

            // Pagination on crate detail
            const page1 = await request(app)
                .get(`/api/library/crates/${peakCrate._id}`)
                .query({ page: 1, limit: 2 })
                .set("Cookie", cookie)
                .expect(200);

            expect(page1.body.success).toBe(true);
            expect(page1.body.crate._id).toBe(peakCrate._id);
            expect(page1.body.tracks).toHaveLength(2);
            expect(page1.body.pagination).toEqual({
                page: 1,
                limit: 2,
                total: 4,
                totalPages: 2,
            });

            const page2 = await request(app)
                .get(`/api/library/crates/${peakCrate._id}`)
                .query({ page: 2, limit: 2 })
                .set("Cookie", cookie)
                .expect(200);
            expect(page2.body.tracks).toHaveLength(2);

            // Search tracks within crate detail
            const filtered = await request(app)
                .get(`/api/library/crates/${peakCrate._id}`)
                .query({ q: "Disclosure" })
                .set("Cookie", cookie)
                .expect(200);
            expect(filtered.body.tracks).toHaveLength(1);
            expect(filtered.body.tracks[0].title).toBe("Latch (Clean)");
            expect(filtered.body.pagination.total).toBe(1);
        });
    });

    describe("In-Crate Track Matching", () => {
        it("returns hasLibrary: false before import, then matches exact and cleaned Spotify titles", async () => {
            const { cookie } = await registerUser("match-dj@example.com");

            // Before import
            const emptyMatchRes = await request(app)
                .post("/api/library/match")
                .set("Cookie", cookie)
                .send({
                    tracks: [{ id: "sp-1", title: "One More Time", artist: "Daft Punk" }],
                })
                .expect(200);
            expect(emptyMatchRes.body).toEqual({
                success: true,
                hasLibrary: false,
                matches: {},
            });

            // Import library
            await request(app)
                .post("/api/library/import")
                .set("Cookie", cookie)
                .send(buildSampleImportPayload())
                .expect(201);

            const matchRes = await request(app)
                .post("/api/library/match")
                .set("Cookie", cookie)
                .send({
                    tracks: [
                        // Exact match across 2 curated crates
                        { id: "sp-exact", title: "One More Time (Radio Edit)", artist: "Daft Punk" },
                        // Spotify "(feat. ...)" title matching clean Serato title
                        { id: "sp-feat", title: "God's Plan (feat. Someone)", artist: "Drake" },
                        // Spotify "- Remastered" suffix matching clean Serato title
                        { id: "sp-remaster", title: "Billie Jean - 2008 Remaster", artist: "Michael Jackson" },
                        // Clean Spotify title matching Serato "(Clean)" title
                        { id: "sp-serato-tag", title: "Latch", artist: "Disclosure, Sam Smith" },
                        // Unowned track
                        { id: "sp-missing", title: "Never Imported Track", artist: "Unknown Band" },
                    ],
                })
                .expect(200);

            expect(matchRes.body.success).toBe(true);
            expect(matchRes.body.hasLibrary).toBe(true);

            expect(matchRes.body.matches["sp-exact"]).toMatchObject({
                inCrate: true,
                bpm: 123,
                camelotKey: "10B",
                musicalKey: "Dmaj",
                genre: "French House",
                crateNames: ["Afro", "Peak Hour"],
            });

            expect(matchRes.body.matches["sp-feat"]).toMatchObject({
                inCrate: true,
                bpm: 77,
                camelotKey: "9A",
                genre: "Hip-Hop",
                crateNames: ["All Library"],
            });

            expect(matchRes.body.matches["sp-remaster"]).toMatchObject({
                inCrate: true,
                bpm: 117,
                camelotKey: "11A",
                genre: "Pop",
                crateNames: ["All Library"],
            });

            expect(matchRes.body.matches["sp-serato-tag"]).toMatchObject({
                inCrate: true,
                bpm: 122,
                camelotKey: "4A",
                crateNames: ["Peak Hour"],
            });

            expect(matchRes.body.matches["sp-missing"]).toEqual({
                inCrate: false,
                bpm: null,
                camelotKey: null,
                musicalKey: null,
                genre: null,
                crateNames: [],
            });
        });
    });

    describe("User Isolation", () => {
        it("prevents User B from reading, matching, or deleting User A's library", async () => {
            const userA = await registerUser("user-a@example.com");
            const userB = await registerUser("user-b@example.com");

            const importRes = await request(app)
                .post("/api/library/import")
                .set("Cookie", userA.cookie)
                .send(buildSampleImportPayload())
                .expect(201);

            const crateAId = importRes.body.crates[0]._id;

            // User B sees no crates
            const cratesB = await request(app)
                .get("/api/library/crates")
                .set("Cookie", userB.cookie)
                .expect(200);
            expect(cratesB.body.crates).toEqual([]);

            // User B gets 404 on User A's crate detail and delete
            await request(app)
                .get(`/api/library/crates/${crateAId}`)
                .set("Cookie", userB.cookie)
                .expect(404);

            await request(app)
                .delete(`/api/library/crates/${crateAId}`)
                .set("Cookie", userB.cookie)
                .expect(404);

            // User B's trends & match don't see User A's data
            const trendsB = await request(app)
                .get("/api/library/trends")
                .set("Cookie", userB.cookie)
                .expect(200);
            expect(trendsB.body.trends.overview.totalCrates).toBe(0);
            expect(trendsB.body.trends.overview.totalTracks).toBe(0);

            const matchB = await request(app)
                .post("/api/library/match")
                .set("Cookie", userB.cookie)
                .send({
                    tracks: [{ id: "1", title: "One More Time", artist: "Daft Punk" }],
                })
                .expect(200);
            expect(matchB.body.hasLibrary).toBe(false);

            // User A's crate is still untouched
            await request(app)
                .get(`/api/library/crates/${crateAId}`)
                .set("Cookie", userA.cookie)
                .expect(200);
        });
    });

    describe("Delete Single Crate & Clear Entire Library", () => {
        it("deletes a single crate, cleans orphaned connections, and decrements shared connections", async () => {
            const { userId, cookie } = await registerUser("delete-dj@example.com");

            const importRes = await request(app)
                .post("/api/library/import")
                .set("Cookie", cookie)
                .send(buildSampleImportPayload())
                .expect(201);

            const peakCrate = importRes.body.crates.find(
                (c: { name: string }) => c.name === "Peak Hour",
            );
            expect(peakCrate).toBeDefined();

            const deleteRes = await request(app)
                .delete(`/api/library/crates/${peakCrate._id}`)
                .set("Cookie", cookie)
                .expect(200);

            expect(deleteRes.body).toEqual({
                success: true,
                deletedCrateId: peakCrate._id,
            });

            // Peak Hour tracks are gone
            expect(await CrateTrack.countDocuments({ userId, crateId: peakCrate._id })).toBe(0);

            // Connection only in Peak Hour (involving Disclosure::Latch) is removed
            const connectionsAfter = await TrackConnection.find({ userId }).lean();
            expect(connectionsAfter.some((c) => c.pairKey.includes("disclosure"))).toBe(false);

            // Connection shared between Peak Hour and Afro now has sharedCrateCount = 1
            const oneMoreTimeFp = buildTrackFingerprint("Daft Punk", "One More Time");
            const delilahFp = buildTrackFingerprint("Fred again..", "Delilah (pull me out of this)");
            const remainingShared = connectionsAfter.find(
                (c) => c.pairKey.includes(oneMoreTimeFp) && c.pairKey.includes(delilahFp),
            );
            expect(remainingShared).toBeDefined();
            expect(remainingShared?.sharedCrateCount).toBe(1);
            expect(remainingShared?.sharedCrateIds).toHaveLength(1);

            // Clear entire remaining library
            const clearRes = await request(app)
                .delete("/api/library")
                .set("Cookie", cookie)
                .expect(200);

            expect(clearRes.body.success).toBe(true);
            expect(clearRes.body.deletedCrates).toBe(2);
            expect(clearRes.body.deletedTracks).toBe(7);
            expect(clearRes.body.deletedConnections).toBe(connectionsAfter.length);

            expect(await Crate.countDocuments({ userId })).toBe(0);
            expect(await CrateTrack.countDocuments({ userId })).toBe(0);
            expect(await TrackConnection.countDocuments({ userId })).toBe(0);
            expect(await LibraryImport.countDocuments({ userId })).toBe(0);
        });
    });

    describe("Validation Errors & Large Payload Handling", () => {
        it("returns 400 validation errors for invalid payloads and invalid crateIds", async () => {
            const { cookie } = await registerUser("validate-dj@example.com");

            // Empty crates
            const emptyRes = await request(app)
                .post("/api/library/import")
                .set("Cookie", cookie)
                .send({ crates: [] });
            expect(emptyRes.status).toBe(400);
            expect(emptyRes.body).toMatchObject({
                success: false,
                error: "Validation Error",
                message: expect.any(String),
            });

            // Empty track title
            const badTrackRes = await request(app)
                .post("/api/library/import")
                .set("Cookie", cookie)
                .send({
                    crates: [{ name: "Valid Crate", tracks: [{ title: "   ", artist: "DJ" }] }],
                });
            expect(badTrackRes.status).toBe(400);
            expect(badTrackRes.body.error).toBe("Validation Error");

            // Invalid crateId on GET and DELETE
            const badGetRes = await request(app)
                .get("/api/library/crates/not-an-object-id")
                .set("Cookie", cookie);
            expect(badGetRes.status).toBe(400);
            expect(badGetRes.body.error).toBe("Validation Error");

            const badDeleteRes = await request(app)
                .delete("/api/library/crates/not-an-object-id")
                .set("Cookie", cookie);
            expect(badDeleteRes.status).toBe(400);
            expect(badDeleteRes.body.error).toBe("Validation Error");

            // Invalid match payload
            const badMatchRes = await request(app)
                .post("/api/library/match")
                .set("Cookie", cookie)
                .send({ tracks: "not-an-array" });
            expect(badMatchRes.status).toBe(400);
            expect(badMatchRes.body.error).toBe("Validation Error");
        });

        it("accepts >100kb JSON payloads on POST /api/library/import while keeping other routes at 100kb", async () => {
            const { cookie } = await registerUser("large-payload@example.com");

            // Generate ~180kb JSON payload (~700 tracks)
            const tracks = Array.from({ length: 700 }, (_, index) => ({
                title: `Large Library Track Number ${index + 1} Extended Club Version`,
                artist: `Resident Producer ${(index % 25) + 1}`,
                album: `Compilation Volume ${(index % 10) + 1}`,
                genre: index % 2 === 0 ? "House" : "Techno",
                bpm: 120 + (index % 15),
                musicalKey: "Am",
                year: 2015 + (index % 10),
                comment: "Imported from Serato metadata batch test payload padding string",
            }));

            const payload = {
                source: "serato" as const,
                crates: [
                    {
                        name: "Big Crate",
                        source: "serato_crate" as const,
                        tracks,
                    },
                ],
            };

            const serializedBytes = Buffer.byteLength(JSON.stringify(payload), "utf8");
            expect(serializedBytes).toBeGreaterThan(120 * 1024);

            const importRes = await request(app)
                .post("/api/library/import")
                .set("Cookie", cookie)
                .send(payload);
            expect(importRes.status).toBe(201);
            expect(importRes.body.import.trackCount).toBe(700);
            expect(importRes.body.trends.overview.uniqueTracks).toBe(700);

            // Other routes still enforce the default 100kb JSON limit
            const oversizedOtherRes = await request(app)
                .post("/api/auth/login")
                .send({ identifier: "a".repeat(120 * 1024), password: "password123" });
            expect(oversizedOtherRes.status).toBe(413);
        });
    });

    describe("Multi-DJ Platform Support (Rekordbox, VirtualDJ & Mixed)", () => {
        it("imports Rekordbox playlists + Rekordbox collection and excludes rekordbox_library from connections", async () => {
            const { userId, cookie } = await registerUser("dj-rekordbox@example.com");

            const res = await request(app)
                .post("/api/library/import")
                .set("Cookie", cookie)
                .send({
                    source: "rekordbox",
                    fileNames: ["rekordbox.xml"],
                    crates: [
                        {
                            name: "Main Room",
                            parentPath: ["Club Sets"],
                            source: "rekordbox_playlist",
                            sourceFileName: "rekordbox.xml",
                            tracks: [
                                {
                                    title: "One More Time",
                                    artist: "Daft Punk",
                                    genre: "French House",
                                    bpm: 123,
                                    musicalKey: "D",
                                    year: 2001,
                                },
                                {
                                    title: "Latch",
                                    artist: "Disclosure",
                                    genre: "UK Garage",
                                    bpm: 122,
                                    musicalKey: "Fm",
                                    year: 2012,
                                },
                            ],
                        },
                        {
                            name: "Rekordbox Collection",
                            parentPath: [],
                            source: "rekordbox_library",
                            sourceFileName: "rekordbox.xml",
                            tracks: [
                                {
                                    title: "Collection Only Alpha",
                                    artist: "Kaytranada",
                                    genre: "Electronic",
                                    bpm: 115,
                                    musicalKey: "Am",
                                },
                                {
                                    title: "Collection Only Beta",
                                    artist: "Peggy Gou",
                                    genre: "House",
                                    bpm: 126,
                                    musicalKey: "Cm",
                                },
                            ],
                        },
                    ],
                })
                .expect(201);

            expect(res.body.import.source).toBe("rekordbox");
            expect(res.body.import.crateCount).toBe(2);
            expect(res.body.import.uniqueTrackCount).toBe(4);

            const connections = await TrackConnection.find({ userId }).lean();
            expect(connections).toHaveLength(1);
            expect(connections[0]?.sourceType).toBe("rekordbox_playlist");
            expect(
                connections.some((c) => c.pairKey.includes("collection only alpha")),
            ).toBe(false);

            // Match prioritizes curated playlists ahead of full-library dumps
            const matchRes = await request(app)
                .post("/api/library/match")
                .set("Cookie", cookie)
                .send({
                    tracks: [
                        { id: "q1", title: "One More Time", artist: "Daft Punk" },
                        { id: "q2", title: "Collection Only Alpha", artist: "Kaytranada" },
                    ],
                })
                .expect(200);

            expect(matchRes.body.matches.q1.inCrate).toBe(true);
            expect(matchRes.body.matches.q1.crateNames).toEqual(["Main Room"]);
            expect(matchRes.body.matches.q2.inCrate).toBe(true);
            expect(matchRes.body.matches.q2.crateNames).toEqual(["Rekordbox Collection"]);
        });

        it("imports VirtualDJ crates + library and supports merging all three DJ platforms cleanly", async () => {
            const { userId, cookie } = await registerUser("dj-vdj-mixed@example.com");

            const vdjRes = await request(app)
                .post("/api/library/import")
                .set("Cookie", cookie)
                .send({
                    source: "virtualdj",
                    fileNames: ["database.xml", "Peak Hour.vdjfolder"],
                    crates: [
                        {
                            name: "VDJ Peak",
                            parentPath: ["Club"],
                            source: "virtualdj_crate",
                            sourceFileName: "Peak Hour.vdjfolder",
                            tracks: [
                                {
                                    title: "One More Time",
                                    artist: "Daft Punk",
                                    genre: "French House",
                                    bpm: 123,
                                    camelotKey: "10B",
                                },
                                {
                                    title: "Last Last",
                                    artist: "Burna Boy",
                                    genre: "Afrobeats",
                                    bpm: 108,
                                    musicalKey: "Am",
                                },
                            ],
                        },
                        {
                            name: "VirtualDJ Library",
                            parentPath: [],
                            source: "virtualdj_library",
                            sourceFileName: "database.xml",
                            tracks: [
                                {
                                    title: "VDJ Library Only A",
                                    artist: "Rihanna",
                                    bpm: 128,
                                },
                                {
                                    title: "VDJ Library Only B",
                                    artist: "Beyonce",
                                    bpm: 118,
                                },
                            ],
                        },
                    ],
                })
                .expect(201);

            expect(vdjRes.body.import.source).toBe("virtualdj");
            const vdjConnections = await TrackConnection.find({ userId }).lean();
            expect(vdjConnections).toHaveLength(1);
            expect(vdjConnections[0]?.sourceType).toBe("virtualdj_crate");
            expect(
                vdjConnections.some((c) => c.pairKey.includes("vdj library only")),
            ).toBe(false);

            // Now merge a Serato + Rekordbox import into the same user's library
            const mixedRes = await request(app)
                .post("/api/library/import")
                .set("Cookie", cookie)
                .send({
                    source: "mixed",
                    replaceExisting: false,
                    fileNames: ["Warmup.crate", "rekordbox.xml"],
                    crates: [
                        {
                            name: "Serato Warmup",
                            source: "serato_crate",
                            tracks: [
                                {
                                    title: "One More Time",
                                    artist: "Daft Punk",
                                    bpm: 123,
                                    camelotKey: "10B",
                                },
                            ],
                        },
                        {
                            name: "Rekordbox Rooftop",
                            source: "rekordbox_playlist",
                            tracks: [
                                {
                                    title: "One More Time",
                                    artist: "Daft Punk",
                                    bpm: 123,
                                    camelotKey: "10B",
                                },
                            ],
                        },
                    ],
                })
                .expect(201);

            expect(mixedRes.body.import.source).toBe("mixed");

            const cratesRes = await request(app)
                .get("/api/library/crates")
                .set("Cookie", cookie)
                .expect(200);

            const sources = cratesRes.body.crates.map((c: { source: string }) => c.source);
            expect(sources).toEqual(
                expect.arrayContaining([
                    "virtualdj_crate",
                    "virtualdj_library",
                    "serato_crate",
                    "rekordbox_playlist",
                ]),
            );

            // One More Time spans curated crates from all 3 platforms -> shows up as a bridge track!
            const trendsRes = await request(app)
                .get("/api/library/trends")
                .set("Cookie", cookie)
                .expect(200);

            const bridge = trendsRes.body.trends.bridgeTracks.find(
                (t: { title: string }) => t.title === "One More Time",
            );
            expect(bridge).toBeDefined();
            expect(bridge.crateCount).toBe(3);
            expect(bridge.crateNames).toEqual([
                "Rekordbox Rooftop",
                "Serato Warmup",
                "VDJ Peak",
            ]);
        });
    });
});

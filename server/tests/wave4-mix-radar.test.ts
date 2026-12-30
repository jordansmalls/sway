import { describe, expect, it } from "vitest";
import request from "supertest";
import jwt from "jsonwebtoken";
import { app } from "../src/app";
import User from "../src/models/user.model";
import {
    computeEffectiveBpmMatch,
    computeMixFit,
    ingestLibraryMetadata,
} from "../src/services/library-import.service";

const JWT_SECRET = "testsecretjwt_supersecure_32bytes_1234567";

const makeCookie = (userId: string) => {
    const token = jwt.sign({ userId }, JWT_SECRET);
    return `jwt=${token}`;
};

const createUser = async (username: string) =>
    User.create({
        username,
        email: `${username}@example.com`,
        password: "password123",
        hasUsername: true,
    });

describe("Wave 4: Live Mix-Compatibility Radar & TrackConnection Bridge Suggestions", () => {
    describe("computeEffectiveBpmMatch (direct + half/double-time ±6%)", () => {
        it("matches direct BPM within ±6% and rejects outside ±6%", () => {
            expect(computeEffectiveBpmMatch(125, 125)).toEqual({
                bpmRelation: "direct",
                effectiveBpmDelta: 0,
                bpmPercentDelta: 0,
                isBpmCompatible: true,
            });

            // +7.5 BPM on 125 = exactly 6.0% -> compatible
            expect(computeEffectiveBpmMatch(125, 132.5)).toEqual({
                bpmRelation: "direct",
                effectiveBpmDelta: 7.5,
                bpmPercentDelta: 6,
                isBpmCompatible: true,
            });

            // -7.5 BPM on 125 = 6.0% -> compatible
            expect(computeEffectiveBpmMatch(125, 117.5)).toEqual({
                bpmRelation: "direct",
                effectiveBpmDelta: -7.5,
                bpmPercentDelta: 6,
                isBpmCompatible: true,
            });

            // +8 BPM on 125 = 6.4% -> not compatible
            expect(computeEffectiveBpmMatch(125, 133)).toEqual({
                bpmRelation: "direct",
                effectiveBpmDelta: 8,
                bpmPercentDelta: 6.4,
                isBpmCompatible: false,
            });
        });

        it("detects half-time and double-time matches within ±6%", () => {
            // Anchor 140 BPM, candidate 70 BPM (candidate is half-time)
            expect(computeEffectiveBpmMatch(140, 70)).toEqual({
                bpmRelation: "half_time",
                effectiveBpmDelta: 0,
                bpmPercentDelta: 0,
                isBpmCompatible: true,
            });

            // Anchor 140 BPM, candidate 68 BPM -> 136 vs 140 (-4 BPM = 2.9%)
            expect(computeEffectiveBpmMatch(140, 68)).toEqual({
                bpmRelation: "half_time",
                effectiveBpmDelta: -4,
                bpmPercentDelta: 2.9,
                isBpmCompatible: true,
            });

            // Anchor 140 BPM, candidate 62 BPM -> 124 vs 140 (-16 BPM = 11.4%)
            expect(computeEffectiveBpmMatch(140, 62)).toEqual({
                bpmRelation: "half_time",
                effectiveBpmDelta: -16,
                bpmPercentDelta: 11.4,
                isBpmCompatible: false,
            });

            // Anchor 70 BPM, candidate 140 BPM (candidate is double-time)
            expect(computeEffectiveBpmMatch(70, 140)).toEqual({
                bpmRelation: "double_time",
                effectiveBpmDelta: 0,
                bpmPercentDelta: 0,
                isBpmCompatible: true,
            });

            // Anchor 70 BPM, candidate 144 BPM -> 72 vs 70 (+2 BPM = 2.9%)
            expect(computeEffectiveBpmMatch(70, 144)).toEqual({
                bpmRelation: "double_time",
                effectiveBpmDelta: 2,
                bpmPercentDelta: 2.9,
                isBpmCompatible: true,
            });
        });

        it("handles missing or non-positive BPMs cleanly", () => {
            expect(computeEffectiveBpmMatch(null, 128)).toEqual({
                bpmRelation: null,
                effectiveBpmDelta: null,
                bpmPercentDelta: null,
                isBpmCompatible: false,
            });
            expect(computeEffectiveBpmMatch(128, null)).toEqual({
                bpmRelation: null,
                effectiveBpmDelta: null,
                bpmPercentDelta: null,
                isBpmCompatible: false,
            });
            expect(computeEffectiveBpmMatch(0, 128)).toEqual({
                bpmRelation: null,
                effectiveBpmDelta: null,
                bpmPercentDelta: null,
                isBpmCompatible: false,
            });
        });
    });

    describe("computeMixFit (isMixableNow, Camelot rules, half/double-time scoring)", () => {
        it("evaluates isMixableNow across exact, adjacent, relative, energy_boost, clash, and partial metadata", () => {
            // Both BPM & Camelot known: 8A -> 8A/7A/9A/8B within ±6% are mixable
            for (const key of ["8A", "7A", "9A", "8B"]) {
                const fit = computeMixFit({
                    anchorBpm: 124,
                    anchorCamelotKey: "8A",
                    candidateBpm: 128, // +3.2%
                    candidateCamelotKey: key,
                    sharedCrateCount: 0,
                });
                expect(fit.isMixableNow).toBe(true);
            }

            // Energy boost (8A -> 10A) or clash (8A -> 3B) -> not mixableNow
            expect(
                computeMixFit({
                    anchorBpm: 124,
                    anchorCamelotKey: "8A",
                    candidateBpm: 124,
                    candidateCamelotKey: "10A",
                    sharedCrateCount: 1,
                }).isMixableNow,
            ).toBe(false);

            expect(
                computeMixFit({
                    anchorBpm: 124,
                    anchorCamelotKey: "8A",
                    candidateBpm: 124,
                    candidateCamelotKey: "3B",
                    sharedCrateCount: 1,
                }).isMixableNow,
            ).toBe(false);

            // Good key but BPM > 6% away -> not mixableNow
            expect(
                computeMixFit({
                    anchorBpm: 124,
                    anchorCamelotKey: "8A",
                    candidateBpm: 136, // +9.7%
                    candidateCamelotKey: "8A",
                    sharedCrateCount: 1,
                }).isMixableNow,
            ).toBe(false);

            // Only BPM known -> relies on isBpmCompatible
            expect(
                computeMixFit({
                    anchorBpm: 128,
                    anchorCamelotKey: null,
                    candidateBpm: 132,
                    candidateCamelotKey: null,
                    sharedCrateCount: 0,
                }).isMixableNow,
            ).toBe(true);
            expect(
                computeMixFit({
                    anchorBpm: 128,
                    anchorCamelotKey: null,
                    candidateBpm: 100,
                    candidateCamelotKey: null,
                    sharedCrateCount: 0,
                }).isMixableNow,
            ).toBe(false);

            // Only Camelot known -> relies on exact/adjacent/relative
            expect(
                computeMixFit({
                    anchorBpm: null,
                    anchorCamelotKey: "8A",
                    candidateBpm: null,
                    candidateCamelotKey: "9A",
                    sharedCrateCount: 0,
                }).isMixableNow,
            ).toBe(true);
            expect(
                computeMixFit({
                    anchorBpm: null,
                    anchorCamelotKey: "8A",
                    candidateBpm: null,
                    candidateCamelotKey: "3B",
                    sharedCrateCount: 0,
                }).isMixableNow,
            ).toBe(false);

            // Neither known -> false (even if sharedCrateCount > 0)
            expect(
                computeMixFit({
                    anchorBpm: null,
                    anchorCamelotKey: null,
                    candidateBpm: null,
                    candidateCamelotKey: null,
                    sharedCrateCount: 2,
                }).isMixableNow,
            ).toBe(false);
            expect(
                computeMixFit({
                    anchorBpm: null,
                    anchorCamelotKey: null,
                    candidateBpm: null,
                    candidateCamelotKey: null,
                    sharedCrateCount: 0,
                    includeMixRadar: true,
                }).isMixableNow,
            ).toBe(false);
        });

        it("keeps raw bpmDelta while scoring half/double-time tracks using effectiveBpmDelta", () => {
            const halfTimeFit = computeMixFit({
                anchorBpm: 140,
                anchorCamelotKey: "8A",
                candidateBpm: 70,
                candidateCamelotKey: "8A",
                sharedCrateCount: 0,
            });
            expect(halfTimeFit.bpmDelta).toBe(-70);
            expect(halfTimeFit.effectiveBpmDelta).toBe(0);
            expect(halfTimeFit.bpmPercentDelta).toBe(0);
            expect(halfTimeFit.bpmRelation).toBe("half_time");
            expect(halfTimeFit.isMixableNow).toBe(true);
            expect(halfTimeFit.score).toBe(85); // (100*45 + 100*40 + 0*15)/100
        });
    });

    describe("POST /api/library/match with Mix Radar & TrackConnection bridges", () => {
        it("returns isMixableNow, half/double-time fields, 2-hop graph bridges, and tempo/harmonic midpoint bridges", async () => {
            const dj = await createUser("mix_radar_dj");
            const cookie = makeCookie(dj._id.toString());

            // Set up crates so TrackConnection edges form:
            // Crate 1 (Anchor Set): Anchor (100 BPM, 8A) + DirectBridge2Hop (114 BPM, 9A) + MidpointStep (112 BPM, 8A) + MixableDirect (103 BPM, 9A) + DoubleTimePick (200 BPM, 8B)
            // Crate 2 (Peak House): DirectBridge2Hop (114 BPM, 9A) + FarHouse (126 BPM, 3B)
            // Crate 3 (Warmup Transition): Anchor (100 BPM, 8A) + DirectBridge2Hop (114 BPM, 9A) (boosts sharedCrateCount for DirectBridge2Hop)
            // Crate 4 (Far Only): FarUnlinkedTwoHop (128 BPM, 2B) + CandidateMidpoint (116 BPM, 9A)
            await ingestLibraryMetadata(dj._id, {
                source: "serato",
                crates: [
                    {
                        name: "Anchor Set",
                        source: "serato_crate",
                        tracks: [
                            { title: "Now Playing Anchor", artist: "DJ Anchor", bpm: 100, camelotKey: "8A" },
                            { title: "Two Hop Bridge", artist: "Bridge Artist", bpm: 114, camelotKey: "9A" },
                            { title: "Anchor Stepper", artist: "Step Artist", bpm: 112, camelotKey: "8A" },
                            { title: "Direct Mixable", artist: "Smooth DJ", bpm: 103, camelotKey: "9A" },
                            { title: "Double Time Banger", artist: "Fast Artist", bpm: 200, camelotKey: "8B" },
                        ],
                    },
                    {
                        name: "Peak House",
                        source: "serato_crate",
                        tracks: [
                            { title: "Two Hop Bridge", artist: "Bridge Artist", bpm: 114, camelotKey: "9A" },
                            { title: "Far Peak Anthem", artist: "Peak Artist", bpm: 126, camelotKey: "3B" },
                        ],
                    },
                    {
                        name: "Warmup Transition",
                        source: "serato_crate",
                        tracks: [
                            { title: "Now Playing Anchor", artist: "DJ Anchor", bpm: 100, camelotKey: "8A" },
                            { title: "Two Hop Bridge", artist: "Bridge Artist", bpm: 114, camelotKey: "9A" },
                        ],
                    },
                    {
                        name: "Late Club",
                        source: "serato_crate",
                        tracks: [
                            { title: "Far Unlinked Track", artist: "Club Artist", bpm: 128, camelotKey: "2B" },
                            { title: "Candidate Midpoint", artist: "Mid Artist", bpm: 116, camelotKey: "9A" },
                        ],
                    },
                ],
            });

            const res = await request(app)
                .post("/api/library/match")
                .set("Cookie", [cookie])
                .send({
                    tracks: [
                        { id: "q-direct", title: "Direct Mixable", artist: "Smooth DJ" },
                        { id: "q-double", title: "Double Time Banger", artist: "Fast Artist" },
                        { id: "q-far-2hop", title: "Far Peak Anthem", artist: "Peak Artist" },
                        { id: "q-far-mid", title: "Far Unlinked Track", artist: "Club Artist" },
                        { id: "q-missing", title: "Unknown Request", artist: "Nobody" },
                    ],
                    anchorTrack: {
                        title: "Now Playing Anchor",
                        artist: "DJ Anchor",
                        includeMixRadar: true,
                    },
                })
                .expect(200);

            expect(res.body.hasLibrary).toBe(true);

            // Direct mixable track: 100 -> 103 (+3%), 8A -> 9A (adjacent)
            expect(res.body.matches["q-direct"].mixFit).toMatchObject({
                bpmDelta: 3,
                effectiveBpmDelta: 3,
                bpmPercentDelta: 3,
                bpmRelation: "direct",
                camelotCompatibility: "adjacent",
                isMixableNow: true,
            });
            expect(res.body.matches["q-direct"].mixFit.bridgeSuggestions).toBeUndefined();

            // Double-time mixable track: 100 -> 200 (0% effective), 8A -> 8B (relative)
            expect(res.body.matches["q-double"].mixFit).toMatchObject({
                bpmDelta: 100,
                effectiveBpmDelta: 0,
                bpmPercentDelta: 0,
                bpmRelation: "double_time",
                camelotCompatibility: "relative",
                isMixableNow: true,
            });
            expect(res.body.matches["q-double"].mixFit.bridgeSuggestions).toBeUndefined();

            // Far track with a direct 2-hop TrackConnection bridge: Two Hop Bridge MUST rank #1
            const far2HopFit = res.body.matches["q-far-2hop"].mixFit;
            expect(far2HopFit.isMixableNow).toBe(false);
            expect(far2HopFit.bpmDelta).toBe(26);
            expect(far2HopFit.camelotCompatibility).toBe("clash");
            expect(far2HopFit.bridgeSuggestions).toBeDefined();
            expect(far2HopFit.bridgeSuggestions.length).toBeGreaterThanOrEqual(1);
            expect(far2HopFit.bridgeSuggestions.length).toBeLessThanOrEqual(2);
            expect(far2HopFit.bridgeSuggestions[0]).toMatchObject({
                title: "Two Hop Bridge",
                artist: "Bridge Artist",
                bpm: 114,
                camelotKey: "9A",
            });
            expect(far2HopFit.bridgeSuggestions[0].reason).toContain("Links both crates");
            // Never recommends anchor or candidate itself
            for (const suggestion of far2HopFit.bridgeSuggestions) {
                expect(suggestion.title).not.toBe("Now Playing Anchor");
                expect(suggestion.title).not.toBe("Far Peak Anthem");
            }

            // Far track with no direct 2-hop link gets tempo/harmonic midpoint suggestions (<= 2)
            const farMidFit = res.body.matches["q-far-mid"].mixFit;
            expect(farMidFit.isMixableNow).toBe(false);
            expect(farMidFit.bridgeSuggestions).toBeDefined();
            expect(farMidFit.bridgeSuggestions.length).toBeGreaterThanOrEqual(1);
            expect(farMidFit.bridgeSuggestions.length).toBeLessThanOrEqual(2);
            const midTitles = farMidFit.bridgeSuggestions.map((s: { title: string }) => s.title);
            // Midpoint tracks between 100 and 128 BPM (112, 114, 116) should be selected
            expect(
                midTitles.some((t: string) =>
                    ["Candidate Midpoint", "Two Hop Bridge", "Anchor Stepper"].includes(t),
                ),
            ).toBe(true);
            expect(farMidFit.bridgeSuggestions[0].reason).toContain("100 → 128 BPM");

            // Missing track is not mixable and has no bridge suggestions
            expect(res.body.matches["q-missing"].mixFit).toEqual({
                bpmDelta: null,
                effectiveBpmDelta: null,
                bpmPercentDelta: null,
                bpmRelation: null,
                camelotCompatibility: "unknown",
                sharedCrateCount: 0,
                score: null,
                isMixableNow: false,
            });
        });

        it("supports midpoint bridge suggestions when anchorTrack is external with fallback BPM/key", async () => {
            const dj = await createUser("mix_radar_ext_dj");
            const cookie = makeCookie(dj._id.toString());

            await ingestLibraryMetadata(dj._id, {
                source: "serato",
                crates: [
                    {
                        name: "House Crate",
                        source: "serato_crate",
                        tracks: [
                            { title: "High Energy Closer", artist: "Closer DJ", bpm: 128, camelotKey: "4B" },
                            { title: "Smooth Midpoint", artist: "Mid DJ", bpm: 114, camelotKey: "8A" },
                        ],
                    },
                ],
            });

            const res = await request(app)
                .post("/api/library/match")
                .set("Cookie", [cookie])
                .send({
                    tracks: [{ id: "q-closer", title: "High Energy Closer", artist: "Closer DJ" }],
                    anchorTrack: {
                        title: "External Track Not In Crates",
                        artist: "External Artist",
                        bpm: 100,
                        camelotKey: "8A",
                        includeMixRadar: true,
                    },
                })
                .expect(200);

            const fit = res.body.matches["q-closer"].mixFit;
            expect(fit.isMixableNow).toBe(false);
            expect(fit.bridgeSuggestions).toHaveLength(1);
            expect(fit.bridgeSuggestions[0]).toMatchObject({
                title: "Smooth Midpoint",
                artist: "Mid DJ",
                bpm: 114,
                camelotKey: "8A",
            });
            expect(fit.bridgeSuggestions[0].reason).toContain("100 → 128 BPM");
        });
    });
});

import { describe, expect, it } from "bun:test";
import { QueryClient } from "@tanstack/react-query";
import {
    attachLocalRequestId,
    clearLocalRequestSubmission,
    consumeLocalRequestSubmission,
    optimisticallyUpdateRequest,
    removeRequestFromCaches,
    removeRequestFromRoomCache,
    requestKeys,
    resetLocalRequestSubmissions,
    sortRequestsForQueue,
    trackLocalRequestSubmission,
    upsertRequestInRoomCache,
    type RequestsResponse,
} from "../src/api/request-cache";
import type { SongRequest } from "../src/api/types";

const song = (id: string, offset: number, status: SongRequest["status"] = "pending"): SongRequest => ({
    _id: id, roomId: "room", status, votes: 1, playedAt: null, completedAt: null,
    track: { spotifyTrackId: id, title: id, artist: "Artist", spotifyLink: "", spotifyURI: "" },
    createdAt: new Date(1000 + offset).toISOString(), updatedAt: new Date(1000 + offset).toISOString(),
});
function setup() {
    const client = new QueryClient();
    client.setQueryData(requestKeys.byRoom("room"), { success: true, requests: [song("a", 0), song("b", 1), song("c", 2, "playing")] });
    const rows = () => client.getQueryData<RequestsResponse>(requestKeys.byRoom("room"))!.requests;
    return { client, rows };
}

describe("Optimistic request cache", () => {
    it("preserves personal voted state through public socket updates", () => {
        const { client, rows } = setup();
        optimisticallyUpdateRequest(client, "a", "vote");
        upsertRequestInRoomCache(client, { ...song("a", 0), votes: 3 });
        expect(rows().find((row) => row._id === "a")?.hasVoted).toBe(true);
        optimisticallyUpdateRequest(client, "a", "vote");
        expect(rows().find((row) => row._id === "a")?.votes).toBe(3);
    });
    it("preserves played history while a replay is in flight", () => {
        const { client, rows } = setup();
        const original = { ...song("history", 0, "played"), playedAt: "2026-01-01T00:00:00.000Z" };
        upsertRequestInRoomCache(client, original);
        optimisticallyUpdateRequest(client, "history", "playing");
        expect(rows().find((row) => row._id === "history")).toEqual(original);
        upsertRequestInRoomCache(client, song("replay", 4, "playing"));
        expect(rows().find((row) => row._id === "history")).toEqual(original);
    });
    it("keeps tied requests in arrival order through socket replacements", () => {
        const { client, rows } = setup();
        upsertRequestInRoomCache(client, song("a", 0));
        upsertRequestInRoomCache(client, song("d", 3));
        expect(rows().map((row) => row._id)).toEqual(["a", "b", "c", "d"]);
        expect(sortRequestsForQueue([song("z", 0), song("a", 0)]).map((row) => row._id)).toEqual(["a", "z"]);
    });
    it("immediately increments and reorders votes, and reconciles without double counting", () => {
        const { client, rows } = setup();
        optimisticallyUpdateRequest(client, "b", "vote");
        expect(rows()[0]?._id).toBe("b");
        expect(rows()[0]?.votes).toBe(2);
        upsertRequestInRoomCache(client, { ...song("b", 1), votes: 2 });
        expect(rows()[0]?.votes).toBe(2);
    });
    it("rolls back a failed vote without losing another song's update", () => {
        const { client, rows } = setup();
        const rollback = optimisticallyUpdateRequest(client, "b", "vote");
        upsertRequestInRoomCache(client, { ...song("a", 0), votes: 4 });
        rollback();
        expect(rows().find((row) => row._id === "b")?.votes).toBe(1);
        expect(rows()[0]?.votes).toBe(4);
    });
    it("switches now playing immediately and restores both songs if it fails", () => {
        const { client, rows } = setup();
        const rollback = optimisticallyUpdateRequest(client, "b", "playing");
        expect(rows().filter((row) => row.status === "playing").map((row) => row._id)).toEqual(["b"]);
        expect(rows().find((row) => row._id === "c")?.status).toBe("played");
        rollback();
        expect(rows().filter((row) => row.status === "playing").map((row) => row._id)).toEqual(["c"]);
        expect(rows().find((row) => row._id === "b")?.status).toBe("pending");
    });
    it("removes a song immediately and restores it in position on failure", () => {
        const { client, rows } = setup();
        const rollback = optimisticallyUpdateRequest(client, "b", "delete");
        expect(rows().map((row) => row._id)).toEqual(["a", "c"]);
        optimisticallyUpdateRequest(client, "a", "vote");
        rollback();
        expect(rows().map((row) => row._id)).toEqual(["a", "b", "c"]);
        expect(rows()[0]?.votes).toBe(2);
    });
    it("completes playing songs immediately and rolls back completion", () => {
        const { client, rows } = setup();
        const rollback = optimisticallyUpdateRequest(client, "c", "played");
        expect(rows().find((row) => row._id === "c")?.completedAt).toBeTruthy();
        rollback();
        expect(rows().find((row) => row._id === "c")?.status).toBe("playing");
    });
    it("optimistically undoes a play swap and rolls back the undo on failure", () => {
        const { client, rows } = setup();
        const playedAt = "2026-02-01T00:00:00.000Z";
        client.setQueryData(requestKeys.byRoom("room"), {
            success: true,
            requests: [
                { ...song("a", 0, "pending") },
                { ...song("target", 1, "playing"), playedAt },
                { ...song("previous", 2, "played"), playedAt: "2026-01-01T00:00:00.000Z", completedAt: playedAt },
            ],
        });
        const rollback = optimisticallyUpdateRequest(client, "target", "undo-playing");
        expect(rows().find((row) => row._id === "target")).toMatchObject({ status: "pending", playedAt: null, completedAt: null });
        expect(rows().find((row) => row._id === "previous")).toMatchObject({ status: "playing", completedAt: null });
        rollback();
        expect(rows().find((row) => row._id === "target")).toMatchObject({ status: "playing", playedAt });
        expect(rows().find((row) => row._id === "previous")).toMatchObject({ status: "played", completedAt: playedAt });
    });
    it("removes a replay row on undo and restores it when undo fails", () => {
        const { client, rows } = setup();
        const playedAt = "2026-02-01T00:00:00.000Z";
        client.setQueryData(requestKeys.byRoom("room"), {
            success: true,
            requests: [
                { ...song("replay", 0, "playing"), replayOf: "original", playedAt },
                { ...song("previous", 1, "played"), playedAt: "2026-01-01T00:00:00.000Z", completedAt: playedAt },
            ],
        });
        const rollback = optimisticallyUpdateRequest(client, "replay", "undo-playing");
        expect(rows().map((row) => row._id)).toEqual(["previous"]);
        expect(rows()[0]).toMatchObject({ status: "playing", completedAt: null });
        rollback();
        expect(rows().find((row) => row._id === "replay")).toMatchObject({ status: "playing", replayOf: "original", playedAt });
        expect(rows().find((row) => row._id === "previous")).toMatchObject({ status: "played", completedAt: playedAt });
    });
    it("ignores stale out-of-order socket updates based on updatedAt unless authoritative", () => {
        const { client, rows } = setup();
        const newer = { ...song("a", 0), votes: 5, updatedAt: new Date(5000).toISOString() };
        const older = { ...song("a", 0), votes: 2, updatedAt: new Date(3000).toISOString() };
        const sameTime = { ...song("a", 0), votes: 6, updatedAt: new Date(5000).toISOString() };

        upsertRequestInRoomCache(client, newer);
        expect(rows().find((row) => row._id === "a")?.votes).toBe(5);

        // Strictly older packet must be ignored
        upsertRequestInRoomCache(client, older);
        expect(rows().find((row) => row._id === "a")?.votes).toBe(5);
        expect(rows().find((row) => row._id === "a")?.updatedAt).toBe(newer.updatedAt);

        // Equal or newer timestamp is applied
        upsertRequestInRoomCache(client, sameTime);
        expect(rows().find((row) => row._id === "a")?.votes).toBe(6);

        // Authoritative mutation response bypasses the timestamp guard
        upsertRequestInRoomCache(client, older, { authoritative: true });
        expect(rows().find((row) => row._id === "a")?.votes).toBe(2);
    });
    it("syncs active-scope and full caches and evicts played/rejected tracks from active scope", () => {
        const client = new QueryClient();
        const allKey = requestKeys.byRoom("room");
        const activeKey = requestKeys.byRoom("room", "active");
        const playedTrack = song("old", 0, "played");
        const queued = { ...song("a", 1, "pending"), updatedAt: new Date(2000).toISOString() };
        const playing = { ...song("c", 2, "playing"), updatedAt: new Date(2000).toISOString() };

        client.setQueryData(allKey, { success: true, requests: [playedTrack, queued, playing] });
        client.setQueryData(activeKey, { success: true, requests: [queued, playing] });

        const allRows = () => client.getQueryData<RequestsResponse>(allKey)!.requests;
        const activeRows = () => client.getQueryData<RequestsResponse>(activeKey)!.requests;

        // Upvote updates both caches and preserves local hasVoted
        optimisticallyUpdateRequest(client, "a", "vote");
        expect(allRows().find((r) => r._id === "a")).toMatchObject({ votes: 2, hasVoted: true });
        expect(activeRows().find((r) => r._id === "a")).toMatchObject({ votes: 2, hasVoted: true });

        // Socket update transitions playing track to played -> removed from active cache, kept in all cache
        upsertRequestInRoomCache(client, { ...playing, status: "played", completedAt: new Date(3000).toISOString(), updatedAt: new Date(3000).toISOString() });
        expect(allRows().find((r) => r._id === "c")?.status).toBe("played");
        expect(activeRows().find((r) => r._id === "c")).toBeUndefined();

        // Stale playing packet must not re-insert into active cache when full cache knows a newer timestamp
        upsertRequestInRoomCache(client, { ...playing, status: "playing", updatedAt: new Date(2500).toISOString() });
        expect(activeRows().find((r) => r._id === "c")).toBeUndefined();

        // Transitioning back to playing (e.g. undo) with newer timestamp re-adds to active cache
        upsertRequestInRoomCache(client, { ...playing, status: "playing", completedAt: null, updatedAt: new Date(4000).toISOString() });
        expect(activeRows().find((r) => r._id === "c")?.status).toBe("playing");

        // Rejected track is also evicted from active cache
        upsertRequestInRoomCache(client, { ...queued, status: "rejected", updatedAt: new Date(5000).toISOString() });
        expect(activeRows().find((r) => r._id === "a")).toBeUndefined();
        expect(allRows().find((r) => r._id === "a")?.status).toBe("rejected");

        // removeRequestFromRoomCache & removeRequestFromCaches clear both scopes
        removeRequestFromRoomCache(client, "room", "c");
        expect(activeRows().find((r) => r._id === "c")).toBeUndefined();
        expect(allRows().find((r) => r._id === "c")).toBeUndefined();

        upsertRequestInRoomCache(client, { ...song("d", 3, "pending"), updatedAt: new Date(6000).toISOString() });
        expect(activeRows().map((r) => r._id)).toEqual(["d"]);
        removeRequestFromCaches(client, "d");
        expect(activeRows()).toEqual([]);
        expect(allRows().find((r) => r._id === "d")).toBeUndefined();
    });
    it("optimistically removes played and demoted tracks from active-only cache and restores them on rollback", () => {
        const client = new QueryClient();
        const activeKey = requestKeys.byRoom("room", "active");
        client.setQueryData(activeKey, { success: true, requests: [song("a", 0, "pending"), song("b", 1, "playing")] });
        const activeRows = () => client.getQueryData<RequestsResponse>(activeKey)!.requests;

        const rollbackPlaying = optimisticallyUpdateRequest(client, "a", "playing");
        expect(activeRows().map((r) => [r._id, r.status])).toEqual([["a", "playing"]]);
        rollbackPlaying();
        expect(activeRows().map((r) => [r._id, r.status])).toEqual([["a", "pending"], ["b", "playing"]]);

        const rollbackPlayed = optimisticallyUpdateRequest(client, "b", "played");
        expect(activeRows().map((r) => r._id)).toEqual(["a"]);
        rollbackPlayed();
        expect(activeRows().map((r) => [r._id, r.status])).toEqual([["a", "pending"], ["b", "playing"]]);

        // Does not create a partial full cache when only active cache is present
        upsertRequestInRoomCache(client, { ...song("c", 2, "pending"), updatedAt: new Date(5000).toISOString() });
        expect(client.getQueryData(requestKeys.byRoom("room"))).toBeUndefined();
        expect(activeRows().map((r) => r._id)).toEqual(["a", "b", "c"]);
    });
});

describe("Local request submission tracking", () => {
    it("matches socket request:created arriving before or after HTTP response", () => {
        resetLocalRequestSubmissions();

        // Case 1: Socket arrives before HTTP response attaches requestId
        const tokenBefore = trackLocalRequestSubmission("room-1", "track-1", 1_000);
        expect(consumeLocalRequestSubmission("room-1", song("req-1", 0, "pending"), 1_050)).toBe(false);
        expect(
            consumeLocalRequestSubmission(
                "room-1",
                { _id: "req-1", track: { ...song("req-1", 0).track, spotifyTrackId: "track-1" } },
                1_050
            )
        ).toBe(true);
        // Consumed once only
        expect(
            consumeLocalRequestSubmission(
                "room-1",
                { _id: "req-1", track: { ...song("req-1", 0).track, spotifyTrackId: "track-1" } },
                1_060
            )
        ).toBe(false);
        attachLocalRequestId(tokenBefore, "req-1"); // safe no-op after consumption

        // Case 2: HTTP response attaches requestId before socket arrives
        const tokenAfter = trackLocalRequestSubmission("room-1", "track-2", 2_000);
        attachLocalRequestId(tokenAfter, "req-2");
        expect(
            consumeLocalRequestSubmission(
                "room-1",
                { _id: "req-other", track: { ...song("req-other", 0).track, spotifyTrackId: "track-2" } },
                2_050
            )
        ).toBe(false);
        expect(
            consumeLocalRequestSubmission(
                "room-1",
                { _id: "req-2", track: { ...song("req-2", 0).track, spotifyTrackId: "track-2" } },
                2_060
            )
        ).toBe(true);
    });

    it("clears failed submissions and expires stale entries", () => {
        resetLocalRequestSubmissions();

        const failedToken = trackLocalRequestSubmission("room-1", "track-3", 1_000);
        clearLocalRequestSubmission(failedToken);
        expect(
            consumeLocalRequestSubmission(
                "room-1",
                { _id: "req-3", track: { ...song("req-3", 0).track, spotifyTrackId: "track-3" } },
                1_050
            )
        ).toBe(false);

        trackLocalRequestSubmission("room-1", "track-4", 1_000);
        expect(
            consumeLocalRequestSubmission(
                "room-1",
                { _id: "req-4", track: { ...song("req-4", 0).track, spotifyTrackId: "track-4" } },
                20_000
            )
        ).toBe(false);
    });
});

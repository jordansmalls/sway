import { getSpotifyTrack, SpotifyError } from "./spotify-client.js";
import { createSpotifyLink, createSpotifyUriLink } from "../utils/formatters/format.spotify.js";

type ClientTrack = {
    id: string;
    name?: unknown;
    artist?: unknown;
    albumImage?: unknown;
    duration_ms?: unknown;
    releaseYear?: unknown;
    previewUrl?: unknown;
};
function boundedText(value: unknown, max: number) {
    return typeof value === "string" ? value.trim().slice(0, max) : "";
}
function artwork(value: unknown) {
    if (typeof value !== "string" || value.length > 2048) return undefined;
    try { return ["http:", "https:"].includes(new URL(value).protocol) ? value : undefined; }
    catch { return undefined; }
}
function validPreviewUrl(value: unknown): string | null {
    return artwork(value) ?? null;
}
function validDurationMs(value: unknown) {
    return typeof value === "number" && Number.isFinite(value) && value > 0
        ? Math.round(value)
        : undefined;
}
function validReleaseYear(value: unknown) {
    const maxYear = new Date().getFullYear() + 1;
    if (typeof value === "number" && Number.isInteger(value) && value >= 1900 && value <= maxYear) {
        return value;
    }
    if (typeof value === "string") {
        const match = value.trim().match(/^(\d{4})/);
        if (match) {
            const year = Number(match[1]);
            if (year >= 1900 && year <= maxYear) return year;
        }
    }
    return undefined;
}

export async function resolveRequestTrack(track: ClientTrack) {
    let title: string;
    let artist: string;
    let albumArtUrl: string | undefined;
    // Only Spotify's answer counts; undefined means it couldn't be checked.
    let explicit: boolean | undefined;
    let durationMs: number | undefined;
    let releaseYear: number | undefined;
    let previewUrl: string | null = null;
    try {
        const canonical = await getSpotifyTrack(track.id);
        title = boundedText(canonical.name, 200);
        artist = boundedText(canonical.artist, 200);
        albumArtUrl = artwork(canonical.albumImage);
        explicit = canonical.explicit;
        durationMs = validDurationMs(canonical.duration_ms) ?? validDurationMs(track.duration_ms);
        releaseYear = validReleaseYear(canonical.releaseYear) ?? validReleaseYear(track.releaseYear);
        previewUrl = validPreviewUrl(canonical.previewUrl);
    } catch (error) {
        if (!(error instanceof SpotifyError) || ![429, 503].includes(error.status)) throw error;
        // A provider outage must not stop the queue during a set.
        title = boundedText(track.name, 200);
        artist = boundedText(track.artist, 200);
        albumArtUrl = artwork(track.albumImage);
        durationMs = validDurationMs(track.duration_ms);
        releaseYear = validReleaseYear(track.releaseYear);
        previewUrl = validPreviewUrl(track.previewUrl);
    }
    if (!title || !artist) throw Object.assign(new Error("Please provide a track title and artist."), { status: 400, expose: true });
    return {
        spotifyTrackId: track.id,
        title,
        artist,
        albumArtUrl,
        previewUrl,
        spotifyLink: createSpotifyLink(track.id),
        spotifyURI: createSpotifyUriLink(track.id),
        ...(explicit === undefined ? {} : { explicit }),
        ...(durationMs === undefined ? {} : { durationMs }),
        ...(releaseYear === undefined ? {} : { releaseYear }),
    };
}

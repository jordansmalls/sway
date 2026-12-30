import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import request from "supertest";
import { app } from "../src/app";
import { clearSpotifyImageCache, MAX_IMAGE_BYTES } from "../src/controllers/media.controller";

const SAMPLE_JPEG_BYTES = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
const SAMPLE_PNG_BYTES = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);

describe("Media Proxy API — GET /api/media/spotify-image", () => {
    beforeEach(() => {
        clearSpotifyImageCache();
        vi.restoreAllMocks();
    });

    afterEach(() => {
        clearSpotifyImageCache();
        vi.restoreAllMocks();
    });

    describe("SSRF & URL validation rejections", () => {
        const rejectedCases: Array<{ name: string; query?: string }> = [
            { name: "missing url query parameter" },
            { name: "empty url query parameter", query: "" },
            { name: "malformed url", query: "not-a-valid-url" },
            { name: "insecure http scheme on Spotify CDN", query: "http://i.scdn.co/image/ab67616d0000b273123456" },
            { name: "localhost target", query: "https://localhost/secret" },
            { name: "loopback IPv4 target", query: "https://127.0.0.1/admin" },
            { name: "AWS/cloud metadata IP target", query: "https://169.254.169.254/latest/meta-data/" },
            { name: "non-Spotify domain", query: "https://example.com/cover.jpg" },
            { name: "spoofed subdomain of Spotify CDN", query: "https://evil.i.scdn.co/image/abc" },
            { name: "suffix-spoofed Spotify CDN domain", query: "https://i.scdn.co.evil.com/image/abc" },
            { name: "credentials in URL (username & password)", query: "https://user:pass@i.scdn.co/image/abc" },
            { name: "username only in URL", query: "https://user@i.scdn.co/image/abc" },
            { name: "non-default HTTPS port", query: "https://i.scdn.co:8443/image/abc" },
            { name: "file protocol", query: "file:///etc/passwd" },
        ];

        for (const testCase of rejectedCases) {
            it(`rejects ${testCase.name} with 400 and never fetches upstream`, async () => {
                const fetchSpy = vi.spyOn(globalThis, "fetch");

                const req = request(app).get("/api/media/spotify-image");
                const res = testCase.query === undefined ? await req : await req.query({ url: testCase.query });

                expect(res.status).toBe(400);
                expect(res.body).toMatchObject({
                    success: false,
                    error: "Invalid image URL",
                });
                expect(typeof res.body.message).toBe("string");
                expect(fetchSpy).not.toHaveBeenCalled();
            });
        }
    });

    describe("Valid Spotify CDN fetches & caching", () => {
        it("proxies a valid i.scdn.co image with CORS-safe headers and caches subsequent requests", async () => {
            const targetUrl = "https://i.scdn.co/image/ab67616d0000b273a1b2c3d4";
            const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
                new Response(SAMPLE_JPEG_BYTES, {
                    status: 200,
                    headers: {
                        "content-type": "image/jpeg; charset=binary",
                        "content-length": String(SAMPLE_JPEG_BYTES.byteLength),
                    },
                })
            );

            const firstRes = await request(app)
                .get("/api/media/spotify-image")
                .query({ url: targetUrl });

            expect(firstRes.status).toBe(200);
            expect(firstRes.headers["content-type"]).toContain("image/jpeg");
            expect(firstRes.headers["cache-control"]).toBe("public, max-age=86400, immutable");
            expect(firstRes.headers["cross-origin-resource-policy"]).toBe("cross-origin");
            expect(Buffer.from(firstRes.body)).toEqual(SAMPLE_JPEG_BYTES);

            expect(fetchSpy).toHaveBeenCalledTimes(1);
            const [calledUrl, init] = fetchSpy.mock.calls[0]!;
            expect(calledUrl).toBe(targetUrl);
            expect(init?.redirect).toBe("error");
            expect(init?.signal).toBeInstanceOf(AbortSignal);

            // Second request should be served from in-memory LRU cache without another upstream fetch
            const secondRes = await request(app)
                .get("/api/media/spotify-image")
                .query({ url: targetUrl });

            expect(secondRes.status).toBe(200);
            expect(secondRes.headers["content-type"]).toContain("image/jpeg");
            expect(secondRes.headers["cache-control"]).toBe("public, max-age=86400, immutable");
            expect(secondRes.headers["cross-origin-resource-policy"]).toBe("cross-origin");
            expect(Buffer.from(secondRes.body)).toEqual(SAMPLE_JPEG_BYTES);
            expect(fetchSpy).toHaveBeenCalledTimes(1);
        });

        it("accepts all allowlisted Spotify CDN hosts", async () => {
            const allowedUrls = [
                "https://mosaic.scdn.co/640/abc123",
                "https://image-cdn-ak.spotifycdn.com/image/abc123",
                "https://image-cdn-fa.spotifycdn.com/image/abc123",
            ];

            const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
                new Response(SAMPLE_PNG_BYTES, {
                    status: 200,
                    headers: { "content-type": "image/png" },
                })
            );

            for (const url of allowedUrls) {
                const res = await request(app)
                    .get("/api/media/spotify-image")
                    .query({ url });

                expect(res.status).toBe(200);
                expect(res.headers["content-type"]).toContain("image/png");
                expect(Buffer.from(res.body)).toEqual(SAMPLE_PNG_BYTES);
            }

            expect(fetchSpy).toHaveBeenCalledTimes(allowedUrls.length);
        });
    });

    describe("Upstream response hardening", () => {
        it("rejects non-image upstream content types (e.g. text/html) with 502", async () => {
            vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
                new Response("<html>not an image</html>", {
                    status: 200,
                    headers: { "content-type": "text/html" },
                })
            );

            const res = await request(app)
                .get("/api/media/spotify-image")
                .query({ url: "https://i.scdn.co/image/not-image" });

            expect(res.status).toBe(502);
            expect(res.body).toMatchObject({ success: false });
        });

        it("rejects image/svg+xml to prevent active content proxying", async () => {
            vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
                new Response("<svg><script>alert(1)</script></svg>", {
                    status: 200,
                    headers: { "content-type": "image/svg+xml" },
                })
            );

            const res = await request(app)
                .get("/api/media/spotify-image")
                .query({ url: "https://i.scdn.co/image/vector" });

            expect(res.status).toBe(502);
            expect(res.body).toMatchObject({ success: false });
        });

        it("rejects upstream images exceeding the 2 MiB size cap", async () => {
            const oversized = Buffer.alloc(MAX_IMAGE_BYTES + 1, 0xaa);
            vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
                new Response(oversized, {
                    status: 200,
                    headers: { "content-type": "image/jpeg" },
                })
            );

            const res = await request(app)
                .get("/api/media/spotify-image")
                .query({ url: "https://i.scdn.co/image/huge-cover" });

            expect(res.status).toBe(502);
            expect(res.body).toMatchObject({
                success: false,
                error: "Image too large",
            });
        });

        it("returns 502 when upstream redirects or fails network fetch", async () => {
            vi.spyOn(globalThis, "fetch").mockRejectedValueOnce(new TypeError("redirect mode is set to error"));

            const res = await request(app)
                .get("/api/media/spotify-image")
                .query({ url: "https://i.scdn.co/image/redirect-attempt" });

            expect(res.status).toBe(502);
            expect(res.body).toMatchObject({ success: false });
        });

        it("returns 504 when upstream fetch times out", async () => {
            const timeoutErr = new DOMException("The operation timed out.", "TimeoutError");
            vi.spyOn(globalThis, "fetch").mockRejectedValueOnce(timeoutErr);

            const res = await request(app)
                .get("/api/media/spotify-image")
                .query({ url: "https://i.scdn.co/image/slow-cover" });

            expect(res.status).toBe(504);
            expect(res.body).toMatchObject({
                success: false,
                error: "Upstream timeout",
            });
        });
    });
});

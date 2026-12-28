import express from "express";
const router = express.Router();
import {
    searchTracks,
    fetchArtistTopTracks,
    fetchTrackDetails,
} from "../controllers/spotify.controller";
import { vibeSearchTracks } from "../controllers/vibe-search.controller";
import { ensureGuestId } from "../middlewares/guest.middleware";
import { spotifyGuestLimiter, spotifyIpLimiter } from "../middlewares/rate-limiters/spotify.limiter";
import { vibeSearchIpLimiter } from "../middlewares/rate-limiters/vibe-search.limiter";

// One budget per guest across all catalog routes; the IP check runs first so cookie-clearing scripts still hit a ceiling.
router.use(spotifyIpLimiter, ensureGuestId, spotifyGuestLimiter);

/**
 * @desc    Search Spotify for Tracks
 * @route   GET /api/spotify/search
 * @access  PUBLIC
 */
router.get("/search", searchTracks);

/**
 * @desc    AI-assisted Vibe Search resolved via cached Spotify catalog lookups
 * @route   POST /api/spotify/vibe-search
 * @access  PUBLIC
 */
router.post("/vibe-search", vibeSearchIpLimiter, vibeSearchTracks);

/**
 * @desc    Fetch Track Details
 * @route   GET /api/spotify/tracks/:id
 * @access  PUBLIC
 */
router.get("/tracks/:id", fetchTrackDetails);

/**
 * @desc    Fetch Artist's Top Tracks
 * @route   GET /api/spotify/artists/:id/top-tracks
 * @access  PUBLIC
 */
router.get("/artists/:id/top-tracks", fetchArtistTopTracks);

export default router;

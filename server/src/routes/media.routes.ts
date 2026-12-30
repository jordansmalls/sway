import express from "express";
import { proxySpotifyImage } from "../controllers/media.controller";
import { roomReadLimiter } from "../middlewares/rate-limiters/room-read.limiter";

const router = express.Router();

/**
 * @desc    Proxy Spotify CDN album artwork for CORS-safe canvas rendering
 * @route   GET /api/media/spotify-image
 * @access  PUBLIC (rate limited)
 */
router.get("/spotify-image", roomReadLimiter, proxySpotifyImage);

export default router;

import express from "express";
import {
    createTracklist,
    createTracklistFromCrate,
    createTracklistFromRoom,
    deleteTracklist,
    getOwnRoomTracklists,
    getOwnTracklists,
    getPublicTracklists,
    getTracklist,
    updateTracklist,
} from "../controllers/tracklist.controller";
import { optionalProtect, protect } from "../middlewares/auth.middleware";
import { djLimiter } from "../middlewares/rate-limiters/dj.limiter";
import { publicReadLimiter } from "../middlewares/rate-limiters/public-read.limiter";

const router = express.Router();

router.post("/", protect, djLimiter, createTracklist);
router.post("/from-room/:roomId", protect, djLimiter, createTracklistFromRoom);
router.post("/from-crate/:crateId", protect, djLimiter, createTracklistFromCrate);
router.get("/", protect, djLimiter, getOwnTracklists);
// Keep named routes before the parameter route.
router.get("/rooms", protect, djLimiter, getOwnRoomTracklists);
router.get("/public", publicReadLimiter, getPublicTracklists);
router.get("/:tracklistId", publicReadLimiter, optionalProtect, getTracklist);
router.patch("/:tracklistId", protect, djLimiter, updateTracklist);
router.delete("/:tracklistId", protect, djLimiter, deleteTracklist);

export default router;

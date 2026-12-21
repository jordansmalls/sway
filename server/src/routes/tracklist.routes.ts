import express from "express";
import { createTracklist, deleteTracklist, getOwnTracklists, getPublicTracklists, getTracklist, updateTracklist } from "../controllers/tracklist.controller";
import { optionalProtect, protect } from "../middlewares/auth.middleware";
import { djLimiter } from "../middlewares/rate-limiters/dj.limiter";
import { publicReadLimiter } from "../middlewares/rate-limiters/public-read.limiter";

const router = express.Router();

router.post("/", protect, djLimiter, createTracklist);
router.get("/", protect, djLimiter, getOwnTracklists);
// Keep the named public route before the parameter route.
router.get("/public", publicReadLimiter, getPublicTracklists);
router.get("/:tracklistId", publicReadLimiter, optionalProtect, getTracklist);
router.patch("/:tracklistId", protect, djLimiter, updateTracklist);
router.delete("/:tracklistId", protect, djLimiter, deleteTracklist);

export default router;

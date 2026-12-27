import express from "express";
import { protect } from "../middlewares/auth.middleware";
import { djLimiter } from "../middlewares/rate-limiters/dj.limiter";
import {
    fetchAccountPlans,
    fetchAccountUsageSummary,
} from "../controllers/usage.controller";

const router = express.Router();

/**
 * @desc    Get authenticated account's usage summary, limits, and bar-graph time series
 * @route   GET /api/usage/summary
 * @access  PRIVATE
 */
router.get("/summary", protect, djLimiter, fetchAccountUsageSummary);

/**
 * @desc    Get plan catalog and current account tier
 * @route   GET /api/usage/plans
 * @access  PRIVATE
 */
router.get("/plans", protect, djLimiter, fetchAccountPlans);

export default router;

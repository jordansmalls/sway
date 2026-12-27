import type { Request as ExpressRequest, Response } from "express";
import { PLANS_LIST, isPaymentsEnabled, resolvePlanDefinition } from "../config/plans";
import {
    getAccountUsageSummary,
    isUsageChartRange,
    type UsageChartRange,
} from "../services/usage.service";

/**
 * @desc    Fetch the authenticated account's plan, quotas, AI usage window, and daily bar-graph data
 * @route   GET /api/usage/summary?range=7d|14d|30d
 * @access  PRIVATE
 */
export const fetchAccountUsageSummary = async (req: ExpressRequest, res: Response) => {
    const rawRange = req.query.range;
    const range: UsageChartRange =
        rawRange === undefined ? "30d" : isUsageChartRange(rawRange) ? rawRange : "30d";

    if (rawRange !== undefined && !isUsageChartRange(rawRange)) {
        return res.status(400).json({
            success: false,
            error: "Invalid range",
            message: "Range must be one of: 7d, 14d, or 30d.",
        });
    }

    try {
        const usage = await getAccountUsageSummary(req.user!._id, range);
        return res.status(200).json({
            success: true,
            usage,
        });
    } catch (err) {
        req.log.error({ err }, "There was an error loading account usage summary");
        return res.status(500).json({
            success: false,
            error: "Internal Server Error",
            message: "We're having trouble loading your account usage right now. Please try again soon.",
        });
    }
};

/**
 * @desc    List available account plans and limits (payment-ready catalog)
 * @route   GET /api/usage/plans
 * @access  PRIVATE
 */
export const fetchAccountPlans = async (req: ExpressRequest, res: Response) => {
    try {
        const currentPlan = resolvePlanDefinition(req.user?.plan);
        return res.status(200).json({
            success: true,
            currentPlanId: currentPlan.id,
            paymentsEnabled: isPaymentsEnabled(),
            plans: PLANS_LIST.map((plan) => ({
                ...plan,
                isCurrent: plan.id === currentPlan.id,
            })),
        });
    } catch (err) {
        req.log.error({ err }, "There was an error loading account plans");
        return res.status(500).json({
            success: false,
            error: "Internal Server Error",
            message: "We're having trouble loading plans right now. Please try again soon.",
        });
    }
};

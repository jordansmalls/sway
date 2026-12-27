import mongoose from "mongoose";
import User from "../models/user.model";
import { enrichLog, trackEvent } from "../config/logger";
import {
    DeepInsightsCooldownError,
    DeepInsightsInFlightError,
    generateDeepInsightsForUser,
    getDeepInsightsReportById,
    getLatestDeepInsightsForUser,
} from "../services/deep-insights.service";

async function resolveAuthorizedAnalyticsTarget(req: any, res: any): Promise<any | null> {
    const { userId } = req.params;

    if (!userId || !mongoose.Types.ObjectId.isValid(userId)) {
        res.status(400).json({
            success: false,
            error: "Invalid Credentials: invalid user ID",
            message: "We're having trouble, please try again.",
        });
        return null;
    }

    if (req.user._id.toString() === userId) {
        return req.user._id;
    }

    const user = await User.findById(userId).select("_id").lean();
    if (!user) {
        res.status(404).json({
            success: false,
            error: "Resource not found",
            message: "User not found.",
        });
        return null;
    }

    if (!req.user.admin) {
        res.status(403).json({
            success: false,
            error: "Forbidden: not authorized",
            message: "You are not authorized to view these analytics.",
        });
        return null;
    }

    return user._id;
}

/**
 * @desc    Fetch the latest weekly Deep Insights report, history, and cooldown state
 * @route   GET /api/analytics/:userId/deep-insights
 * @access  PRIVATE
 */
export const getDeepInsights = async (req: any, res: any) => {
    try {
        const targetUserId = await resolveAuthorizedAnalyticsTarget(req, res);
        if (!targetUserId) return;

        const data = await getLatestDeepInsightsForUser(targetUserId);
        return res.status(200).json({
            success: true,
            ...data,
        });
    } catch (err) {
        req.log.error({ err }, "Failed to fetch weekly deep insights");
        return res.status(500).json({
            success: false,
            error: "Internal Server Error",
            message: "We're having trouble loading your deep insights right now.",
        });
    }
};

/**
 * @desc    Fetch a specific historical weekly Deep Insights report by ID
 * @route   GET /api/analytics/:userId/deep-insights/:reportId
 * @access  PRIVATE
 */
export const getDeepInsightsById = async (req: any, res: any) => {
    try {
        const targetUserId = await resolveAuthorizedAnalyticsTarget(req, res);
        if (!targetUserId) return;

        const { reportId } = req.params;
        if (!reportId || !mongoose.Types.ObjectId.isValid(reportId)) {
            return res.status(400).json({
                success: false,
                error: "Invalid report ID",
                message: "The requested insights report ID is invalid.",
            });
        }

        const report = await getDeepInsightsReportById(targetUserId, reportId);
        if (!report) {
            return res.status(404).json({
                success: false,
                error: "Resource not found",
                message: "Insights report not found.",
            });
        }

        return res.status(200).json({
            success: true,
            report,
        });
    } catch (err) {
        req.log.error({ err }, "Failed to fetch deep insights report by ID");
        return res.status(500).json({
            success: false,
            error: "Internal Server Error",
            message: "We're having trouble loading that insights snapshot.",
        });
    }
};

/**
 * @desc    Generate a new Weekly Deep Insights report (once every 7 days in production)
 * @route   POST /api/analytics/:userId/deep-insights/generate
 * @access  PRIVATE
 */
export const generateDeepInsights = async (req: any, res: any) => {
    try {
        const targetUserId = await resolveAuthorizedAnalyticsTarget(req, res);
        if (!targetUserId) return;

        const result = await generateDeepInsightsForUser(targetUserId);

        enrichLog({
            deepInsightsReportId: result.report._id,
            deepInsightsAiStatus: result.report.aiStatus,
            deepInsightsRoomsAnalyzed: result.report.window.totalRoomsAnalyzed,
            deepInsightsRequestsAnalyzed: result.report.window.totalRequestsAnalyzed,
        });

        trackEvent("deep_insights_generated", {
            reportId: result.report._id,
            aiStatus: result.report.aiStatus,
            roomsAnalyzed: result.report.window.totalRoomsAnalyzed,
            requestsAnalyzed: result.report.window.totalRequestsAnalyzed,
            overallScore: result.report.metrics.overview.scorecard.overall,
            archetypeId: result.report.metrics.overview.archetype.id,
        });

        return res.status(201).json({
            success: true,
            report: result.report,
            cooldown: result.cooldown,
            aiConfigured: result.aiConfigured,
            aiAllowance: result.aiAllowance,
        });
    } catch (err) {
        if (err instanceof DeepInsightsCooldownError) {
            return res.status(err.statusCode).json({
                success: false,
                error: "Weekly limit reached",
                code: err.code,
                message: err.message,
                cooldown: err.cooldown,
                latestReportId: err.latestReportId,
            });
        }

        if (err instanceof DeepInsightsInFlightError) {
            return res.status(err.statusCode).json({
                success: false,
                error: "Generation in progress",
                code: err.code,
                message: err.message,
            });
        }

        req.log.error({ err }, "Failed to generate weekly deep insights");
        return res.status(500).json({
            success: false,
            error: "Internal Server Error",
            message: "We couldn't generate your deep insights report right now. Please try again.",
        });
    }
};

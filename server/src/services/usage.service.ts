import mongoose, { type Types } from "mongoose";
import {
    AI_FEATURE_CATALOG,
    AI_FEATURES_LIST,
    PLANS_LIST,
    isPaymentsEnabled,
    resolvePlanDefinition,
    type AiFeatureKey,
    type BillingProvider,
    type BillingStatus,
    type PlanDefinition,
    type PlanId,
} from "../config/plans";
import { trackEvent } from "../config/logger";
import Room from "../models/room.model";
import RoomRecap from "../models/room-recap.model";
import UsageEvent, {
    type UsageEventCategory,
    type UsageEventStatus,
    type UsageEventType,
    type UsageTokenCounts,
} from "../models/usage-event.model";
import User from "../models/user.model";

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

export const USAGE_CHART_RANGES = ["7d", "14d", "30d"] as const;
export type UsageChartRange = (typeof USAGE_CHART_RANGES)[number];

export type QuotaStatus = "ok" | "warning" | "exceeded";

export interface BillingWindowInfo {
    start: string;
    end: string;
    daysTotal: number;
    daysElapsed: number;
    daysRemaining: number;
    percentElapsed: number;
    source: "billing_period" | "calendar_month";
}

export interface AiRollingWindowInfo {
    days: number;
    hours: number;
    start: string;
    end: string;
    nextCreditRefreshAt: string | null;
    refreshInHours: number | null;
}

export interface QuotaMetric {
    used: number;
    limit: number | null;
    remaining: number | null;
    percentUsed: number;
    unlimited: boolean;
    status: QuotaStatus;
}

export interface RoomQuotaMetric extends QuotaMetric {
    activeRooms: number;
    maxActiveRooms: number;
}

export interface AiCreditsQuotaMetric extends QuotaMetric {
    tokensUsed: number;
    inputTokens: number;
    outputTokens: number;
    dailyAverage: number;
    projectedWindowTotal: number;
    projectedToExceed: boolean;
}

export interface AiFeatureAllowanceItem {
    key: AiFeatureKey;
    label: string;
    description: string;
    creditsPerRun: number;
    estimatedTokensPerRun: number;
    status: "live" | "coming_soon";
    runsUsedInWindow: number;
    creditsUsedInWindow: number;
    remainingRunsInWindow: number | null;
}

export interface DailyUsageBucket {
    date: string;
    roomsCreated: number;
    insightsCreated: number;
    aiCreditsUsed: number;
    tokensUsed: number;
}

export interface RecentUsageEventItem {
    id: string;
    type: UsageEventType;
    category: UsageEventCategory;
    credits: number;
    tokensTotal: number;
    model: string | null;
    resourceId: string | null;
    resourceLabel: string | null;
    status: UsageEventStatus;
    planAtEvent: PlanId;
    createdAt: string;
}

export interface AccountUsageSummary {
    plan: PlanDefinition;
    billing: {
        status: BillingStatus;
        provider: BillingProvider;
        cancelAtPeriodEnd: boolean;
        currentPeriodStart: string | null;
        currentPeriodEnd: string | null;
        paymentsEnabled: boolean;
    };
    billingWindow: BillingWindowInfo;
    aiWindow: AiRollingWindowInfo;
    quotas: {
        rooms: RoomQuotaMetric;
        aiInsights: QuotaMetric;
        aiCredits: AiCreditsQuotaMetric;
    };
    featureAllowance: AiFeatureAllowanceItem[];
    range: UsageChartRange;
    dailySeries: DailyUsageBucket[];
    recentEvents: RecentUsageEventItem[];
    plans: Array<PlanDefinition & { isCurrent: boolean }>;
}

export interface RoomAllowanceCheck {
    allowed: boolean;
    used: number;
    limit: number | null;
    remaining: number | null;
    plan: PlanId;
    resetAt: string;
    message?: string;
}

export interface AiAllowanceCheck {
    allowed: boolean;
    feature: AiFeatureKey;
    plan: PlanId;
    creditsRequired: number;
    creditsUsed: number;
    creditsLimit: number | null;
    creditsRemaining: number | null;
    insightsUsed: number;
    insightsLimit: number | null;
    insightsRemaining: number | null;
    resetAt: string;
    reason?: string;
}

export interface UserBillingSnapshot {
    plan?: string | null;
    billing?: {
        status?: BillingStatus | null;
        provider?: BillingProvider | null;
        currentPeriodStart?: Date | string | null;
        currentPeriodEnd?: Date | string | null;
        cancelAtPeriodEnd?: boolean | null;
    } | null;
}

export function isUsageChartRange(value: unknown): value is UsageChartRange {
    return typeof value === "string" && (USAGE_CHART_RANGES as readonly string[]).includes(value);
}

export function computeQuotaMetric(used: number, limit: number | null): QuotaMetric {
    const safeUsed = Math.max(0, Math.round(used));
    if (limit === null) {
        return {
            used: safeUsed,
            limit: null,
            remaining: null,
            percentUsed: 0,
            unlimited: true,
            status: "ok",
        };
    }

    const safeLimit = Math.max(0, limit);
    const remaining = Math.max(0, safeLimit - safeUsed);
    const percentUsed =
        safeLimit > 0 ? Math.min(100, Math.round((safeUsed / safeLimit) * 100)) : 100;
    const status: QuotaStatus =
        safeUsed >= safeLimit ? "exceeded" : percentUsed >= 80 ? "warning" : "ok";

    return {
        used: safeUsed,
        limit: safeLimit,
        remaining,
        percentUsed,
        unlimited: false,
        status,
    };
}

export function resolveBillingWindow(
    user: UserBillingSnapshot | null | undefined,
    now: Date = new Date(),
): { start: Date; end: Date; info: BillingWindowInfo } {
    const rawStart = user?.billing?.currentPeriodStart
        ? new Date(user.billing.currentPeriodStart)
        : null;
    const rawEnd = user?.billing?.currentPeriodEnd
        ? new Date(user.billing.currentPeriodEnd)
        : null;

    let start: Date;
    let end: Date;
    let source: "billing_period" | "calendar_month";

    if (
        rawStart &&
        rawEnd &&
        Number.isFinite(rawStart.getTime()) &&
        Number.isFinite(rawEnd.getTime()) &&
        rawEnd.getTime() > rawStart.getTime() &&
        now.getTime() >= rawStart.getTime() &&
        now.getTime() < rawEnd.getTime()
    ) {
        start = rawStart;
        end = rawEnd;
        source = "billing_period";
    } else {
        start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 0, 0, 0, 0));
        end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1, 0, 0, 0, 0));
        source = "calendar_month";
    }

    const totalMs = Math.max(DAY_MS, end.getTime() - start.getTime());
    const elapsedMs = Math.max(0, Math.min(totalMs, now.getTime() - start.getTime()));
    const daysTotal = Math.max(1, Math.round(totalMs / DAY_MS));
    const daysElapsed = Math.max(1, Math.min(daysTotal, Math.ceil(elapsedMs / DAY_MS)));
    const daysRemaining = Math.max(0, Math.ceil((end.getTime() - now.getTime()) / DAY_MS));
    const percentElapsed = Math.min(100, Math.round((elapsedMs / totalMs) * 100));

    return {
        start,
        end,
        info: {
            start: start.toISOString(),
            end: end.toISOString(),
            daysTotal,
            daysElapsed,
            daysRemaining,
            percentElapsed,
            source,
        },
    };
}

export function resolveAiRollingWindow(
    plan: PlanDefinition,
    now: Date = new Date(),
): { start: Date; end: Date; days: number; hours: number } {
    const days = Math.max(1, plan.limits.aiWindowDays);
    const hours = days * 24;
    const end = new Date(now);
    const start = new Date(now.getTime() - days * DAY_MS);
    return { start, end, days, hours };
}

function toUtcDateKey(date: Date): string {
    return date.toISOString().slice(0, 10);
}

function startOfUtcDay(date: Date): Date {
    return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}

function featureKeyToEventType(feature: AiFeatureKey): UsageEventType {
    if (feature === "recap_ai_insight") return "ai_recap_insight";
    if (feature === "deep_weekly_insight") return "ai_deep_weekly_insight";
    return feature;
}

function eventTypeToFeatureKey(type: UsageEventType): AiFeatureKey | null {
    if (type === "ai_recap_insight") return "recap_ai_insight";
    if (type === "ai_deep_weekly_insight") return "deep_weekly_insight";
    if (type === "ai_setlist_builder") return "ai_setlist_builder";
    if (type === "ai_crowd_pulse") return "ai_crowd_pulse";
    return null;
}

function isAiInsightEventType(type: UsageEventType): boolean {
    return type === "ai_recap_insight" || type === "ai_deep_weekly_insight";
}

function isAiInsightFeatureKey(feature: AiFeatureKey): boolean {
    return feature === "recap_ai_insight" || feature === "deep_weekly_insight";
}

interface CountedUsageEntry {
    resourceId: string | null;
    createdAt: Date;
    credits: number;
    tokens: UsageTokenCounts;
    type: UsageEventType;
}

/**
 * Collects completed room creation entries in [start, end), deduplicating UsageEvent records
 * with legacy Room records (created before UsageEvent tracking) by room ID.
 */
async function collectRoomUsageEntries(
    userId: Types.ObjectId,
    start: Date,
    end: Date,
): Promise<CountedUsageEntry[]> {
    const [events, rooms] = await Promise.all([
        UsageEvent.find({
            userId,
            type: "room_created",
            status: "completed",
            createdAt: { $gte: start, $lt: end },
        })
            .select("resourceId createdAt")
            .lean(),
        Room.find({
            roomCreator: userId,
            createdAt: { $gte: start, $lt: end },
        })
            .select("_id createdAt")
            .lean(),
    ]);

    const seenIds = new Set<string>();
    const entries: CountedUsageEntry[] = [];

    for (const ev of events) {
        const key = ev.resourceId ? String(ev.resourceId) : null;
        if (key) seenIds.add(key);
        entries.push({
            resourceId: key,
            createdAt: ev.createdAt ? new Date(ev.createdAt) : start,
            credits: 0,
            tokens: { input: 0, output: 0, total: 0 },
            type: "room_created",
        });
    }

    for (const room of rooms) {
        const key = String(room._id);
        if (seenIds.has(key)) continue;
        seenIds.add(key);
        entries.push({
            resourceId: key,
            createdAt: room.createdAt ? new Date(room.createdAt) : start,
            credits: 0,
            tokens: { input: 0, output: 0, total: 0 },
            type: "room_created",
        });
    }

    return entries;
}

/**
 * Collects completed AI usage entries in [start, end), including any legacy ready RoomRecaps
 * that were generated before UsageEvent tracking existed.
 */
async function collectAiUsageEntries(
    userId: Types.ObjectId,
    start: Date,
    end: Date,
    inclusiveEnd = false,
): Promise<CountedUsageEntry[]> {
    const timeFilter = inclusiveEnd ? { $gte: start, $lte: end } : { $gte: start, $lt: end };
    const [events, userRoomIds] = await Promise.all([
        UsageEvent.find({
            userId,
            category: "ai",
            status: "completed",
            createdAt: timeFilter,
        })
            .select("type resourceId credits tokens createdAt")
            .lean(),
        Room.find({ roomCreator: userId }).distinct("_id"),
    ]);

    const legacyRecaps = userRoomIds.length
        ? await RoomRecap.find({
              roomId: { $in: userRoomIds },
              aiStatus: "ready",
              updatedAt: timeFilter,
          })
              .select("roomId updatedAt generatedAt")
              .lean()
        : [];

    const seenRecapRoomIds = new Set<string>();
    const entries: CountedUsageEntry[] = [];

    for (const ev of events) {
        const resourceId = ev.resourceId ? String(ev.resourceId) : null;
        if (ev.type === "ai_recap_insight" && resourceId) {
            seenRecapRoomIds.add(resourceId);
        }
        entries.push({
            resourceId,
            createdAt: ev.createdAt ? new Date(ev.createdAt) : start,
            credits: typeof ev.credits === "number" && ev.credits > 0 ? ev.credits : 0,
            tokens: {
                input: ev.tokens?.input ?? 0,
                output: ev.tokens?.output ?? 0,
                total: ev.tokens?.total ?? 0,
            },
            type: ev.type,
        });
    }

    const recapCredits = AI_FEATURE_CATALOG.recap_ai_insight.creditsPerRun;
    for (const recap of legacyRecaps) {
        const key = String(recap.roomId);
        if (seenRecapRoomIds.has(key)) continue;
        seenRecapRoomIds.add(key);
        const ts = recap.updatedAt ?? recap.generatedAt ?? start;
        entries.push({
            resourceId: key,
            createdAt: new Date(ts),
            credits: recapCredits,
            tokens: { input: 0, output: 0, total: 0 },
            type: "ai_recap_insight",
        });
    }

    entries.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
    return entries;
}

export async function recordUsageEvent(params: {
    userId: Types.ObjectId | string;
    type: UsageEventType;
    category: UsageEventCategory;
    credits?: number;
    tokens?: Partial<UsageTokenCounts>;
    model?: string | null;
    resourceId?: string | null;
    resourceLabel?: string | null;
    status?: UsageEventStatus;
    planAtEvent?: PlanId;
    metadata?: Record<string, unknown> | null;
}): Promise<void> {
    const input = Math.max(0, Math.round(params.tokens?.input ?? 0));
    const output = Math.max(0, Math.round(params.tokens?.output ?? 0));
    const total = Math.max(0, Math.round(params.tokens?.total ?? input + output));

    await UsageEvent.create({
        userId: new mongoose.Types.ObjectId(String(params.userId)),
        type: params.type,
        category: params.category,
        credits: Math.max(0, Math.round(params.credits ?? 0)),
        tokens: { input, output, total },
        model: params.model ?? null,
        resourceId: params.resourceId ?? null,
        resourceLabel: params.resourceLabel ?? null,
        status: params.status ?? "completed",
        planAtEvent: params.planAtEvent ?? "free",
        metadata: params.metadata ?? null,
    });

    trackEvent(
        "usage_event_recorded",
        {
            type: params.type,
            category: params.category,
            credits: params.credits ?? 0,
            tokensTotal: total,
            status: params.status ?? "completed",
            plan: params.planAtEvent ?? "free",
        },
        { userId: String(params.userId) },
    );
}

export async function checkRoomCreationAllowance(
    userId: Types.ObjectId | string,
    now: Date = new Date(),
): Promise<RoomAllowanceCheck> {
    const objectId = new mongoose.Types.ObjectId(String(userId));
    const user = await User.findById(objectId).select("plan billing").lean();
    const plan = resolvePlanDefinition(user?.plan);
    const { start, end } = resolveBillingWindow(user, now);

    const roomEntries = await collectRoomUsageEntries(objectId, start, end);
    const used = roomEntries.length;
    const limit = plan.limits.roomsPerCycle;

    if (limit === null) {
        return {
            allowed: true,
            used,
            limit: null,
            remaining: null,
            plan: plan.id,
            resetAt: end.toISOString(),
        };
    }

    const remaining = Math.max(0, limit - used);
    if (used >= limit) {
        return {
            allowed: false,
            used,
            limit,
            remaining: 0,
            plan: plan.id,
            resetAt: end.toISOString(),
            message: `You've reached your ${plan.name} plan limit of ${limit} rooms for this billing cycle. Your allowance resets on ${end.toUTCString().slice(0, 16)}.`,
        };
    }

    return {
        allowed: true,
        used,
        limit,
        remaining,
        plan: plan.id,
        resetAt: end.toISOString(),
    };
}

export async function checkAiFeatureAllowance(
    userId: Types.ObjectId | string,
    feature: AiFeatureKey,
    now: Date = new Date(),
): Promise<AiAllowanceCheck> {
    const objectId = new mongoose.Types.ObjectId(String(userId));
    const user = await User.findById(objectId).select("plan billing").lean();
    const plan = resolvePlanDefinition(user?.plan);
    const featureDef = AI_FEATURE_CATALOG[feature];

    const billingWindow = resolveBillingWindow(user, now);
    const aiWindow = resolveAiRollingWindow(plan, now);

    const [cycleAiEntries, rollingAiEntries] = await Promise.all([
        collectAiUsageEntries(objectId, billingWindow.start, billingWindow.end),
        collectAiUsageEntries(objectId, aiWindow.start, aiWindow.end, true),
    ]);

    const insightsUsed = cycleAiEntries.filter((e) => isAiInsightEventType(e.type)).length;
    const insightsLimit = plan.limits.aiInsightsPerCycle;
    const insightsRemaining =
        insightsLimit === null ? null : Math.max(0, insightsLimit - insightsUsed);

    const creditsUsed = rollingAiEntries.reduce((sum, entry) => sum + entry.credits, 0);
    const creditsLimit = plan.limits.aiCreditsPerWindow;
    const creditsRemaining =
        creditsLimit === null ? null : Math.max(0, creditsLimit - creditsUsed);

    const earliestRollingEntry = rollingAiEntries.find((entry) => entry.credits > 0);
    const rollingResetAt = earliestRollingEntry
        ? new Date(earliestRollingEntry.createdAt.getTime() + aiWindow.days * DAY_MS)
        : billingWindow.end;

    if (
        isAiInsightFeatureKey(feature) &&
        insightsLimit !== null &&
        insightsUsed >= insightsLimit
    ) {
        return {
            allowed: false,
            feature,
            plan: plan.id,
            creditsRequired: featureDef.creditsPerRun,
            creditsUsed,
            creditsLimit,
            creditsRemaining,
            insightsUsed,
            insightsLimit,
            insightsRemaining: 0,
            resetAt: billingWindow.end.toISOString(),
            reason: `You've used all ${insightsLimit} AI insight creations included in your ${plan.name} plan this billing cycle.`,
        };
    }

    if (creditsLimit !== null && creditsUsed + featureDef.creditsPerRun > creditsLimit) {
        return {
            allowed: false,
            feature,
            plan: plan.id,
            creditsRequired: featureDef.creditsPerRun,
            creditsUsed,
            creditsLimit,
            creditsRemaining: creditsRemaining ?? 0,
            insightsUsed,
            insightsLimit,
            insightsRemaining,
            resetAt: rollingResetAt.toISOString(),
            reason: `Not enough AI credits left in your ${aiWindow.days}-day rolling window (${creditsUsed}/${creditsLimit} used; ${featureDef.creditsPerRun} required).`,
        };
    }

    return {
        allowed: true,
        feature,
        plan: plan.id,
        creditsRequired: featureDef.creditsPerRun,
        creditsUsed,
        creditsLimit,
        creditsRemaining,
        insightsUsed,
        insightsLimit,
        insightsRemaining,
        resetAt: rollingResetAt.toISOString(),
    };
}

export async function getAccountUsageSummary(
    userId: Types.ObjectId | string,
    range: UsageChartRange = "30d",
    now: Date = new Date(),
): Promise<AccountUsageSummary> {
    const objectId = new mongoose.Types.ObjectId(String(userId));
    const user = await User.findById(objectId).select("plan billing").lean();
    const plan = resolvePlanDefinition(user?.plan);

    const billingWindow = resolveBillingWindow(user, now);
    const aiWindow = resolveAiRollingWindow(plan, now);

    const rangeDays = range === "7d" ? 7 : range === "14d" ? 14 : 30;
    const chartEnd = startOfUtcDay(now);
    const chartStart = new Date(chartEnd.getTime() - (rangeDays - 1) * DAY_MS);
    const chartUpperExclusive = new Date(chartEnd.getTime() + DAY_MS);

    const [
        cycleRooms,
        cycleAiEntries,
        rollingAiEntries,
        chartRooms,
        chartAiEntries,
        activeRoomsCount,
        recentDocs,
    ] = await Promise.all([
        collectRoomUsageEntries(objectId, billingWindow.start, billingWindow.end),
        collectAiUsageEntries(objectId, billingWindow.start, billingWindow.end),
        collectAiUsageEntries(objectId, aiWindow.start, aiWindow.end, true),
        collectRoomUsageEntries(objectId, chartStart, chartUpperExclusive),
        collectAiUsageEntries(objectId, chartStart, chartUpperExclusive),
        Room.countDocuments({ roomCreator: objectId, active: true }),
        UsageEvent.find({ userId: objectId })
            .sort({ createdAt: -1 })
            .limit(15)
            .lean(),
    ]);

    const roomsQuotaBase = computeQuotaMetric(cycleRooms.length, plan.limits.roomsPerCycle);
    const roomsQuota: RoomQuotaMetric = {
        ...roomsQuotaBase,
        activeRooms: activeRoomsCount,
        maxActiveRooms: plan.limits.maxActiveRooms,
    };

    const insightsCount = cycleAiEntries.filter((e) => isAiInsightEventType(e.type)).length;
    const aiInsightsQuota = computeQuotaMetric(insightsCount, plan.limits.aiInsightsPerCycle);

    const rollingCreditsUsed = rollingAiEntries.reduce((sum, e) => sum + e.credits, 0);
    const rollingInputTokens = rollingAiEntries.reduce((sum, e) => sum + e.tokens.input, 0);
    const rollingOutputTokens = rollingAiEntries.reduce((sum, e) => sum + e.tokens.output, 0);
    const rollingTotalTokens = rollingAiEntries.reduce((sum, e) => sum + e.tokens.total, 0);

    const aiCreditsBase = computeQuotaMetric(rollingCreditsUsed, plan.limits.aiCreditsPerWindow);
    const dailyAverage = Number((rollingCreditsUsed / aiWindow.days).toFixed(1));
    const projectedWindowTotal = Math.round(dailyAverage * aiWindow.days);
    const projectedToExceed =
        plan.limits.aiCreditsPerWindow !== null &&
        rollingCreditsUsed >= plan.limits.aiCreditsPerWindow;

    const aiCreditsQuota: AiCreditsQuotaMetric = {
        ...aiCreditsBase,
        tokensUsed: rollingTotalTokens,
        inputTokens: rollingInputTokens,
        outputTokens: rollingOutputTokens,
        dailyAverage,
        projectedWindowTotal,
        projectedToExceed,
    };

    const earliestCreditEntry = rollingAiEntries.find((e) => e.credits > 0);
    const nextCreditRefreshDate = earliestCreditEntry
        ? new Date(earliestCreditEntry.createdAt.getTime() + aiWindow.days * DAY_MS)
        : null;
    const refreshInHours = nextCreditRefreshDate
        ? Math.max(1, Math.ceil((nextCreditRefreshDate.getTime() - now.getTime()) / HOUR_MS))
        : null;

    // Feature-level allowance breakdown within the active rolling AI window.
    const runsByFeature = new Map<AiFeatureKey, { runs: number; credits: number }>();
    for (const entry of rollingAiEntries) {
        const key = eventTypeToFeatureKey(entry.type);
        if (!key) continue;
        const current = runsByFeature.get(key) ?? { runs: 0, credits: 0 };
        current.runs += 1;
        current.credits += entry.credits;
        runsByFeature.set(key, current);
    }

    const featureAllowance: AiFeatureAllowanceItem[] = AI_FEATURES_LIST.map((feature) => {
        const stats = runsByFeature.get(feature.key) ?? { runs: 0, credits: 0 };
        let remainingRunsInWindow: number | null = null;
        if (aiCreditsQuota.remaining !== null) {
            const byCredits = Math.floor(aiCreditsQuota.remaining / feature.creditsPerRun);
            if (isAiInsightFeatureKey(feature.key) && aiInsightsQuota.remaining !== null) {
                remainingRunsInWindow = Math.min(byCredits, aiInsightsQuota.remaining);
            } else {
                remainingRunsInWindow = byCredits;
            }
        }
        return {
            key: feature.key,
            label: feature.label,
            description: feature.description,
            creditsPerRun: feature.creditsPerRun,
            estimatedTokensPerRun: feature.estimatedTokensPerRun,
            status: feature.status,
            runsUsedInWindow: stats.runs,
            creditsUsedInWindow: stats.credits,
            remainingRunsInWindow,
        };
    });

    // Zero-filled daily bar-graph series across the requested range.
    const bucketMap = new Map<string, DailyUsageBucket>();
    for (let i = 0; i < rangeDays; i++) {
        const d = new Date(chartStart.getTime() + i * DAY_MS);
        const key = toUtcDateKey(d);
        bucketMap.set(key, {
            date: key,
            roomsCreated: 0,
            insightsCreated: 0,
            aiCreditsUsed: 0,
            tokensUsed: 0,
        });
    }

    for (const entry of chartRooms) {
        const bucket = bucketMap.get(toUtcDateKey(entry.createdAt));
        if (bucket) bucket.roomsCreated += 1;
    }

    for (const entry of chartAiEntries) {
        const bucket = bucketMap.get(toUtcDateKey(entry.createdAt));
        if (!bucket) continue;
        if (isAiInsightEventType(entry.type)) {
            bucket.insightsCreated += 1;
        }
        bucket.aiCreditsUsed += entry.credits;
        bucket.tokensUsed += entry.tokens.total;
    }

    const dailySeries = Array.from(bucketMap.values());

    const recentEvents: RecentUsageEventItem[] = recentDocs.map((doc) => ({
        id: String(doc._id),
        type: doc.type,
        category: doc.category,
        credits: doc.credits ?? 0,
        tokensTotal: doc.tokens?.total ?? 0,
        model: doc.model ?? null,
        resourceId: doc.resourceId ?? null,
        resourceLabel: doc.resourceLabel ?? null,
        status: doc.status,
        planAtEvent: doc.planAtEvent,
        createdAt: doc.createdAt ? new Date(doc.createdAt).toISOString() : now.toISOString(),
    }));

    return {
        plan,
        billing: {
            status: user?.billing?.status ?? "active",
            provider: user?.billing?.provider ?? "none",
            cancelAtPeriodEnd: Boolean(user?.billing?.cancelAtPeriodEnd),
            currentPeriodStart: user?.billing?.currentPeriodStart
                ? new Date(user.billing.currentPeriodStart).toISOString()
                : null,
            currentPeriodEnd: user?.billing?.currentPeriodEnd
                ? new Date(user.billing.currentPeriodEnd).toISOString()
                : null,
            paymentsEnabled: isPaymentsEnabled(),
        },
        billingWindow: billingWindow.info,
        aiWindow: {
            days: aiWindow.days,
            hours: aiWindow.hours,
            start: aiWindow.start.toISOString(),
            end: aiWindow.end.toISOString(),
            nextCreditRefreshAt: nextCreditRefreshDate ? nextCreditRefreshDate.toISOString() : null,
            refreshInHours,
        },
        quotas: {
            rooms: roomsQuota,
            aiInsights: aiInsightsQuota,
            aiCredits: aiCreditsQuota,
        },
        featureAllowance,
        range,
        dailySeries,
        recentEvents,
        plans: PLANS_LIST.map((p) => ({
            ...p,
            isCurrent: p.id === plan.id,
        })),
    };
}

export { featureKeyToEventType };

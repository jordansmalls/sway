export const PLAN_IDS = ["free", "pro", "studio"] as const;
export type PlanId = (typeof PLAN_IDS)[number];

export const BILLING_STATUSES = ["active", "trialing", "past_due", "canceled"] as const;
export type BillingStatus = (typeof BILLING_STATUSES)[number];

export const BILLING_PROVIDERS = ["none", "stripe"] as const;
export type BillingProvider = (typeof BILLING_PROVIDERS)[number];

export const AI_FEATURE_KEYS = [
    "recap_ai_insight",
    "deep_weekly_insight",
    "ai_setlist_builder",
    "ai_crowd_pulse",
] as const;
export type AiFeatureKey = (typeof AI_FEATURE_KEYS)[number];

export interface AiFeatureDefinition {
    key: AiFeatureKey;
    label: string;
    description: string;
    creditsPerRun: number;
    estimatedTokensPerRun: number;
    status: "live" | "coming_soon";
}

export interface PlanLimits {
    /** Maximum rooms that can be created per billing cycle; null means unlimited. */
    roomsPerCycle: number | null;
    /** Maximum rooms live simultaneously. */
    maxActiveRooms: number;
    /** Maximum AI room recap insights per billing cycle; null means unlimited. */
    aiInsightsPerCycle: number | null;
    /** Total AI credits available within the rolling AI usage window; null means unlimited. */
    aiCreditsPerWindow: number | null;
    /** Length of the rolling AI usage window in days. */
    aiWindowDays: number;
}

export interface PlanDefinition {
    id: PlanId;
    name: string;
    tagline: string;
    /** Monthly price in cents, or null when paid pricing has not been published yet. */
    priceMonthlyCents: number | null;
    badge: string | null;
    /** Payment-provider price identifier (populated when Stripe billing is enabled). */
    stripePriceId: string | null;
    limits: PlanLimits;
    highlights: string[];
}

export const AI_FEATURE_CATALOG: Record<AiFeatureKey, AiFeatureDefinition> = {
    recap_ai_insight: {
        key: "recap_ai_insight",
        label: "AI Room Recap Insights",
        description: "Post-set vibe summary, genre arc, track connections, and listening age commentary.",
        creditsPerRun: 10,
        estimatedTokensPerRun: 1200,
        status: "live",
    },
    deep_weekly_insight: {
        key: "deep_weekly_insight",
        label: "Weekly Deep Insights Dossier",
        description:
            "AI-synthesized weekly DJ briefing covering booth habits, set energy arcs, crowd psychology, crate gaps, and a client booking pitch.",
        creditsPerRun: 15,
        estimatedTokensPerRun: 2200,
        status: "live",
    },
    ai_setlist_builder: {
        key: "ai_setlist_builder",
        label: "AI Setlist Suggestions",
        description: "Smart transition ideas and next-track picks shaped around your crowd's requests.",
        creditsPerRun: 5,
        estimatedTokensPerRun: 700,
        status: "coming_soon",
    },
    ai_crowd_pulse: {
        key: "ai_crowd_pulse",
        label: "AI Crowd Vibe Breakdown",
        description: "Deep breakdown of energy shifts, era swings, and crowd sentiment across your set.",
        creditsPerRun: 15,
        estimatedTokensPerRun: 1800,
        status: "coming_soon",
    },
};

export const AI_FEATURES_LIST: AiFeatureDefinition[] = AI_FEATURE_KEYS.map(
    (key) => AI_FEATURE_CATALOG[key],
);

export const PLAN_CATALOG: Record<PlanId, PlanDefinition> = {
    free: {
        id: "free",
        name: "Free",
        tagline: "For weekend sets and testing the booth.",
        priceMonthlyCents: 0,
        badge: null,
        stripePriceId: null,
        limits: {
            roomsPerCycle: 5,
            maxActiveRooms: 1,
            aiInsightsPerCycle: 3,
            aiCreditsPerWindow: 30,
            aiWindowDays: 7,
        },
        highlights: [
            "Up to 5 rooms per monthly cycle",
            "3 AI insights per month (recaps & weekly dossiers)",
            "30 AI credits per 7-day rolling window",
            "Live crowd queue, voting & tracklist exports",
        ],
    },
    pro: {
        id: "pro",
        name: "Pro",
        tagline: "For working DJs hosting regular nights.",
        priceMonthlyCents: null,
        badge: "Popular",
        stripePriceId: process.env.STRIPE_PRO_PRICE_ID?.trim() || null,
        limits: {
            roomsPerCycle: 30,
            maxActiveRooms: 1,
            aiInsightsPerCycle: 25,
            aiCreditsPerWindow: 250,
            aiWindowDays: 7,
        },
        highlights: [
            "Up to 30 rooms per monthly cycle",
            "25 AI insights per month (recaps & weekly dossiers)",
            "250 AI credits per 7-day rolling window",
            "Priority access to upcoming AI booth tools",
        ],
    },
    studio: {
        id: "studio",
        name: "Studio",
        tagline: "For high-volume residents, venues & agencies.",
        priceMonthlyCents: null,
        badge: "High Volume",
        stripePriceId: process.env.STRIPE_STUDIO_PRICE_ID?.trim() || null,
        limits: {
            roomsPerCycle: null,
            maxActiveRooms: 1,
            aiInsightsPerCycle: 100,
            aiCreditsPerWindow: 1000,
            aiWindowDays: 7,
        },
        highlights: [
            "Unlimited rooms every billing cycle",
            "100 AI insights per month (recaps & weekly dossiers)",
            "1,000 AI credits per 7-day rolling window",
            "Full AI suite headroom for multi-night schedules",
        ],
    },
};

export const PLANS_LIST: PlanDefinition[] = PLAN_IDS.map((id) => PLAN_CATALOG[id]);

export function isPlanId(value: unknown): value is PlanId {
    return typeof value === "string" && (PLAN_IDS as readonly string[]).includes(value);
}

export function resolvePlanDefinition(plan?: string | null): PlanDefinition {
    if (isPlanId(plan)) {
        return PLAN_CATALOG[plan];
    }
    return PLAN_CATALOG.free;
}

export function isPaymentsEnabled(): boolean {
    return Boolean(process.env.STRIPE_SECRET_KEY?.trim());
}

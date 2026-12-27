import mongoose, { Schema, type Types } from "mongoose";
import { PLAN_IDS, type PlanId } from "../config/plans";

export const USAGE_EVENT_TYPES = [
    "room_created",
    "ai_recap_insight",
    "ai_deep_weekly_insight",
    "ai_setlist_builder",
    "ai_crowd_pulse",
] as const;
export type UsageEventType = (typeof USAGE_EVENT_TYPES)[number];

export const USAGE_EVENT_CATEGORIES = ["rooms", "ai"] as const;
export type UsageEventCategory = (typeof USAGE_EVENT_CATEGORIES)[number];

export const USAGE_EVENT_STATUSES = ["completed", "blocked", "failed"] as const;
export type UsageEventStatus = (typeof USAGE_EVENT_STATUSES)[number];

export interface UsageTokenCounts {
    input: number;
    output: number;
    total: number;
}

export interface UsageEventRecord {
    userId: Types.ObjectId;
    type: UsageEventType;
    category: UsageEventCategory;
    credits: number;
    tokens: UsageTokenCounts;
    model: string | null;
    resourceId: string | null;
    resourceLabel: string | null;
    status: UsageEventStatus;
    planAtEvent: PlanId;
    metadata?: Record<string, unknown> | null;
    createdAt?: Date;
    updatedAt?: Date;
}

const usageEventSchema = new Schema<UsageEventRecord>(
    {
        userId: {
            type: Schema.Types.ObjectId,
            ref: "User",
            required: true,
            index: 1,
        },
        type: {
            type: String,
            enum: USAGE_EVENT_TYPES,
            required: true,
        },
        category: {
            type: String,
            enum: USAGE_EVENT_CATEGORIES,
            required: true,
        },
        credits: {
            type: Number,
            default: 0,
            min: 0,
        },
        tokens: {
            input: { type: Number, default: 0, min: 0 },
            output: { type: Number, default: 0, min: 0 },
            total: { type: Number, default: 0, min: 0 },
        },
        model: {
            type: String,
            default: null,
        },
        resourceId: {
            type: String,
            default: null,
        },
        resourceLabel: {
            type: String,
            default: null,
        },
        status: {
            type: String,
            enum: USAGE_EVENT_STATUSES,
            default: "completed",
        },
        planAtEvent: {
            type: String,
            enum: PLAN_IDS,
            default: "free",
        },
        metadata: {
            type: Schema.Types.Mixed,
            default: null,
        },
    },
    {
        timestamps: true,
    },
);

usageEventSchema.index({ userId: 1, category: 1, createdAt: -1 });
usageEventSchema.index({ userId: 1, type: 1, createdAt: -1 });
usageEventSchema.index({ userId: 1, createdAt: -1 });

const UsageEvent = mongoose.model<UsageEventRecord>("UsageEvent", usageEventSchema);
export default UsageEvent;

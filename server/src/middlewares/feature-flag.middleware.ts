import type { NextFunction, Request, Response } from "express";

export type FeatureFlagKey = "moderators" | "toastDescriptions" | "recapShareCard";

type UserWithFlags = {
    featureFlags?: {
        moderators?: boolean | null;
        toastDescriptions?: boolean | null;
        recapShareCard?: boolean | null;
    } | null;
} | null | undefined;

export const hasModeratorsFlag = (user: UserWithFlags): boolean =>
    Boolean(user?.featureFlags?.moderators);

export const hasToastDescriptionsFlag = (user: UserWithFlags): boolean =>
    Boolean(user?.featureFlags?.toastDescriptions);

export const hasRecapShareCardFlag = (user: UserWithFlags): boolean =>
    Boolean(user?.featureFlags?.recapShareCard);

export const serializeFeatureFlags = (user: UserWithFlags) => ({
    moderators: hasModeratorsFlag(user),
    toastDescriptions: hasToastDescriptionsFlag(user),
    recapShareCard: hasRecapShareCardFlag(user),
});

export const requireModeratorsFlag = (req: Request, res: Response, next: NextFunction) => {
    if (!hasModeratorsFlag(req.user)) {
        return res.status(403).json({
            success: false,
            error: "Forbidden: feature not enabled",
            message: "This feature is not enabled for your account.",
        });
    }
    return next();
};

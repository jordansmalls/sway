import type { NextFunction, Request, Response } from "express";

export type FeatureFlagKey = "moderators" | "recapShareCard" | "demoVibeSearch";

type UserWithFlags = {
    featureFlags?: {
        moderators?: boolean | null;
        recapShareCard?: boolean | null;
        demoVibeSearch?: boolean | null;
    } | null;
} | null | undefined;

export const hasModeratorsFlag = (user: UserWithFlags): boolean =>
    Boolean(user?.featureFlags?.moderators);

export const hasRecapShareCardFlag = (user: UserWithFlags): boolean =>
    Boolean(user?.featureFlags?.recapShareCard);

export const hasDemoVibeSearchFlag = (user: UserWithFlags): boolean =>
    Boolean(user?.featureFlags?.demoVibeSearch);

export const serializeFeatureFlags = (user: UserWithFlags) => ({
    moderators: hasModeratorsFlag(user),
    recapShareCard: hasRecapShareCardFlag(user),
    demoVibeSearch: hasDemoVibeSearchFlag(user),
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

import type { NextFunction, Request, Response } from "express";

type UserWithFlags = {
    featureFlags?: {
        moderators?: boolean | null;
    } | null;
} | null | undefined;

export const hasModeratorsFlag = (user: UserWithFlags): boolean =>
    Boolean(user?.featureFlags?.moderators);

export const serializeFeatureFlags = (user: UserWithFlags) => ({
    moderators: hasModeratorsFlag(user),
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

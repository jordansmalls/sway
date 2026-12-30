import express from "express";
import config from "./config/config";
import { httpLogger } from "./config/logger";
import cors from "cors";
import cookieParser from "cookie-parser";

import { notFound } from "./controllers/health.controller";
import { errorHandler } from "./middlewares/error.middleware";
import { compressionMiddleware } from "./middlewares/compression.middleware";

import health from "./routes/health.routes";
import authRouter from "./routes/auth.routes";
import userRouter from "./routes/user.routes";
import roomRouter from "./routes/room.routes";
import spotifyRouter from "./routes/spotify.routes";
import requestRouter from "./routes/request.routes";
import exportRouter from "./routes/export.routes";
import analyticsRouter from "./routes/analytics.routes";
import globalRouter from "./routes/global.routes";
import libraryRouter from "./routes/library.routes";
import demoRouter from "./demo/demo.routes";
import tracklistRouter from "./routes/tracklist.routes";
import usageRouter from "./routes/usage.routes";
import mediaRouter from "./routes/media.routes";

export const app = express();

app.disable("x-powered-by");

// Railway terminates TLS one proxy hop before the app. This keeps secure
// request metadata and IP-based rate limits accurate without trusting every hop.
if (config.node_env === "production") app.set("trust proxy", 1);

const defaultJsonParser = express.json();

// Baseline security headers for every response, including errors and static payloads.
app.use((_req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("X-DNS-Prefetch-Control", "off");
    if (config.node_env === "production") {
        res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
    }
    next();
});

// Log first so body-parser failures (malformed or oversized JSON) still get a request ID and a completion line.
app.use(httpLogger);
app.use(compressionMiddleware);
// Library imports parse up to 15mb JSON inside libraryRouter; keep every other route strictly at the 100kb default.
app.use((req, res, next) => {
    if (req.path === "/api/library" || req.path.startsWith("/api/library/")) {
        return next();
    }
    return defaultJsonParser(req, res, next);
});
app.use(cookieParser());
app.use(cors(config.cors_options));

app.use("/", health);
app.use("/api/demo", demoRouter);
// A demo token must never authorize or fall through to a production endpoint.
app.use("/api", (req, res, next) => {
    if (req.get("X-Demo-Token")) return res.status(403).json({ success: false, message: "Demo sessions can only use demo endpoints." });
    next();
});
app.use("/api/auth", authRouter);
app.use("/api/users", userRouter);
app.use("/api/rooms", roomRouter);
app.use("/api/spotify", spotifyRouter);
app.use("/api/requests", requestRouter);
app.use("/api/exports", exportRouter);
app.use("/api/analytics", analyticsRouter);
app.use("/api/global", globalRouter);
app.use("/api/library", libraryRouter);
app.use("/api/tracklists", tracklistRouter);
app.use("/api/usage", usageRouter);
app.use("/api/media", mediaRouter);
app.use(notFound);

app.use(errorHandler);

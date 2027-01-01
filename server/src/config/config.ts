import dotenv from "dotenv";
dotenv.config();

const nodeEnv = process.env.NODE_ENV || "development";
const isProduction = nodeEnv === "production";
const frontendUrl = (process.env.FRONTEND_URL || (isProduction ? "https://app.sway.onl" : "http://localhost:3000"))
    .replace(/\/$/, "");

const corsOptions = {
    origin: frontendUrl,
    credentials: true,
    methods: ["GET", "POST", "PUT", "DELETE", "PATCH"],
    allowedHeaders: [
        "Content-Type",
        "Authorization",
        "X-Demo-Token",
        "X-PostHog-Distinct-Id",
        "X-PostHog-Session-Id",
    ],
    exposedHeaders: ["X-Request-Id"],
};

interface AppConfig {
    port: string | number;
    jwt_secret: string | undefined;
    mongo_uri: string | undefined;
    node_env: string;
    cors_options: object | undefined;
    spotify_client_id: string | undefined;
    spotify_client_secret: string | undefined;
    frontend_url: string;
    cookie_domain: string | undefined;
    resend_api_key: string | undefined;
    email_from: string;
    openai_api_key: string | undefined;
    openai_model: string;
    openai_vibe_model: string;
    posthog_api_key: string | undefined;
    posthog_host: string;
    posthog_logs_enabled: boolean;
    log_format: string | undefined;
    mods_flag_passcode: string;
    recap_card_flag_passcode: string;
    demo_vibe_search_flag_passcode: string;
}

const config: AppConfig = {
    port: process.env.PORT || 9999,
    jwt_secret: process.env.JWT_SECRET,
    mongo_uri: process.env.MONGO_URI,
    node_env: nodeEnv,
    cors_options: corsOptions,
    spotify_client_id: process.env.SPOTIFY_CLIENT_ID,
    spotify_client_secret: process.env.SPOTIFY_CLIENT_SECRET,
    frontend_url: frontendUrl,
    cookie_domain: process.env.COOKIE_DOMAIN || (isProduction ? ".sway.onl" : undefined),
    resend_api_key: process.env.RESEND_API_KEY,
    email_from: process.env.RESEND_FROM_EMAIL || "Sway <no-reply@sway.onl>",
    openai_api_key: process.env.OPENAI_API_KEY?.trim() || undefined,
    openai_model: process.env.OPENAI_MODEL?.trim() || "gpt-5-mini",
    openai_vibe_model: process.env.OPENAI_VIBE_MODEL?.trim() || "gpt-4.1-nano",
    posthog_api_key: process.env.POSTHOG_API_KEY || process.env.POSTHOG_PROJECT_TOKEN || undefined,
    posthog_host: (process.env.POSTHOG_HOST || "https://us.i.posthog.com").replace(/\/$/, ""),
    posthog_logs_enabled: process.env.POSTHOG_LOGS_ENABLED !== "false",
    log_format: process.env.LOG_FORMAT || undefined,
    mods_flag_passcode: process.env.MODS_FLAG_PASSCODE?.trim() || "mods",
    recap_card_flag_passcode: process.env.RECAP_CARD_FLAG_PASSCODE?.trim() || "recap-card",
    demo_vibe_search_flag_passcode:
        process.env.DEMO_VIBE_SEARCH_FLAG_PASSCODE?.trim() || "demo-vibe-search",
};

export function validateRuntimeConfig() {
    const required = [
        ["MONGO_URI", config.mongo_uri],
        ["JWT_SECRET", config.jwt_secret],
        ["SPOTIFY_CLIENT_ID", config.spotify_client_id],
        ["SPOTIFY_CLIENT_SECRET", config.spotify_client_secret],
        ["FRONTEND_URL", process.env.FRONTEND_URL],
    ].filter(([, value]) => !value).map(([name]) => name);

    if (required.length) {
        throw new Error(`Missing required environment variables: ${required.join(", ")}`);
    }

    try {
        const frontend = new URL(config.frontend_url);
        if (!["http:", "https:"].includes(frontend.protocol) || frontend.origin !== config.frontend_url) {
            throw new Error();
        }
    } catch {
        throw new Error("FRONTEND_URL must be a valid HTTP(S) origin without a path or query.");
    }
}

export default config;

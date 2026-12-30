import mongoose from "mongoose";
import bcrypt from "bcryptjs";
import { emailTokenSchema } from "./email-token.schema";
import { BILLING_PROVIDERS, BILLING_STATUSES, PLAN_IDS } from "../config/plans";

const userSchema = new mongoose.Schema(
    {
        username: {
            type: String,
            sparse: true,
            minLength: 3,
            maxLength: 20,
            unique: true,
            lowercase: true,
            index: 1,
            validate: {
                validator: function (v) {
                    // if there is no username, pass validation (allows it to be blank)
                    if (!v) return true;

                    // if there is a username, enforce length & regex rules
                    const isValidLength = v.length >= 3 && v.length <= 20;
                    const isValidFormat = /^[a-zA-Z0-9_]+$/.test(v);

                    return isValidLength && isValidFormat;
                },
                message:
                    "Username must be 3-20 characters and contain only letters, numbers, and underscores",
            },
        },
        email: {
            type: String,
            required: true,
            unique: true,
            lowercase: true,
            trim: true,
            index: 1,
        },
        password: {
            type: String,
            required: true,
            minLength: 8,
        },
        active: {
            type: Boolean,
            default: true,
        },
        sessionVersion: {
            type: Number,
            default: 0,
        },
        emailTokens: {
            type: [emailTokenSchema],
            default: [],
            select: false,
        },
        hasActiveRoom: {
            type: Boolean,
            default: false,
        },
        hasUsername: {
            type: Boolean,
            default: false,
        },
        accountRole: {
            type: String,
            enum: ["dj", "moderator"],
            default: "dj",
        },
        featureFlags: {
            moderators: {
                type: Boolean,
                default: false,
            },
            toastDescriptions: {
                type: Boolean,
                default: false,
            },
            recapShareCard: {
                type: Boolean,
                default: false,
            },
        },
        admin: {
            type: Boolean,
            default: false,
        },
        plan: {
            type: String,
            enum: PLAN_IDS,
            default: "free",
        },
        billing: {
            status: {
                type: String,
                enum: BILLING_STATUSES,
                default: "active",
            },
            provider: {
                type: String,
                enum: BILLING_PROVIDERS,
                default: "none",
            },
            customerId: {
                type: String,
                default: null,
            },
            subscriptionId: {
                type: String,
                default: null,
            },
            priceId: {
                type: String,
                default: null,
            },
            currentPeriodStart: {
                type: Date,
                default: null,
            },
            currentPeriodEnd: {
                type: Date,
                default: null,
            },
            cancelAtPeriodEnd: {
                type: Boolean,
                default: false,
            },
        },
        defaultDoNotPlay: {
            tracks: {
                type: [
                    {
                        spotifyTrackId: { type: String, trim: true, default: null },
                        title: { type: String, trim: true, required: true, maxlength: 200 },
                        artist: { type: String, trim: true, default: "", maxlength: 200 },
                    },
                ],
                default: [],
            },
            artists: {
                type: [{ type: String, trim: true, maxlength: 120 }],
                default: [],
            },
        },
    },
    {
        timestamps: true,
        methods: {
            // compare user entered password to hashed password in database
            async comparePassword(enteredPassword: string) {
                return await bcrypt.compare(enteredPassword, this.password);
            },
        },
    },
);

userSchema.index({ "emailTokens.digest": 1 }, { sparse: true });

// Revoke existing sessions in the same write as password or account-state changes.
userSchema.pre("save", function () {
    if (!this.isNew && (this.isModified("password") || this.isModified("active"))) {
        this.$inc("sessionVersion", 1);
    }
    if (!this.isNew && (this.isModified("password") || this.isModified("email") || this.isModified("active"))) {
        this.set("emailTokens", []);
        this.markModified("emailTokens");
    }
});

// encrypt password using bcrypt
userSchema.pre("save", async function () {
    if (!this.isModified("password")) {
        return;
    }
    const salt = await bcrypt.genSalt(10);
    this.password = await bcrypt.hash(this.password, salt);
});

const User = mongoose.model("User", userSchema);
export default User;

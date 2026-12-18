import { isAbsolute, resolve } from "node:path";
import dotenv from "dotenv";
import { z } from "zod";

dotenv.config({ path: resolve(__dirname, "../../../.env") });

const optionalValue = z.preprocess(
  (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
  z.string().trim().optional(),
);

export const posterStorageProviderSchema = z.enum(["disabled", "local"]).default("disabled");

const envSchema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    PORT: z.coerce.number().int().min(1).max(65535).default(3001),
    CORS_ORIGIN: z
      .string()
      .default("http://localhost:5173")
      .transform((value) =>
        value.split(",").map((origin) => origin.trim().replace(/\/$/, "")),
      ),
    MONGODB_URI: optionalValue.refine(
      (value) => !value || /^mongodb(?:\+srv)?:\/\//i.test(value),
      "Must be a MongoDB connection URI",
    ),
    FIREBASE_PROJECT_ID: optionalValue,
    FIREBASE_CLIENT_EMAIL: optionalValue,
    FIREBASE_PRIVATE_KEY: optionalValue,
    FIREBASE_SERVICE_ACCOUNT_PATH: optionalValue,
    GEMINI_API_KEY: optionalValue.refine(
      (value) => !value || value.length <= 512,
      "Must be 512 characters or fewer",
    ),
    GEMINI_MODEL: optionalValue.refine(
      (value) => !value || /^[A-Za-z0-9._-]{1,80}$/.test(value),
      "Must be a valid Gemini model identifier of at most 80 characters",
    ),
    IMAGE_GENERATION_PROVIDER: z.enum(["disabled", "local-mflux"]).default("disabled"),
    MFLUX_EXECUTABLE_PATH: optionalValue.refine(
      (value) => !value || isAbsolute(value),
      "Must be an absolute executable path",
    ),
    MFLUX_MODEL: optionalValue.refine(
      (value) => !value || /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/.test(value),
      "Must be a model repository identifier",
    ),
    MFLUX_TIMEOUT_MS: z.coerce.number().int().min(1_000).max(600_000).default(180_000),
    MFLUX_MAX_OUTPUT_BYTES: z.coerce
      .number()
      .int()
      .min(1_024)
      .max(100_000_000)
      .default(20_000_000),
    POSTER_STORAGE_PROVIDER: posterStorageProviderSchema,
    POSTER_LOCAL_STORAGE_ROOT: optionalValue.refine(
      (value) => !value || isAbsolute(value),
      "Must be an absolute private storage directory",
    ),
    INITIAL_AGENCY_NAME: optionalValue,
    INITIAL_AGENCY_SLUG: optionalValue,
    INITIAL_AGENCY_OWNER_FIREBASE_UID: optionalValue,
    BOOTSTRAP_ENABLED: z
      .enum(["true", "false"])
      .default("false")
      .transform((value) => value === "true"),
  })
  .superRefine((config, context) => {
    if (config.IMAGE_GENERATION_PROVIDER === "local-mflux") {
      if (config.NODE_ENV === "production") {
        context.addIssue({
          code: "custom",
          path: ["IMAGE_GENERATION_PROVIDER"],
          message: "Local MFLUX image generation is disabled in production",
        });
      }
      if (!config.MFLUX_EXECUTABLE_PATH) {
        context.addIssue({
          code: "custom",
          path: ["MFLUX_EXECUTABLE_PATH"],
          message: "An absolute MFLUX executable path is required for the local provider",
        });
      }
      if (!config.MFLUX_MODEL) {
        context.addIssue({
          code: "custom",
          path: ["MFLUX_MODEL"],
          message: "A model repository identifier is required for the local provider",
        });
      }
    }

    if (config.POSTER_STORAGE_PROVIDER === "local") {
      if (config.NODE_ENV === "production") {
        context.addIssue({
          code: "custom",
          path: ["POSTER_STORAGE_PROVIDER"],
          message: "Local poster storage is disabled in production",
        });
      }
      if (!config.POSTER_LOCAL_STORAGE_ROOT) {
        context.addIssue({
          code: "custom",
          path: ["POSTER_LOCAL_STORAGE_ROOT"],
          message: "An absolute private storage directory is required for local poster storage",
        });
      }
    }

    for (const origin of config.CORS_ORIGIN) {
      try {
        const parsedOrigin = new URL(origin);
        if (parsedOrigin.origin !== origin.replace(/\/$/, "")) {
          context.addIssue({
            code: "custom",
            path: ["CORS_ORIGIN"],
            message: "Each CORS origin must be an origin URL without a path",
          });
        }
      } catch {
        context.addIssue({
          code: "custom",
          path: ["CORS_ORIGIN"],
          message: "Each CORS origin must be a valid URL origin",
        });
      }
    }

    const hasCredentialPair = Boolean(config.FIREBASE_CLIENT_EMAIL && config.FIREBASE_PRIVATE_KEY);
    const hasPartialCredentialPair = Boolean(
      config.FIREBASE_CLIENT_EMAIL !== config.FIREBASE_PRIVATE_KEY,
    );
    const hasServiceAccountPath = Boolean(config.FIREBASE_SERVICE_ACCOUNT_PATH);

    if (hasPartialCredentialPair) {
      context.addIssue({
        code: "custom",
        path: ["FIREBASE_CLIENT_EMAIL"],
        message: "FIREBASE_CLIENT_EMAIL and FIREBASE_PRIVATE_KEY must be configured together",
      });
    }

    if (hasCredentialPair && hasServiceAccountPath) {
      context.addIssue({
        code: "custom",
        path: ["FIREBASE_SERVICE_ACCOUNT_PATH"],
        message: "Choose service-account environment credentials or a credentials file, not both",
      });
    }

    const hasFirebaseCredentials = hasCredentialPair || hasServiceAccountPath;
    if (hasFirebaseCredentials && !config.FIREBASE_PROJECT_ID) {
      context.addIssue({
        code: "custom",
        path: ["FIREBASE_PROJECT_ID"],
        message: "FIREBASE_PROJECT_ID is required when Firebase Admin credentials are configured",
      });
    }

    const bootstrapValues = [
      config.INITIAL_AGENCY_NAME,
      config.INITIAL_AGENCY_SLUG,
      config.INITIAL_AGENCY_OWNER_FIREBASE_UID,
    ];
    if (config.BOOTSTRAP_ENABLED && bootstrapValues.some((value) => !value)) {
      context.addIssue({
        code: "custom",
        path: ["BOOTSTRAP_ENABLED"],
        message: "Agency name, slug, and owner Firebase UID are required when bootstrap is enabled",
      });
    }
    if (config.BOOTSTRAP_ENABLED && !config.MONGODB_URI) {
      context.addIssue({
        code: "custom",
        path: ["MONGODB_URI"],
        message: "MONGODB_URI is required while agency bootstrap is enabled",
      });
    }

    if (config.BOOTSTRAP_ENABLED && !hasFirebaseCredentials) {
      context.addIssue({
        code: "custom",
        path: ["FIREBASE_PROJECT_ID"],
        message: "Firebase Admin credentials are required while agency bootstrap is enabled",
      });
    }

    if (config.INITIAL_AGENCY_SLUG && !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(config.INITIAL_AGENCY_SLUG)) {
      context.addIssue({
        code: "custom",
        path: ["INITIAL_AGENCY_SLUG"],
        message: "Must be a lowercase URL-safe slug",
      });
    }

    if ((config.INITIAL_AGENCY_NAME?.length ?? 0) > 160) {
      context.addIssue({
        code: "custom",
        path: ["INITIAL_AGENCY_NAME"],
        message: "Must be 160 characters or fewer",
      });
    }

    if ((config.INITIAL_AGENCY_OWNER_FIREBASE_UID?.length ?? 0) > 128) {
      context.addIssue({
        code: "custom",
        path: ["INITIAL_AGENCY_OWNER_FIREBASE_UID"],
        message: "Must be 128 characters or fewer",
      });
    }
  });

const parsedEnv = envSchema.safeParse(process.env);

if (!parsedEnv.success) {
  throw new Error(
    `Invalid server environment: ${parsedEnv.error.issues
      .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
      .join("; ")}`,
  );
}

export const env = parsedEnv.data;
export const firebaseAdminConfigured = Boolean(
  env.FIREBASE_PROJECT_ID &&
    (env.FIREBASE_SERVICE_ACCOUNT_PATH ||
      (env.FIREBASE_CLIENT_EMAIL && env.FIREBASE_PRIVATE_KEY)),
);

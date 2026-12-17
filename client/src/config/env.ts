import { z } from "zod";

const optionalValue = z.preprocess(
  (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
  z.string().trim().optional(),
);

const envSchema = z
  .object({
    VITE_API_BASE_URL: z.string().url(),
    VITE_FIREBASE_API_KEY: optionalValue,
    VITE_FIREBASE_AUTH_DOMAIN: optionalValue,
    VITE_FIREBASE_PROJECT_ID: optionalValue,
    VITE_FIREBASE_APP_ID: optionalValue,
  })
  .superRefine((config, context) => {
    const firebaseValues = [
      config.VITE_FIREBASE_API_KEY,
      config.VITE_FIREBASE_AUTH_DOMAIN,
      config.VITE_FIREBASE_PROJECT_ID,
      config.VITE_FIREBASE_APP_ID,
    ];
    const configuredCount = firebaseValues.filter(Boolean).length;

    if (configuredCount !== 0 && configuredCount !== firebaseValues.length) {
      context.addIssue({
        code: "custom",
        path: ["VITE_FIREBASE_API_KEY"],
        message: "Configure all VITE_FIREBASE values or leave all of them empty",
      });
    }

    if (config.VITE_API_BASE_URL) {
      const protocol = new URL(config.VITE_API_BASE_URL).protocol;
      if (protocol !== "http:" && protocol !== "https:") {
        context.addIssue({
          code: "custom",
          path: ["VITE_API_BASE_URL"],
          message: "Must use HTTP or HTTPS",
        });
      }
    }
  });

const parsedEnv = envSchema.safeParse(import.meta.env);

if (!parsedEnv.success) {
  throw new Error(
    `Invalid frontend environment: ${parsedEnv.error.issues
      .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
      .join("; ")}`,
  );
}

const configuredFirebase = Boolean(
  parsedEnv.data.VITE_FIREBASE_API_KEY &&
    parsedEnv.data.VITE_FIREBASE_AUTH_DOMAIN &&
    parsedEnv.data.VITE_FIREBASE_PROJECT_ID &&
    parsedEnv.data.VITE_FIREBASE_APP_ID,
);

export const env = {
  VITE_API_BASE_URL: parsedEnv.data.VITE_API_BASE_URL.replace(/\/+$/, ""),
  firebase: configuredFirebase
    ? {
        apiKey: parsedEnv.data.VITE_FIREBASE_API_KEY!,
        authDomain: parsedEnv.data.VITE_FIREBASE_AUTH_DOMAIN!,
        projectId: parsedEnv.data.VITE_FIREBASE_PROJECT_ID!,
        appId: parsedEnv.data.VITE_FIREBASE_APP_ID!,
      }
    : null,
};

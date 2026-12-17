import { cert, getApps, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import type { DecodedIdToken } from "firebase-admin/auth";
import { resolve } from "node:path";
import { env, firebaseAdminConfigured } from "../config/env";
import {
  FirebaseAdminNotConfiguredError,
  FirebaseVerificationUnavailableError,
  InvalidFirebaseTokenError,
} from "../shared/errors";
import type { TokenVerifier, VerifiedIdentity } from "../types/auth";

const appName = "marketing-agency-api";

function getAdminAuth() {
  if (!firebaseAdminConfigured || !env.FIREBASE_PROJECT_ID) {
    throw new FirebaseAdminNotConfiguredError();
  }

  const existingApp = getApps().find((app) => app.name === appName);
  if (existingApp) return getAuth(existingApp);

  const credential = env.FIREBASE_SERVICE_ACCOUNT_PATH
    ? cert(resolve(__dirname, "../../../", env.FIREBASE_SERVICE_ACCOUNT_PATH))
    : cert({
        projectId: env.FIREBASE_PROJECT_ID,
        clientEmail: env.FIREBASE_CLIENT_EMAIL!,
        privateKey: env.FIREBASE_PRIVATE_KEY!.replace(/\\n/g, "\n"),
      });

  const app = initializeApp(
    { credential, projectId: env.FIREBASE_PROJECT_ID },
    appName,
  );
  return getAuth(app);
}

function toVerifiedIdentity(token: DecodedIdToken): VerifiedIdentity {
  return {
    uid: token.uid,
    ...(token.email ? { email: token.email } : {}),
    ...(token.name ? { name: token.name } : {}),
  };
}

export const verifyFirebaseToken: TokenVerifier = async (token) => {
  try {
    const decodedToken = await getAdminAuth().verifyIdToken(token, true);
    return toVerifiedIdentity(decodedToken);
  } catch (error) {
    if (error instanceof FirebaseAdminNotConfiguredError) throw error;

    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      typeof error.code === "string" &&
      [
        "auth/argument-error",
        "auth/invalid-id-token",
        "auth/id-token-expired",
        "auth/id-token-revoked",
        "auth/user-disabled",
      ].includes(error.code)
    ) {
      throw new InvalidFirebaseTokenError();
    }

    throw new FirebaseVerificationUnavailableError();
  }
};

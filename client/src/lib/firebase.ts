import { getApp, getApps, initializeApp } from "@firebase/app";
import { getAuth } from "@firebase/auth";
import { env } from "../config/env";

const firebaseApp = env.firebase
  ? getApps().some((app) => app.name === "marketing-agency-web")
    ? getApp("marketing-agency-web")
    : initializeApp(env.firebase, "marketing-agency-web")
  : null;

export const firebaseAuth = firebaseApp ? getAuth(firebaseApp) : null;

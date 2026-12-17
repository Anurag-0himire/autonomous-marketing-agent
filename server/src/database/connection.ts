import mongoose from "mongoose";
import { env } from "../config/env";
import { logger } from "../shared/logger";
import { AgencyClientAccessModel } from "../models/agency-client-access.model";
import { AuditLogModel } from "../models/audit-log.model";
import { CompanyMembershipModel } from "../models/company-membership.model";
import { CompanyModel } from "../models/company.model";
import { UserModel } from "../models/user.model";
import { UsageEventModel } from "../models/usage-event.model";

let connectionAttempt: Promise<void> | null = null;
let retryTimer: NodeJS.Timeout | null = null;
let shuttingDown = false;
let indexesReady = false;
let activeMongoUri = env.MONGODB_URI;

function clearRetry(): void {
  if (retryTimer) {
    clearTimeout(retryTimer);
    retryTimer = null;
  }
}

function scheduleRetry(): void {
  if (!activeMongoUri || shuttingDown || retryTimer || connectionAttempt) return;

  retryTimer = setTimeout(() => {
    retryTimer = null;
    void connectDatabase().catch(() => undefined);
  }, 5000);
  retryTimer.unref();
}

mongoose.connection.on("connected", () => {
  clearRetry();
  logger.info("MongoDB connection established");
});

mongoose.connection.on("disconnected", () => {
  logger.warn("MongoDB connection lost");
  scheduleRetry();
});

mongoose.connection.on("error", (error: Error) => {
  logger.error("MongoDB connection error", { errorName: error.name });
});

export async function connectDatabase(uri: string | undefined = activeMongoUri): Promise<void> {
  if (uri) activeMongoUri = uri;
  if (!activeMongoUri) {
    logger.warn("MongoDB URI is not configured; API will remain not ready");
    return;
  }
  if (mongoose.connection.readyState === 1 && indexesReady) return;
  if (connectionAttempt) return connectionAttempt;

  connectionAttempt = (async () => {
    let failed = false;
    try {
      if (mongoose.connection.readyState !== 1) {
        await mongoose.connect(activeMongoUri!, { serverSelectionTimeoutMS: 5000 });
      }
      await Promise.all([
        UserModel.init(),
        CompanyModel.init(),
        CompanyMembershipModel.init(),
        AgencyClientAccessModel.init(),
        AuditLogModel.init(),
        UsageEventModel.init(),
      ]);
      indexesReady = true;
      clearRetry();
    } catch (error) {
      failed = true;
      indexesReady = false;
      logger.error("MongoDB initial connection failed; API remains not ready", {
        errorName: error instanceof Error ? error.name : "UnknownError",
      });
      throw new Error("MongoDB connection failed.");
    } finally {
      connectionAttempt = null;
      if (failed) scheduleRetry();
    }
  })();

  return connectionAttempt;
}

export type DatabaseStatus = "connected" | "connecting" | "disconnected" | "unconfigured";

export function getDatabaseStatus(): DatabaseStatus {
  if (!activeMongoUri) return "unconfigured";
  if (mongoose.connection.readyState === 1 && indexesReady) return "connected";
  if (mongoose.connection.readyState === 1 || mongoose.connection.readyState === 2) {
    return "connecting";
  }
  return "disconnected";
}

export function isDatabaseReady(): boolean {
  return mongoose.connection.readyState === 1 && indexesReady;
}

export async function closeDatabase(): Promise<void> {
  shuttingDown = true;
  indexesReady = false;
  clearRetry();
  await mongoose.disconnect();
  activeMongoUri = env.MONGODB_URI;
  shuttingDown = false;
}

export { mongoose };

import mongoose, { type ClientSession } from "mongoose";

const standaloneTransactionMessage =
  /^Transaction numbers are only allowed on a replica set member or mongos\.?$/i;

export function isUnsupportedTransactionError(error: unknown, depth = 0): boolean {
  if (typeof error !== "object" || error === null || depth > 3) return false;
  const errorRecord = error as Record<string, unknown>;
  const message =
    error instanceof Error
      ? error.message
      : typeof errorRecord.message === "string"
        ? errorRecord.message
        : typeof errorRecord.errmsg === "string"
          ? errorRecord.errmsg
          : "";
  if (standaloneTransactionMessage.test(message.trim())) {
    return true;
  }
  return ["cause", "errorResponse", "originalError"].some(
    (key) =>
      key in errorRecord && isUnsupportedTransactionError(errorRecord[key], depth + 1),
  );
}

export async function runWithRequiredTransaction<T>(
  operation: (session: ClientSession) => Promise<T>,
): Promise<T> {
  const session = await mongoose.startSession();
  try {
    let result!: T;
    await session.withTransaction(async () => {
      result = await operation(session);
    });
    return result;
  } finally {
    await session.endSession();
  }
}

export async function runWithTransactionFallback<T>(
  operation: (session?: ClientSession) => Promise<T>,
): Promise<T> {
  const session = await mongoose.startSession();
  try {
    let result!: T;
    await session.withTransaction(async () => {
      result = await operation(session);
    });
    return result;
  } catch (error) {
    if (!isUnsupportedTransactionError(error)) throw error;
    return operation();
  } finally {
    await session.endSession();
  }
}

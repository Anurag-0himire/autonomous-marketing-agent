import mongoose, { type ClientSession } from "mongoose";

function transactionUnsupported(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const code = "code" in error ? error.code : undefined;
  const message = error instanceof Error ? error.message : "";
  return (
    code === 20 ||
    /Transaction numbers are only allowed on a replica set member or mongos/i.test(message)
  );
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
    if (!transactionUnsupported(error)) throw error;
    return operation();
  } finally {
    await session.endSession();
  }
}

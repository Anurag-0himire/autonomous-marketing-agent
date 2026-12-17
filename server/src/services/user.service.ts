import { UserModel, type UserDocument } from "../models/user.model";
import { AppError } from "../shared/errors";
import { isDuplicateKeyError } from "../shared/errors";
import type { VerifiedIdentity } from "../types/auth";

export async function synchronizeUser(identity: VerifiedIdentity): Promise<UserDocument> {
  if (!identity.uid || !identity.email) {
    throw new AppError(401, "invalid_identity", "The authenticated account must have an email address.");
  }

  const update: { email: string; displayName?: string } = {
    email: identity.email.trim().toLowerCase(),
  };
  if (identity.name?.trim()) update.displayName = identity.name.trim().slice(0, 120);

  try {
    const user = await UserModel.findOneAndUpdate(
      { firebaseUid: identity.uid },
      { $set: update },
      {
        returnDocument: "after",
        upsert: true,
        runValidators: true,
        setDefaultsOnInsert: true,
      },
    );
    if (!user) throw new Error("User synchronization returned no document.");
    return user;
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      const existingUser = await UserModel.findOne({ firebaseUid: identity.uid });
      if (existingUser) return existingUser;
    }
    throw error;
  }
}

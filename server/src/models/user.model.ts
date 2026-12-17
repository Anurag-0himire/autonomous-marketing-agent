import { model, models, Schema, type HydratedDocument, type Model } from "mongoose";

export interface UserRecord {
  firebaseUid: string;
  email: string;
  displayName?: string;
  createdAt: Date;
  updatedAt: Date;
}

export type UserDocument = HydratedDocument<UserRecord>;

const userSchema = new Schema<UserRecord>(
  {
    firebaseUid: { type: String, required: true, trim: true },
    email: { type: String, required: true, lowercase: true, trim: true },
    displayName: { type: String, trim: true, maxlength: 120 },
  },
  { timestamps: true, versionKey: false },
);

userSchema.index({ firebaseUid: 1 }, { unique: true, name: "unique_firebase_uid" });

export const UserModel =
  (models.User as Model<UserRecord> | undefined) ??
  model<UserRecord>("User", userSchema);

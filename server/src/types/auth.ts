import type { UserDocument } from "../models/user.model";

export interface AuthenticatedContext {
  user: UserDocument;
}

export interface VerifiedIdentity {
  uid: string;
  email?: string;
  name?: string;
}

export type TokenVerifier = (token: string) => Promise<VerifiedIdentity>;

export interface BootstrapConfiguration {
  enabled: boolean;
  agencyName?: string;
  agencySlug?: string;
  ownerFirebaseUid?: string;
}

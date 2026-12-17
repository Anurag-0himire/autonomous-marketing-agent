export class AppError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "AppError";
  }
}

export class FirebaseAdminNotConfiguredError extends Error {
  constructor() {
    super("Firebase Admin is not configured.");
    this.name = "FirebaseAdminNotConfiguredError";
  }
}

export class InvalidFirebaseTokenError extends Error {
  constructor() {
    super("Firebase ID token was rejected.");
    this.name = "InvalidFirebaseTokenError";
  }
}

export class FirebaseVerificationUnavailableError extends Error {
  constructor() {
    super("Firebase token verification is unavailable.");
    this.name = "FirebaseVerificationUnavailableError";
  }
}

export function isDuplicateKeyError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === 11000
  );
}

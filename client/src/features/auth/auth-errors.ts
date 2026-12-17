export function authErrorMessage(error: unknown): string {
  if (!(error instanceof Error) || !("code" in error)) {
    return "Authentication could not be completed. Please try again.";
  }

  switch (error.code) {
    case "auth/invalid-credential":
    case "auth/user-not-found":
    case "auth/wrong-password":
      return "The email or password is incorrect.";
    case "auth/email-already-in-use":
      return "An account already exists for this email.";
    case "auth/weak-password":
      return "Choose a stronger password with at least six characters.";
    case "auth/too-many-requests":
      return "Too many attempts. Wait a little and try again.";
    case "auth/network-request-failed":
      return "Network error. Check your connection and try again.";
    default:
      return "Authentication could not be completed. Please try again.";
  }
}

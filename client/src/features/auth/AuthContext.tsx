import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import {
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signOut,
  updateProfile,
  type User,
} from "@firebase/auth";
import { firebaseAuth } from "../../lib/firebase";

interface AuthContextValue {
  configured: boolean;
  loading: boolean;
  authError: string | null;
  user: User | null;
  login: (email: string, password: string) => Promise<void>;
  register: (name: string, email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(Boolean(firebaseAuth));
  const [authError, setAuthError] = useState<string | null>(null);

  useEffect(() => {
    if (!firebaseAuth) {
      setLoading(false);
      return;
    }

    return onAuthStateChanged(
      firebaseAuth,
      (authenticatedUser) => {
        setUser(authenticatedUser);
        setAuthError(null);
        setLoading(false);
      },
      () => {
        setUser(null);
        setAuthError("Your Firebase session could not be restored. Please sign in again.");
        setLoading(false);
      },
    );
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      configured: Boolean(firebaseAuth),
      loading,
      authError,
      user,
      login: async (email, password) => {
        if (!firebaseAuth) throw new Error("Firebase Authentication is not configured.");
        const credential = await signInWithEmailAndPassword(firebaseAuth, email.trim(), password);
        setUser(credential.user);
      },
      register: async (name, email, password) => {
        if (!firebaseAuth) throw new Error("Firebase Authentication is not configured.");
        const credential = await createUserWithEmailAndPassword(
          firebaseAuth,
          email.trim(),
          password,
        );
        await updateProfile(credential.user, { displayName: name.trim() });
        await credential.user.getIdToken(true);
        setUser(credential.user);
      },
      logout: async () => {
        if (!firebaseAuth) return;
        await signOut(firebaseAuth);
      },
    }),
    [authError, loading, user],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) throw new Error("useAuth must be used within AuthProvider.");
  return context;
}

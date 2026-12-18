import { env } from "../config/env";
import { LocalPosterStorage } from "./local-poster-storage";
import type { PosterStorage } from "./poster-storage";

export interface PosterStorageFactoryConfig {
  nodeEnv: "development" | "test" | "production";
  provider: "disabled" | "local";
  localStorageRoot?: string;
}

export function createPosterStorage(
  config: PosterStorageFactoryConfig = {
    nodeEnv: env.NODE_ENV,
    provider: env.POSTER_STORAGE_PROVIDER,
    localStorageRoot: env.POSTER_LOCAL_STORAGE_ROOT,
  },
): PosterStorage | null {
  switch (config.provider) {
    case "disabled":
      return null;
    case "local":
      if (config.nodeEnv === "production") {
        throw new Error("Local poster storage is disabled in production.");
      }
      if (!config.localStorageRoot) {
        throw new Error("Local poster storage is not configured.");
      }
      return new LocalPosterStorage(config.localStorageRoot);
    default:
      throw new Error("The configured poster storage provider is not supported.");
  }
}

import { env } from "../config/env";
import { MFLUXImageGenerationProvider, type MfluxSpawn } from "./mflux-image-generation-provider";
import type { ImageGenerationProvider } from "./image-generation-provider";

export interface ImageGenerationProviderFactoryConfig {
  nodeEnv: "development" | "test" | "production";
  provider: "disabled" | "local-mflux";
  mfluxExecutablePath?: string;
  mfluxModel?: string;
  mfluxTimeoutMs: number;
  mfluxMaxOutputBytes: number;
}

export function createImageGenerationProvider(
  config: ImageGenerationProviderFactoryConfig = {
    nodeEnv: env.NODE_ENV,
    provider: env.IMAGE_GENERATION_PROVIDER,
    mfluxExecutablePath: env.MFLUX_EXECUTABLE_PATH,
    mfluxModel: env.MFLUX_MODEL,
    mfluxTimeoutMs: env.MFLUX_TIMEOUT_MS,
    mfluxMaxOutputBytes: env.MFLUX_MAX_OUTPUT_BYTES,
  },
  spawnProcess?: MfluxSpawn,
): ImageGenerationProvider | null {
  switch (config.provider) {
    case "disabled":
      return null;
    case "local-mflux":
      if (config.nodeEnv === "production") {
        throw new Error("The local image generation provider is disabled in production.");
      }
      if (!config.mfluxExecutablePath || !config.mfluxModel) {
        throw new Error("Local image generation is not configured.");
      }
      return new MFLUXImageGenerationProvider(
        {
          executablePath: config.mfluxExecutablePath,
          model: config.mfluxModel,
          timeoutMs: config.mfluxTimeoutMs,
          maxOutputBytes: config.mfluxMaxOutputBytes,
        },
        spawnProcess,
      );
    default:
      throw new Error("The configured image generation provider is not supported.");
  }
}

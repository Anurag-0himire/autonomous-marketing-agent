import { spawn, type SpawnOptions } from "node:child_process";
import { chmod, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { tmpdir } from "node:os";
import { inflateSync } from "node:zlib";
import { z } from "zod";
import {
  ImageGenerationError,
  imageGenerationRequestSchema,
  type ImageGenerationProvider,
  type ImageGenerationRequest,
  type ImageGenerationResult,
} from "./image-generation-provider";

const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const CHANNELS_BY_COLOR_TYPE: Record<number, number> = { 2: 3, 6: 4 };
const PNG_CRC_TABLE = Uint32Array.from({ length: 256 }, (_, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit += 1) {
    value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  }
  return value >>> 0;
});
let generationActive = false;

const providerConfigSchema = z
  .object({
    executablePath: z.string().trim().min(1).refine(isAbsolute),
    model: z.string().trim().regex(/^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/),
    timeoutMs: z.number().int().min(1_000).max(600_000),
    maxOutputBytes: z.number().int().min(1_024).max(100_000_000),
  })
  .strict();

export interface MfluxProviderConfig {
  executablePath: string;
  model: string;
  timeoutMs: number;
  maxOutputBytes: number;
}

export interface SpawnedMfluxProcess {
  once(event: "error", listener: (error: Error) => void): this;
  once(
    event: "close",
    listener: (code: number | null, signal: NodeJS.Signals | null) => void,
  ): this;
  kill(signal?: NodeJS.Signals): boolean;
}

export type MfluxSpawn = (
  command: string,
  args: string[],
  options: SpawnOptions,
) => SpawnedMfluxProcess;

interface PngInfo {
  width: number;
  height: number;
}

function pngCrc32(bytes: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc = PNG_CRC_TABLE[(crc ^ byte) & 0xff]! ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function isMissingFile(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "ENOENT"
  );
}

function inspectPng(bytes: Buffer): PngInfo | undefined {
  if (bytes.length < PNG_SIGNATURE.length + 25 || !bytes.subarray(0, 8).equals(PNG_SIGNATURE)) {
    return undefined;
  }

  let offset = PNG_SIGNATURE.length;
  let width: number | undefined;
  let height: number | undefined;
  let colorType: number | undefined;
  let sawIdat = false;
  let sawIend = false;
  const imageData: Buffer[] = [];

  while (offset + 12 <= bytes.length) {
    const length = bytes.readUInt32BE(offset);
    const chunkStart = offset + 8;
    const chunkEnd = chunkStart + length;
    if (chunkEnd + 4 > bytes.length) return undefined;
    if (pngCrc32(bytes.subarray(offset + 4, chunkEnd)) !== bytes.readUInt32BE(chunkEnd)) {
      return undefined;
    }

    const type = bytes.toString("ascii", offset + 4, offset + 8);
    const data = bytes.subarray(chunkStart, chunkEnd);

    if (width === undefined) {
      if (type !== "IHDR" || length !== 13) return undefined;
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      colorType = data[9];
      const channels = CHANNELS_BY_COLOR_TYPE[colorType];
      if (
        width === 0 ||
        height === 0 ||
        width > 1_024 ||
        height > 1_024 ||
        width * height > 1_048_576 ||
        data[8] !== 8 ||
        channels === undefined ||
        data[10] !== 0 ||
        data[11] !== 0 ||
        data[12] !== 0
      ) {
        return undefined;
      }
    } else if (type === "IHDR") {
      return undefined;
    }

    if (type === "IDAT") {
      sawIdat = true;
      imageData.push(data);
    }
    offset = chunkEnd + 4;

    if (type === "IEND") {
      if (length !== 0 || offset !== bytes.length) return undefined;
      sawIend = true;
      break;
    }
  }

  if (!sawIdat || !sawIend || width === undefined || height === undefined || colorType === undefined) {
    return undefined;
  }

  try {
    const channels = CHANNELS_BY_COLOR_TYPE[colorType]!;
    const expectedLength = (width * channels + 1) * height;
    const decoded = inflateSync(Buffer.concat(imageData), {
      maxOutputLength: expectedLength + 1,
    });
    if (decoded.length !== expectedLength) return undefined;
    for (let row = 0; row < height; row += 1) {
      if (decoded[row * (width * channels + 1)]! > 4) return undefined;
    }
  } catch {
    return undefined;
  }

  return { width, height };
}

function buildArguments(
  request: ImageGenerationRequest,
  model: string,
  promptPath: string,
  outputPath: string,
): string[] {
  return [
    "--model",
    model,
    "--prompt-file",
    promptPath,
    "--output",
    outputPath,
    "--width",
    String(request.width),
    "--height",
    String(request.height),
    ...(request.seed === undefined ? [] : ["--seed", String(request.seed)]),
    "--no-exif",
  ];
}

function childEnvironment(tempDirectory: string): NodeJS.ProcessEnv {
  const environment: NodeJS.ProcessEnv = {
    TMPDIR: tempDirectory,
    PYTHONNOUSERSITE: "1",
  };
  if (process.env.HOME) environment.HOME = process.env.HOME;
  if (process.env.PATH) environment.PATH = process.env.PATH;
  return environment;
}

export class MFLUXImageGenerationProvider implements ImageGenerationProvider {
  readonly name = "local-mflux";
  readonly model: string;
  private readonly config: MfluxProviderConfig;
  private readonly spawnProcess: MfluxSpawn;

  constructor(config: MfluxProviderConfig, spawnProcess: MfluxSpawn = spawn) {
    const parsedConfig = providerConfigSchema.safeParse(config);
    if (!parsedConfig.success) {
      throw new Error("Local image generation configuration is invalid.");
    }
    this.config = parsedConfig.data;
    this.model = this.config.model;
    this.spawnProcess = spawnProcess;
  }

  async generateImage(request: ImageGenerationRequest): Promise<ImageGenerationResult> {
    const parsedRequest = imageGenerationRequestSchema.safeParse(request);
    if (!parsedRequest.success) throw new ImageGenerationError("invalid_request");
    if (generationActive) throw new ImageGenerationError("provider_busy");
    generationActive = true;

    const startedAt = Date.now();
    let tempDirectory: string | undefined;
    try {
      tempDirectory = await mkdtemp(join(tmpdir(), "agentx-mflux-"));
      await chmod(tempDirectory, 0o700);
      const promptPath = join(tempDirectory, "prompt.txt");
      const outputPath = join(tempDirectory, "generated.png");
      await writeFile(promptPath, parsedRequest.data.prompt, {
        encoding: "utf8",
        flag: "wx",
        mode: 0o600,
      });

      const child = this.spawnProcess(
        this.config.executablePath,
        buildArguments(parsedRequest.data, this.model, promptPath, outputPath),
        {
          cwd: tempDirectory,
          env: childEnvironment(tempDirectory),
          shell: false,
          stdio: "ignore",
        },
      );
      await this.runProcess(child, outputPath);

      const outputStat = await stat(outputPath).catch((error: unknown) => {
        if (isMissingFile(error)) return undefined;
        throw new ImageGenerationError("invalid_output");
      });
      if (!outputStat?.isFile()) throw new ImageGenerationError("invalid_output");
      if (outputStat.size > this.config.maxOutputBytes) {
        throw new ImageGenerationError("output_too_large");
      }

      const bytes = await readFile(outputPath).catch(() => {
        throw new ImageGenerationError("invalid_output");
      });
      if (bytes.length !== outputStat.size || bytes.length > this.config.maxOutputBytes) {
        throw new ImageGenerationError(
          bytes.length > this.config.maxOutputBytes ? "output_too_large" : "invalid_output",
        );
      }
      const png = inspectPng(bytes);
      if (
        !png ||
        png.width !== parsedRequest.data.width ||
        png.height !== parsedRequest.data.height
      ) {
        throw new ImageGenerationError("invalid_output");
      }

      return {
        bytes,
        mimeType: "image/png",
        width: png.width,
        height: png.height,
        provider: this.name,
        model: this.model,
        usage: { imageCount: 1, durationMs: Date.now() - startedAt },
      };
    } catch (error) {
      if (error instanceof ImageGenerationError) throw error;
      throw new ImageGenerationError("provider_failed");
    } finally {
      if (tempDirectory) {
        try {
          await rm(tempDirectory, { recursive: true, force: true });
        } catch {
          generationActive = false;
          throw new ImageGenerationError("provider_failed");
        }
      }
      generationActive = false;
    }
  }

  private async runProcess(
    child: SpawnedMfluxProcess,
    outputPath: string,
  ): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      let settled = false;
      let terminalError: ImageGenerationError | undefined;
      let timeoutTimer: NodeJS.Timeout;
      let killGraceTimer: NodeJS.Timeout | undefined;
      let sizeCheckTimer: NodeJS.Timeout;
      let sizeCheckInProgress = false;

      const cleanupTimers = () => {
        clearTimeout(timeoutTimer);
        if (killGraceTimer) clearTimeout(killGraceTimer);
        clearInterval(sizeCheckTimer);
      };
      const settle = (error?: ImageGenerationError) => {
        if (settled) return;
        settled = true;
        cleanupTimers();
        if (error) reject(error);
        else resolve();
      };
      const terminate = (error: ImageGenerationError) => {
        if (terminalError) return;
        terminalError = error;
        child.kill("SIGKILL");
        killGraceTimer = setTimeout(() => settle(error), 2_000);
      };

      child.once("error", () => settle(new ImageGenerationError("provider_failed")));
      child.once("close", (code) => {
        if (terminalError) {
          settle(terminalError);
        } else if (code !== 0) {
          settle(new ImageGenerationError("provider_failed"));
        } else {
          settle();
        }
      });

      timeoutTimer = setTimeout(
        () => terminate(new ImageGenerationError("provider_timeout")),
        this.config.timeoutMs,
      );
      sizeCheckTimer = setInterval(() => {
        if (sizeCheckInProgress || terminalError) return;
        sizeCheckInProgress = true;
        void stat(outputPath)
          .then((fileStat) => {
            if (fileStat.size > this.config.maxOutputBytes) {
              terminate(new ImageGenerationError("output_too_large"));
            }
          })
          .catch((error: unknown) => {
            if (!isMissingFile(error)) terminate(new ImageGenerationError("invalid_output"));
          })
          .finally(() => {
            sizeCheckInProgress = false;
          });
      }, 100);
    });
  }
}

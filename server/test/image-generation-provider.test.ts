import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { stat } from "node:fs/promises";
import { dirname } from "node:path";
import { test } from "node:test";
import { deflateSync } from "node:zlib";
import type { SpawnOptions } from "node:child_process";
import {
  createImageGenerationProvider,
  type ImageGenerationProviderFactoryConfig,
} from "../src/integrations/image-generation-provider.factory";
import {
  ImageGenerationError,
  type ImageGenerationRequest,
} from "../src/integrations/image-generation-provider";
import {
  MFLUXImageGenerationProvider,
  type MfluxSpawn,
  type SpawnedMfluxProcess,
} from "../src/integrations/mflux-image-generation-provider";

const MODEL = "mlx-community/flux2-klein-4b-4bit";
const EXECUTABLE = "/opt/test/mflux-generate-flux2";
const REQUEST: ImageGenerationRequest = {
  prompt: "A private test prompt",
  width: 64,
  height: 64,
  seed: 7,
};

function providerConfig(overrides: Partial<ConstructorParameters<
  typeof MFLUXImageGenerationProvider
>[0]> = {}) {
  return {
    executablePath: EXECUTABLE,
    model: MODEL,
    timeoutMs: 1_000,
    maxOutputBytes: 1_000_000,
    ...overrides,
  };
}

function factoryConfig(
  overrides: Partial<ImageGenerationProviderFactoryConfig> = {},
): ImageGenerationProviderFactoryConfig {
  return {
    nodeEnv: "test",
    provider: "local-mflux",
    mfluxExecutablePath: EXECUTABLE,
    mfluxModel: MODEL,
    mfluxTimeoutMs: 1_000,
    mfluxMaxOutputBytes: 1_000_000,
    ...overrides,
  };
}

function pngChunk(type: string, data: Buffer): Buffer {
  const chunk = Buffer.alloc(data.length + 12);
  chunk.writeUInt32BE(data.length, 0);
  chunk.write(type, 4, 4, "ascii");
  data.copy(chunk, 8);
  chunk.writeUInt32BE(pngCrc32(chunk.subarray(4, data.length + 8)), data.length + 8);
  return chunk;
}

function pngCrc32(bytes: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function validPng(width: number, height: number): Buffer {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 2;
  const rawRows = Buffer.alloc((width * 3 + 1) * height);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk("IHDR", header),
    pngChunk("IDAT", deflateSync(rawRows)),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

class FakeChildProcess implements SpawnedMfluxProcess {
  private errorListener?: (error: Error) => void;
  private closeListener?: (code: number | null, signal: NodeJS.Signals | null) => void;
  killedWith?: NodeJS.Signals;

  once(event: "error", listener: (error: Error) => void): this;
  once(
    event: "close",
    listener: (code: number | null, signal: NodeJS.Signals | null) => void,
  ): this;
  once(
    event: "error" | "close",
    listener:
      | ((error: Error) => void)
      | ((code: number | null, signal: NodeJS.Signals | null) => void),
  ): this {
    if (event === "error") this.errorListener = listener as (error: Error) => void;
    else {
      this.closeListener = listener as (
        code: number | null,
        signal: NodeJS.Signals | null,
      ) => void;
    }
    return this;
  }

  kill(signal?: NodeJS.Signals): boolean {
    this.killedWith = signal;
    this.close(null, signal ?? null);
    return true;
  }

  close(code: number | null, signal: NodeJS.Signals | null = null): void {
    this.closeListener?.(code, signal);
  }

  fail(error: Error): void {
    this.errorListener?.(error);
  }
}

interface SpawnCall {
  command: string;
  args: string[];
  options: SpawnOptions;
  child: FakeChildProcess;
  promptContents: string;
}

function createMockSpawn(
  options: {
    image?: Buffer;
    exitCode?: number;
    holdOpen?: boolean;
    failToStart?: boolean;
  } = {},
): { spawn: MfluxSpawn; calls: SpawnCall[]; spawned: Promise<FakeChildProcess> } {
  const calls: SpawnCall[] = [];
  let resolveSpawned!: (child: FakeChildProcess) => void;
  const spawned = new Promise<FakeChildProcess>((resolve) => {
    resolveSpawned = resolve;
  });
  const spawn: MfluxSpawn = (command, args, spawnOptions) => {
    const child = new FakeChildProcess();
    const promptPath = args[args.indexOf("--prompt-file") + 1]!;
    calls.push({
      command,
      args,
      options: spawnOptions,
      child,
      promptContents: readFileSync(promptPath, "utf8"),
    });
    resolveSpawned(child);

    const complete = () => {
      if (options.failToStart) {
        child.fail(new Error("private process details"));
        return;
      }
      const outputPath = args[args.indexOf("--output") + 1]!;
      if (options.image) writeFileSync(outputPath, options.image);
      if (!options.holdOpen) child.close(options.exitCode ?? 0);
    };
    queueMicrotask(complete);

    return child;
  };
  return { spawn, calls, spawned };
}

test("provider factory selects disabled or local MFLUX and rejects local production", () => {
  assert.equal(createImageGenerationProvider(factoryConfig({ provider: "disabled" })), null);
  assert.ok(createImageGenerationProvider(factoryConfig()) instanceof MFLUXImageGenerationProvider);
  assert.throws(
    () => createImageGenerationProvider(factoryConfig({ nodeEnv: "production" })),
    /disabled in production/,
  );
  assert.throws(
    () => createImageGenerationProvider(factoryConfig({ mfluxExecutablePath: undefined })),
    /not configured/,
  );
});

test("MFLUX arguments use a prompt file, no EXIF, and shell:false without inheriting secrets", async () => {
  const image = validPng(REQUEST.width, REQUEST.height);
  const mock = createMockSpawn({ image });
  const previousKey = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = "test-only-secret";
  try {
    const provider = new MFLUXImageGenerationProvider(providerConfig(), mock.spawn);
    const result = await provider.generateImage(REQUEST);
    const call = mock.calls[0]!;
    const promptPath = call.args[call.args.indexOf("--prompt-file") + 1]!;
    const outputPath = call.args[call.args.indexOf("--output") + 1]!;

    assert.equal(call.command, EXECUTABLE);
    assert.equal(call.options.shell, false);
    assert.equal(call.options.cwd, dirname(promptPath));
    assert.equal(call.options.env?.GEMINI_API_KEY, undefined);
    assert.equal(call.promptContents, REQUEST.prompt);
    await assert.rejects(stat(promptPath));
    assert.deepEqual(call.args.slice(0, 2), ["--model", MODEL]);
    assert.equal(call.args.includes("--prompt"), false);
    assert.equal(call.args.includes("--no-exif"), true);
    assert.equal(call.args[call.args.indexOf("--width") + 1], "64");
    assert.equal(call.args[call.args.indexOf("--height") + 1], "64");
    assert.equal(call.args[call.args.indexOf("--seed") + 1], "7");
    await assert.rejects(stat(outputPath));
    assert.equal(result.mimeType, "image/png");
    assert.equal(result.width, 64);
    assert.equal(result.height, 64);
    assert.equal(result.provider, "local-mflux");
    assert.equal(result.model, MODEL);
    assert.equal(result.usage?.imageCount, 1);
  } finally {
    if (previousKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = previousKey;
  }
});

test("MFLUX rejects requests that do not pass server-side validation", async () => {
  const mock = createMockSpawn({ image: validPng(64, 64) });
  const provider = new MFLUXImageGenerationProvider(providerConfig(), mock.spawn);
  await assert.rejects(
    provider.generateImage({ ...REQUEST, width: 65 }),
    (error: unknown) =>
      error instanceof ImageGenerationError && error.kind === "invalid_request",
  );
  assert.equal(mock.calls.length, 0);
});

test("MFLUX maps a timed-out generation to a safe error and kills the process", async () => {
  const mock = createMockSpawn({ holdOpen: true });
  const provider = new MFLUXImageGenerationProvider(
    providerConfig({ timeoutMs: 1_000 }),
    mock.spawn,
  );
  const generation = provider.generateImage(REQUEST);
  const child = await mock.spawned;
  await assert.rejects(
    generation,
    (error: unknown) =>
      error instanceof ImageGenerationError && error.kind === "provider_timeout",
  );
  assert.equal(child.killedWith, "SIGKILL");
});

test("MFLUX reports failed process execution without returning an image", async () => {
  const mock = createMockSpawn({ exitCode: 1 });
  const provider = new MFLUXImageGenerationProvider(providerConfig(), mock.spawn);
  await assert.rejects(
    provider.generateImage(REQUEST),
    (error: unknown) =>
      error instanceof ImageGenerationError && error.kind === "provider_failed",
  );
  const failedPromptPath = mock.calls[0]!.args[mock.calls[0]!.args.indexOf("--prompt-file") + 1]!;
  await assert.rejects(stat(dirname(failedPromptPath)));

  const failedStart = createMockSpawn({ failToStart: true });
  const failedStartProvider = new MFLUXImageGenerationProvider(
    providerConfig(),
    failedStart.spawn,
  );
  await assert.rejects(
    failedStartProvider.generateImage(REQUEST),
    (error: unknown) =>
      error instanceof ImageGenerationError && error.kind === "provider_failed",
  );
});

test("MFLUX rejects missing and invalid image output", async () => {
  const missing = createMockSpawn();
  const provider = new MFLUXImageGenerationProvider(providerConfig(), missing.spawn);
  await assert.rejects(
    provider.generateImage(REQUEST),
    (error: unknown) =>
      error instanceof ImageGenerationError && error.kind === "invalid_output",
  );

  const invalid = createMockSpawn({ image: Buffer.from("not an image") });
  const invalidProvider = new MFLUXImageGenerationProvider(providerConfig(), invalid.spawn);
  await assert.rejects(
    invalidProvider.generateImage(REQUEST),
    (error: unknown) =>
      error instanceof ImageGenerationError && error.kind === "invalid_output",
  );

  const mismatched = createMockSpawn({ image: validPng(64, 72) });
  const mismatchedProvider = new MFLUXImageGenerationProvider(providerConfig(), mismatched.spawn);
  await assert.rejects(
    mismatchedProvider.generateImage(REQUEST),
    (error: unknown) =>
      error instanceof ImageGenerationError && error.kind === "invalid_output",
  );
});

test("MFLUX enforces the output byte limit", async () => {
  const mock = createMockSpawn({ image: Buffer.alloc(2_000) });
  const provider = new MFLUXImageGenerationProvider(
    providerConfig({ maxOutputBytes: 1_024 }),
    mock.spawn,
  );
  await assert.rejects(
    provider.generateImage(REQUEST),
    (error: unknown) =>
      error instanceof ImageGenerationError && error.kind === "output_too_large",
  );
});

test("MFLUX permits only one generation at a time", async () => {
  const mock = createMockSpawn({ image: validPng(64, 64), holdOpen: true });
  const provider = new MFLUXImageGenerationProvider(providerConfig(), mock.spawn);
  const first = provider.generateImage(REQUEST);
  const child = await mock.spawned;
  const secondProvider = new MFLUXImageGenerationProvider(
    providerConfig(),
    createMockSpawn({ image: validPng(64, 64) }).spawn,
  );
  await assert.rejects(
    secondProvider.generateImage(REQUEST),
    (error: unknown) =>
      error instanceof ImageGenerationError && error.kind === "provider_busy",
  );
  child.close(0);
  await first;
  assert.equal(mock.calls.length, 1);
});

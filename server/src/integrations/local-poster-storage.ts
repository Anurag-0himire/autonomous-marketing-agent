import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import {
  chmod,
  lstat,
  mkdir,
  open,
  realpath,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { z } from "zod";
import {
  PosterStorageError,
  isPosterMimeType,
  type PosterStorage,
} from "./poster-storage";

const MAX_POSTER_BYTES = 100_000_000;
const STORAGE_KEY_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const localStorageConfigSchema = z
  .object({ rootDirectory: z.string().trim().min(1).refine(isAbsolute) })
  .strict();

function isMissingFile(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "ENOENT"
  );
}

function isAlreadyExists(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "EEXIST"
  );
}

function isContained(root: string, candidate: string): boolean {
  const pathFromRoot = relative(root, candidate);
  return (
    pathFromRoot !== "" &&
    pathFromRoot !== ".." &&
    !pathFromRoot.startsWith(`..${sep}`) &&
    !isAbsolute(pathFromRoot)
  );
}

function storagePaths(root: string, storageKey: string): {
  directory: string;
  image: string;
} {
  if (!STORAGE_KEY_PATTERN.test(storageKey)) {
    throw new PosterStorageError("invalid_key");
  }
  const directory = resolve(root, storageKey);
  const image = resolve(directory, "image");
  if (!isContained(root, directory) || !isContained(root, image)) {
    throw new PosterStorageError("invalid_key");
  }
  return { directory, image };
}

export class LocalPosterStorage implements PosterStorage {
  readonly name = "local";
  private readonly rootDirectory: string;

  constructor(rootDirectory: string) {
    const config = localStorageConfigSchema.safeParse({ rootDirectory });
    if (!config.success) {
      throw new Error("Local poster storage configuration is invalid.");
    }
    this.rootDirectory = resolve(config.data.rootDirectory);
  }

  async put(storageKey: string, bytes: Buffer, mimeType: string): Promise<void> {
    if (!STORAGE_KEY_PATTERN.test(storageKey)) throw new PosterStorageError("invalid_key");
    if (!isPosterMimeType(mimeType)) throw new PosterStorageError("unsupported_mime_type");
    if (!Buffer.isBuffer(bytes) || bytes.length === 0 || bytes.length > MAX_POSTER_BYTES) {
      throw new PosterStorageError("invalid_image");
    }

    let directory: string | undefined;
    let temporaryFile: string | undefined;
    let directoryCreated = false;
    try {
      const root = await this.prepareRoot(true);
      const paths = storagePaths(root, storageKey);
      directory = paths.directory;
      temporaryFile = resolve(directory, `.${randomUUID()}.tmp`);
      if (!isContained(root, temporaryFile)) throw new PosterStorageError("invalid_key");

      await mkdir(directory, { mode: 0o700 });
      directoryCreated = true;
      await chmod(directory, 0o700);
      const actualDirectory = await realpath(directory);
      if (!isContained(root, actualDirectory)) {
        throw new PosterStorageError("storage_unavailable");
      }

      await writeFile(temporaryFile, bytes, { flag: "wx", mode: 0o600 });
      await rename(temporaryFile, paths.image);
      temporaryFile = undefined;
    } catch (error) {
      let cleanupFailed = false;
      if (temporaryFile) {
        try {
          await rm(temporaryFile, { force: true });
        } catch {
          cleanupFailed = true;
        }
      }
      if (directory && directoryCreated) {
        try {
          await rm(directory, { recursive: true, force: true });
        } catch {
          cleanupFailed = true;
        }
      }
      if (cleanupFailed) throw new PosterStorageError("storage_unavailable");
      if (error instanceof PosterStorageError) throw error;
      if (isAlreadyExists(error)) throw new PosterStorageError("already_exists");
      throw new PosterStorageError("storage_unavailable");
    }
  }

  async read(storageKey: string): Promise<Buffer> {
    if (!STORAGE_KEY_PATTERN.test(storageKey)) throw new PosterStorageError("invalid_key");
    let handle: Awaited<ReturnType<typeof open>> | undefined;
    try {
      const root = await this.prepareRoot(false);
      const paths = storagePaths(root, storageKey);
      const directoryInfo = await lstat(paths.directory);
      if (!directoryInfo.isDirectory() || directoryInfo.isSymbolicLink()) {
        throw new PosterStorageError("not_found");
      }
      const actualDirectory = await realpath(paths.directory);
      if (!isContained(root, actualDirectory)) {
        throw new PosterStorageError("not_found");
      }

      handle = await open(paths.image, constants.O_RDONLY | constants.O_NOFOLLOW);
      const fileInfo = await handle.stat();
      if (!fileInfo.isFile() || fileInfo.size === 0 || fileInfo.size > MAX_POSTER_BYTES) {
        throw new PosterStorageError("not_found");
      }
      return await handle.readFile();
    } catch (error) {
      if (error instanceof PosterStorageError) throw error;
      if (isMissingFile(error)) throw new PosterStorageError("not_found");
      throw new PosterStorageError("storage_unavailable");
    } finally {
      if (handle) {
        try {
          await handle.close();
        } catch {
          throw new PosterStorageError("storage_unavailable");
        }
      }
    }
  }

  async delete(storageKey: string): Promise<void> {
    if (!STORAGE_KEY_PATTERN.test(storageKey)) throw new PosterStorageError("invalid_key");
    try {
      const root = await this.prepareRoot(false);
      const paths = storagePaths(root, storageKey);
      const directoryInfo = await lstat(paths.directory).catch((error: unknown) => {
        if (isMissingFile(error)) return undefined;
        throw error;
      });
      if (!directoryInfo) return;
      if (!directoryInfo.isDirectory() || directoryInfo.isSymbolicLink()) {
        throw new PosterStorageError("storage_unavailable");
      }
      const actualDirectory = await realpath(paths.directory);
      if (!isContained(root, actualDirectory)) {
        throw new PosterStorageError("storage_unavailable");
      }
      await rm(paths.directory, { recursive: true, force: true });
    } catch (error) {
      if (error instanceof PosterStorageError) {
        if (error.kind === "not_found") return;
        throw error;
      }
      if (isMissingFile(error)) return;
      throw new PosterStorageError("storage_unavailable");
    }
  }

  private async prepareRoot(create: boolean): Promise<string> {
    try {
      if (create) await mkdir(this.rootDirectory, { recursive: true, mode: 0o700 });
      const rootInfo = await lstat(this.rootDirectory);
      if (!rootInfo.isDirectory() || rootInfo.isSymbolicLink() || (rootInfo.mode & 0o077) !== 0) {
        throw new PosterStorageError("storage_unavailable");
      }
      const canonicalRoot = await realpath(this.rootDirectory);
      if (!isAbsolute(canonicalRoot)) throw new PosterStorageError("storage_unavailable");
      return canonicalRoot;
    } catch (error) {
      if (error instanceof PosterStorageError) throw error;
      if (isMissingFile(error)) throw new PosterStorageError("not_found");
      throw new PosterStorageError("storage_unavailable");
    }
  }
}

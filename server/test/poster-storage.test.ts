import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { chmod, lstat, mkdtemp, mkdir, readFile, readdir, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { posterStorageProviderSchema } from "../src/config/env";
import { createPosterStorage } from "../src/integrations/poster-storage.factory";
import { LocalPosterStorage } from "../src/integrations/local-poster-storage";
import { PosterStorageError } from "../src/integrations/poster-storage";
import type { PosterMimeType } from "../src/types/poster";

async function temporaryRoot(run: (base: string, root: string) => Promise<void>): Promise<void> {
  const base = await mkdtemp(join(tmpdir(), "agentx-poster-storage-test-"));
  const root = join(base, "private-posters");
  try {
    await run(base, root);
  } finally {
    await rm(base, { recursive: true, force: true });
  }
}

function isStorageError(kind: PosterStorageError["kind"]) {
  return (error: unknown) =>
    error instanceof PosterStorageError && error.kind === kind;
}

test("poster storage configuration defaults to disabled and rejects local production storage", async () => {
  assert.equal(posterStorageProviderSchema.parse(undefined), "disabled");
  assert.equal(
    createPosterStorage({ nodeEnv: "development", provider: "disabled" }),
    null,
  );
  assert.throws(
    () =>
      createPosterStorage({
        nodeEnv: "production",
        provider: "local",
        localStorageRoot: "/private/posters",
      }),
    /disabled in production/,
  );

  await temporaryRoot(async (_base, root) => {
    const storage = createPosterStorage({
      nodeEnv: "test",
      provider: "local",
      localStorageRoot: root,
    });
    assert.ok(storage instanceof LocalPosterStorage);
    await assert.rejects(stat(root));
  });
});

test("local poster storage rejects traversal, absolute, malformed keys, and unsupported MIME types", async () => {
  await temporaryRoot(async (_base, root) => {
    const storage = new LocalPosterStorage(root);
    const invalidMime = "text/html" as PosterMimeType;
    await assert.rejects(storage.read("../escape"), isStorageError("invalid_key"));
    await assert.rejects(storage.read(resolve(root, "absolute")), isStorageError("invalid_key"));
    await assert.rejects(storage.read("not-a-uuid"), isStorageError("invalid_key"));
    await assert.rejects(
      storage.put(randomUUID(), Buffer.from("test"), invalidMime),
      isStorageError("unsupported_mime_type"),
    );
    await assert.rejects(stat(root));
  });
});

test("local storage writes atomically with private modes and supports read/delete without overwriting", async () => {
  await temporaryRoot(async (_base, root) => {
    const storage = new LocalPosterStorage(root);
    const key = randomUUID();
    const bytes = Buffer.from("temporary test bytes; not a generated poster");
    await storage.put(key, bytes, "image/png");

    const rootInfo = await stat(root);
    const directoryInfo = await stat(join(root, key));
    const imagePath = join(root, key, "image");
    const imageInfo = await stat(imagePath);
    assert.equal(rootInfo.mode & 0o077, 0);
    assert.equal(directoryInfo.mode & 0o077, 0);
    assert.equal(imageInfo.mode & 0o077, 0);
    assert.deepEqual(await readdir(join(root, key)), ["image"]);
    assert.deepEqual(await storage.read(key), bytes);

    await assert.rejects(
      storage.put(key, Buffer.from("replacement"), "image/png"),
      isStorageError("already_exists"),
    );
    assert.deepEqual(await readFile(imagePath), bytes);

    await storage.delete(key);
    await assert.rejects(storage.read(key), isStorageError("not_found"));
    assert.deepEqual(await readdir(root), []);
    await storage.delete(key);
  });
});

test("local storage rejects symlinked key directories without following or deleting their targets", async () => {
  await temporaryRoot(async (base, root) => {
    await mkdir(root, { mode: 0o700 });
    await chmod(root, 0o700);
    const key = randomUUID();
    const outside = join(base, "outside");
    await mkdir(outside, { mode: 0o700 });
    const outsideFile = join(outside, "keep");
    await writeFile(outsideFile, "must remain untouched", { mode: 0o600 });
    await symlink(outside, join(root, key), "dir");
    const storage = new LocalPosterStorage(root);

    await assert.rejects(storage.read(key), isStorageError("not_found"));
    await assert.rejects(storage.delete(key), isStorageError("storage_unavailable"));
    assert.equal(await readFile(outsideFile, "utf8"), "must remain untouched");
    assert.ok((await lstat(join(root, key))).isSymbolicLink());
  });
});

test("local storage refuses a group- or world-accessible storage root", async () => {
  await temporaryRoot(async (_base, root) => {
    await mkdir(root, { mode: 0o755 });
    await chmod(root, 0o755);
    const storage = new LocalPosterStorage(root);
    await assert.rejects(
      storage.put(randomUUID(), Buffer.from("test"), "image/png"),
      isStorageError("storage_unavailable"),
    );
  });
});

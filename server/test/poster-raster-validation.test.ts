import assert from "node:assert/strict";
import { test } from "node:test";
import sharp from "sharp";
import {
  MAX_POSTER_RASTER_BYTES,
  PosterRasterValidationError,
  validatePosterRaster,
} from "../src/integrations/poster-raster-validation";

async function createImage(format: "png" | "webp"): Promise<Buffer> {
  const image = sharp({
    create: {
      width: 32,
      height: 24,
      channels: 3,
      background: { r: 25, g: 90, b: 170 },
    },
  });
  return format === "png" ? image.png().toBuffer() : image.webp().toBuffer();
}

function riffChunk(type: string, data: Buffer): Buffer {
  const padding = data.length % 2;
  const chunk = Buffer.alloc(8 + data.length + padding);
  chunk.write(type, 0, 4, "ascii");
  chunk.writeUInt32LE(data.length, 4);
  data.copy(chunk, 8);
  return chunk;
}

function animatedWebpFromStatic(staticWebp: Buffer): Buffer {
  let offset = 12;
  let imageChunk: Buffer | undefined;
  while (offset + 8 <= staticWebp.length) {
    const type = staticWebp.toString("ascii", offset, offset + 4);
    const dataLength = staticWebp.readUInt32LE(offset + 4);
    const chunkLength = 8 + dataLength + (dataLength % 2);
    if (type === "VP8 " || type === "VP8L") {
      imageChunk = staticWebp.subarray(offset, offset + chunkLength);
      break;
    }
    offset += chunkLength;
  }
  if (!imageChunk) throw new Error("The generated WebP has no image bitstream.");

  const extendedHeader = Buffer.alloc(10);
  extendedHeader[0] = 0x02;
  extendedHeader.writeUIntLE(31, 4, 3);
  extendedHeader.writeUIntLE(23, 7, 3);
  const animationControl = Buffer.alloc(6);
  const frameHeader = Buffer.alloc(16);
  frameHeader.writeUIntLE(31, 6, 3);
  frameHeader.writeUIntLE(23, 9, 3);
  frameHeader.writeUIntLE(100, 12, 3);
  const frame = riffChunk("ANMF", Buffer.concat([frameHeader, imageChunk]));
  const chunks = [
    riffChunk("VP8X", extendedHeader),
    riffChunk("ANIM", animationControl),
    frame,
    frame,
  ];
  const body = Buffer.concat([Buffer.from("WEBP", "ascii"), ...chunks]);
  const header = Buffer.alloc(8);
  header.write("RIFF", 0, 4, "ascii");
  header.writeUInt32LE(body.length, 4);
  return Buffer.concat([header, body]);
}

test("validates static PNG and WebP bytes using decoded metadata", async () => {
  const png = await createImage("png");
  const webp = await createImage("webp");
  assert.deepEqual(
    await validatePosterRaster(png, "image/png", 32, 24),
    { format: "png", mimeType: "image/png", width: 32, height: 24 },
  );
  assert.deepEqual(
    await validatePosterRaster(webp, "image/webp", 32, 24),
    { format: "webp", mimeType: "image/webp", width: 32, height: 24 },
  );
});

test("rejects animated WebP containers and malformed or truncated RIFF chunks", async () => {
  const staticWebp = await createImage("webp");
  const animatedWebp = animatedWebpFromStatic(staticWebp);
  const animationMetadata = await sharp(animatedWebp, { animated: true }).metadata();
  assert.equal(animationMetadata.pages, 2);

  await assert.rejects(
    validatePosterRaster(animatedWebp, "image/webp", 32, 24),
    PosterRasterValidationError,
  );
  await assert.rejects(
    validatePosterRaster(staticWebp.subarray(0, staticWebp.length - 1), "image/webp", 32, 24),
    PosterRasterValidationError,
  );

  const invalidChunkLength = Buffer.from(staticWebp);
  invalidChunkLength.writeUInt32LE(0xffff_ffff, 16);
  await assert.rejects(
    validatePosterRaster(invalidChunkLength, "image/webp", 32, 24),
    PosterRasterValidationError,
  );
});

test("rejects MIME spoofing, incorrect dimensions, malformed bytes and oversized input", async () => {
  const png = await createImage("png");
  await assert.rejects(
    validatePosterRaster(png, "image/jpeg", 32, 24),
    PosterRasterValidationError,
  );
  await assert.rejects(
    validatePosterRaster(png, "image/png", 31, 24),
    PosterRasterValidationError,
  );
  await assert.rejects(
    validatePosterRaster(Buffer.from("not an image"), "image/png", 32, 24),
    PosterRasterValidationError,
  );
  await assert.rejects(
    validatePosterRaster(Buffer.alloc(MAX_POSTER_RASTER_BYTES + 1), "image/png", 32, 24),
    PosterRasterValidationError,
  );
});

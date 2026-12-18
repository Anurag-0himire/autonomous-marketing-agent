import sharp from "sharp";
import { POSTER_MIME_TYPES, type PosterMimeType } from "../types/poster";

export const MAX_POSTER_RASTER_BYTES = 18 * 1024 * 1024;
export const MAX_POSTER_RASTER_PIXELS = 4_194_304;

export class PosterRasterValidationError extends Error {
  constructor() {
    super("Poster image data is invalid.");
    this.name = "PosterRasterValidationError";
  }
}

export type PosterRasterFormat = "png" | "jpeg" | "webp";

export interface ValidatedPosterRaster {
  format: PosterRasterFormat;
  mimeType: PosterMimeType;
  width: number;
  height: number;
}

export interface PosterRasterLimits {
  maxBytes: number;
  maxPixels: number;
}

const MIME_TYPES: Record<PosterRasterFormat, PosterMimeType> = {
  png: "image/png",
  jpeg: "image/jpeg",
  webp: "image/webp",
};
const SUPPORTED_MIME_TYPES: readonly string[] = POSTER_MIME_TYPES;

export function detectPosterRasterFormat(bytes: Buffer): PosterRasterFormat | undefined {
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes.subarray(1, 4).toString("ascii") === "PNG" &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return "png";
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "jpeg";
  }
  if (
    bytes.length >= 12 &&
    bytes.subarray(0, 4).toString("ascii") === "RIFF" &&
    bytes.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return "webp";
  }
  return undefined;
}

function hasAnimatedPngChunks(bytes: Buffer): boolean {
  let offset = 8;
  let hasAnimationControl = false;
  let foundEnd = false;

  while (offset < bytes.length) {
    if (offset + 12 > bytes.length) throw new PosterRasterValidationError();
    const dataLength = bytes.readUInt32BE(offset);
    if (dataLength > bytes.length - offset - 12) throw new PosterRasterValidationError();
    const chunkType = bytes.toString("ascii", offset + 4, offset + 8);
    if (chunkType === "acTL") hasAnimationControl = true;
    offset += dataLength + 12;
    if (chunkType === "IEND") {
      if (offset !== bytes.length) throw new PosterRasterValidationError();
      foundEnd = true;
      break;
    }
  }

  if (!foundEnd) throw new PosterRasterValidationError();
  return hasAnimationControl;
}

function hasAnimatedWebpChunks(bytes: Buffer): boolean {
  if (
    bytes.length < 20 ||
    bytes.readUInt32LE(4) !== bytes.length - 8
  ) {
    throw new PosterRasterValidationError();
  }

  const containerEnd = 8 + bytes.readUInt32LE(4);
  let offset = 12;
  let animated = false;

  while (offset < containerEnd) {
    if (containerEnd - offset < 8) throw new PosterRasterValidationError();
    const chunkType = bytes.toString("ascii", offset, offset + 4);
    const dataLength = bytes.readUInt32LE(offset + 4);
    const paddedLength = dataLength + (dataLength % 2);
    if (paddedLength > containerEnd - offset - 8) {
      throw new PosterRasterValidationError();
    }

    if (chunkType === "ANIM" || chunkType === "ANMF") animated = true;
    if (chunkType === "VP8X") {
      if (dataLength < 10) throw new PosterRasterValidationError();
      if ((bytes[offset + 8]! & 0x02) !== 0) animated = true;
    }
    offset += 8 + paddedLength;
  }

  if (offset !== containerEnd) throw new PosterRasterValidationError();
  return animated;
}

function validateExpectedMetadata(
  mimeType: unknown,
  width: unknown,
  height: unknown,
  limits: PosterRasterLimits,
): asserts mimeType is PosterMimeType {
  if (
    typeof mimeType !== "string" ||
    !SUPPORTED_MIME_TYPES.includes(mimeType) ||
    typeof width !== "number" ||
    typeof height !== "number" ||
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width < 1 ||
    height < 1 ||
    width > 10_000 ||
    height > 10_000 ||
    width * height > limits.maxPixels
  ) {
    throw new PosterRasterValidationError();
  }
}

export async function validatePosterRaster(
  bytes: unknown,
  mimeType: unknown,
  expectedWidth: unknown,
  expectedHeight: unknown,
  limits: PosterRasterLimits = {
    maxBytes: MAX_POSTER_RASTER_BYTES,
    maxPixels: MAX_POSTER_RASTER_PIXELS,
  },
): Promise<ValidatedPosterRaster> {
  if (
    !Buffer.isBuffer(bytes) ||
    bytes.length === 0 ||
    bytes.length > limits.maxBytes ||
    !Number.isSafeInteger(limits.maxBytes) ||
    limits.maxBytes < 1 ||
    !Number.isSafeInteger(limits.maxPixels) ||
    limits.maxPixels < 1
  ) {
    throw new PosterRasterValidationError();
  }
  validateExpectedMetadata(mimeType, expectedWidth, expectedHeight, limits);

  const format = detectPosterRasterFormat(bytes);
  if (!format || MIME_TYPES[format] !== mimeType) {
    throw new PosterRasterValidationError();
  }
  if (
    (format === "png" && hasAnimatedPngChunks(bytes)) ||
    (format === "webp" && hasAnimatedWebpChunks(bytes))
  ) {
    throw new PosterRasterValidationError();
  }

  try {
    const image = sharp(bytes, {
      failOn: "error",
      limitInputPixels: limits.maxPixels,
      sequentialRead: true,
    });
    const metadata = await image.metadata();
    if (
      metadata.format !== format ||
      metadata.width !== expectedWidth ||
      metadata.height !== expectedHeight ||
      !metadata.width ||
      !metadata.height ||
      metadata.width * metadata.height > limits.maxPixels ||
      (metadata.pages ?? 1) !== 1
    ) {
      throw new PosterRasterValidationError();
    }

    await image.stats();
    return {
      format,
      mimeType: MIME_TYPES[format],
      width: metadata.width,
      height: metadata.height,
    };
  } catch {
    throw new PosterRasterValidationError();
  }
}

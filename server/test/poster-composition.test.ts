import assert from "node:assert/strict";
import { test } from "node:test";
import sharp from "sharp";
import { PosterCompositionError, type PosterCompositionInput } from "../src/integrations/poster-composition";
import { SharpResvgPosterComposer } from "../src/integrations/sharp-resvg-poster-composer";
import { escapeSvgText } from "../src/services/poster-layout";

async function makeImage(
  width: number,
  height: number,
  background: { r: number; g: number; b: number; alpha?: number },
  format: "png" | "jpeg" | "webp" = "png",
): Promise<Buffer> {
  const image = sharp({
    create: {
      width,
      height,
      channels: 4,
      background: { ...background, alpha: background.alpha ?? 1 },
    },
  });
  if (format === "jpeg") return image.jpeg().toBuffer();
  if (format === "webp") return image.webp().toBuffer();
  return image.png().toBuffer();
}

async function imageInfo(bytes: Buffer) {
  const metadata = await sharp(bytes).metadata();
  return {
    width: metadata.width!,
    height: metadata.height!,
    mimeType:
      metadata.format === "jpeg"
        ? ("image/jpeg" as const)
        : metadata.format === "webp"
          ? ("image/webp" as const)
          : ("image/png" as const),
  };
}

function pngChunk(type: string, data: Buffer): Buffer {
  const typeBytes = Buffer.from(type, "ascii");
  const crcInput = Buffer.concat([typeBytes, data]);
  let crc = 0xffffffff;
  for (const byte of crcInput) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
    }
  }
  const chunk = Buffer.alloc(12 + data.length);
  chunk.writeUInt32BE(data.length, 0);
  typeBytes.copy(chunk, 4);
  data.copy(chunk, 8);
  chunk.writeUInt32BE((crc ^ 0xffffffff) >>> 0, 8 + data.length);
  return chunk;
}

async function twoFramePng(): Promise<Buffer> {
  const png = await makeImage(1, 1, { r: 20, g: 40, b: 60 });
  const ihdr: Buffer[] = [];
  const imageData: Buffer[] = [];
  let iend: Buffer | undefined;
  for (let offset = 8; offset < png.length;) {
    const length = png.readUInt32BE(offset);
    const type = png.toString("ascii", offset + 4, offset + 8);
    const chunk = png.subarray(offset, offset + 12 + length);
    if (type === "IHDR") ihdr.push(chunk);
    if (type === "IDAT") imageData.push(chunk);
    if (type === "IEND") iend = chunk;
    offset += 12 + length;
  }
  const frameControl = (sequence: number) => {
    const data = Buffer.alloc(26);
    data.writeUInt32BE(sequence, 0);
    data.writeUInt32BE(1, 4);
    data.writeUInt32BE(1, 8);
    data.writeUInt16BE(1, 20);
    data.writeUInt16BE(10, 22);
    return pngChunk("fcTL", data);
  };
  const compressedPixels = Buffer.concat(
    imageData.map((chunk) => chunk.subarray(8, chunk.length - 4)),
  );
  const animationControl = Buffer.alloc(8);
  animationControl.writeUInt32BE(2, 0);
  const frameData = Buffer.alloc(4 + compressedPixels.length);
  frameData.writeUInt32BE(2, 0);
  compressedPixels.copy(frameData, 4);
  return Buffer.concat([
    png.subarray(0, 8),
    ...ihdr,
    pngChunk("acTL", animationControl),
    frameControl(0),
    ...imageData,
    frameControl(1),
    pngChunk("fdAT", frameData),
    iend!,
  ]);
}

async function inputFor(
  format: "square" | "portrait",
  backgroundBytes: Buffer,
  copy: PosterCompositionInput["copy"] = {},
): Promise<PosterCompositionInput> {
  const background = await imageInfo(backgroundBytes);
  return {
    background: {
      bytes: backgroundBytes,
      mimeType: background.mimeType,
      width: background.width,
      height: background.height,
    },
    format,
    copy,
    brandColors: ["#134e4a", "#fbbf24"],
    visualStyle: "clean editorial",
  };
}

function malformedInput(bytes: Buffer): PosterCompositionInput {
  return {
    background: { bytes, mimeType: "image/png", width: 1, height: 1 },
    format: "square",
    copy: {},
    brandColors: [],
    visualStyle: "",
  };
}

test("composes square and portrait posters with bundled English and Nepali fonts", async () => {
  const background = await makeImage(1024, 1024, { r: 90, g: 115, b: 145 });
  for (const format of ["square", "portrait"] as const) {
    const composer = new SharpResvgPosterComposer();
    const input = await inputFor(format, background, {
      headline: "Useful ideas for growing your business — नयाँ सम्भावना",
      supportingText: "काठमाडौँका व्यवसायका लागि उपयोगी सामग्री",
      ctaText: "Learn more",
    });
    const result = await composer.compose(input);
    const metadata = await sharp(result.bytes).metadata();
    assert.equal(result.mimeType, "image/png");
    assert.equal(result.width, 1080);
    assert.equal(result.height, format === "square" ? 1080 : 1350);
    assert.equal(metadata.format, "png");
    assert.equal(metadata.width, result.width);
    assert.equal(metadata.height, result.height);
    assert.match(result.layoutId, new RegExp(`^${format}-editorial-v1$`));
    assert.equal(result.compositionVersion, "1.0.0");
  }
});

test("accepts supported raster signatures and rejects unsupported or malformed input", async () => {
  const composer = new SharpResvgPosterComposer();
  for (const format of ["png", "jpeg", "webp"] as const) {
    const bytes = await makeImage(80, 60, { r: 20, g: 80, b: 180 }, format);
    const input = await inputFor("square", bytes, { headline: "A clear message" });
    assert.equal((await composer.compose(input)).mimeType, "image/png");
  }

  const malformed = malformedInput(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  await assert.rejects(
    composer.compose(malformed),
    (error: unknown) =>
      error instanceof PosterCompositionError && error.kind === "invalid_background",
  );
  const unsupported = malformedInput(Buffer.from("GIF89a;not-an-image"));
  await assert.rejects(
    composer.compose(unsupported),
    (error: unknown) =>
      error instanceof PosterCompositionError && error.kind === "invalid_background",
  );
});

test("rejects APNG input even if the decoder exposes only its first frame", async () => {
  const bytes = await twoFramePng();
  const input = await inputFor("square", bytes);
  await assert.rejects(
    new SharpResvgPosterComposer().compose(input),
    (error: unknown) =>
      error instanceof PosterCompositionError && error.kind === "invalid_background",
  );
});

test("rejects oversized byte and decoded-pixel inputs before composition", async () => {
  const composer = new SharpResvgPosterComposer();
  const oversized = Buffer.alloc(20 * 1024 * 1024 + 1);
  oversized.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const oversizedInput: PosterCompositionInput = {
    background: {
      bytes: oversized,
      mimeType: "image/png",
      width: 1,
      height: 1,
    },
    format: "square",
    copy: {},
    brandColors: [],
    visualStyle: "",
  };
  await assert.rejects(
    composer.compose(oversizedInput),
    (error: unknown) =>
      error instanceof PosterCompositionError && error.kind === "invalid_background",
  );

  const largeImage = await makeImage(4097, 1024, { r: 0, g: 0, b: 0 });
  const largeInput = await inputFor("square", largeImage);
  await assert.rejects(
    composer.compose(largeInput),
    (error: unknown) =>
      error instanceof PosterCompositionError && error.kind === "invalid_background",
  );
});

test("escapes SVG injection attempts and accepts exact text as visible copy", async () => {
  const injection = `<image href="file:///private/secret">& 'literal'`;
  assert.equal(
    escapeSvgText(injection),
    "&lt;image href=&quot;file:///private/secret&quot;&gt;&amp; &apos;literal&apos;",
  );
  const background = await makeImage(128, 128, { r: 60, g: 80, b: 100 });
  const result = await new SharpResvgPosterComposer().compose(
    await inputFor("square", background, { headline: injection }),
  );
  assert.equal((await sharp(result.bytes).metadata()).format, "png");
});

test("rejects malformed brand colors and copy that cannot fit", async () => {
  const background = await makeImage(128, 128, { r: 60, g: 80, b: 100 });
  const composer = new SharpResvgPosterComposer();
  const invalidColor = await inputFor("square", background, { headline: "A valid headline" });
  invalidColor.brandColors = ["url(javascript:alert(1))"];
  await assert.rejects(
    composer.compose(invalidColor),
    (error: unknown) =>
      error instanceof PosterCompositionError && error.kind === "invalid_request",
  );
  await assert.rejects(
    composer.compose(
    await inputFor("square", background, { headline: "अ".repeat(115) }),
    ),
    (error: unknown) =>
      error instanceof PosterCompositionError && error.kind === "copy_overflow",
  );
});

test("logo composition is optional and accepts only validated raster bytes", async () => {
  const background = await makeImage(128, 128, { r: 70, g: 90, b: 110 });
  const logo = await makeImage(72, 32, { r: 220, g: 30, b: 60 });
  const withoutLogo = await new SharpResvgPosterComposer().compose(
    await inputFor("square", background, { headline: "No fake logo placeholder" }),
  );
  const withLogoInput = await inputFor("square", background, { headline: "Managed logo bytes" });
  const logoInfo = await imageInfo(logo);
  const logoRaster = {
    bytes: logo,
    mimeType: logoInfo.mimeType,
    width: logoInfo.width,
    height: logoInfo.height,
  };
  withLogoInput.logo = logoRaster;
  const withLogo = await new SharpResvgPosterComposer().compose(withLogoInput);
  assert.notDeepEqual(withLogo.bytes, withoutLogo.bytes);

  logoRaster.bytes = Buffer.from("not-an-image");
  await assert.rejects(
    new SharpResvgPosterComposer().compose(withLogoInput),
    (error: unknown) =>
      error instanceof PosterCompositionError && error.kind === "invalid_logo",
  );
});

test("bounds active and queued composition across composer instances", async () => {
  const background = await makeImage(256, 256, { r: 80, g: 100, b: 120 });
  const input = await inputFor("square", background, { headline: "Bounded composition" });
  const first = new SharpResvgPosterComposer().compose(input);
  const second = new SharpResvgPosterComposer().compose(input);
  const third = new SharpResvgPosterComposer().compose(input);
  await assert.rejects(
    new SharpResvgPosterComposer().compose(input),
    (error: unknown) =>
      error instanceof PosterCompositionError && error.kind === "composer_busy",
  );
  await Promise.all([first, second, third]);
});

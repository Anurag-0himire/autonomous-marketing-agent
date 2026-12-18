import { Resvg } from "@resvg/resvg-js";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import sharp from "sharp";
import type { OverlayOptions } from "sharp";
import {
  PosterCompositionError,
  posterCompositionInputSchema,
  type PosterCompositionEngine,
  type PosterCompositionInput,
  type PosterCompositionResult,
} from "./poster-composition";
import {
  detectPosterRasterFormat,
  validatePosterRaster,
} from "./poster-raster-validation";
import {
  escapeSvgText,
  fitSingleLine,
  fitTextToBox,
  resolvePosterLayout,
  resolvePosterPalette,
  type TextMeasure,
} from "../services/poster-layout";

const MAX_BACKGROUND_BYTES = 20 * 1024 * 1024;
const MAX_BACKGROUND_PIXELS = 4_194_304;
const MAX_LOGO_BYTES = 4 * 1024 * 1024;
const MAX_LOGO_PIXELS = 1_048_576;
const MAX_OUTPUT_BYTES = 18 * 1024 * 1024;
const COMPOSITION_VERSION = "1.0.0";
const FONT_ASSET_DIR = [
  resolve(__dirname, "../assets/fonts"),
  resolve(__dirname, "../../assets/fonts"),
].find(existsSync) ?? resolve(__dirname, "../../assets/fonts");
const FONT_FILES = [
  join(FONT_ASSET_DIR, "NotoSans-Latin-Variable.ttf"),
  join(FONT_ASSET_DIR, "NotoSansDevanagari-Variable.ttf"),
];
const FONT_FAMILY = "Noto Sans, Noto Sans Devanagari";
const FONT_OPTIONS = {
  loadSystemFonts: false,
  fontFiles: FONT_FILES,
  defaultFontFamily: "Noto Sans",
  sansSerifFamily: "Noto Sans",
};
const RESVG_OPTIONS = { font: FONT_OPTIONS };
const MAX_QUEUED_COMPOSITIONS = 2;
let compositionActive = false;
const compositionQueue: Array<() => void> = [];

async function acquireCompositionSlot(): Promise<boolean> {
  if (!compositionActive) {
    compositionActive = true;
    return true;
  }
  if (compositionQueue.length >= MAX_QUEUED_COMPOSITIONS) return false;
  await new Promise<void>((resolveNext) => compositionQueue.push(resolveNext));
  return true;
}

function releaseCompositionSlot(): void {
  const next = compositionQueue.shift();
  if (next) next();
  else compositionActive = false;
}

function validateDynamicText(value: string | undefined): void {
  if (value && /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u202a-\u202e\u2066-\u2069]/u.test(value)) {
    throw new PosterCompositionError("invalid_request");
  }
}

function makeDocument(content: string, width: number, height: number): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${content}</svg>`;
}

function makeTextMeasure(): TextMeasure {
  const cache = new Map<string, number>();
  return (text, fontSize, weight) => {
    const key = `${fontSize}:${weight}:${text}`;
    const cached = cache.get(key);
    if (cached !== undefined) return cached;
    const svg = makeDocument(
      `<text x="0" y="120" font-family="${FONT_FAMILY}" font-size="${fontSize}" font-weight="${weight}">${escapeSvgText(text)}</text>`,
      24_000,
      180,
    );
    const bounds = new Resvg(svg, RESVG_OPTIONS).getBBox();
    const width = bounds?.width ?? 0;
    if (!Number.isFinite(width) || width <= 0) throw new PosterCompositionError("composition_failed");
    if (cache.size < 4096) cache.set(key, width);
    return width;
  };
}

async function validateRaster(
  bytes: Buffer,
  mimeType: string,
  width: number,
  height: number,
  options: { maxBytes: number; maxPixels: number; failure: "invalid_background" | "invalid_logo" },
): Promise<"png" | "jpeg" | "webp"> {
  try {
    return (
      await validatePosterRaster(bytes, mimeType, width, height, {
        maxBytes: options.maxBytes,
        maxPixels: options.maxPixels,
      })
    ).format;
  } catch (error) {
    if (error instanceof PosterCompositionError) throw error;
    throw new PosterCompositionError(options.failure);
  }
}

function buildTextOverlay(
  input: PosterCompositionInput,
  measure: TextMeasure,
): { svg: string; layoutId: string; logoPosition: { left: number; top: number; width: number; height: number } } {
  const layout = resolvePosterLayout(
    input.format,
    input.layoutSelection,
    input.visualStyle,
  );
  const palette = resolvePosterPalette(input.brandColors);
  const title = fitTextToBox(input.copy.headline, layout.title, measure);
  const supporting = fitTextToBox(input.copy.supportingText, layout.supporting, measure);
  const ctaFontSize = fitSingleLine(
    input.copy.ctaText,
    layout.cta.width - 48,
    layout.cta.maxFontSize,
    layout.cta.minFontSize,
    600,
    measure,
  );
  const contactFontSize = fitSingleLine(
    input.copy.contactLine,
    layout.contact.width,
    layout.contact.maxFontSize,
    layout.contact.minFontSize,
    400,
    measure,
  );
  const pieces: string[] = [
    `<defs><linearGradient id="poster-scrim" x1="0" y1="0" x2="0" y2="1"><stop offset="${layout.scrimStart}" stop-color="#000000" stop-opacity="0"/><stop offset="1" stop-color="#000000" stop-opacity="${layout.scrimOpacity}"/></linearGradient></defs>`,
    `<rect x="0" y="0" width="${layout.dimensions.width}" height="${layout.dimensions.height}" fill="url(#poster-scrim)"/>`,
  ];

  let totalHeight = (title?.height ?? 0) + (supporting?.height ?? 0);
  const gapAfterTitle = title && supporting ? 18 : 0;
  const gapAfterSupporting = (ctaFontSize || contactFontSize) && (title || supporting) ? 18 : 0;
  const gapAfterCta = ctaFontSize && contactFontSize ? 16 : 0;
  totalHeight +=
    gapAfterTitle +
    gapAfterSupporting +
    (ctaFontSize ? layout.cta.height : 0) +
    gapAfterCta +
    (contactFontSize ? Math.ceil(contactFontSize * 1.3) : 0);
  const safeBottom = layout.dimensions.height - layout.margin;
  const groupTop = Math.max(layout.contentTop, safeBottom - totalHeight);
  if (groupTop + totalHeight > safeBottom) {
    throw new PosterCompositionError("copy_overflow");
  }
  if (totalHeight > 0) {
    pieces.push(
      layout.bold
        ? `<rect x="${layout.margin}" y="${groupTop - 20}" width="96" height="10" rx="5" fill="${palette.accent}"/>`
        : `<rect x="${layout.margin}" y="${groupTop - 18}" width="56" height="5" rx="2.5" fill="${palette.accent}"/>`,
    );
    if (layout.bold) {
      pieces.push(
        `<rect x="${layout.dimensions.width - layout.margin + 16}" y="${groupTop}" width="8" height="${totalHeight}" rx="4" fill="${palette.primary}" fill-opacity="0.88"/>`,
      );
    }
  }

  let cursorY = groupTop;
  if (title) {
    pieces.push(
      `<text x="${layout.title.x}" y="${cursorY + title.fontSize}" fill="#ffffff" font-family="${FONT_FAMILY}" font-size="${title.fontSize}" font-weight="700">${title.lines
        .map(
          (line, index) =>
            `<tspan x="${layout.title.x}" dy="${index === 0 ? 0 : title.lineHeight}">${escapeSvgText(line)}</tspan>`,
        )
        .join("")}</text>`,
    );
    cursorY += title.height + gapAfterTitle;
  }
  if (supporting) {
    pieces.push(
      `<text x="${layout.supporting.x}" y="${cursorY + supporting.fontSize}" fill="#ffffff" font-family="${FONT_FAMILY}" font-size="${supporting.fontSize}" font-weight="400">${supporting.lines
        .map(
          (line, index) =>
            `<tspan x="${layout.supporting.x}" dy="${index === 0 ? 0 : supporting.lineHeight}">${escapeSvgText(line)}</tspan>`,
        )
        .join("")}</text>`,
    );
    cursorY += supporting.height + gapAfterSupporting;
  }
  if (ctaFontSize && input.copy.ctaText) {
    const ctaWidth = Math.min(
      layout.cta.width,
      Math.max(220, Math.ceil(measure(input.copy.ctaText, ctaFontSize, 600) + 48)),
    );
    const textY = cursorY + Math.floor((layout.cta.height + ctaFontSize) / 2) - 2;
    pieces.push(
      `<rect x="${layout.cta.x}" y="${cursorY}" width="${ctaWidth}" height="${layout.cta.height}" rx="${layout.bold ? 20 : 10}" fill="${palette.accent}"/>`,
      `<text x="${layout.cta.x + ctaWidth / 2}" y="${textY}" text-anchor="middle" fill="${palette.accentForeground}" font-family="${FONT_FAMILY}" font-size="${ctaFontSize}" font-weight="600">${escapeSvgText(input.copy.ctaText)}</text>`,
    );
    cursorY += layout.cta.height + gapAfterCta;
  }
  if (contactFontSize && input.copy.contactLine) {
    const textY = cursorY + contactFontSize;
    pieces.push(
      `<text x="${layout.contact.x}" y="${textY}" fill="#ffffff" fill-opacity="0.9" font-family="${FONT_FAMILY}" font-size="${contactFontSize}" font-weight="400">${escapeSvgText(input.copy.contactLine)}</text>`,
    );
  }
  return {
    svg: makeDocument(pieces.join(""), layout.dimensions.width, layout.dimensions.height),
    layoutId: layout.id,
    logoPosition: {
      left: layout.logo.x,
      top: layout.logo.y,
      width: layout.logo.width,
      height: layout.logo.height,
    },
  };
}

export class SharpResvgPosterComposer implements PosterCompositionEngine {
  readonly version = COMPOSITION_VERSION;

  async compose(input: PosterCompositionInput): Promise<PosterCompositionResult> {
    const parsed = posterCompositionInputSchema.safeParse(input);
    if (!parsed.success) throw new PosterCompositionError("invalid_request");
    for (const copy of Object.values(parsed.data.copy)) validateDynamicText(copy);
    if (!(await acquireCompositionSlot())) {
      throw new PosterCompositionError("composer_busy");
    }
    try {
      const request = parsed.data;
      const backgroundType = await validateRaster(
        request.background.bytes,
        request.background.mimeType,
        request.background.width,
        request.background.height,
        {
          maxBytes: MAX_BACKGROUND_BYTES,
          maxPixels: MAX_BACKGROUND_PIXELS,
          failure: "invalid_background",
        },
      );
      if (backgroundType === "webp" && request.background.bytes.length > MAX_BACKGROUND_BYTES) {
        throw new PosterCompositionError("invalid_background");
      }

      if (request.logo) {
        await validateRaster(
          request.logo.bytes,
          request.logo.mimeType,
          request.logo.width,
          request.logo.height,
          {
            maxBytes: MAX_LOGO_BYTES,
            maxPixels: MAX_LOGO_PIXELS,
            failure: "invalid_logo",
          },
        );
      }

      const layout = resolvePosterLayout(
        request.format,
        request.layoutSelection,
        request.visualStyle,
      );
      const background = await sharp(request.background.bytes, {
        failOn: "error",
        limitInputPixels: MAX_BACKGROUND_PIXELS,
        sequentialRead: true,
      })
        .rotate()
        .resize(layout.dimensions.width, layout.dimensions.height, {
          fit: "cover",
          position: "attention",
          kernel: "lanczos3",
        })
        .png()
        .toBuffer();

      const overlay = buildTextOverlay(request, makeTextMeasure());
      const overlayBytes = Buffer.from(
        new Resvg(overlay.svg, RESVG_OPTIONS).render().asPng(),
      );
      const composites: OverlayOptions[] = [{ input: overlayBytes, left: 0, top: 0 }];
      if (request.logo) {
        const logoBytes = await sharp(request.logo.bytes, {
          failOn: "error",
          limitInputPixels: MAX_LOGO_PIXELS,
          sequentialRead: true,
        })
          .resize(overlay.logoPosition.width, overlay.logoPosition.height, {
            fit: "inside",
            withoutEnlargement: true,
          })
          .png()
          .toBuffer();
        composites.push({
          input: logoBytes,
          left: overlay.logoPosition.left,
          top: overlay.logoPosition.top,
        });
      }

      const output = await sharp(background)
        .composite(composites)
        .png({ compressionLevel: 9, adaptiveFiltering: true })
        .toBuffer({ resolveWithObject: true });
      if (
        output.info.format !== "png" ||
        output.info.width !== layout.dimensions.width ||
        output.info.height !== layout.dimensions.height ||
        output.data.length > MAX_OUTPUT_BYTES ||
        detectPosterRasterFormat(output.data) !== "png"
      ) {
        throw new PosterCompositionError("output_invalid");
      }
      return {
        bytes: output.data,
        mimeType: "image/png",
        width: output.info.width,
        height: output.info.height,
        layoutId: overlay.layoutId,
        compositionVersion: COMPOSITION_VERSION,
      };
    } catch (error) {
      if (error instanceof PosterCompositionError) throw error;
      throw new PosterCompositionError("composition_failed");
    } finally {
      releaseCompositionSlot();
    }
  }
}

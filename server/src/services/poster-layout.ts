import {
  PosterCompositionError,
  type PosterFormat,
  type PosterLayoutSelection,
} from "../integrations/poster-composition";

export interface PosterDimensions {
  width: number;
  height: number;
}

export interface PosterBox {
  x: number;
  width: number;
  maxLines: number;
  maxFontSize: number;
  minFontSize: number;
  weight: 400 | 600 | 700;
  lineHeight: number;
}

export interface PosterLayout {
  id: string;
  format: PosterFormat;
  dimensions: PosterDimensions;
  margin: number;
  contentTop: number;
  logo: { x: number; y: number; width: number; height: number };
  title: PosterBox;
  supporting: PosterBox;
  cta: { x: number; width: number; height: number; maxFontSize: number; minFontSize: number };
  contact: { x: number; width: number; maxFontSize: number; minFontSize: number };
  scrimStart: number;
  scrimOpacity: number;
  bold: boolean;
}

export interface FittedText {
  lines: string[];
  fontSize: number;
  lineHeight: number;
  height: number;
}

export type TextMeasure = (
  text: string,
  fontSize: number,
  weight: PosterBox["weight"],
) => number;

interface PosterPalette {
  primary: string;
  accent: string;
  accentForeground: "#000000" | "#ffffff";
}

const FALLBACK_PRIMARY = "#1b2a41";
const FALLBACK_ACCENT = "#4f46e5";
const HEX_COLOR = /^#(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i;

const VARIANTS = {
  square: {
    dimensions: { width: 1080, height: 1080 },
    margin: 84,
    contentTop: 430,
    logo: { x: 84, y: 72, width: 220, height: 92 },
    title: {
      x: 84,
      width: 912,
      maxLines: 3,
      maxFontSize: 76,
      minFontSize: 52,
      weight: 700 as const,
      lineHeight: 1.08,
    },
    supporting: {
      x: 84,
      width: 880,
      maxLines: 2,
      maxFontSize: 38,
      minFontSize: 28,
      weight: 400 as const,
      lineHeight: 1.2,
    },
    cta: { x: 84, width: 460, height: 66, maxFontSize: 30, minFontSize: 22 },
    contact: { x: 84, width: 910, maxFontSize: 18, minFontSize: 15 },
    scrimStart: 0.36,
    scrimOpacity: 0.76,
  },
  portrait: {
    dimensions: { width: 1080, height: 1350 },
    margin: 84,
    contentTop: 790,
    logo: { x: 84, y: 76, width: 220, height: 92 },
    title: {
      x: 84,
      width: 912,
      maxLines: 3,
      maxFontSize: 74,
      minFontSize: 50,
      weight: 700 as const,
      lineHeight: 1.08,
    },
    supporting: {
      x: 84,
      width: 880,
      maxLines: 2,
      maxFontSize: 36,
      minFontSize: 27,
      weight: 400 as const,
      lineHeight: 1.2,
    },
    cta: { x: 84, width: 460, height: 64, maxFontSize: 29, minFontSize: 21 },
    contact: { x: 84, width: 910, maxFontSize: 18, minFontSize: 15 },
    scrimStart: 0.48,
    scrimOpacity: 0.78,
  },
} as const;

function colorChannels(color: string): [number, number, number, number] {
  const hex = color.slice(1);
  if (hex.length === 3) {
    return [
      Number.parseInt(hex[0]! + hex[0]!, 16),
      Number.parseInt(hex[1]! + hex[1]!, 16),
      Number.parseInt(hex[2]! + hex[2]!, 16),
      1,
    ];
  }
  const red = Number.parseInt(hex.slice(0, 2), 16);
  const green = Number.parseInt(hex.slice(2, 4), 16);
  const blue = Number.parseInt(hex.slice(4, 6), 16);
  const alpha = hex.length === 8 ? Number.parseInt(hex.slice(6, 8), 16) / 255 : 1;
  return [red, green, blue, alpha];
}

function relativeLuminance(color: string): number {
  const [red, green, blue] = colorChannels(color).map((channel) => {
    const value = channel / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return red! * 0.2126 + green! * 0.7152 + blue! * 0.0722;
}

function contrastRatio(left: number, right: number): number {
  const lighter = Math.max(left, right);
  const darker = Math.min(left, right);
  return (lighter + 0.05) / (darker + 0.05);
}

export function resolvePosterPalette(colors: string[]): PosterPalette {
  if (colors.some((color) => !HEX_COLOR.test(color))) {
    throw new PosterCompositionError("invalid_request");
  }
  const primary = colors[0] ?? FALLBACK_PRIMARY;
  const accent = colors[1] ?? FALLBACK_ACCENT;
  const accentLum = relativeLuminance(accent);
  const whiteContrast = contrastRatio(1, accentLum);
  const blackContrast = contrastRatio(0, accentLum);
  return {
    primary,
    accent,
    accentForeground: whiteContrast >= blackContrast ? "#ffffff" : "#000000",
  };
}

export function resolvePosterLayout(
  format: PosterFormat,
  selection: PosterLayoutSelection = "auto",
  visualStyle = "",
): PosterLayout {
  const style = visualStyle.toLowerCase();
  const bold =
    selection === "bold" ||
    (selection === "auto" && /\b(bold|vibrant|dynamic|energetic)\b/u.test(style));
  const variant = VARIANTS[format];
  return {
    id: `${format}-${bold ? "bold" : "editorial"}-v1`,
    format,
    dimensions: variant.dimensions,
    margin: variant.margin,
    contentTop: variant.contentTop,
    logo: variant.logo,
    title: variant.title,
    supporting: variant.supporting,
    cta: variant.cta,
    contact: variant.contact,
    scrimStart: variant.scrimStart,
    scrimOpacity: variant.scrimOpacity,
    bold,
  };
}

function graphemes(value: string): string[] {
  return Array.from(new Intl.Segmenter("ne", { granularity: "grapheme" }).segment(value))
    .map((part) => part.segment);
}

function splitLongWord(word: string, width: number, fontSize: number, weight: PosterBox["weight"], measure: TextMeasure): string[] {
  const pieces: string[] = [];
  let current = "";
  for (const grapheme of graphemes(word)) {
    const candidate = current + grapheme;
    if (current && measure(candidate, fontSize, weight) > width) {
      pieces.push(current);
      current = grapheme;
    } else {
      current = candidate;
    }
    if (measure(current, fontSize, weight) > width) {
      throw new PosterCompositionError("copy_overflow");
    }
  }
  if (current) pieces.push(current);
  return pieces;
}

function wrapAtSize(
  text: string,
  box: PosterBox,
  fontSize: number,
  measure: TextMeasure,
): string[] | undefined {
  const words = text.split(/\s+/u).filter(Boolean);
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    if (measure(word, fontSize, box.weight) > box.width) {
      if (current) {
        lines.push(current);
        current = "";
      }
      const pieces = splitLongWord(word, box.width, fontSize, box.weight, measure);
      for (const piece of pieces.slice(0, -1)) lines.push(piece);
      current = pieces[pieces.length - 1] ?? "";
      continue;
    }
    const candidate = current ? `${current} ${word}` : word;
    if (measure(candidate, fontSize, box.weight) <= box.width) {
      current = candidate;
    } else {
      lines.push(current);
      current = word;
    }
    if (lines.length >= box.maxLines) return undefined;
  }
  if (current) lines.push(current);
  return lines.length > 0 && lines.length <= box.maxLines ? lines : undefined;
}

export function fitTextToBox(
  rawText: string | undefined,
  box: PosterBox,
  measure: TextMeasure,
): FittedText | undefined {
  if (!rawText) return undefined;
  const text = rawText.normalize("NFC").replace(/\s+/gu, " ").trim();
  if (!text) return undefined;
  for (let fontSize = box.maxFontSize; fontSize >= box.minFontSize; fontSize -= 2) {
    const lines = wrapAtSize(text, box, fontSize, measure);
    if (lines) {
      const lineHeight = Math.ceil(fontSize * box.lineHeight);
      return { lines, fontSize, lineHeight, height: lines.length * lineHeight };
    }
  }
  throw new PosterCompositionError("copy_overflow");
}

export function fitSingleLine(
  text: string | undefined,
  width: number,
  maxFontSize: number,
  minFontSize: number,
  weight: PosterBox["weight"],
  measure: TextMeasure,
): number | undefined {
  if (!text) return undefined;
  const normalized = text.normalize("NFC").replace(/\s+/gu, " ").trim();
  if (!normalized) return undefined;
  for (let size = maxFontSize; size >= minFontSize; size -= 1) {
    if (measure(normalized, size, weight) <= width) return size;
  }
  throw new PosterCompositionError("copy_overflow");
}

export function escapeSvgText(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

import { z } from "zod";
import type { PosterMimeType } from "../types/poster";

export const POSTER_FORMATS = ["square", "portrait"] as const;
export type PosterFormat = (typeof POSTER_FORMATS)[number];

export const POSTER_LAYOUT_SELECTIONS = ["auto", "editorial", "bold"] as const;
export type PosterLayoutSelection = (typeof POSTER_LAYOUT_SELECTIONS)[number];

export interface PosterCompositionRaster {
  bytes: Buffer;
  mimeType: PosterMimeType;
  width: number;
  height: number;
}

export interface PosterCompositionCopy {
  headline?: string;
  supportingText?: string;
  ctaText?: string;
  contactLine?: string;
}

export interface PosterCompositionInput {
  background: PosterCompositionRaster;
  format: PosterFormat;
  copy: PosterCompositionCopy;
  brandColors: string[];
  visualStyle: string;
  layoutSelection?: PosterLayoutSelection;
  logo?: PosterCompositionRaster;
}

export interface PosterCompositionResult {
  bytes: Buffer;
  mimeType: "image/png";
  width: number;
  height: number;
  layoutId: string;
  compositionVersion: string;
}

export type PosterCompositionFailureKind =
  | "invalid_request"
  | "invalid_background"
  | "invalid_logo"
  | "copy_overflow"
  | "composer_busy"
  | "output_invalid"
  | "composition_failed";

const safeMessages: Record<PosterCompositionFailureKind, string> = {
  invalid_request: "Poster composition details are invalid.",
  invalid_background: "The generated background image is invalid.",
  invalid_logo: "The supplied logo image is invalid.",
  copy_overflow: "Poster copy does not fit the selected layout.",
  composer_busy: "Poster composition is busy. Try again shortly.",
  output_invalid: "The composed poster image is invalid.",
  composition_failed: "The poster could not be composed.",
};

export class PosterCompositionError extends Error {
  constructor(public readonly kind: PosterCompositionFailureKind) {
    super(safeMessages[kind]);
    this.name = "PosterCompositionError";
  }
}

export const posterCompositionInputSchema = z
  .object({
    background: z
      .object({
        bytes: z.instanceof(Buffer),
        mimeType: z.enum(["image/png", "image/jpeg", "image/webp"]),
        width: z.number().int().min(1).max(10_000),
        height: z.number().int().min(1).max(10_000),
      })
      .strict(),
    format: z.enum(POSTER_FORMATS),
    copy: z
      .object({
        headline: z.string().trim().min(1).max(120).optional(),
        supportingText: z.string().trim().min(1).max(220).optional(),
        ctaText: z.string().trim().min(1).max(36).optional(),
        contactLine: z.string().trim().min(1).max(100).optional(),
      })
      .strict(),
    brandColors: z
      .array(z.string().regex(/^#(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i))
      .max(12),
    visualStyle: z.string().max(1200),
    layoutSelection: z.enum(POSTER_LAYOUT_SELECTIONS).optional(),
    logo: z
      .object({
        bytes: z.instanceof(Buffer),
        mimeType: z.enum(["image/png", "image/jpeg", "image/webp"]),
        width: z.number().int().min(1).max(10_000),
        height: z.number().int().min(1).max(10_000),
      })
      .strict()
      .optional(),
  })
  .strict();

export interface PosterCompositionEngine {
  readonly version: string;
  compose(input: PosterCompositionInput): Promise<PosterCompositionResult>;
}

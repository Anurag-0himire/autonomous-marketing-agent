import { z } from "zod";

export const imageGenerationRequestSchema = z
  .object({
    prompt: z.string().trim().min(1).max(6_000),
    width: z.number().int().min(64).max(1_024).multipleOf(8),
    height: z.number().int().min(64).max(1_024).multipleOf(8),
    seed: z.number().int().min(0).max(2_147_483_647).optional(),
  })
  .strict()
  .refine((request) => request.width * request.height <= 1_048_576, {
    message: "Image dimensions exceed the supported pixel limit",
    path: ["width"],
  });

export type ImageGenerationRequest = z.infer<typeof imageGenerationRequestSchema>;

export interface ImageGenerationUsage {
  imageCount: 1;
  durationMs: number;
}

export interface ImageGenerationResult {
  bytes: Buffer;
  mimeType: string;
  width: number;
  height: number;
  provider: string;
  model: string;
  usage?: ImageGenerationUsage;
}

export type ImageGenerationFailureKind =
  | "invalid_request"
  | "provider_busy"
  | "provider_timeout"
  | "provider_failed"
  | "output_too_large"
  | "invalid_output";

const safeFailureMessages: Record<ImageGenerationFailureKind, string> = {
  invalid_request: "The image generation request is invalid.",
  provider_busy: "Image generation is busy. Try again shortly.",
  provider_timeout: "Image generation timed out.",
  provider_failed: "The image provider could not complete the request.",
  output_too_large: "The image provider returned an image that exceeds the size limit.",
  invalid_output: "The image provider returned an invalid image.",
};

export class ImageGenerationError extends Error {
  constructor(public readonly kind: ImageGenerationFailureKind) {
    super(safeFailureMessages[kind]);
    this.name = "ImageGenerationError";
  }
}

export interface ImageGenerationProvider {
  readonly name: string;
  readonly model: string;
  generateImage(request: ImageGenerationRequest): Promise<ImageGenerationResult>;
}

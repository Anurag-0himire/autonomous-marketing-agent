import { POSTER_MIME_TYPES, type PosterMimeType } from "../types/poster";

export type PosterStorageFailureKind =
  | "invalid_key"
  | "unsupported_mime_type"
  | "invalid_image"
  | "already_exists"
  | "not_found"
  | "storage_unavailable";

const safeMessages: Record<PosterStorageFailureKind, string> = {
  invalid_key: "The poster storage key is invalid.",
  unsupported_mime_type: "The poster image type is not supported.",
  invalid_image: "The poster image is invalid or exceeds the storage limit.",
  already_exists: "The poster image already exists.",
  not_found: "The poster image was not found.",
  storage_unavailable: "Poster storage is temporarily unavailable.",
};

export class PosterStorageError extends Error {
  constructor(public readonly kind: PosterStorageFailureKind) {
    super(safeMessages[kind]);
    this.name = "PosterStorageError";
  }
}

export interface PosterStorage {
  readonly name: string;
  put(
    storageKey: string,
    bytes: Buffer,
    mimeType: PosterMimeType,
  ): Promise<void>;
  read(storageKey: string): Promise<Buffer>;
  delete(storageKey: string): Promise<void>;
}

export function isPosterMimeType(value: unknown): value is PosterMimeType {
  return (
    typeof value === "string" &&
    (POSTER_MIME_TYPES as readonly string[]).includes(value)
  );
}

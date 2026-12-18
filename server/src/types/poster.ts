export const POSTER_MIME_TYPES = ["image/png", "image/jpeg", "image/webp"] as const;
export type PosterMimeType = (typeof POSTER_MIME_TYPES)[number];

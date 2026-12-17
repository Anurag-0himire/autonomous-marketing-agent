import type { ErrorRequestHandler, RequestHandler } from "express";
import { ZodError } from "zod";
import { AppError } from "../shared/errors";
import { logger } from "../shared/logger";

export const notFoundHandler: RequestHandler = (request, _response, next) => {
  next(new AppError(404, "not_found", `Route ${request.method} ${request.path} was not found.`));
};

export const errorHandler: ErrorRequestHandler = (error: unknown, _request, response, _next) => {
  if (error instanceof AppError) {
    response.status(error.statusCode).json({
      error: { code: error.code, message: error.message },
    });
    return;
  }

  if (error instanceof ZodError) {
    response.status(400).json({
      error: {
        code: "validation_error",
        message: "Request validation failed.",
        details: error.issues.map((issue) => ({
          path: issue.path.join("."),
          message: issue.message,
        })),
      },
    });
    return;
  }

  if (
    typeof error === "object" &&
    error !== null &&
    "name" in error &&
    error.name === "ValidationError"
  ) {
    response.status(400).json({
      error: { code: "validation_error", message: "Request validation failed." },
    });
    return;
  }

  if (
    typeof error === "object" &&
    error !== null &&
    "type" in error &&
    error.type === "entity.parse.failed"
  ) {
    response.status(400).json({
      error: { code: "invalid_json", message: "Request body must contain valid JSON." },
    });
    return;
  }

  if (
    typeof error === "object" &&
    error !== null &&
    "type" in error &&
    error.type === "entity.too.large"
  ) {
    response.status(413).json({
      error: { code: "payload_too_large", message: "Request body exceeds the allowed size." },
    });
    return;
  }

  if (
    typeof error === "object" &&
    error !== null &&
    "name" in error &&
    error.name === "CastError"
  ) {
    response.status(400).json({
      error: { code: "invalid_identifier", message: "A request identifier is invalid." },
    });
    return;
  }

  if (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === 11000
  ) {
    response.status(409).json({
      error: { code: "resource_conflict", message: "A resource with those details already exists." },
    });
    return;
  }

  if (
    error instanceof Error &&
    /^(Mongo|MongooseServerSelectionError|MongooseError)/.test(error.name)
  ) {
    response.status(503).json({
      error: { code: "database_unavailable", message: "The database is temporarily unavailable." },
    });
    return;
  }

  logger.error("Unhandled API error", {
    errorName: error instanceof Error ? error.name : "UnknownError",
  });
  response.status(500).json({
    error: { code: "internal_error", message: "An unexpected server error occurred." },
  });
};

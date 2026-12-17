import { app } from "./app";
import { env } from "./config/env";
import { closeDatabase, connectDatabase } from "./database/connection";
import { logger } from "./shared/logger";

async function startServer() {
  try {
    await connectDatabase();
  } catch {
    // The health endpoint remains available while database retries run.
  }

  const server = app.listen(env.PORT, () => {
    logger.info("Marketing agent API listening", { port: env.PORT });
  });

  let closing = false;
  const shutdown = (signal: string) => {
    if (closing) return;
    closing = true;
    logger.info("Shutting down API", { signal });
    server.close((error) => {
      void closeDatabase()
        .then(() => {
          if (error) {
            logger.error("HTTP server shutdown failed", { errorName: error.name });
            process.exitCode = 1;
          }
        })
        .catch((closeError: unknown) => {
          logger.error("Database shutdown failed", {
            errorName: closeError instanceof Error ? closeError.name : "UnknownError",
          });
          process.exitCode = 1;
        });
    });
  };

  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
}

void startServer();


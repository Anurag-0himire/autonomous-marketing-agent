type LogLevel = "info" | "warn" | "error";

function write(level: LogLevel, message: string, context?: Record<string, string | number | boolean>) {
  const entry = {
    level,
    message,
    ...(context ? { context } : {}),
    timestamp: new Date().toISOString(),
  };
  const output = JSON.stringify(entry);

  if (level === "error") {
    console.error(output);
  } else if (level === "warn") {
    console.warn(output);
  } else {
    console.info(output);
  }
}

export const logger = {
  info: (message: string, context?: Record<string, string | number | boolean>) =>
    write("info", message, context),
  warn: (message: string, context?: Record<string, string | number | boolean>) =>
    write("warn", message, context),
  error: (message: string, context?: Record<string, string | number | boolean>) =>
    write("error", message, context),
};

import { z } from "zod";
import { AuditLogModel } from "../models/audit-log.model";

const metadataValueSchema = z.union([
  z.string().max(500),
  z.number().finite(),
  z.boolean(),
  z.null(),
]);

const metadataSchema = z
  .record(z.string(), metadataValueSchema)
  .refine((value) => Object.keys(value).length <= 20, "Audit metadata contains too many fields")
  .superRefine((metadata, context) => {
    for (const key of Object.keys(metadata)) {
      if (/(?:password|secret|token|private.?key|credential)/i.test(key)) {
        context.addIssue({
          code: "custom",
          path: [key],
          message: "Sensitive values are not allowed in audit metadata",
        });
      }
    }
  });

export interface AuditEventInput {
  companyId: string;
  userId?: string;
  action: string;
  resourceType?: string;
  resourceId?: string;
  operationId?: string;
  metadata?: Record<string, unknown>;
}

export async function writeAuditEvent(
  input: AuditEventInput,
  session?: import("mongoose").ClientSession,
): Promise<void> {
  const metadata = metadataSchema.parse(input.metadata ?? {});
  const auditRecord = {
    companyId: input.companyId,
    ...(input.userId ? { userId: input.userId } : {}),
    action: input.action,
    ...(input.resourceType ? { resourceType: input.resourceType } : {}),
    ...(input.resourceId ? { resourceId: input.resourceId } : {}),
    ...(input.operationId ? { operationId: input.operationId } : {}),
    metadata,
  };

  if (input.operationId) {
    await AuditLogModel.updateOne(
      { operationId: input.operationId },
      { $setOnInsert: auditRecord },
      { upsert: true, ...(session ? { session } : {}) },
    );
    return;
  }

  await AuditLogModel.create([auditRecord], session ? { session } : undefined);
}

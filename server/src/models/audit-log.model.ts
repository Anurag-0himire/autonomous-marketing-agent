import { model, models, Schema, Types, type HydratedDocument, type Model } from "mongoose";

export interface AuditLogRecord {
  companyId: Types.ObjectId;
  userId?: Types.ObjectId;
  action: string;
  resourceType?: string;
  resourceId?: string;
  operationId?: string;
  metadata: Record<string, unknown>;
  createdAt: Date;
}

export type AuditLogDocument = HydratedDocument<AuditLogRecord>;

const auditLogSchema = new Schema<AuditLogRecord>(
  {
    companyId: { type: Schema.Types.ObjectId, ref: "Company", required: true },
    userId: { type: Schema.Types.ObjectId, ref: "User" },
    action: { type: String, required: true, trim: true, maxlength: 120 },
    resourceType: { type: String, trim: true, maxlength: 120 },
    resourceId: { type: String, trim: true, maxlength: 160 },
    operationId: { type: String, trim: true, maxlength: 200 },
    metadata: { type: Schema.Types.Mixed, default: {} },
  },
  { timestamps: { createdAt: true, updatedAt: false }, versionKey: false },
);

auditLogSchema.index({ companyId:  1, createdAt: -1 }, { name: "company_audit_timeline" });
auditLogSchema.index(
  { operationId: 1 },
  {
    unique: true,
    sparse: true,
    name: "unique_audit_operation",
  },
);

export const AuditLogModel =
  (models.AuditLog as Model<AuditLogRecord> | undefined) ??
  model<AuditLogRecord>("AuditLog", auditLogSchema);

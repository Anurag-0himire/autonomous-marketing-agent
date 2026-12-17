import type { MembershipRole } from "../models/company-membership.model";

export const PERMISSIONS = [
  "company:view",
  "company:manage",
  "membership:manage",
  "audit:view",
  "resources:read",
  "resources:write",
  "agency:clients:create",
  "agency:clients:view",
  "agency:client-access:manage",
  "usage:view",
  "agency:usage:clients:view",
  "agency:usage:aggregate",
  "agency:owner-only",
] as const;

export type Permission = (typeof PERMISSIONS)[number];

export const ROLE_PERMISSIONS: Readonly<Record<MembershipRole, readonly Permission[]>> = {
  agency_owner: [
    "company:view",
    "company:manage",
    "membership:manage",
    "audit:view",
    "resources:read",
    "resources:write",
    "agency:clients:create",
    "agency:clients:view",
    "agency:client-access:manage",
    "usage:view",
    "agency:usage:clients:view",
    "agency:usage:aggregate",
    "agency:owner-only",
  ],
  agency_admin: [
    "company:view",
    "company:manage",
    "membership:manage",
    "audit:view",
    "resources:read",
    "resources:write",
    "agency:clients:create",
    "agency:clients:view",
    "agency:client-access:manage",
    "usage:view",
    "agency:usage:clients:view",
  ],
  editor: ["company:view", "resources:read", "resources:write", "usage:view"],
  analyst: ["company:view", "resources:read", "usage:view"],
  support: ["company:view", "resources:read", "usage:view"],
  client_admin: [
    "company:view",
    "company:manage",
    "membership:manage",
    "audit:view",
    "resources:read",
    "resources:write",
    "usage:view",
  ],
  client_viewer: ["company:view", "resources:read", "usage:view"],
};

export function permissionsForRole(role: MembershipRole): readonly Permission[] {
  return ROLE_PERMISSIONS[role];
}

export function hasPermission(role: MembershipRole, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role].includes(permission);
}

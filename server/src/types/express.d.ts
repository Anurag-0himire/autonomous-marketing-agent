import type { AuthenticatedContext } from "./auth";
import type { CompanyContext } from "../authorization/company-context";

declare global {
  namespace Express {
    interface Request {
      authContext?: AuthenticatedContext;
      companyContext?: CompanyContext;
    }
  }
}

export {};

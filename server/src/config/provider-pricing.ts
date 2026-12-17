export interface ProviderPricingRule {
  provider: string;
  service: string;
  version: string;
  source: string;
  verified: true;
  currency: string;
  inputTokenCostPerMillion?: number;
  outputTokenCostPerMillion?: number;
  unitCost?: number;
}

export const configuredProviderPricing: readonly ProviderPricingRule[] = [];

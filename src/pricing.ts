// Model pricing catalog for estimated token cost calculation (USD per 1M tokens).
// Supports cached input and cache-write discounts aligned with Anthropic, OpenAI, and Google tiers.

export interface ModelPricing {
  inputPerM: number
  outputPerM: number
  cacheReadPerM: number
  cacheWritePerM: number
}

const PRICING_RULES: Array<{ match: RegExp; pricing: ModelPricing }> = [
  // OpenAI / Codex GPT-6 / GPT-5 / o3 / o4 families
  { match: /gpt-6(\.\d+)?-astra|gpt-6(\.\d+)?-pro/i, pricing: { inputPerM: 2.5, outputPerM: 15.0, cacheReadPerM: 0.25, cacheWritePerM: 2.5 } },
  { match: /gpt-6(\.\d+)?-sol|gpt-6/i, pricing: { inputPerM: 1.75, outputPerM: 10.0, cacheReadPerM: 0.175, cacheWritePerM: 1.75 } },
  { match: /gpt-5(\.\d+)?-codex|gpt-5(\.\d+)?-pro/i, pricing: { inputPerM: 1.5, outputPerM: 10.0, cacheReadPerM: 0.15, cacheWritePerM: 1.5 } },
  { match: /gpt-5(\.\d+)?-mini|gpt-4\.1-mini|o4-mini/i, pricing: { inputPerM: 0.4, outputPerM: 1.6, cacheReadPerM: 0.1, cacheWritePerM: 0.4 } },
  { match: /gpt-5|gpt-4\.1|codex/i, pricing: { inputPerM: 2.0, outputPerM: 8.0, cacheReadPerM: 0.2, cacheWritePerM: 2.0 } },
  { match: /o3-mini/i, pricing: { inputPerM: 1.1, outputPerM: 4.4, cacheReadPerM: 0.55, cacheWritePerM: 1.1 } },
  { match: /\bo3\b/i, pricing: { inputPerM: 2.0, outputPerM: 8.0, cacheReadPerM: 0.5, cacheWritePerM: 2.0 } },

  // Anthropic Claude Opus / Sonnet / Haiku
  { match: /claude.*opus/i, pricing: { inputPerM: 15.0, outputPerM: 75.0, cacheReadPerM: 1.5, cacheWritePerM: 18.75 } },
  { match: /claude.*sonnet/i, pricing: { inputPerM: 3.0, outputPerM: 15.0, cacheReadPerM: 0.3, cacheWritePerM: 3.75 } },
  { match: /claude.*haiku/i, pricing: { inputPerM: 0.8, outputPerM: 4.0, cacheReadPerM: 0.08, cacheWritePerM: 1.0 } },

  // Google Gemini / Antigravity
  { match: /gemini-4-neon|gemini-4-pro|gemini-3.*pro/i, pricing: { inputPerM: 1.25, outputPerM: 10.0, cacheReadPerM: 0.125, cacheWritePerM: 1.25 } },
  { match: /gemini.*flash-lite/i, pricing: { inputPerM: 0.075, outputPerM: 0.3, cacheReadPerM: 0.018, cacheWritePerM: 0.075 } },
  { match: /gemini.*flash/i, pricing: { inputPerM: 0.3, outputPerM: 2.5, cacheReadPerM: 0.075, cacheWritePerM: 0.3 } },
  { match: /gemini|antigravity/i, pricing: { inputPerM: 1.25, outputPerM: 10.0, cacheReadPerM: 0.125, cacheWritePerM: 1.25 } },

  // Other common models
  { match: /deepseek-r1|deepseek-reasoner/i, pricing: { inputPerM: 0.55, outputPerM: 2.19, cacheReadPerM: 0.14, cacheWritePerM: 0.55 } },
  { match: /deepseek/i, pricing: { inputPerM: 0.27, outputPerM: 1.1, cacheReadPerM: 0.07, cacheWritePerM: 0.27 } },
  { match: /qwen/i, pricing: { inputPerM: 0.4, outputPerM: 1.2, cacheReadPerM: 0.1, cacheWritePerM: 0.4 } },
  { match: /minimax|m2\.|kimi/i, pricing: { inputPerM: 0.5, outputPerM: 2.0, cacheReadPerM: 0.1, cacheWritePerM: 0.5 } }
]

const DEFAULT_PRICING: ModelPricing = {
  inputPerM: 1.5,
  outputPerM: 6.0,
  cacheReadPerM: 0.15,
  cacheWritePerM: 1.5
}

export function resolveModelPricing(model: string | null | undefined, provider?: string | null): ModelPricing {
  const key = `${model ?? ''} ${provider ?? ''}`.trim()
  if (key) {
    for (const rule of PRICING_RULES) {
      if (rule.match.test(key)) return rule.pricing
    }
  }
  return DEFAULT_PRICING
}

export function estimateCostUsd(params: {
  model?: string | null
  provider?: string | null
  freshInputTokens: number
  outputTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
}): number {
  const p = resolveModelPricing(params.model, params.provider)
  const freshIn = Math.max(0, params.freshInputTokens)
  const out = Math.max(0, params.outputTokens)
  const cRead = Math.max(0, params.cacheReadTokens)
  const cWrite = Math.max(0, params.cacheWriteTokens)
  return (
    (freshIn * p.inputPerM +
      out * p.outputPerM +
      cRead * p.cacheReadPerM +
      cWrite * p.cacheWritePerM) /
    1_000_000
  )
}

export const USD_TO_CNY = 7.2

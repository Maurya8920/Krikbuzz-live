import type { z } from 'zod';

export type AiFeature = 'commentary' | 'ask' | 'moderation' | 'summary';

export interface AiRequest<T> {
  feature: AiFeature;
  /** What the AI must do. Never put text from a fan here. */
  instructions: string;
  /** The data to work on. Text from fans goes here. */
  input: string;
  /** Anything that does not fit this shape is thrown away. */
  schema: z.ZodType<T>;
  timeoutMs: number;
}

/** "blocked" means the AI provider refused the text itself as unsafe. */
export type AiResult<T> = { ok: true; value: T } | { ok: false; reason: 'unavailable' | 'blocked' };

/** Never throws. Every feature must have a plan for "unavailable". */
export type Ai = <T>(request: AiRequest<T>) => Promise<AiResult<T>>;

export const noAi: Ai = async () => ({ ok: false, reason: 'unavailable' });

/** Each model has its own free limit, so commentary cannot use up the limit for questions. */
const MODELS: Record<AiFeature, string[]> = {
  commentary: ['gemini-3.1-flash-lite'],
  ask: ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'],
  moderation: ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'],
  summary: ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'],
};

const COOLDOWN_MS = 60_000;

interface GeminiOptions {
  apiKey: string;
  /** Asked before every request. false means today's budget is used up. */
  allow?: (feature: AiFeature) => Promise<boolean>;
  baseUrl?: string;
}

interface GeminiResponse {
  promptFeedback?: { blockReason?: string };
  candidates?: { finishReason?: string; content?: { parts?: { text?: string; thought?: boolean }[] } }[];
}

export function createGemini({
  apiKey,
  allow = async () => true,
  baseUrl = 'https://generativelanguage.googleapis.com/v1beta',
}: GeminiOptions): Ai {
  /** A model that just failed rests for a minute. */
  const restUntil = new Map<string, number>();

  async function call(model: string, body: object, signal: AbortSignal): Promise<Response> {
    return fetch(`${baseUrl}/models/${model}:generateContent`, {
      method: 'POST',
      headers: { 'x-goog-api-key': apiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal,
    });
  }

  return async ({ feature, instructions, input, schema, timeoutMs }) => {
    const deadline = Date.now() + timeoutMs;
    const body = {
      systemInstruction: { parts: [{ text: `${instructions}\n\nReply with JSON only.` }] },
      contents: [{ role: 'user', parts: [{ text: input }] }],
    };
    const models = MODELS[feature];
    for (let i = 0; i < models.length; i++) {
      const model = models[i]!;
      if ((restUntil.get(model) ?? 0) > Date.now()) continue;
      try {
        if (!(await allow(feature))) break;
        // Each attempt gets an equal share of the time left, so a slow first
        // model cannot eat the whole budget and starve the fallback.
        const remaining = deadline - Date.now();
        if (remaining <= 0) break;
        const signal = AbortSignal.timeout(Math.max(1, Math.floor(remaining / (models.length - i))));
        let res = await call(model, { ...body, generationConfig: { responseMimeType: 'application/json' } }, signal);
        // The instructions already ask for JSON, so an unknown setting is no reason to fail.
        if (res.status === 400) res = await call(model, body, signal);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);

        const data = (await res.json()) as GeminiResponse;
        const candidate = data.candidates?.[0];
        if (data.promptFeedback?.blockReason || candidate?.finishReason === 'SAFETY') {
          return { ok: false, reason: 'blocked' };
        }
        const text = (candidate?.content?.parts ?? [])
          .filter((part) => !part.thought)
          .map((part) => part.text ?? '')
          .join('');
        const parsed = schema.safeParse(parseJson(text));
        if (parsed.success) return { ok: true, value: parsed.data };
        console.error(`AI ${feature}: unexpected answer from ${model}`);
        break;
      } catch (err) {
        // The message has the status only. Never log the key or what a fan wrote.
        console.error(`AI ${feature}: ${model} failed (${(err as Error).message})`);
        restUntil.set(model, Date.now() + COOLDOWN_MS);
        if (Date.now() >= deadline) break;
      }
    }
    return { ok: false, reason: 'unavailable' };
  };
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text.replace(/^\s*```(?:json)?|```\s*$/g, ''));
  } catch {
    return undefined;
  }
}

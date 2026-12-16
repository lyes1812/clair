import { z } from "zod/v4";

// Client LLM unique de Clair (cahier des charges, section 8, garde-fou H5) : tout appel à un modèle passe par ce fichier,
// seul point de bascule entre fournisseurs. Fournisseur retenu par Lyes le 04/12/2026 : Mistral (La Plateforme, UE).
// Sans clé (MISTRAL_API_KEY), l'IA est indisponible et Clair fonctionne en mode « sans IA » : règles seules, revue manuelle.
// Aucune donnée n'est envoyée tant que la clé n'est pas posée.

export const IA_PROVIDER = "Mistral";
export const IA_MODEL = process.env.CLAIR_IA_MODEL || "mistral-large-latest";
const MISTRAL_URL = process.env.MISTRAL_API_URL || "https://api.mistral.ai/v1/chat/completions";

export class IaUnavailable extends Error {}
export class IaRefused extends Error {}

export function iaConfigured(): boolean {
  return Boolean(process.env.MISTRAL_API_KEY);
}

export type JsonCall<T> = { system: string; user: string; schema: z.ZodType<T>; maxTokens: number };
export type JsonResult<T> = { output: T; model: string };
/** Transport injectable (tests) ; en production, l'API Mistral. */
export type Transport = <T>(call: JsonCall<T>) => Promise<JsonResult<T>>;

/** Sortie structurée : schéma JSON strict tiré du schéma zod, réponse revalidée par zod. Température 0 (classement, rédaction sobre). */
const mistralTransport: Transport = async <T,>(call: JsonCall<T>) => {
  if (!iaConfigured()) throw new IaUnavailable("IA non configurée : aucune clé d’API.");
  const { $schema: _s, ...schema } = z.toJSONSchema(call.schema) as Record<string, unknown>;
  let response: Response;
  try {
    response = await fetch(MISTRAL_URL, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json", authorization: `Bearer ${process.env.MISTRAL_API_KEY}` },
      body: JSON.stringify({
        model: IA_MODEL, max_tokens: call.maxTokens, temperature: 0,
        messages: [{ role: "system", content: call.system }, { role: "user", content: call.user }],
        response_format: { type: "json_schema", json_schema: { name: "reponse", schema, strict: true } },
      }),
      signal: AbortSignal.timeout(120_000),
    });
  } catch (error) {
    throw new IaUnavailable(`Mistral injoignable : ${error instanceof Error ? error.message : "erreur réseau"}.`);
  }
  if (response.status === 401 || response.status === 403) throw new IaUnavailable("Clé d’API Mistral refusée.");
  if (!response.ok) throw new IaUnavailable(`Mistral a répondu ${response.status}.`);
  const body = await response.json() as { model?: string; choices?: { message?: { content?: unknown }; finish_reason?: string }[] };
  const choice = body.choices?.[0];
  if (choice?.finish_reason === "length") throw new IaRefused("Réponse du modèle tronquée.");
  const content = typeof choice?.message?.content === "string" ? choice.message.content : null;
  if (!content) throw new IaRefused("Réponse du modèle vide.");
  let parsed: unknown;
  try { parsed = JSON.parse(content); } catch { throw new IaRefused("Réponse du modèle hors schéma."); }
  const checked = call.schema.safeParse(parsed);
  if (!checked.success) throw new IaRefused("Réponse du modèle hors schéma.");
  return { output: checked.data, model: body.model ?? IA_MODEL };
};

let transport: Transport = mistralTransport;
export const callJson: Transport = (call) => transport(call);
/** Tests uniquement : remplace le transport, puis le rétablit avec `resetTransport()`. */
export function setTransport(t: Transport) { transport = t; }
export function resetTransport() { transport = mistralTransport; }

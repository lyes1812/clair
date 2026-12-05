import { afterEach, describe, expect, it, vi } from "vitest";
import { buildCashPlan, buildScenarioPlan, emptyCashPlan, type CashPlanSettings, type Scenario } from "@/lib/restructuring/crisis/cashplan";
import { NoteOutput, checkTagged, emptyDossier, noteFacts, noteUser, parseDossier, pieceRows, renderTagged, sectionsFromText, sectionsToText, type Fact } from "@/lib/restructuring/crisis/notes";
import { draftNote, NoteRejected } from "@/lib/restructuring/crisis/notes-ia";
import { callJson, IaUnavailable, resetTransport, setTransport, type JsonCall } from "@/lib/ia/client";
import { crisisWorkbook, type CrisisExportContext } from "@/lib/restructuring/crisis/export";
import type { Claim, ClaimsView } from "@/lib/restructuring/crisis/claims";

// Cap 13, lot L7b : notes à balises et pièces à joindre. Société fictive, arrêté au 04/03/2026, départ 10 000,00 €.
const ASOF = "2026-03-04";
const SCENARIO: Scenario = { id: "s1", name: "Plan Dupont fictif", measures: [{ id: "m1", kind: "encaissement", label: "Cession à M. Fictif", nature: "cession", amountCents: 1_000_000, date: "2026-04-28" }] };
const settings: CashPlanSettings = { ...emptyCashPlan(), start: { date: ASOF, cents: 1_000_000 }, scenarios: [SCENARIO] };
const plan = buildCashPlan({ date: ASOF, cents: 1_000_000, source: "saisi" }, "sans objet", settings);
const claim: Claim = { key: "a", source: "balance", nature: "suppliers", natureLabel: "Fournisseurs", creditor: "Fournisseur Nommé SARL", auxiliary: "F1", accountId: "401000", invoice: "FA-1", invoiceDate: null, amountCents: 300_000, dueDate: "2026-02-15", dueOrigin: "lue", exigibility: { kind: "echu" }, aging: "0_30", rank: "chirographaire", rankOrigin: "nature", fecMatch: null, paid: null };
const CLAIMS: ClaimsView = { kind: "value", asOf: ASOF, claims: [claim], totals: { passifCents: 300_000, exigibleCents: 300_000, echuCents: 300_000, weeks: Array(13).fill(0), auDelaCents: 0, ndCents: 0, nonExigibleCents: 0, payeeCents: 0 }, reconciliation: { fecDebtCents: 0, coveredFecCents: 0, agedCents: 0, passifCents: 0 }, control: { kind: "nd", reason: "x" }, aging: [], unranked: 0, warnings: [] };
const facts = noteFacts({
  asOf: ASOF, position: { kind: "nd", reason: "Aucun FEC appliqué." }, plan, claims: CLAIMS,
  assets: { kind: "nd", reason: "Aucun FEC appliqué." }, ratio: { kind: "nd", reason: "Actif disponible n.d." },
  scenarioPlans: [buildScenarioPlan(plan, settings, SCENARIO)], overdraftCents: null, creditors: { count: 1, topCents: 300_000, totalCents: 300_000 },
});
const value = (tag: string) => facts.find((f) => f.tag === tag)?.text;
const flat = (s: string | undefined) => s?.replace(/\s/g, " ");

describe("Cap 13 L7b : valeurs citables par les notes", () => {
  it("agrégats au centime, n.d. avec sa raison", () => {
    expect(flat(value("solde_depart"))).toBe("10 000,00 €");
    expect(flat(value("passif_echu"))).toBe("3 000,00 €");
    expect(flat(value("passif_rang_chirographaire"))).toBe("3 000,00 €");
    expect(value("decouvert_autorise")).toBe("n.d. (non saisi)");
    expect(value("actif_disponible")).toBe("n.d. (Aucun FEC appliqué.)");
    expect(value("horizon")).toBe("13 semaines");
    expect(value("scenario_1_mesures")).toBe("encaissement exceptionnel");
  });
  it("aucun nom de créancier, de scénario ni de mesure n’est envoyé au modèle", () => {
    const sent = noteUser(facts);
    for (const name of ["Fournisseur Nommé", "Dupont", "M. Fictif", "FA-1", "F1\""]) expect(sent).not.toContain(name);
  });
});

describe("Cap 13 L7b : texte à balises", () => {
  const F: Fact[] = [{ tag: "point_bas", label: "Point bas", text: "-3 510,00 €" }, { tag: "horizon", label: "Horizon", text: "13 semaines" }];
  it("chaque balise est remplacée par la valeur du dossier", () => {
    expect(renderTagged("Le point bas atteint {point_bas} sur {horizon}.", F)).toBe("Le point bas atteint -3 510,00 € sur 13 semaines.");
    expect(renderTagged("Valeur {disparue}.", F)).toBe("Valeur n.d. (valeur absente du dossier).");
  });
  it("le modèle ne tape aucun chiffre ; une balise inconnue est refusée", () => {
    expect(checkTagged([{ title: "Trésorerie", text: "Point bas : {point_bas}." }], F, "ia")).toEqual({ ok: true });
    expect(checkTagged([{ title: "Trésorerie", text: "Point bas de 3 510 €." }], F, "ia")).toEqual({ ok: false, reason: expect.stringContaining("chiffre hors balise") });
    expect(checkTagged([{ title: "Article 6", text: "{point_bas}" }], F, "ia").ok).toBe(false);
    expect(checkTagged([{ title: "T", text: "{inconnue}" }], F, "saisie")).toEqual({ ok: false, reason: "Balise inconnue : {inconnue}." });
    expect(checkTagged([{ title: "T", text: "Échéance au 15 mars, {point_bas}." }], F, "saisie")).toEqual({ ok: true });
  });
  it("saisie « ## intertitre » relue telle quelle", () => {
    const sections = [{ title: "Situation", text: "Un.\n\nDeux {point_bas}." }, { title: "Besoins", text: "Trois." }];
    expect(sectionsFromText(sectionsToText(sections))).toEqual(sections);
    expect(sectionsFromText("Texte sans intertitre")).toEqual([{ title: "Texte sans intertitre", text: "" }]);
  });
  it("dossier enregistré relu strictement", () => {
    expect(parseDossier(emptyDossier())).toEqual(emptyDossier());
    expect(parseDossier({ procedure: "liquidation", notes: {}, pieces: {} })).toBeNull();
    expect(parseDossier({ procedure: "conciliation", notes: {}, pieces: { conciliation: { siren: "oui" } } })).toBeNull();
  });
});

describe("Cap 13 L7b : rédaction par le modèle", () => {
  afterEach(() => resetTransport());
  const reply = (sections: { intertitre: string; texte: string }[]) => setTransport(async <T,>() => ({ output: { sections } as T, model: "mistral-fictif" }));
  it("note acceptée, appel journalisé sans texte", async () => {
    reply([{ intertitre: "Trésorerie", texte: "Le point bas atteint {point_bas}." }]);
    const journal = vi.fn(async () => {});
    const note = await draftNote("synthese", facts, journal, new Date("2026-12-05T10:00:00Z"));
    expect(note).toMatchObject({ sections: [{ title: "Trésorerie", text: "Le point bas atteint {point_bas}." }], model: "mistral-fictif", promptVersion: "note-v1", editedAt: null });
    expect(journal).toHaveBeenCalledWith({ model: "mistral-fictif", promptVersion: "note-v1", inputHash: expect.stringMatching(/^[0-9a-f]{64}$/), kind: "synthese", facts: facts.length, status: "ok" });
  });
  it("un chiffre tapé par le modèle fait rejeter la note", async () => {
    reply([{ intertitre: "Trésorerie", texte: "Le point bas atteint 3 510 €." }]);
    const journal = vi.fn(async () => {});
    await expect(draftNote("conciliation", facts, journal)).rejects.toBeInstanceOf(NoteRejected);
    expect(journal).toHaveBeenCalledWith(expect.objectContaining({ status: "rejetee" }));
  });
});

describe("Cap 13 L7b : client Mistral", () => {
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); resetTransport(); });
  const call: JsonCall<{ sections: { intertitre: string; texte: string }[] }> = { system: "s", user: "u", maxTokens: 100, schema: NoteOutput };
  it("sans clé : rien n’est envoyé", async () => {
    vi.stubEnv("MISTRAL_API_KEY", "");
    const fetch = vi.fn(); vi.stubGlobal("fetch", fetch);
    await expect(callJson(call)).rejects.toBeInstanceOf(IaUnavailable);
    expect(fetch).not.toHaveBeenCalled();
  });
  it("sortie structurée stricte, réponse revalidée", async () => {
    vi.stubEnv("MISTRAL_API_KEY", "cle-fictive");
    const fetch = vi.fn(async () => new Response(JSON.stringify({ model: "mistral-large-fictif", choices: [{ finish_reason: "stop", message: { content: JSON.stringify({ sections: [{ intertitre: "A", texte: "B" }] }) } }] })));
    vi.stubGlobal("fetch", fetch);
    expect(await callJson(call)).toEqual({ output: { sections: [{ intertitre: "A", texte: "B" }] }, model: "mistral-large-fictif" });
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.mistral.ai/v1/chat/completions");
    const body = JSON.parse(String(init.body));
    expect(body.response_format.type).toBe("json_schema");
    expect(body.response_format.json_schema.strict).toBe(true);
    expect(body.messages.map((m: { role: string }) => m.role)).toEqual(["system", "user"]);
    expect((init.headers as Record<string, string>).authorization).toBe("Bearer cle-fictive");
  });
  it("clé refusée et réponse hors schéma : erreurs nettes", async () => {
    vi.stubEnv("MISTRAL_API_KEY", "cle-fictive");
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 401 })));
    await expect(callJson(call)).rejects.toThrow("Clé d’API Mistral refusée.");
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ choices: [{ message: { content: "{\"autre\":1}" } }] }))));
    await expect(callJson(call)).rejects.toThrow("hors schéma");
  });
});

describe("Cap 13 L7b : pièces à joindre et export", () => {
  it("pièce produite par Clair cochée d’office, n.d. sans ses données, saisie conservée", () => {
    const rows = pieceRows("conciliation", { siren: "fournie", frais: "sans_objet" }, { plan: true, claims: true, planReason: null, claimsReason: null });
    expect(rows.find((r) => r.id === "creances")!.status).toBe("produite");
    expect(rows.find((r) => r.id === "siren")!.status).toBe("fournie");
    expect(rows.find((r) => r.id === "frais")!.status).toBe("sans_objet");
    expect(rows.find((r) => r.id === "attestation")!.status).toBe("a_fournir");
    expect(pieceRows("sauvegarde", {}, { plan: false, claims: true, planReason: "Aucun solde de départ.", claimsReason: null }).find((r) => r.id === "tresorerie")).toMatchObject({ status: "nd", detail: "n.d. — Aucun solde de départ." });
    expect(pieceRows("sauvegarde", {}, { plan: true, claims: true, planReason: null, claimsReason: null })).toHaveLength(13);
  });
  it("Excel : notes rendues avec les chiffres du dossier, pièces de la procédure visée", () => {
    const ctx: CrisisExportContext = {
      workspaceName: "Espace fictif", generatedAt: "2026-12-05T10:00:00Z", exercise: null, asOf: ASOF, position: { kind: "nd", reason: "x" }, plan, scenarioPlan: null, settings,
      fecStart: null, openItems: { kind: "nd", reason: "x" }, supplierNet: null, claims: CLAIMS, facts, factsFingerprint: "autre",
      dossier: { procedure: "conciliation", pieces: { conciliation: { siren: "fournie" } }, notes: {
        synthese: { sections: [{ title: "Passif", text: "Échu : {passif_echu}." }], model: "mistral-fictif", promptVersion: "note-v1", generatedAt: "2026-12-05T09:00:00Z", factsFingerprint: "x", editedAt: null },
        sauvegarde: { sections: [{ title: "Hors procédure", text: "non repris" }], model: "m", promptVersion: "note-v1", generatedAt: "2026-12-05T09:00:00Z", factsFingerprint: "x", editedAt: null },
      } },
    };
    const spec = crisisWorkbook(ctx)!;
    const notes = spec.sheets.find((s) => s.name === "Notes")!;
    expect(notes.rows).toHaveLength(1);
    expect(flat(String(notes.rows[0][2]))).toBe("Échu : 3 000,00 €.");
    expect(notes.rows[0][3]).toContain("les chiffres ont changé depuis la rédaction");
    const pieces = spec.sheets.find((s) => s.name === "Pièces à joindre")!;
    expect(pieces.rows.find((r) => r[0] === "1°")![2]).toBe("Fournie");
    expect(pieces.rows.find((r) => r[0] === "2°")![2]).toBe("Produite par Clair");
    expect(spec.filters.find((f) => f.label === "Procédure visée")!.value).toBe("Conciliation");
  });
});

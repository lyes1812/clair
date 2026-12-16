import "@/styles/croisee-budget.css";
import { effetsModel } from "@/lib/viz/croisee-budget";
import { BlocksChapter } from "./ChBudget";
import type { CroiseeContext } from "./context";
import CroiseeComplementPanel from "./CroiseeComplementPanel";

// Chapitre 08 · Effets d'évolution : décomposition de l'écart de masse entre N-1 et N en effet volume et effet coût moyen (pont de
// l'Analyse des écarts), cascade d'ETP, blocs « Prévu » (tuilages, effet de structure, hausses de base, masse / niveau / report).
// Aucun calcul ici : le modèle vient de effetsModel, calculé une fois par requête et repris tel quel par les exports ; rendu commun
// avec le chapitre 06 (BlocksChapter).
export default async function ChEffets({ ctx }: { ctx: CroiseeContext }) {
  const model = await effetsModel(ctx);
  return <><BlocksChapter model={model} slug={ctx.slug} affichage={ctx.affichage} tableauHref={ctx.href({ affichage: "tableau" })} /><CroiseeComplementPanel ctx={ctx} /></>;
}

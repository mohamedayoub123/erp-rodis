"use server";

import Anthropic from "@anthropic-ai/sdk";
import { getCurrentStockUser } from "@/lib/stock-auth";
import { enregistrerUsageIa } from "@/lib/usage-ia";
import { messageCompteAnthropic, nettoyerCleAnthropic } from "@/lib/transfer-order-photo-lecture";
import { ErreurAssistant, MODELE_ASSISTANT, repondre } from "./boucle";
import { executerOutil, outilsDisponibles } from "./outils";

export type ReponseAssistant = { ok: true; reponse: string; pages: string[] } | { ok: false; message: string };

const LONGUEUR_MAX = 500;
// Garde-fou contre une boucle ou un usage excessif (par instance du serveur, donc approximatif)
const MAX_PAR_HEURE = 40;
const dernieresQuestions = new Map<string, number[]>();

function trop(utilisateur: string) {
  const limite = Date.now() - 3_600_000;
  const recentes = (dernieresQuestions.get(utilisateur) ?? []).filter((t) => t > limite);
  if (recentes.length >= MAX_PAR_HEURE) return true;
  dernieresQuestions.set(utilisateur, [...recentes, Date.now()]);
  return false;
}

const jourFrancais = () => new Date().toLocaleDateString("fr-FR", { timeZone: "Africa/Lome" });

// La question posee sur l'Accueil : l'IA lit le stock et les commandes (lecture seule, droits de l'utilisateur) et repond.
export async function poserQuestionErpAction(question: string): Promise<ReponseAssistant> {
  const utilisateur = await getCurrentStockUser();
  if (!utilisateur) return { ok: false, message: "Connecte-toi pour poser une question." };

  const texte = String(question ?? "").trim();
  if (texte.length < 5) return { ok: false, message: "Ecris ta question en entier (quelques mots)." };
  if (texte.length > LONGUEUR_MAX) return { ok: false, message: `Ta question est trop longue (${LONGUEUR_MAX} lettres au plus).` };

  const outils = await outilsDisponibles(utilisateur);
  if (outils.length === 0) return { ok: false, message: "Ton compte ne peut voir ni le stock ni les commandes : l'assistant n'a rien a lire pour toi." };
  if (trop(utilisateur)) return { ok: false, message: "Trop de questions en peu de temps. Reessaie dans quelques minutes." };

  const cle = nettoyerCleAnthropic(process.env.ANTHROPIC_API_KEY);
  if (!cle) return { ok: false, message: "L'assistant n'est pas encore active : il manque la cle ANTHROPIC_API_KEY dans les reglages de Vercel." };

  // La depense de la question (tous les tours de l'IA), comptee meme si la reponse echoue ensuite
  const depense = { modele: MODELE_ASSISTANT, jetonsEntree: 0, jetonsSortie: 0 };
  try {
    const resultat = await repondre({
      client: new Anthropic({ apiKey: cle, maxRetries: 1, timeout: 60_000 }),
      question: texte,
      outils,
      executer: (nom, entree) => executerOutil(nom, entree, utilisateur),
      aujourdhui: jourFrancais(),
      surUsage: (usage) => {
        depense.modele = usage.modele;
        depense.jetonsEntree += usage.jetonsEntree;
        depense.jetonsSortie += usage.jetonsSortie;
      },
    });
    // Trace dans les journaux du serveur (qui a demande quoi, combien de lectures et de jetons)
    console.log("[assistant]", JSON.stringify({ utilisateur, question: texte, outils: resultat.outils, tours: resultat.tours, entree: resultat.jetonsEntree, sortie: resultat.jetonsSortie }));
    return { ok: true, reponse: resultat.reponse, pages: resultat.pages };
  } catch (error) {
    if (error instanceof ErreurAssistant) return { ok: false, message: error.message };
    const messageCompte = messageCompteAnthropic(error);
    if (messageCompte) return { ok: false, message: messageCompte };
    console.error("assistant: echec", error);
    return { ok: false, message: "L'assistant n'a pas pu repondre pour le moment. Reessaie dans un moment." };
  } finally {
    await enregistrerUsageIa({ fonction: "question", utilisateur, ...depense });
  }
}

// Flux de tous les codes d'un programme (bloc "Flux" des pages PL et PD). Chaque code coute plusieurs requetes : on avance
// par petits lots et on s'arrete a un maximum, pour qu'un programme decoupe en tres nombreux lots ne sature jamais la base
// (les codes au-dela restent consultables un par un dans le Rapport "Flux par Code").
import { buildCodeFluxContext, fetchCodeFlux, type CodeFlux } from "@/lib/production-code-flux";

const MAX_CODES_FLUX = 100;
const CODES_A_LA_FOIS = 10;

// nonCalcules : nombre de codes au-dela du maximum
export type ReponseFlux = { ok: true; flux: CodeFlux[]; nonCalcules: number } | { ok: false; message: string };

export async function fluxDesCodes(codes: string[]): Promise<ReponseFlux> {
  const retenus = codes.slice(0, MAX_CODES_FLUX);
  const flux: CodeFlux[] = [];
  if (retenus.length > 0) {
    const contexte = await buildCodeFluxContext();
    for (let debut = 0; debut < retenus.length; debut += CODES_A_LA_FOIS) {
      const lot = await Promise.all(retenus.slice(debut, debut + CODES_A_LA_FOIS).map((code) => fetchCodeFlux(code, contexte)));
      for (const element of lot) if (element !== null) flux.push(element);
    }
  }
  return { ok: true, flux, nonCalcules: codes.length - retenus.length };
}

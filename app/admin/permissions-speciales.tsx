import type { DashboardProductionCle } from "@/lib/stock-auth";
import { CaseDroit, Chevron, type CompteAdmin } from "./briques";

// Dashboard Production : ce que chaque personne voit (cases de l'ecran Admin, dans l'ordre d'affichage)
const DASHBOARD_PRODUCTION_CASES: { cle: DashboardProductionCle; libelle: string }[] = [
  { cle: "fabrication", libelle: "Fabrication (colonne)" },
  { cle: "conditionnement", libelle: "Conditionnement (colonne)" },
  { cle: "emballage", libelle: "Emballage (colonne)" },
  { cle: "testLabo", libelle: "Bouton Test labo" },
  { cle: "entrer", libelle: "Boutons Entrer" },
  { cle: "entrerParLigne", libelle: "Bouton Entrer par ligne (Conditionnement)" },
  { cle: "ajouterFiche", libelle: "Boutons + (nouvelle fiche Fabrication / Conditionnement / Emballage)" },
  { cle: "finProgramme", libelle: "Boutons Fin programme (Fabrication / Conditionnement / Emballage)" },
  { cle: "finProgrammeSansLimite", libelle: "Fin programme Conditionnement SANS limite : meme avec plus de 10 cartons d'ecart (sinon reserve a Mayoub)" },
  { cle: "sallePesage", libelle: "Salle de pesage (salle fabrication)" },
  { cle: "salleConditionnement", libelle: "Salle de conditionnement" },
];

// Les autorisations qui ne dependent d'aucune page.
export function PermissionsSpeciales({
  user,
  distinctProcessus,
}: {
  user: CompteAdmin;
  distinctProcessus: string[];
}) {
  return (
    <>
      <CaseDroit
        ton="ambre"
        libelle="Gerer utilisateurs"
        nom="manageUsers"
        coche={user.permissions.manageUsers}
        verrouille={user.isAdmin}
      />

      <CaseDroit
        ton="ambre"
        libelle="Voir les prix (BC MP, lots, recettes, commandes)"
        nom="voirPrix"
        coche={user.permissions.voirPrix}
        verrouille={user.isAdmin}
      />

      <CaseDroit
        ton="ambre"
        libelle="Changer la Machine Conditionnement (Programme par ligne)"
        nom="changerMachineConditionnement"
        coche={user.permissions.changerMachineConditionnement}
        verrouille={user.isAdmin}
      />

      <details className="group rounded-2xl border border-amber-200 bg-amber-50/40">
        <summary className="flex cursor-pointer list-none items-center gap-3 rounded-2xl px-4 py-3 text-sm font-semibold text-slate-800">
          <span className="flex-1">Dashboard Production - ce que la personne voit</span>
          <Chevron />
        </summary>
        <div className="grid gap-2 border-t border-amber-200 p-3 sm:grid-cols-2">
          {DASHBOARD_PRODUCTION_CASES.map(({ cle, libelle }) => (
            <label key={cle} className="flex items-center justify-between gap-3 rounded-xl bg-white px-3 py-2 text-xs text-slate-700">
              {libelle}
              <input
                type="checkbox"
                name={`dashboard__${cle}`}
                defaultChecked={user.permissions.dashboardProduction[cle]}
                disabled={user.isAdmin}
                className="h-4 w-4 rounded border-slate-300"
              />
            </label>
          ))}
        </div>
      </details>

      {distinctProcessus.length > 0 ? (
        <details className="group rounded-2xl border border-amber-200 bg-amber-50/40">
          <summary className="flex cursor-pointer list-none items-center gap-3 rounded-2xl px-4 py-3 text-sm font-semibold text-slate-800">
            <span className="flex-1">
              NC/TAF Confidentiel - Processus autorises (en plus de la permission de page)
            </span>
            <Chevron />
          </summary>
          <div className="grid gap-2 border-t border-amber-200 p-3 sm:grid-cols-2">
            {distinctProcessus.map((processus) => (
              <label key={processus} className="flex items-center gap-2 text-xs text-slate-700">
                <input
                  type="checkbox"
                  name="nc_taf_processus"
                  value={processus}
                  defaultChecked={user.permissions.ncTafProcessus.includes(processus)}
                  disabled={user.isAdmin}
                  className="h-4 w-4 rounded border-slate-300"
                />
                {processus}
              </label>
            ))}
          </div>
        </details>
      ) : null}
    </>
  );
}

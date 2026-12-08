import Link from "next/link";
import type {
  CodeFlux,
} from "@/lib/production-code-flux";
import { formatDate } from "@/lib/format-date";
import { classeStatut, Section, Repere, Vide, LienPastille, Pastille } from "./code-flux-briques";
import { EtapeAvancement, MpSourceItem, StageEntries, TestLaboSection, CarteLivraison } from "./code-flux-sections";

export function CodeFluxCard({ flux }: { flux: CodeFlux }) {
  const mpMatieres = flux.mpSources.filter((mp) => !mp.estConditionnement);
  const mpConditionnement = flux.mpSources.filter((mp) => mp.estConditionnement);
  return (
    <article className="overflow-hidden rounded-[1.75rem] border border-sky-100 bg-white shadow-[0_18px_40px_rgba(15,23,42,0.10)] [-webkit-print-color-adjust:exact] [print-color-adjust:exact] print:shadow-none print:[zoom:0.75]">
      <div className="bg-[linear-gradient(135deg,#0f172a_0%,#1e3a8a_55%,#0369a1_100%)] px-6 py-6 text-white">
        <p className="text-sm font-bold uppercase tracking-[0.2em] text-sky-200">Code de dispatch</p>
        <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-2">
          <h2 className="text-4xl font-black tracking-tight sm:text-5xl">{flux.code}</h2>
          <span className={`rounded-full px-4 py-1.5 text-lg font-black ${classeStatut(flux.avancement.statut)}`}>
            {flux.avancement.statut}
          </span>
        </div>
        {flux.produit || flux.datePeremption ? (
          <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
            {flux.produit ? <p className="text-2xl font-bold text-sky-50">{flux.produit}</p> : null}
            {flux.datePeremption ? (
              <span className="rounded-full bg-amber-300 px-4 py-1.5 text-base font-black text-amber-950">
                expire le {formatDate(flux.datePeremption)}
              </span>
            ) : null}
          </div>
        ) : null}
      </div>

      <div className="space-y-6 bg-slate-50/70 p-3 sm:p-6 print:space-y-4">
        <Section titre="Avancement" couleur="sky" insecable>
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3 print:grid-cols-3">
            <EtapeAvancement
              titre="Fabrication (vrac)"
              etape={flux.avancement.vrac}
              unite="kg"
              resteLibelle="Reste a fabriquer"
              couleur="blue"
            />
            <EtapeAvancement
              titre="Conditionnement (cartons)"
              etape={flux.avancement.conditionnement}
              unite="cartons"
              resteLibelle="Reste a conditionner"
              couleur="cyan"
            />
            <EtapeAvancement
              titre="Emballage (cartons)"
              etape={flux.avancement.emballage}
              unite="cartons"
              resteLibelle="Reste a emballer"
              couleur="teal"
            />
          </div>
        </Section>

        <Section titre="Programme et dispatch" couleur="indigo" insecable>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-3 print:grid-cols-3">
            <Repere label="MB">
              {flux.mb ? (
                <p className="text-2xl font-black text-slate-900 [overflow-wrap:anywhere] sm:text-3xl">{flux.mb}</p>
              ) : (
                <Vide />
              )}
            </Repere>
            <Repere label="Programme (PL)">
              {flux.pl ? (
                <LienPastille href={flux.pl.href} couleur="indigo">
                  {flux.pl.label}
                </LienPastille>
              ) : (
                <Vide />
              )}
            </Repere>
            <Repere label="Dispatch (PD)">
              {flux.pds.length > 0 ? (
                <div className="flex flex-wrap gap-2">
                  {flux.pds.map((pd) => (
                    <LienPastille key={pd.href} href={pd.href} couleur="indigo">
                      {pd.label}
                    </LienPastille>
                  ))}
                </div>
              ) : (
                <Vide />
              )}
            </Repere>
          </div>
        </Section>

        <Section titre="Matiere premiere consommee" detail="TO/TI d'origine" couleur="amber">
          {mpMatieres.length === 0 ? (
            <Vide>Aucune reservation MP tracee pour ce code.</Vide>
          ) : (
            <div className="space-y-3">
              {mpMatieres.map((mp, i) => (
                <MpSourceItem key={`${mp.articleNom}-${mp.numeroLot}-${i}`} mp={mp} couleur="amber" />
              ))}
            </div>
          )}
        </Section>

        <Section titre="Articles de conditionnement consommes" detail="TO/TI d'origine" couleur="orange">
          {mpConditionnement.length === 0 ? (
            <Vide>Aucune reservation d&apos;article de conditionnement tracee pour ce code.</Vide>
          ) : (
            <div className="space-y-3">
              {mpConditionnement.map((mp, i) => (
                <MpSourceItem key={`${mp.articleNom}-${mp.numeroLot}-${i}`} mp={mp} couleur="orange" />
              ))}
            </div>
          )}
        </Section>

        <Section titre="Production" detail="ce qui a ete fabrique, conditionne et emballe" couleur="slate">
          <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-3 print:grid-cols-3">
            <StageEntries
              title="Fabrication"
              stage="fabrication"
              entries={flux.production.fabrication}
              dateFormatter={formatDate}
            />
            <StageEntries
              title="Conditionnement"
              stage="conditionnement"
              entries={flux.production.conditionnement}
              dateFormatter={formatDate}
            />
            <StageEntries
              title="Emballage"
              stage="emballage"
              entries={flux.production.emballage}
              dateFormatter={formatDate}
            />
          </div>
        </Section>

        <TestLaboSection testLabo={flux.testLabo} />

        {/* peu de livraisons : la rubrique tient dans une page du PDF, elle ne se coupe pas (sinon le titre "Livraisons"
            restait seul en bas d'une page) ; une longue liste, elle, peut passer sur la page suivante */}
        <Section
          titre="Produit fini"
          detail="entree en stock et livraisons"
          couleur="emerald"
          insecable={flux.sorties.length <= 6}
        >
          {flux.entreeProduction.entree ? (
            <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <Link
                  href={flux.entreeProduction.href}
                  className="rounded-full bg-emerald-600 px-5 py-2 text-lg font-black text-white transition hover:bg-emerald-700"
                >
                  entre en stock ({flux.entreeProduction.label})
                </Link>
                <p className="text-4xl font-black tabular-nums text-emerald-800">
                  {flux.entreeProduction.quantite.toLocaleString("fr-FR")}
                </p>
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                {flux.entreeProduction.chambre ? (
                  <Pastille couleur="emerald">chambre {flux.entreeProduction.chambre}</Pastille>
                ) : null}
                {flux.entreeProduction.dateFabrication ? (
                  <Pastille couleur="emerald">fabrique le {formatDate(flux.entreeProduction.dateFabrication)}</Pastille>
                ) : null}
                {flux.entreeProduction.stockRestant > 0 ? (
                  <span className="inline-flex items-center rounded-full bg-emerald-600 px-4 py-1 text-base font-black text-white">
                    {flux.entreeProduction.stockRestant.toLocaleString("fr-FR")} restant en stock
                  </span>
                ) : (
                  <Pastille couleur="slate">tout livre, rien en stock</Pastille>
                )}
              </div>
            </div>
          ) : (
            <p className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-lg font-bold text-amber-800">
              pas encore entre en stock
            </p>
          )}

          {flux.sorties.length > 0 ? (
            <div className="mt-5">
              {/* le titre est lie a la PREMIERE carte dans un bloc insecable : il ne reste jamais seul en bas d'une page du PDF */}
              <div className="print:break-inside-avoid">
                <p className="text-base font-black uppercase tracking-wide text-emerald-800">Livraisons</p>
                <ul className="mt-2">
                  <CarteLivraison sortie={flux.sorties[0]} />
                </ul>
              </div>
              {flux.sorties.length > 1 ? (
                <ul className="mt-3 space-y-3">
                  {flux.sorties.slice(1).map((s, i) => (
                    <CarteLivraison key={`${s.label}-${i + 1}`} sortie={s} />
                  ))}
                </ul>
              ) : null}
            </div>
          ) : null}
        </Section>
      </div>
    </article>
  );
}

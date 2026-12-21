// Le calcul relit toute la production de l'usine sur les mois de l'article (quelques secondes) : cet ecran s'affiche tout de suite apres le clic.
export default function Loading() {
  return (
    <main className="min-h-screen bg-[linear-gradient(180deg,#edf8ff_0%,#f8fcff_48%,#ffffff_100%)] px-4 py-6 text-slate-900 lg:px-8">
      <div className="mx-auto w-full space-y-6">
        <section className="rounded-[1.75rem] border border-black/5 bg-white p-5 shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
          <p className="text-sm font-semibold uppercase tracking-[0.16em] text-sky-700">ERP Rodis</p>
          <h1 className="mt-2 text-3xl font-black tracking-tight text-slate-900">Cout Reel</h1>
          <p className="mt-2 text-sm text-slate-600">Calcul du cout en cours, cela peut prendre quelques secondes.</p>
        </section>
        <div className="h-56 animate-pulse rounded-[2rem] border border-slate-200 bg-white shadow-[0_18px_50px_rgba(15,23,42,0.08)]" aria-hidden="true" />
        <div className="h-64 animate-pulse rounded-[1.75rem] border border-slate-200 bg-white shadow-[0_18px_40px_rgba(15,23,42,0.06)]" aria-hidden="true" />
      </div>
    </main>
  );
}

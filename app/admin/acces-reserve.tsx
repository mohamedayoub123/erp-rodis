// Ecran montre a qui n'a pas le droit d'ouvrir l'Admin.
export function AccesReserve() {
  return (
    <main className="min-h-screen bg-[linear-gradient(180deg,#f2f7ff_0%,#fbfdff_50%,#ffffff_100%)] px-6 py-8 text-slate-900 lg:px-10">
      <div className="mx-auto w-full max-w-3xl">
        <section className="rounded-[2rem] border border-red-200 bg-white p-8 text-center shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
          <p className="text-sm font-semibold uppercase tracking-[0.18em] text-red-700">
            Acces reserve
          </p>
          <h1 className="mt-3 text-3xl font-black tracking-tight text-slate-950">
            Admin visible seulement pour mayoub
          </h1>
          <p className="mt-3 text-sm leading-6 text-slate-600">
            Cet espace est reserve a l&apos;utilisateur admin principal.
          </p>
        </section>
      </div>
    </main>
  );
}

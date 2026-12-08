"use client";

import { useState } from "react";
import { EntreePanelMp } from "../entree-panel-mp";
import { type ArticleMpOption, type LotMpOption } from "../types-saisie-mp";

export function EntreeMpClient({
  articles,
  canWrite,
}: {
  articles: ArticleMpOption[];
  canWrite: boolean;
}) {
  const [, setLotsState] = useState<LotMpOption[]>([]);

  if (!canWrite) {
    return (
      <div className="rounded-[2rem] border border-slate-200 bg-white p-8 text-center shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
        <p className="text-lg font-bold text-slate-900">Lecture seule</p>
        <p className="mt-2 text-sm text-slate-600">
          Le formulaire d&apos;entree est cache pour cet utilisateur.
        </p>
      </div>
    );
  }

  return <EntreePanelMp articles={articles} onLotsCreated={setLotsState} />;
}

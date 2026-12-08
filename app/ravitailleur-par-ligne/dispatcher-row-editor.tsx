"use client";

// Ligne du Dispatcher (Ravitailleur par ligne) : correction enregistree avec les droits « ravitailleur ».
import { DispatcherCellules, type DispatcherRowEditorProps } from "@/app/_components/dispatcher-cellules";
import { updateDispatcherLigneAction } from "./dispatcher-actions";

export function DispatcherRowEditor(props: DispatcherRowEditorProps) {
  return <DispatcherCellules {...props} enregistrer={updateDispatcherLigneAction} />;
}

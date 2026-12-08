"use client";

// Ligne du Dispatch d'un programme (Production > Programme) : correction enregistree avec les droits « programme ».
import { DispatcherCellules, type DispatcherRowEditorProps } from "./dispatcher-cellules";
import { updateDispatcherLigneAction } from "./dispatcher-actions";

export function DispatcherRowEditor(props: DispatcherRowEditorProps) {
  return <DispatcherCellules {...props} enregistrer={updateDispatcherLigneAction} />;
}

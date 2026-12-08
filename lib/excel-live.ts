import { execFileSync } from "node:child_process";
import path from "node:path";
import { resolveWorkbookPath } from "@/lib/workbook-path";

const projectRoot = process.cwd();
const scriptPath = path.join(projectRoot, "scripts", "read_excel_views.py");

function runExcelScript(mode: string) {
  const stdout = execFileSync("py", ["-3", scriptPath, mode, resolveWorkbookPath()], {
    cwd: projectRoot,
    encoding: "utf-8",
    windowsHide: true,
  });

  return JSON.parse(stdout);
}

export type PlanningWorkbookRow = {
  famille: string;
  client: string | null;
  nombre_camion: number | null;
  mode_chargement: string | null;
  numero_proforma: string | null;
  article: string;
  quantite_prevue: number;
};

export function readPlanning(): PlanningWorkbookRow[] {
  return runExcelScript("planning");
}

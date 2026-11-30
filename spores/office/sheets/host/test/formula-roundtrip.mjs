// Actual pinned IronCalc engine round-trip: formula recalculation, XLSX export,
// and reopen. This is the node-side counterpart to the browser host; it does
// not touch the VFS or any public route.
import { readFileSync } from "node:fs";
import { initSync, Model } from "@ironcalc/wasm-xlsx";

initSync({ module: readFileSync(new URL("../node_modules/@ironcalc/wasm-xlsx/wasm_bg.wasm", import.meta.url)) });
const model = new Model("formula-check", "en", "UTC", "en");
model.setUserInput(0, 1, 1, "2");
model.setUserInput(0, 2, 1, "3");
model.setUserInput(0, 3, 1, "=SUM(A1:A2)");
model.evaluate();
const first = model.getFormattedCellValue(0, 3, 1);
model.setUserInput(0, 2, 1, "8");
model.evaluate();
const second = model.getFormattedCellValue(0, 3, 1);
const bytes = model.toXlsx();
const reopened = Model.fromXlsx(bytes, "formula-check", "en", "UTC", "en");
reopened.evaluate();
const reopenedValue = reopened.getFormattedCellValue(0, 3, 1);
const reopenedFormula = reopened.getCellContent(0, 3, 1);
if (first !== "5" || second !== "10" || reopenedValue !== "10" || reopenedFormula !== "=SUM(A1:A2)") {
  throw new Error(JSON.stringify({ first, second, reopenedValue, reopenedFormula, bytes: bytes.length }));
}
console.log(JSON.stringify({ first, second, reopenedValue, reopenedFormula, bytes: bytes.length, ok: true }));

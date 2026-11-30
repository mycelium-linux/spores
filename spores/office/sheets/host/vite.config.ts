import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  base: "./",
  plugins: [react()],
  resolve: {
    // One IronCalc WASM instance: the workbook component and the XLSX codec
    // are the same engine. Aliasing avoids shipping a second 2 MB module.
    alias: { "@ironcalc/wasm": "@ironcalc/wasm-xlsx" },
  },
  build: { outDir: "dist", emptyOutDir: true },
});

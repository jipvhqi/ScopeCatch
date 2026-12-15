import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react()],
  // Only for `npm run dev`, which needs `npm run web` running as well.
  server: { host: "127.0.0.1", proxy: { "/api": "http://127.0.0.1:4317" } },
});

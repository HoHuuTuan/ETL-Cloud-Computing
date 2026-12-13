import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    // chuyển /api sang backend (uvicorn etl.api:app --port 8000)
    proxy: { "/api": "http://localhost:8000" },
  },
});

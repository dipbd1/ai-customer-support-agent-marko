import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react()],
  server: { proxy: { "/api": "http://localhost:8080", "/webhook": "http://localhost:8080", "/messages": "http://localhost:8080" } },
});

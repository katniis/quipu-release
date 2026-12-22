import { resolve } from "node:path";
import { defineConfig, type Plugin } from "vite";

const API_ROUTES: Record<string, string> = {
  "/api/reviews": "/api/reviews.ts",
  "/api/suggestions": "/api/suggestions.ts",
  "/api/admin/session": "/api/admin/session.ts",
  "/api/admin/reviews": "/api/admin/reviews.ts",
  "/api/admin/suggestions": "/api/admin/suggestions.ts",
};

function quipuApiPlugin(): Plugin {
  return {
    name: "quipu-local-api",
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const rawUrl = req.url ?? "/";
        const pathname = rawUrl.split("?")[0];

        if (pathname === "/admin" || pathname === "/admin/") {
          req.url = "/admin.html";
          next();
          return;
        }

        const modPath = API_ROUTES[pathname];
        if (!modPath) {
          next();
          return;
        }

        try {
          const mod = await server.ssrLoadModule(modPath);
          await mod.default(req, res);
        } catch (err) {
          console.error("Local API error:", err);
          if (!res.writableEnded) {
            res.statusCode = 500;
            res.setHeader("Content-Type", "application/json; charset=utf-8");
            res.end(JSON.stringify({ error: "Local API error" }));
          }
        }
      });
    },
  };
}

// relative base: works at the domain root (Vercel) and under any subpath
export default defineConfig({
  base: "./",
  plugins: [quipuApiPlugin()],
  build: {
    chunkSizeWarningLimit: 900, // three.js is most of the bundle (~225 kB gzipped); expected
    rollupOptions: {
      input: {
        main: resolve(import.meta.dirname, "index.html"),
        admin: resolve(import.meta.dirname, "admin.html"),
      },
    },
  },
});

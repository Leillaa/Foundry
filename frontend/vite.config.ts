import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv } from "vite";

export default defineConfig(({ command, mode }) => {
  // Admin address and the Django port come from the same .env as Django.
  const env = loadEnv(mode, "..", ["DJANGO_", "VITE_"]);
  const adminPath = env.DJANGO_ADMIN_PATH?.replace(/^\/+|\/+$/g, "") || "backstage";
  const django = env.VITE_DJANGO_URL || "http://127.0.0.1:8000";
  return {
    plugins: [react()],
    // The panel links to the Django admin: its address is secret, so it comes from .env.
    define: { __ADMIN_PATH__: JSON.stringify(`/${adminPath}/`) },
    // In the build, Django serves the files at /static/app/.
    base: command === "build" ? "/static/app/" : "/",
    // No comments or source maps in the build: only minified code.
    build: { sourcemap: false, rolldownOptions: { output: { comments: false } } },
    server: {
      // Fonts live in the shared static/ folder at the project root: the admin uses them too.
      fs: { allow: [".."] },
      proxy: {
        "/api": django,
        [`/${adminPath}`]: django,
        "/static": django,
      },
    },
  };
});

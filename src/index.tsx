import { Hono } from "hono";
import type { Bindings } from "./types";
import { apiRoutes } from "./routes/api";
import { mappingRoutes } from "./routes/mapping";
import { mediaRoutes } from "./routes/media";

const app = new Hono<{ Bindings: Bindings }>();

app.route("/api", apiRoutes);
app.route("/api", mappingRoutes);
app.route("/media", mediaRoutes);

app.get("/api/health", (c) => c.json({ ok: true }));
app.get("/api/version", (c) =>
  c.json({
    ok: true,
    commit: c.env.GIT_SHA ?? "dev",
    deployedAt: c.env.DEPLOYED_AT ?? null,
  }),
);

export default app;

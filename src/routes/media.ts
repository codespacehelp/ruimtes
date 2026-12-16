import { Hono } from "hono";
import type { Bindings } from "../types";
import { inferContentType } from "../lib/parse";

export const mediaRoutes = new Hono<{ Bindings: Bindings }>();

mediaRoutes.get("/*", async (c) => {
  const rawPath = c.req.path.replace(/^\/media\//, "");
  const key = rawPath
    .split("/")
    .map((seg) => decodeURIComponent(seg))
    .join("/");

  if (!key || key.includes("..") || key.startsWith("/")) {
    return c.text("Ongeldig pad", 400);
  }

  const object = await c.env.MEDIA_BUCKET.get(key);

  if (!object) {
    return c.text("Bestand niet gevonden", 404);
  }

  const headers = new Headers();
  object.writeHttpMetadata(headers);
  if (!headers.has("content-type")) {
    headers.set("content-type", inferContentType(key));
  }
  headers.set("etag", object.httpEtag);
  headers.set(
    "cache-control",
    c.req.query("v")
      ? "public, max-age=31536000, immutable"
      : "public, max-age=3600",
  );

  const ifNoneMatch = c.req.header("if-none-match");
  if (ifNoneMatch && ifNoneMatch === object.httpEtag) {
    return new Response(null, { status: 304, headers });
  }

  return new Response(object.body, { headers });
});

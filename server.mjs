import * as fs from "node:fs";
import { createServer, IncomingMessage } from "node:http";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { dataPaths, openState, adapter } from "./lib/storage.mjs";
import application from "./worker.mjs";

function settings() {
  const local = process.env.PEEK_LOCAL_TEST === "1";
  const origin = new URL(process.env.PEEK_ORIGIN || "about:blank");
  if (origin.username || origin.password || origin.search || origin.hash || origin.pathname !== "/" ||
      (!local && origin.protocol !== "https:") ||
      (local && (origin.protocol !== "http:" || origin.hostname !== "127.0.0.1")))
    throw Error("Set PEEK_ORIGIN to the canonical HTTPS app address (loopback HTTP only for tests).");
  return { origin, local };
}

const publicDir = fileURLToPath(new URL("./public/", import.meta.url));
const permitted = new Map([
  ["/", "index.html"], ["/index.html", "index.html"], ["/style.css", "style.css"],
  ["/app.webmanifest", "app.webmanifest"],
  ["/install.js", "install.js"], ["/install.css", "install.css"],
  ["/covers.js", "covers.js"], ["/photos.js", "photos.js"], ["/pilot.js", "pilot.js"],
  ...["title.svg", "icon.svg", "accent.svg", "book.svg",
      "home-180.png", "home-192.png", "home-512.png", "home-maskable-512.png"].map((n) => ["/art/" + n, "art/" + n]),
]);
const types = { ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8", ".webmanifest": "application/manifest+json",
  ".png": "image/png", ".svg": "image/svg+xml", ".ttf": "font/ttf", ".txt": "text/plain; charset=utf-8" };
const privacyHeaders = {
  "X-Robots-Tag": "noindex, nofollow, noarchive",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "Permissions-Policy": "geolocation=(), microphone=()",
  "X-Frame-Options": "DENY",
  "Content-Security-Policy": "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' blob: data:; connect-src 'self'; font-src 'self'; manifest-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
  "Cache-Control": "private, no-store",
};
function staticResponse(req) {
  if (!["GET", "HEAD"].includes(req.method))
    return new Response("Method not allowed", { status: 405, headers: { Allow: "GET, HEAD" } });
  const item = permitted.get(new URL(req.url).pathname);
  if (!item) return new Response("Not found", { status: 404 });
  const data = fs.readFileSync(path.join(publicDir, item));
  return new Response(req.method === "HEAD" ? null : data, { headers: {
    "Content-Type": types[path.extname(item)], "Content-Length": String(data.length),
  } });
}

export async function start() {
  // Protect SQLite, its WAL/SHM and every subsequently created app file.
  process.umask(0o077);
  const { origin, local } = settings();
  const state = openState(dataPaths({ allowLoopback: local }));
  const env = { SESSION_SECRET: state.secret, DB: adapter(state.db), ASSETS: { fetch: staticResponse } };
  const http = createServer({ requestTimeout: 30_000, headersTimeout: 10_000 }, async (req, res) => {
    res.on("error", () => {});
    try {
      if (req.headers.host !== origin.host || !req.url?.startsWith("/") || req.url.startsWith("//") ||
          req.url.includes("\\") || !req.method)
        throw Object.assign(Error("Wrong app address."), { status: 400 });
      const correlation = new URL(req.url, origin);
      if (correlation.origin !== origin.origin) throw Object.assign(Error("Wrong app address."), { status: 400 });
      const headers = new Headers();
      for (const key of ["origin", "cookie", "content-type", "content-length"]) {
        if (typeof req.headers[key] === "string") headers.set(key, req.headers[key]);
      }
      const useBody = !["GET", "HEAD"].includes(req.method);
      const request = new Request(correlation, {
        method: req.method, headers,
        ...(useBody ? { body: Readable.toWeb(req), duplex: "half" } : {}),
      });
      const health = correlation.pathname === "/healthz" && request.method === "GET";
      // The proxy's client-supplied IP headers are not trusted. When the peer is
      // a shared reverse proxy the invitation rate cap is shared and fails safe.
      const response = health
        ? Response.json({ status: state.db.prepare("SELECT 1 ok").get().ok === 1 ? "ok" : "unavailable" })
        : await application.fetch(request, { ...env, CLIENT_IP: req.socket.remoteAddress || "proxy" });
      const out = new Headers(response.headers);
      for (const [header, value] of Object.entries(privacyHeaders))
        if (header.toLowerCase() !== "cache-control" || !out.has("cache-control")) out.set(header, value);
      if (!local) out.set("Strict-Transport-Security", "max-age=31536000");
      res.writeHead(response.status, Object.fromEntries(out.entries()));
      if (response.body && req.method !== "HEAD") await pipeline(Readable.fromWeb(response.body), res);
      else res.end();
    } catch (error) {
      if (res.headersSent) { res.destroy(); return; }
      const status = error.status || 500;
      if (status >= 500) console.error("Peek-a-Book request failed:", error.code || error.name);
      res.writeHead(status, { ...privacyHeaders, "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: status === 400 ? "Open Peek-a-Book to continue." : "Please try again." }));
    }
  });
  const port = Number(process.env.PORT || (local ? origin.port : 3000));
  // Passenger intercepts the one listen call. Outside Passenger, bind only to loopback.
  http.listen(port, "127.0.0.1");
  await once(http, "listening");
  const clock = setInterval(() => application.scheduled(null, env).catch(() => {
    console.error("Peek-a-Book background cleanup needs attention.");
  }), 60 * 60 * 1000);
  clock.unref();
  for (const sig of ["SIGTERM", "SIGINT"]) process.once(sig, () => {
    clearInterval(clock);
    http.close(() => { state.db.close(); process.exit(0); });
    http.closeIdleConnections();
  });
  console.log("Peek-a-Book is listening.");
  return http;
}

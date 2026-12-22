// Local preview: `node dev/server.js`, then sign in with admin / admin.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { startLocalRelay } from "./local.js";

const port = Number(process.env.PORT ?? 8080);
const root = join(import.meta.dirname, "../site");
const types = {
  ".html": "text/html", ".css": "text/css", ".js": "text/javascript",
  ".svg": "image/svg+xml", ".png": "image/png", ".webmanifest": "application/manifest+json", ".woff2": "font/woff2",
};
const { handle } = await startLocalRelay();

createServer(async (req, res) => {
  const path = new URL(req.url, "http://localhost").pathname;
  if (path.startsWith("/api")) {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const response = await handle(new Request(`http://localhost${path.slice(4) || "/"}`, {
      method: req.method,
      headers: req.headers,
      body: chunks.length ? Buffer.concat(chunks) : undefined,
    }));
    res.writeHead(response.status, Object.fromEntries(response.headers));
    return res.end(Buffer.from(await response.arrayBuffer()));
  }
  if (path === "/config.js") {
    res.writeHead(200, { "Content-Type": "text/javascript" });
    return res.end('export const API_URL = "/api";');
  }
  try {
    const file = join(root, normalize(path === "/" ? "/index.html" : path));
    const body = await readFile(file);
    res.writeHead(200, { "Content-Type": types[extname(file)] ?? "application/octet-stream" });
    res.end(body);
  } catch {
    res.writeHead(404).end();
  }
}).listen(port, () => console.log(`Listening on port ${port}`));

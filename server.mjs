import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, resolve, sep } from "node:path";
import worker from "./dist/server/index.js";

const port = Number(process.env.PORT ?? 3000);
const clientRoot = resolve("dist/client");
const mimeTypes = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".ico": "image/x-icon",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".mp3": "audio/mpeg",
  ".ogg": "audio/ogg",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".wav": "audio/wav",
  ".webp": "image/webp",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
};

async function staticFile(pathname) {
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return new Response("Bad Request", { status: 400 });
  }

  const filename = resolve(clientRoot, `.${decoded}`);
  if (
    filename !== clientRoot &&
    !filename.startsWith(`${clientRoot}${sep}`)
  ) {
    return new Response("Forbidden", { status: 403 });
  }

  try {
    const info = await stat(filename);
    if (!info.isFile()) return null;
    const body = createReadStream(filename);
    return new Response(body, {
      headers: {
        "cache-control": decoded.startsWith("/assets/")
          ? "public, max-age=31536000, immutable"
          : "public, max-age=3600",
        "content-length": String(info.size),
        "content-type":
          mimeTypes[extname(filename).toLowerCase()] ??
          "application/octet-stream",
      },
    });
  } catch {
    return null;
  }
}

const server = createServer(async (incoming, outgoing) => {
  try {
    const host = incoming.headers.host ?? `localhost:${port}`;
    const protocol = incoming.headers["x-forwarded-proto"] ?? "http";
    const url = new URL(incoming.url ?? "/", `${protocol}://${host}`);
    const asset = await staticFile(url.pathname);
    const response =
      asset ??
      (await worker.fetch(
        new Request(url, {
          headers: incoming.headers,
          method: incoming.method,
        }),
        {
          ASSETS: {
            fetch: async (request) =>
              (await staticFile(new URL(request.url).pathname)) ??
              new Response("Not Found", { status: 404 }),
          },
        },
        {
          passThroughOnException() {},
          waitUntil() {},
        },
      ));

    outgoing.statusCode = response.status;
    for (const [name, value] of response.headers) {
      outgoing.setHeader(name, value);
    }
    if (incoming.method === "HEAD") {
      outgoing.end();
      return;
    }
    outgoing.end(Buffer.from(await response.arrayBuffer()));
  } catch (error) {
    console.error(error);
    outgoing.statusCode = 500;
    outgoing.end("Internal Server Error");
  }
});

server.listen(port, "0.0.0.0", () => {
  console.log(`Kotoba Align listening on http://0.0.0.0:${port}`);
});

function shutdown() {
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(1), 5_000).unref();
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

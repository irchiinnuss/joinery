// Spike: a static server for the viewer. /project/* is the project copy (read only),
// /trees/* the trees from survey.mjs, /three/* the app's own three.js.
//   node serve.mjs <project-copy> <out-dir> [port]
import { createReadStream, existsSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const [project, out, port = "47200"] = process.argv.slice(2);
const roots = { "/project/": project, "/trees/": join(out, "trees"), "/three/": join(here, "../../../../app/node_modules/three"), "/": here };
const types = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json", ".glb": "model/gltf-binary", ".png": "image/png", ".jpg": "image/jpeg" };
createServer((req, res) => {
  const url = decodeURIComponent(new URL(req.url, "http://x").pathname);
  const prefix = Object.keys(roots).find((p) => url.startsWith(p));
  const file = join(roots[prefix], normalize(url.slice(prefix.length)).replace(/^(\.\.[/\\])+/, ""));
  if (!file.startsWith(roots[prefix]) || !existsSync(file) || !statSync(file).isFile()) { res.writeHead(404).end(); return; }
  res.writeHead(200, { "content-type": types[extname(file)] ?? "application/octet-stream" });
  createReadStream(file).pipe(res);
}).listen(Number(port), "127.0.0.1", () => console.log(`http://127.0.0.1:${port}/viewer.html`));

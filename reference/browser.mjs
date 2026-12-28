import { execFile } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

// Run the shipped ES modules in a fresh browser with the same requests as Node.
export async function browserResults(cases) {
  const requests = JSON.stringify(cases.map(({ model, input }) => ({ model, input })));
  const html = `<!doctype html><meta charset="utf-8"><body>
    <script type="module">
      try {
        const { batch } = await import("/requests.js");
        const inputs = await (await fetch("/inputs")).json();
        document.body.textContent = "RESULTS:" + encodeURIComponent(JSON.stringify(batch(inputs)));
      } catch(error) {
        document.body.textContent = String(error);
      }
    </script>`;
  const server = createServer(async (req, res) => {
    if (req.url === "/") return res.writeHead(200, { "Content-Type": "text/html" }).end(html);
    if (req.url === "/inputs")
      return res.writeHead(200, { "Content-Type": "application/json" }).end(requests);
    if (/^\/[a-z]+\.js$/.test(req.url)) {
      try {
        const src = await readFile(new URL("../dist" + req.url, import.meta.url));
        return res.writeHead(200, { "Content-Type": "text/javascript" }).end(src);
      } catch {
        // Serve only the compiled modules.
      }
    }
    res.writeHead(404).end();
  });
  const profile = await mkdtemp(join(tmpdir(), "quantlib-browser-"));
  try {
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const { stdout } = await promisify(execFile)(
      process.env.CHROME ?? "google-chrome",
      [
        "--headless",
        "--disable-gpu",
        "--disable-background-networking",
        "--no-first-run",
        "--user-data-dir=" + profile,
        "--dump-dom",
        "--virtual-time-budget=10000",
        "http://127.0.0.1:" + server.address().port + "/",
      ],
      { timeout: 30000, maxBuffer: 16 * 1024 * 1024 },
    );
    const data = stdout.match(/<body>RESULTS:([^<]+)<\/body>/);
    if (!data) throw new Error("Browser valuation failed. " + stdout.slice(0, 500));
    return JSON.parse(decodeURIComponent(data[1]));
  } finally {
    server.close();
    await rm(profile, { recursive: true, force: true, maxRetries: 3 });
  }
}

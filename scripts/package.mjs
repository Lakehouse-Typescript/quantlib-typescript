import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const work = mkdtempSync(join(tmpdir(), "quantlib-consumer-"));
function run(file, args, cwd = work) {
  return execFileSync(file, args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] }).trim();
}
try {
  const packed = run("npm", ["pack", "--silent", "--pack-destination", work], process.cwd())
    .split("\n")
    .at(-1);
  writeFileSync(join(work, "package.json"), JSON.stringify({ type: "module", private: true }));
  run("npm", ["install", "--offline", "--no-audit", "--no-fund", "--ignore-scripts", join(work, packed)]);
  const pkg = join(work, "node_modules", "quantlib-typescript");
  const manifest = JSON.parse(readFileSync(join(pkg, "package.json"), "utf8"));
  assert.deepEqual(Object.keys(manifest.dependencies ?? {}), []);
  const examples = [];
  for (const file of [
    "README.md",
    "FEATURES.md",
    "reference/README.md",
    "reference/dates.md",
    "reference/options.md",
    "reference/rates.md",
  ]) {
    const doc = readFileSync(join(pkg, file), "utf8");
    assert.ok(doc.length > 0);
    const blocks = [...doc.matchAll(/^```ts\n([\s\S]*?)^```/gm)].map((match) => match[1]);
    // The fixed-income walkthrough uses a single curve across its three sections.
    if (file === "reference/rates.md") examples.push(blocks.join("\n"));
    else examples.push(...blocks);
  }
  assert.ok(examples.length >= 10);
  const files = examples.map((code, i) => {
    const name = `example-${i}.ts`;
    writeFileSync(join(work, name), code);
    return name;
  });
  copyFileSync("test/types.ts", join(work, "types.ts"));
  run(resolve("node_modules/.bin/tsc"), [
    "--noEmit",
    "--strict",
    "--module",
    "NodeNext",
    "--target",
    "ES2022",
    "--lib",
    "ES2022",
    "types.ts",
  ]);
  run(resolve("node_modules/.bin/tsc"), ["--strict", "--module", "NodeNext", "--target", "ES2022", ...files]);
  for (const file of files) run(process.execPath, [file.replace(/\.ts$/, ".js")]);
  const demo = run(process.execPath, [join(pkg, "examples/portfolio.mjs")]);
  assert.match(demo, /par rate 3.900%/);
  assert.match(demo, /implied vol 20.00%/);
  const bin = join(work, "node_modules", ".bin", "quantlib-ts");
  const values = JSON.parse(run(bin, ["batch", join(pkg, "examples/batch.json")]));
  assert.equal(values.length, 4);
  assert.ok(Math.abs(values[0].price - 10.450583572185565) < 1e-12);
  assert.equal(values[3].scenarios.length, 2);
  console.log(
    `Installed ${packed} offline. Public types, ${files.length} documentation examples, demo and CLI passed.`,
  );
} finally {
  rmSync(work, { recursive: true, force: true });
}

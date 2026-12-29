#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { batch, evaluate, modelNames } from "./requests.js";

const [model, file = "-", ...extra] = process.argv.slice(2);
if (!model || model === "--help" || model === "-h") {
  console.log(`Usage: quantlib-ts <model> [file.json|-]
       quantlib-ts batch [file.json|-]

Read one JSON input from a file or standard input. Batch accepts an array of {model, input} requests.

Options:
  -h, --help  Show this help
  --version   Print the installed version

Models:
  ${modelNames.join("\n  ")}

Example:
  echo '{"type":"call","spot":100,"strike":100,"time":1,"rate":0.05,"volatility":0.2}' | quantlib-ts blackScholes`);
} else if (model === "--version" && process.argv.length === 3) {
  console.log(JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version);
} else {
  try {
    if (model.startsWith("-"))
      throw new Error(`Unknown option ${model.split("=")[0]}. Run quantlib-ts --help for usage.`);
    if (extra.length) throw new Error("expected one input file");
    if (model !== "batch" && !modelNames.includes(model))
      throw new Error("unknown model, use --help for available models");
    const input: unknown = JSON.parse(readFileSync(file === "-" ? 0 : file, "utf8"));
    const result = model === "batch" ? batch(input) : evaluate(model, input);
    console.log(
      JSON.stringify(
        result,
        (_key, value: unknown) => {
          if (typeof value === "number" && !Number.isFinite(value))
            throw new RangeError("non-finite pricing result");
          return value;
        },
        2,
      ),
    );
  } catch (error) {
    console.error(`quantlib-ts: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }
}

#!/usr/bin/env node
/**
 * BMail Release & Metadata CLI Tool
 *
 * Usage:
 *   node scripts/release.mjs [--bump patch|minor|major|X.Y.Z] [--name "..."] [--description "..."] [--gecko-id "..."] [--package] [--no-check]
 */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const MANIFEST_PATH = path.join(ROOT, "manifest.json");
const DIST_DIR = path.join(ROOT, "dist");

const RUNTIME_FILES = [
  "manifest.json",
  "config.js",
  "background.js",
  "content.js",
  "popup.html",
  "popup.css",
  "popup.js",
  "options.html",
  "options.css",
  "options.js",
  "icons"
];

const JS_FILES = ["config.js", "background.js", "content.js", "popup.js", "options.js"];

function parseArgs(argv) {
  const args = { bump: null, name: null, description: null, geckoId: null, package: false, check: true };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--bump" && argv[i + 1]) args.bump = argv[++i];
    else if (a === "--name" && argv[i + 1]) args.name = argv[++i];
    else if (a === "--description" && argv[i + 1]) args.description = argv[++i];
    else if (a === "--gecko-id" && argv[i + 1]) args.geckoId = argv[++i];
    else if (a === "--package" || a === "-p") args.package = true;
    else if (a === "--no-check") args.check = false;
    else if (a === "--help" || a === "-h") {
      console.log(`BMail Release & Metadata Tool

Options:
  --bump <patch|minor|major|X.Y.Z>  Update version in manifest.json
  --name <string>                   Update extension name & action title
  --description <string>            Update extension description
  --gecko-id <string>               Update browser_specific_settings.gecko.id
  --package, -p                     Build clean Chrome, Firefox & Universal zips in dist/
  --no-check                        Skip node --check syntax validation
`);
      process.exit(0);
    }
  }
  return args;
}

function bumpSemver(current, spec) {
  if (/^\d+\.\d+\.\d+$/.test(spec)) return spec;
  const parts = String(current || "0.1.0")
    .split(".")
    .map(n => parseInt(n, 10) || 0);
  while (parts.length < 3) parts.push(0);
  if (spec === "major") return `${parts[0] + 1}.0.0`;
  if (spec === "minor") return `${parts[0]}.${parts[1] + 1}.0`;
  if (spec === "patch") return `${parts[0]}.${parts[1]}.${parts[2] + 1}`;
  throw new Error(`Invalid --bump value "${spec}". Use patch, minor, major, or X.Y.Z.`);
}

function runSyntaxCheck() {
  for (const file of JS_FILES) {
    execFileSync(process.execPath, ["--check", path.join(ROOT, file)], { stdio: "inherit" });
  }
}

function copyEntry(src, dest) {
  const stat = fs.statSync(src);
  if (stat.isDirectory()) {
    fs.mkdirSync(dest, { recursive: true });
    for (const entry of fs.readdirSync(src)) {
      if (entry.startsWith(".")) continue;
      copyEntry(path.join(src, entry), path.join(dest, entry));
    }
  } else {
    fs.copyFileSync(src, dest);
  }
}

function createZipFromDir(sourceDir, outZipPath) {
  fs.mkdirSync(path.dirname(outZipPath), { recursive: true });
  if (fs.existsSync(outZipPath)) fs.unlinkSync(outZipPath);

  try {
    execFileSync("zip", ["-r", "-q", outZipPath, "."], { cwd: sourceDir, stdio: "inherit" });
  } catch {
    // Fallback to python3 zipfile if zip CLI isn't installed
    const py = `
import os, sys, zipfile
src, out = sys.argv[1], sys.argv[2]
with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as zf:
    for root, _, files in os.walk(src):
        for fn in sorted(files):
            full = os.path.join(root, fn)
            zf.write(full, os.path.relpath(full, src))
`;
    execFileSync("python3", ["-c", py, sourceDir, outZipPath], { stdio: "inherit" });
  }
}

function buildTargetZip(manifestObj, variantName, outZipPath) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), `bmail-${variantName}-`));
  try {
    for (const item of RUNTIME_FILES) {
      if (item === "manifest.json") continue;
      const src = path.join(ROOT, item);
      if (fs.existsSync(src)) {
        copyEntry(src, path.join(tmpDir, item));
      }
    }

    const m = structuredClone(manifestObj);
    if (variantName === "chrome") {
      // Chrome MV3 prefers clean service_worker without Firefox-only background.scripts / gecko block
      if (m.background && m.background.scripts) delete m.background.scripts;
      delete m.browser_specific_settings;
    } else if (variantName === "firefox") {
      // Firefox MV3 uses background.scripts cleanly
      if (m.background && m.background.service_worker) delete m.background.service_worker;
    }

    fs.writeFileSync(path.join(tmpDir, "manifest.json"), JSON.stringify(m, null, 2) + "\n", "utf8");
    createZipFromDir(tmpDir, outZipPath);
    const sizeKb = (fs.statSync(outZipPath).size / 1024).toFixed(1);
    return { variant: variantName, path: outZipPath, sizeKb: `${sizeKb} KB` };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, "utf8"));
  const oldVersion = manifest.version;
  let changed = false;

  if (args.bump) {
    manifest.version = bumpSemver(manifest.version, args.bump);
    changed = true;
  }
  if (args.name) {
    manifest.name = args.name;
    if (manifest.action) manifest.action.default_title = args.name;
    changed = true;
  }
  if (args.description) {
    manifest.description = args.description;
    changed = true;
  }
  if (args.geckoId) {
    manifest.browser_specific_settings = manifest.browser_specific_settings || {};
    manifest.browser_specific_settings.gecko = manifest.browser_specific_settings.gecko || {};
    manifest.browser_specific_settings.gecko.id = args.geckoId;
    changed = true;
  }

  if (changed) {
    fs.writeFileSync(MANIFEST_PATH, JSON.stringify(manifest, null, 2) + "\n", "utf8");
    console.log(`Updated manifest.json: v${oldVersion} -> v${manifest.version}`);
  } else {
    console.log(`Manifest version: v${manifest.version}`);
  }

  if (args.check) {
    runSyntaxCheck();
    console.log("Syntax check passed for all JS files.");
  }

  if (args.package) {
    const v = manifest.version;
    const outputs = [
      buildTargetZip(manifest, "chrome", path.join(DIST_DIR, `bmail-chrome-v${v}.zip`)),
      buildTargetZip(manifest, "firefox", path.join(DIST_DIR, `bmail-firefox-v${v}.zip`)),
      buildTargetZip(manifest, "universal", path.join(DIST_DIR, `bmail-universal-v${v}.zip`))
    ];
    console.log("\nPackaged release artifacts:");
    for (const o of outputs) {
      console.log(`  - [${o.variant}] ${path.relative(ROOT, o.path)} (${o.sizeKb})`);
    }
  }
}

main();

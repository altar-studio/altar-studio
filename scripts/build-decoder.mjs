// Builds the camera decoder service (decoder/) and places it where Tauri bundles sidecars:
// src-tauri/binaries/altar-decoder-<target triple>[.exe] (bundle.externalBin in tauri.conf.json).
//
//   node scripts/build-decoder.mjs            release build for this machine
//   node scripts/build-decoder.mjs --debug    faster debug build (tauri dev)
//
// When Tauri runs this as beforeBuildCommand it sets TAURI_ENV_TARGET_TRIPLE, so macOS builds for
// aarch64 and x86_64 each get the matching decoder.
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const crate = join(root, "decoder");
const debug = process.argv.includes("--debug");

const host = /host: (\S+)/.exec(execFileSync("rustc", ["-vV"], { encoding: "utf8" }))[1];
const triple = process.env.TAURI_ENV_TARGET_TRIPLE || host;
const exe = triple.includes("windows") ? ".exe" : "";

const args = ["build", "--manifest-path", join(crate, "Cargo.toml")];
if (!debug) args.push("--release");
if (triple !== host) args.push("--target", triple);
console.log(`[decoder] cargo ${args.join(" ")}`);
execFileSync("cargo", args, { stdio: "inherit" });

const profile = debug ? "debug" : "release";
// Cargo builds into CARGO_TARGET_DIR when it is set (the release scripts share one target folder).
const targetDir = process.env.CARGO_TARGET_DIR ? resolve(process.env.CARGO_TARGET_DIR) : join(crate, "target");
const built = triple !== host ? join(targetDir, triple, profile, `altar-decoder${exe}`) : join(targetDir, profile, `altar-decoder${exe}`);
const dest = join(root, "src-tauri", "binaries", `altar-decoder-${triple}${exe}`);
mkdirSync(dirname(dest), { recursive: true });
copyFileSync(built, dest);
console.log(`[decoder] ${dest}`);

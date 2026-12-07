#!/usr/bin/env node
/**
 * Release upload: builds this machine's installers for a release tag, uploads
 * them to Cloudflare R2, and writes a release txt with the tag, the commit
 * hash, what's new and the download URLs.
 *
 * .husky/pre-push runs it on every push. git passes one line per ref:
 *   <local ref> <local sha> <remote ref> <remote sha>
 * Only v* tags (v1.2.3) start a build; every other push goes straight through.
 *
 *   Manual run:      npm run release:upload -- v0.2.11 [--dry-run] [--skip-build]
 *   Skip once:       SKIP_RELEASE_UPLOAD=1 git push origin v0.2.11   (or --no-verify)
 *   Reuse a build:   RELEASE_SKIP_BUILD=1 git push origin v0.2.11
 *   Rewrite the txt and beta.json from what is already in the bucket, building and uploading nothing:
 *                    npm run release:upload -- v0.3.0-beta.6 --index-only
 *   Linux packages:  npm run release:upload -- v0.2.11 --linux
 *                    (uploads the ones `npm run release:linux` built into releases/<tag>/build/Linux/,
 *                    as the Linux platform: in the bucket, release.txt and latest.json)
 *
 * R2 settings come from .env: R2_ACCOUNT_ID, R2_ACCESS_KEY_ID,
 * R2_SECRET_ACCESS_KEY, R2_BUCKET, R2_PUBLIC_URL. Without them the hook warns
 * and lets the push go on without uploading.
 *
 * Installers land at releases/<tag>/build/<macOS|Windows|Linux>/ with
 * GitHub-style names (spaces become dots), both in the bucket and in the local
 * releases/ folder. releases/<tag>/release.txt lists every platform's builds
 * in the bucket, so a second machine (Windows) adding its installers rewrites
 * it with all of them.
 * releases/latest.json (read by the website's download page) then gets this
 * platform's version and download links; pre-release tags leave it alone and
 * rewrite releases/beta.json instead, from every installer the tag has in the
 * bucket (so the beta Windows installers appear once they are uploaded).
 * A tag annotation (git tag -a v1.2.3 -m "...") replaces the generated
 * "What's new" list, which otherwise comes from the PRs merged since the
 * previous tag.
 *
 * Altar Studio Autopilot (autopilot/) is built from the same commit and ships
 * in the same release folder, under its own version (autopilot/src-tauri/
 * tauri.conf.json). Its installers are named "Altar.Studio.Autopilot_…" and
 * listed in their own section of release.txt and latest.json. Tags from before
 * Autopilot existed build Altar Studio only; RELEASE_SKIP_AUTOPILOT=1 does the
 * same for a newer tag.
 *
 * Pre-release versions (1.2.3-beta.1) build only the .exe on Windows: the MSI
 * format allows numbers only after the hyphen.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TAG_RE = /^v\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/;
const R2_KEYS = ['R2_ACCOUNT_ID', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_BUCKET', 'R2_PUBLIC_URL'];
const TXT_NAME = 'release.txt';
const LATEST_KEY = 'releases/latest.json';
/** The current pre-release, for the website's beta section (latest.json lists stable releases only). */
const BETA_KEY = 'releases/beta.json';
const PLATFORM_DIRS = { darwin: 'macOS', win32: 'Windows', linux: 'Linux' };
/** The Autopilot app: its folder, its config and its product name. */
const AUTOPILOT = { dir: 'autopilot', conf: 'autopilot/src-tauri/tauri.conf.json', name: 'Altar Studio Autopilot' };
/** Autopilot's installers are named after its product: "Altar Studio Autopilot_…" (dots on GitHub and R2). */
const isAutopilot = (name) => /autopilot/i.test(name);
const skipAutopilot = process.env.RELEASE_SKIP_AUTOPILOT === '1';

// Download labels, in the order the txt lists them.
const PLATFORMS = [
  [/_aarch64\.dmg$/, 'macOS (Apple Silicon)'],
  [/_x64\.dmg$/, 'macOS (Intel)'],
  [/\.dmg$/, 'macOS'],
  [/\.exe$/, 'Windows (.exe installer)'],
  [/\.msi$/, 'Windows (.msi)'],
  [/\.deb$/, 'Linux (.deb)'],
  [/\.rpm$/, 'Linux (.rpm)'],
  [/\.AppImage$/, 'Linux (AppImage)'],
];
const CONTENT_TYPES = {
  '.dmg': 'application/x-apple-diskimage',
  '.exe': 'application/vnd.microsoft.portable-executable',
  '.msi': 'application/x-msi',
  '.deb': 'application/vnd.debian.binary-package',
  '.rpm': 'application/x-rpm',
};

const argv = process.argv.slice(2);
const manualTags = argv.filter((a) => !a.startsWith('--'));
const fromHook = manualTags.length === 0;
const dryRun = argv.includes('--dry-run');
const linux = argv.includes('--linux');
/** Only rewrite release.txt and beta.json from the installers already in the bucket. */
const indexOnly = argv.includes('--index-only');
const skipBuild = linux || argv.includes('--skip-build') || process.env.RELEASE_SKIP_BUILD === '1';

class ReleaseError extends Error {}

const log = (msg) => console.log(`[release] ${msg}`);

function git(args) {
  const r = spawnSync('git', args, { cwd: ROOT, encoding: 'utf8' });
  if (r.status !== 0) throw new ReleaseError(`git ${args.join(' ')} failed: ${(r.stderr || '').trim()}`);
  return r.stdout.trim();
}

/** Runs a command with its output shown; returns true when it succeeds. */
function run(cmd, args, opts) {
  log(`$ ${cmd} ${args.join(' ')}`);
  const options = { stdio: ['ignore', 'inherit', 'inherit'], ...opts };
  // npm is a .cmd on Windows, which Node only starts through a shell.
  const r =
    process.platform === 'win32'
      ? spawnSync([cmd, ...args].join(' '), { ...options, shell: true })
      : spawnSync(cmd, args, options);
  return r.status === 0;
}

/** Release tags in this push, as { tag, sha }. Deleted tags are ignored. */
function tagsFromPush() {
  let input = '';
  try {
    input = fs.readFileSync(0, 'utf8');
  } catch {
    return [];
  }
  const found = new Map();
  for (const line of input.split('\n')) {
    const [, localSha, remoteRef] = line.trim().split(/\s+/);
    if (!remoteRef?.startsWith('refs/tags/') || !localSha || /^0+$/.test(localSha)) continue;
    const tag = remoteRef.slice('refs/tags/'.length);
    if (TAG_RE.test(tag)) found.set(tag, { tag, sha: localSha });
  }
  return [...found.values()];
}

function loadR2Settings() {
  try {
    process.loadEnvFile(path.join(ROOT, '.env'));
  } catch {
    // No .env (or an old Node): fall back to whatever the shell exported.
  }
  const missing = R2_KEYS.filter((k) => !process.env[k]?.trim());
  const settings = Object.fromEntries(R2_KEYS.map((k) => [k, process.env[k]?.trim()]));
  return { missing, settings };
}

/** Lines for "What's new": the tag annotation if there is one, else merged PRs since the last tag. */
function whatsNew(sha, commit) {
  if (git(['cat-file', '-t', sha]) === 'tag') {
    const raw = git(['cat-file', 'tag', sha]);
    const message = raw
      .slice(raw.indexOf('\n\n') + 2)
      .replace(/-----BEGIN (PGP|SSH) SIGNATURE-----[\s\S]*$/, '')
      .trim();
    if (message) return { since: null, lines: message.split('\n') };
  }

  let since = null;
  try {
    since = git(['describe', '--tags', '--abbrev=0', '--match', 'v*', `${commit}^`]);
  } catch {
    // First release: list everything.
  }
  const history = git(['log', '--first-parent', '--format=%s%x1f%b%x1e', since ? `${since}..${commit}` : commit]);
  const items = [];
  for (const entry of history.split('\x1e')) {
    const [subject = '', body = ''] = entry.replace(/^\n+/, '').split('\x1f');
    if (!subject || /^Bump version/i.test(subject)) continue;
    const pr = subject.match(/^Merge pull request #(\d+)/);
    if (pr) {
      const title = body.split('\n').map((s) => s.trim()).find(Boolean);
      items.push(`- ${title || subject} (#${pr[1]})`);
    } else if (!/^Merge /.test(subject)) {
      items.push(`- ${subject}`);
    }
  }
  return { since, lines: items.length ? items.reverse() : ['- No changes listed.'] };
}

/** tauri build arguments for this machine and version, one entry per build. */
function buildTargets(version) {
  switch (process.platform) {
    case 'darwin':
      return [
        ['--target', 'aarch64-apple-darwin', '--bundles', 'dmg'],
        ['--target', 'x86_64-apple-darwin', '--bundles', 'dmg'],
      ];
    case 'win32':
      // MSI versions are numbers only, so a pre-release (1.2.3-beta.1) ships the .exe alone.
      return [['--bundles', version.includes('-') ? 'nsis' : 'nsis,msi']];
    default:
      return [['--bundles', 'deb,rpm,appimage']];
  }
}

/** Every bundle folder the builds on this machine write to, and where finished installers are kept. */
function bundleDirs(targetDir) {
  const bases =
    process.platform === 'darwin'
      ? ['aarch64-apple-darwin', 'x86_64-apple-darwin'].map((t) => path.join(targetDir, t, 'release', 'bundle'))
      : [path.join(targetDir, 'release', 'bundle')];
  return [...bases.flatMap((base) => ['dmg', 'nsis', 'msi', 'deb', 'rpm', 'appimage'].map((kind) => path.join(base, kind))), keptDir(targetDir)];
}

/** Installers moved out of the bundle folders as soon as they are built (see keepInstallers). */
function keptDir(targetDir) {
  return path.join(targetDir, 'release-installers');
}

/**
 * A tauri build empties its bundle folders first, so building Autopilot after Altar Studio (same
 * target folder) would delete Altar Studio's installers. Each app's are moved aside right after
 * its build; findInstallers looks there too. The fresh build replaces a kept installer of the same
 * name (an earlier build of this version, say Autopilot's when its version did not change).
 */
function keepInstallers(targetDir, version, autopilot) {
  const kept = keptDir(targetDir);
  fs.mkdirSync(kept, { recursive: true });
  const built = bundleDirs(targetDir).filter((d) => d !== kept);
  for (const f of findIn(built, version, autopilot)) {
    fs.renameSync(f.path, path.join(kept, path.basename(f.path)));
  }
}

/** Remove kept installers of a version about to be built again, so none from an older build is uploaded. */
function dropKeptInstallers(targetDir, version, autopilot) {
  for (const f of findIn([keptDir(targetDir)], version, autopilot)) fs.rmSync(f.path, { force: true });
}

/** A tauri.conf.json at a commit, or null when the file is not there. */
function confAt(commit, file) {
  try {
    return JSON.parse(git(['show', `${commit}:${file}`]));
  } catch {
    return null;
  }
}

/**
 * macOS: the x64 dmg step sometimes fails with hdiutil "Resource busy",
 * leaving a rw.*.dmg mounted. Detach and delete those before a retry.
 */
function detachLeftoverDmgs() {
  const info = spawnSync('hdiutil', ['info'], { encoding: 'utf8' }).stdout || '';
  for (const block of info.split(/^=+$/m)) {
    const image = block.match(/^image-path\s*:\s*(.+)$/m)?.[1]?.trim();
    const device = block.match(/^(\/dev\/disk\d+)\b/m)?.[1];
    if (!image || !device || !image.includes('/bundle/macos/rw.')) continue;
    log(`Detaching leftover ${path.basename(image)}`);
    spawnSync('hdiutil', ['detach', device, '-force'], { stdio: 'inherit' });
    fs.rmSync(image, { force: true });
  }
}

function removeWorktree(dir) {
  if (!fs.existsSync(dir)) return;
  spawnSync('git', ['worktree', 'remove', '--force', dir], { cwd: ROOT });
  fs.rmSync(dir, { recursive: true, force: true });
  spawnSync('git', ['worktree', 'prune'], { cwd: ROOT });
}

/** Runs one app's tauri builds for this machine (retrying a failed macOS dmg step once). */
function buildApp(label, cwd, version, env) {
  for (const args of buildTargets(version)) {
    log(`Building ${label} ${version}: ${args.join(' ')}`);
    const cmd = ['run', 'tauri', 'build', '--', ...args];
    if (run('npm', cmd, { cwd, env })) continue;
    if (process.platform === 'darwin') {
      detachLeftoverDmgs();
      log('Build failed; retrying once.');
      if (run('npm', cmd, { cwd, env })) continue;
    }
    throw new ReleaseError(`${label}: tauri build ${args.join(' ')} failed.`);
  }
}

/**
 * Builds from a clean worktree at the tagged commit, never from the current
 * checkout: Altar Studio, then Autopilot when `autopilotVersion` is set. Both
 * share the Rust target folder; Autopilot uses Altar Studio's node_modules.
 */
function build(tag, commit, targetDir, version, autopilotVersion) {
  const dir = path.join(os.tmpdir(), `altar-release-${tag}`);
  removeWorktree(dir);
  git(['worktree', 'add', '--detach', dir, commit]);
  try {
    // HUSKY=0 keeps npm ci's prepare script away from the hooks; the GIT_*
    // variables a hook inherits would point git in the worktree at the main repo.
    const env = { ...process.env, HUSKY: '0', CARGO_TARGET_DIR: targetDir };
    for (const k of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE']) delete env[k];

    if (!run('npm', ['ci'], { cwd: dir, env })) throw new ReleaseError('npm ci failed in the release worktree.');
    dropKeptInstallers(targetDir, version, false);
    if (autopilotVersion) dropKeptInstallers(targetDir, autopilotVersion, true);
    buildApp('Altar Studio', dir, version, env);
    keepInstallers(targetDir, version, false);
    if (autopilotVersion) {
      buildApp(AUTOPILOT.name, path.join(dir, AUTOPILOT.dir), autopilotVersion, env);
      keepInstallers(targetDir, autopilotVersion, true);
    }
  } finally {
    removeWorktree(dir);
  }
}

/** The pattern for a version in installer names. RPMs write a pre-release as 1.2.3~beta.1. */
function versionPattern(version) {
  const [main, pre] = version.split(/-(.*)/s);
  const escape = (v) => v.replace(/[.]/g, '\\.');
  return new RegExp(`(^|[_-])${escape(main)}${pre ? `[-~]${escape(pre)}` : ''}([_-]|$)`);
}

/**
 * One app's installers for a version, from this machine's bundle folders,
 * renamed the way GitHub names assets. Altar Studio's and Autopilot's land in
 * the same folders and are told apart by name.
 */
function findInstallers(targetDir, version, autopilot = false) {
  return findIn(bundleDirs(targetDir), version, autopilot);
}

/** One app's installers for a version in these folders (see findInstallers). */
function findIn(dirs, version, autopilot = false) {
  const versionRe = versionPattern(version);
  const files = [];
  for (const dir of dirs) {
    if (!fs.existsSync(dir)) continue;
    for (const name of fs.readdirSync(dir)) {
      const ext = path.extname(name);
      if (!['.dmg', '.exe', '.msi', '.deb', '.rpm', '.AppImage'].includes(ext)) continue;
      if (!versionRe.test(name) || isAutopilot(name) !== autopilot) continue;
      files.push({ path: path.join(dir, name), name: name.replace(/\s+/g, '.') });
    }
  }
  const names = files.map((f) => f.name);
  const dup = names.find((n, i) => names.indexOf(n) !== i);
  if (dup) throw new ReleaseError(`Two installers would both upload as ${dup}.`);
  return files;
}

function platformRank(name) {
  const i = PLATFORMS.findIndex(([re]) => re.test(name));
  return i < 0 ? PLATFORMS.length : i;
}

function releaseText({ productName, tag, commit, notes, downloads, autopilotVersion }) {
  const sort = (list) => [...list].sort((a, b) => platformRank(a.name) - platformRank(b.name) || a.name.localeCompare(b.name));
  const line = (d) => `${PLATFORMS[platformRank(d.name)]?.[1] ?? d.name}: ${d.url}`;
  const sorted = sort(downloads.filter((d) => !isAutopilot(d.name)));
  const autopilot = sort(downloads.filter((d) => isAutopilot(d.name)));
  const autopilotSection = autopilot.length
    ? ['', `${AUTOPILOT.name}${autopilotVersion ? ` ${autopilotVersion}` : ''} (optional, follows the service by listening)`, ...autopilot.map(line)]
    : [];
  return [
    `${productName} ${tag}`,
    '',
    `Release tag: ${tag}`,
    `Commit: ${commit}`,
    `Date: ${new Date().toISOString().replace(/\.\d+Z$/, 'Z')}`,
    '',
    notes.since ? `What's new (since ${notes.since})` : "What's new",
    ...notes.lines,
    '',
    'Downloads',
    ...sorted.map(line),
    ...autopilotSection,
    '',
  ].join('\n');
}

/** R2_ACCOUNT_ID may be the bare account ID or the bucket's S3 API URL from the dashboard. */
function r2Endpoint(accountId) {
  if (/^https?:\/\//.test(accountId)) return new URL(accountId).origin;
  return `https://${accountId}.r2.cloudflarestorage.com`;
}

async function r2Client(r2) {
  const { S3Client } = await import('@aws-sdk/client-s3');
  return new S3Client({
    region: 'auto',
    endpoint: r2Endpoint(r2.R2_ACCOUNT_ID),
    forcePathStyle: true,
    credentials: { accessKeyId: r2.R2_ACCESS_KEY_ID, secretAccessKey: r2.R2_SECRET_ACCESS_KEY },
    // Only send checksums when an operation needs them; R2 rejects some of the SDK's defaults.
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
  });
}

async function uploadFile(client, bucket, key, body, contentType, size) {
  const { Upload } = await import('@aws-sdk/lib-storage');
  const upload = new Upload({
    client,
    params: { Bucket: bucket, Key: key, Body: body, ContentType: contentType },
    partSize: 16 * 1024 * 1024,
    queueSize: 4,
  });
  if (size) {
    let shown = 0;
    upload.on('httpUploadProgress', ({ loaded }) => {
      const pct = Math.floor((loaded / size) * 4) * 25;
      if (pct > shown && pct < 100) log(`  ${path.basename(key)} ${(shown = pct)}%`);
    });
  }
  await upload.done();
}

/** The objects under a prefix, as { name (after the prefix), size }. */
async function listObjects(client, bucket, prefix) {
  const { ListObjectsV2Command } = await import('@aws-sdk/client-s3');
  const names = [];
  let token;
  do {
    const res = await client.send(new ListObjectsV2Command({ Bucket: bucket, Prefix: prefix, ContinuationToken: token }));
    for (const o of res.Contents ?? []) names.push({ name: o.Key.slice(prefix.length), size: o.Size });
    token = res.IsTruncated ? res.NextContinuationToken : undefined;
  } while (token);
  return names;
}

async function release({ tag, sha }, r2) {
  const version = tag.slice(1);
  const commit = git(['rev-parse', `${sha}^{commit}`]);
  const conf = JSON.parse(git(['show', `${commit}:src-tauri/tauri.conf.json`]));
  if (conf.version !== version) {
    throw new ReleaseError(
      `${tag} points at ${commit.slice(0, 7)}, whose src-tauri/tauri.conf.json says ${conf.version}. ` +
        `Bump the version to ${version} and move the tag first.`,
    );
  }
  const notes = whatsNew(sha, commit);
  const targetDir = process.env.CARGO_TARGET_DIR || path.join(ROOT, 'src-tauri', 'target');
  // Autopilot ships beside Altar Studio from the commit that has it, under its own version.
  const autopilotConf = skipAutopilot ? null : confAt(commit, AUTOPILOT.conf);
  const autopilotVersion = autopilotConf?.version ?? null;
  if (autopilotVersion) log(`${AUTOPILOT.name} ${autopilotVersion} ships with ${tag}.`);

  // Same layout on R2 and locally: releases/<tag>/build/<platform>/<installer>
  // and releases/<tag>/release.txt.
  const prefix = `releases/${tag}/`;
  const platformName = linux ? 'Linux' : (PLATFORM_DIRS[process.platform] ?? process.platform);
  const buildDir = `build/${platformName}/`;
  const localRelease = path.join(ROOT, prefix);
  // --linux: the packages release-linux.sh built (in Docker) are already in the release folder.
  const find = (v, autopilot) => (linux ? findIn([path.join(localRelease, buildDir)], v, autopilot) : findInstallers(targetDir, v, autopilot));

  if (indexOnly && dryRun) throw new ReleaseError('--index-only writes to the bucket; it has no dry run.');
  if (indexOnly) {
    log(`Rewriting ${TXT_NAME}${tag.includes('-') ? ` and ${BETA_KEY}` : ''} from the installers already in the bucket.`);
  } else if (linux) {
    log(`Uploading the Linux packages in ${path.relative(ROOT, path.join(localRelease, buildDir))}.`);
  } else if (skipBuild) {
    log(`Skipping the build; using installers already in ${targetDir}.`);
  } else {
    log(`Building ${tag} (${commit.slice(0, 7)}) for ${process.platform}. The push waits until the upload finishes.`);
    build(tag, commit, targetDir, version, autopilotVersion);
  }

  const studioFiles = indexOnly ? [] : find(version, false);
  if (!indexOnly && !studioFiles.length) {
    throw new ReleaseError(`No ${version} installers found in ${linux ? path.join(localRelease, buildDir) : bundleDirs(targetDir).join(', ')}.`);
  }
  const autopilotFiles = autopilotVersion && !indexOnly ? find(autopilotVersion, true) : [];
  if (autopilotVersion && !indexOnly && !autopilotFiles.length) {
    throw new ReleaseError(`No ${AUTOPILOT.name} ${autopilotVersion} installers found. Build it, or release without it: RELEASE_SKIP_AUTOPILOT=1.`);
  }
  const files = [...studioFiles, ...autopilotFiles];

  const publicBase = r2.R2_PUBLIC_URL.replace(/\/+$/, '');
  const urlFor = (name) => `${publicBase}/${prefix}${name.split('/').map(encodeURIComponent).join('/')}`;

  fs.mkdirSync(path.join(localRelease, buildDir), { recursive: true });
  for (const f of files) {
    const dest = path.join(localRelease, buildDir, f.name);
    if (path.resolve(f.path) !== path.resolve(dest)) fs.copyFileSync(f.path, dest);
  }

  let client;
  let names = files.map((f) => buildDir + f.name);
  /** Every installer of this tag in the bucket, as { name: 'build/<platform>/<file>', size }. */
  let inBucket = [];
  if (dryRun) {
    log(`Dry run: would upload ${names.join(', ')} to ${r2.R2_BUCKET}/${prefix}`);
  } else {
    client = await r2Client(r2);
    for (const f of files) {
      const size = fs.statSync(f.path).size;
      log(`Uploading ${buildDir}${f.name} (${(size / 1024 / 1024).toFixed(1)} MB)`);
      const type = CONTENT_TYPES[path.extname(f.name)] ?? 'application/octet-stream';
      await uploadFile(client, r2.R2_BUCKET, prefix + buildDir + f.name, fs.createReadStream(f.path), type, size);
    }
    // Every platform's builds, so installers another machine uploaded stay listed.
    inBucket = (await listObjects(client, r2.R2_BUCKET, prefix + 'build/')).map((o) => ({ ...o, name: 'build/' + o.name }));
    names = inBucket.map((o) => o.name);
    if (indexOnly && !names.length) throw new ReleaseError(`Nothing is uploaded for ${tag} yet (${prefix}build/ is empty).`);
  }

  const text = releaseText({
    productName: conf.productName ?? 'Release',
    tag,
    commit,
    notes,
    downloads: names.map((name) => ({ name, url: urlFor(name) })),
    autopilotVersion,
  });
  const localTxt = path.join(localRelease, TXT_NAME);
  fs.writeFileSync(localTxt, text);
  if (!dryRun) {
    await putSmall(client, r2.R2_BUCKET, prefix + TXT_NAME, text, 'text/plain; charset=utf-8');
  }

  console.log(`\n${text}`);
  log(`Release txt: ${path.relative(ROOT, localTxt)}${dryRun ? ' (dry run, nothing uploaded)' : ` and ${urlFor(TXT_NAME)}`}`);

  if (dryRun) return;
  if (tag.includes('-')) {
    log(`${tag} is a pre-release, so ${LATEST_KEY} is left alone.`);
    const written = await updateBeta(client, r2.R2_BUCKET, { tag, version, commit, autopilotVersion, notes: urlFor(TXT_NAME), inBucket, urlFor });
    if (written) log(`The website's beta section now offers ${tag} for ${written.join(', ')}: ${publicBase}/${BETA_KEY}`);
    return;
  }
  if (indexOnly) {
    log(`${LATEST_KEY} is only updated by an upload, so it is left alone.`);
    return;
  }
  const listed = (list) => list.map((f) => ({ name: f.name, url: urlFor(buildDir + f.name), size: fs.statSync(f.path).size }));
  const updated = await updateLatest(client, r2.R2_BUCKET, platformName, {
    version,
    tag,
    commit,
    date: new Date().toISOString(),
    notes: urlFor(TXT_NAME),
    // Altar Studio's installers only, as the website expects; Autopilot's have their own entry.
    files: listed(studioFiles),
    ...(autopilotFiles.length ? { autopilot: { version: autopilotVersion, files: listed(autopilotFiles) } } : {}),
  });
  if (updated) log(`Website download links now point at ${tag} for ${platformName}: ${publicBase}/${LATEST_KEY}`);
}

/** Small text objects (txt, json) that get rewritten, so browsers and caches always revalidate them. */
async function putSmall(client, bucket, key, body, contentType) {
  const { PutObjectCommand } = await import('@aws-sdk/client-s3');
  await client.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: body, ContentType: contentType, CacheControl: 'no-cache' }));
}

/**
 * Compares versions the semver way: negative when a is older than b. x.y.z first; then a
 * pre-release is older than its release, and pre-releases compare part by part
 * (0.3.0-beta.10 is newer than 0.3.0-beta.9).
 */
function compareVersions(a, b) {
  const [ca, pa = ''] = splitVersion(a);
  const [cb, pb = ''] = splitVersion(b);
  const na = ca.split('.').map(Number);
  const nb = cb.split('.').map(Number);
  for (let i = 0; i < 3; i++) if (na[i] !== nb[i]) return (na[i] || 0) - (nb[i] || 0);
  if (pa === pb) return 0;
  if (!pa || !pb) return pa ? -1 : 1;
  const xa = pa.split('.');
  const xb = pb.split('.');
  for (let i = 0; i < Math.max(xa.length, xb.length); i++) {
    if (xa[i] === undefined || xb[i] === undefined) return xa[i] === undefined ? -1 : 1;
    if (xa[i] === xb[i]) continue;
    const numA = /^\d+$/.test(xa[i]);
    const numB = /^\d+$/.test(xb[i]);
    if (numA && numB) return Number(xa[i]) - Number(xb[i]);
    if (numA !== numB) return numA ? -1 : 1;
    return xa[i] < xb[i] ? -1 : 1;
  }
  return 0;
}

function splitVersion(v) {
  const i = v.indexOf('-');
  return i < 0 ? [v] : [v.slice(0, i), v.slice(i + 1)];
}

/**
 * releases/beta.json is what the website's beta section reads: the newest pre-release, with every
 * platform it has in the bucket (written whole each time, from the bucket's listing, so a platform
 * uploaded from another machine is picked up). An older tag never replaces a newer one.
 * Returns the platforms written, or null when it was left alone.
 */
async function updateBeta(client, bucket, { tag, version, commit, autopilotVersion, notes, inBucket, urlFor }) {
  const current = await readJson(client, bucket, BETA_KEY);
  if (current?.version && compareVersions(current.version, version) > 0) {
    log(`${BETA_KEY} stays at ${current.version}, which is newer than ${version}.`);
    return null;
  }
  const date = new Date().toISOString();
  const platforms = {};
  for (const o of inBucket) {
    const [, platform, name] = o.name.split('/');
    if (!platform || !name) continue;
    const entry = (platforms[platform] ??= {
      version,
      tag,
      commit,
      date: current?.tag === tag ? (current.platforms?.[platform]?.date ?? date) : date,
      notes,
      files: [],
    });
    const file = { name, url: urlFor(o.name), size: o.size };
    if (isAutopilot(name)) {
      if (autopilotVersion) (entry.autopilot ??= { version: autopilotVersion, files: [] }).files.push(file);
    } else {
      entry.files.push(file);
    }
  }
  const next = { version, tag, updated: date, notes, ...(autopilotVersion ? { autopilotVersion } : {}), platforms };
  await putSmall(client, bucket, BETA_KEY, `${JSON.stringify(next, null, 2)}\n`, 'application/json; charset=utf-8');
  return Object.keys(platforms);
}

/** A JSON object in the bucket, or null when it isn't there. */
async function readJson(client, bucket, key) {
  const { GetObjectCommand } = await import('@aws-sdk/client-s3');
  try {
    const res = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
    return JSON.parse(await res.Body.transformToString());
  } catch (err) {
    if (err.name !== 'NoSuchKey' && err.$metadata?.httpStatusCode !== 404) throw err;
    return null;
  }
}

/**
 * releases/latest.json is what the website's download page reads. Each machine
 * replaces only its own platform's entry, so Windows can follow macOS a day
 * later. An older tag (a re-upload) never replaces a newer entry.
 */
async function updateLatest(client, bucket, platformName, entry) {
  const { GetObjectCommand } = await import('@aws-sdk/client-s3');
  let latest = {};
  try {
    const res = await client.send(new GetObjectCommand({ Bucket: bucket, Key: LATEST_KEY }));
    latest = JSON.parse(await res.Body.transformToString());
  } catch (err) {
    if (err.name !== 'NoSuchKey' && err.$metadata?.httpStatusCode !== 404) throw err;
  }
  const platforms = latest.platforms ?? {};
  const current = platforms[platformName];
  if (current?.version && compareVersions(current.version, entry.version) > 0) {
    log(`${LATEST_KEY} keeps ${platformName} at ${current.version}, which is newer than ${entry.version}.`);
    return false;
  }
  platforms[platformName] = entry;
  const version = Object.values(platforms)
    .map((p) => p.version)
    .reduce((a, b) => (compareVersions(a, b) >= 0 ? a : b));
  const next = { version, updated: entry.date, platforms };
  await putSmall(client, bucket, LATEST_KEY, `${JSON.stringify(next, null, 2)}\n`, 'application/json; charset=utf-8');
  return true;
}

async function main() {
  let releases;
  if (fromHook) {
    if (process.stdin.isTTY) {
      console.log('Usage: npm run release:upload -- v1.2.3 [--dry-run] [--skip-build] [--index-only]');
      return 1;
    }
    releases = tagsFromPush();
    if (!releases.length) return 0; // An ordinary push.
  } else {
    const bad = manualTags.find((t) => !TAG_RE.test(t));
    if (bad) throw new ReleaseError(`"${bad}" is not a release tag like v1.2.3.`);
    releases = manualTags.map((tag) => ({ tag, sha: tag }));
  }
  const tags = releases.map((r) => r.tag).join(', ');

  if (process.env.SKIP_RELEASE_UPLOAD === '1') {
    log(`SKIP_RELEASE_UPLOAD=1: not uploading ${tags}.`);
    return 0;
  }
  const { missing, settings } = loadR2Settings();
  if (missing.length) {
    log(`${missing.join(', ')} missing from .env, so ${tags} ${fromHook ? 'is pushed' : 'was not built'} without uploading release files.`);
    return fromHook ? 0 : 1;
  }
  if (!/^[0-9a-f]{32}$/i.test(settings.R2_ACCESS_KEY_ID)) {
    throw new ReleaseError(
      `R2_ACCESS_KEY_ID in .env is ${settings.R2_ACCESS_KEY_ID.length} characters; an R2 Access Key ID is 32 hex characters. ` +
        'It looks like the API token value was pasted instead. Use the "Access Key ID" shown when the R2 API token was created.',
    );
  }

  for (const r of releases) await release(r, settings);
  return 0;
}

main().then(
  (code) => process.exit(code),
  (err) => {
    log(err instanceof ReleaseError ? err.message : `${err.name}: ${err.message}`);
    if (fromHook) {
      log('Push stopped, so the tag is not on GitHub yet. Fix the problem and push again,');
      log('or push without uploading: SKIP_RELEASE_UPLOAD=1 git push ...');
    }
    process.exit(1);
  },
);

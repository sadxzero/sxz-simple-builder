#!/usr/bin/env node
/**
 * Downloads the official MIT-licensed Sculta (>= 0.6.0) headless Rust CAD CLI
 * into tools/sculta/ for local Dev & Portable builds (zero Python, zero external deps).
 *
 * Usage:
 *   npm run setup:sculta
 *   node scripts/setup-sculta.mjs --force
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const targetDir = path.join(repoRoot, 'tools', 'sculta');

// IMPORTANT: Sculta relicensed from GPL-3.0 to MIT starting at v0.6.0 — never downgrade below 0.6.0.
const SCULTA_VERSION = process.env.SCULTA_VERSION || '0.6.0';
const SCULTA_REPO = 'wrong-nebula/sculta';

const PLATFORM_ASSETS = {
  'win32:x64': {
    binName: 'sculta.exe',
    assetPatterns: [/sculta.*windows.*x86_64/i, /sculta.*win.*x64/i, /sculta\.exe$/i],
  },
  'darwin:arm64': {
    binName: 'sculta',
    assetPatterns: [/sculta.*aarch64.*apple/i, /sculta.*darwin.*arm64/i, /sculta.*macos.*arm64/i],
  },
  'darwin:x64': {
    binName: 'sculta',
    assetPatterns: [/sculta.*x86_64.*apple/i, /sculta.*darwin.*x64/i, /sculta.*macos.*x64/i],
  },
  'linux:x64': {
    binName: 'sculta',
    assetPatterns: [/sculta.*x86_64.*linux/i, /sculta.*linux.*x64/i],
  },
};

async function pathExists(p) {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

async function main() {
  const force = process.argv.includes('--force');
  const key = `${process.platform}:${process.arch}`;
  const spec = PLATFORM_ASSETS[key];
  if (!spec) {
    console.error(`[setup-sculta] Unsupported platform/arch: ${key}`);
    console.error(`Download Sculta v${SCULTA_VERSION} (MIT) manually from https://github.com/${SCULTA_REPO}/releases`);
    process.exit(1);
  }

  const binPath = path.join(targetDir, spec.binName);
  if (!force && (await pathExists(binPath))) {
    try {
      const ver = execFileSync(binPath, ['--version'], { encoding: 'utf8' }).trim();
      console.log(`[setup-sculta] Already installed: ${path.relative(repoRoot, binPath)} (${ver})`);
      return;
    } catch {
      console.log('[setup-sculta] Existing binary failed --version check, re-downloading...');
    }
  }

  await fs.mkdir(targetDir, { recursive: true });
  const releaseApiUrl = `https://api.github.com/repos/${SCULTA_REPO}/releases/tags/v${SCULTA_VERSION}`;
  console.log(`[setup-sculta] Fetching release metadata: ${releaseApiUrl}`);

  const metaRes = await fetch(releaseApiUrl, {
    headers: { 'User-Agent': 'sxz-simple-builder-setup-sculta' },
  });
  if (!metaRes.ok) {
    throw new Error(
      `Failed to fetch Sculta v${SCULTA_VERSION} release metadata (HTTP ${metaRes.status}). ` +
        `Download manually from https://github.com/${SCULTA_REPO}/releases/tag/v${SCULTA_VERSION} ` +
        `and place ${spec.binName} into ${path.relative(repoRoot, targetDir)}/.`,
    );
  }

  const release = await metaRes.json();
  const assets = Array.isArray(release.assets) ? release.assets : [];
  const matched = assets.find((a) =>
    spec.assetPatterns.some((re) => re.test(a.name)) && !/mcp/i.test(a.name),
  );

  if (!matched || !matched.browser_download_url) {
    const names = assets.map((a) => a.name).join(', ') || '(none)';
    throw new Error(
      `Could not match a Sculta CLI asset for ${key} in v${SCULTA_VERSION}. Available assets: ${names}. ` +
        `Download manually from https://github.com/${SCULTA_REPO}/releases/tag/v${SCULTA_VERSION}.`,
    );
  }

  console.log(`[setup-sculta] Downloading ${matched.name}...`);
  const binRes = await fetch(matched.browser_download_url, {
    headers: { 'User-Agent': 'sxz-simple-builder-setup-sculta' },
  });
  if (!binRes.ok) {
    throw new Error(`Download failed for ${matched.name} (HTTP ${binRes.status})`);
  }

  const buf = Buffer.from(await binRes.arrayBuffer());
  if (matched.name.endsWith('.zip') || matched.name.endsWith('.tar.gz')) {
    const archivePath = path.join(targetDir, matched.name);
    await fs.writeFile(archivePath, buf);
    if (matched.name.endsWith('.zip')) {
      if (process.platform === 'win32') {
        execFileSync(
          'powershell.exe',
          [
            '-NoProfile',
            '-Command',
            `Expand-Archive -LiteralPath '${archivePath.replace(/'/g, "''")}' -DestinationPath '${targetDir.replace(/'/g, "''")}' -Force`,
          ],
          { stdio: 'inherit' },
        );
      } else {
        execFileSync('unzip', ['-o', archivePath, '-d', targetDir], { stdio: 'inherit' });
      }
    } else if (matched.name.endsWith('.tar.gz')) {
      execFileSync('tar', ['-xzf', archivePath, '-C', targetDir], { stdio: 'inherit' });
    }
    await fs.rm(archivePath, { force: true });
  } else {
    await fs.writeFile(binPath, buf);
  }

  if (process.platform !== 'win32' && (await pathExists(binPath))) {
    await fs.chmod(binPath, 0o755);
  }

  if (!(await pathExists(binPath))) {
    throw new Error(`Expected binary ${binPath} was not found after extraction.`);
  }

  const ver = execFileSync(binPath, ['--version'], { encoding: 'utf8' }).trim();
  console.log(`[setup-sculta] Installed successfully: ${path.relative(repoRoot, binPath)} (${ver})`);
}

main().catch((err) => {
  console.error('[setup-sculta] Error:', err.message || err);
  process.exit(1);
});

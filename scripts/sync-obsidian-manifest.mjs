#!/usr/bin/env node
/**
 * Syncs and validates Obsidian community plugin metadata (`manifest.json` & `versions.json`)
 * between `apps/obsidian/` and the monorepo root so Obsidian's community-plugin directory
 * and BRAT can discover and validate the plugin directly from the repository root.
 *
 * Usage:
 *   node scripts/sync-obsidian-manifest.mjs              # sync & validate
 *   node scripts/sync-obsidian-manifest.mjs --check      # verify synced & valid (CI/Release)
 *   node scripts/sync-obsidian-manifest.mjs --check --tag 0.8.1
 */
import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const obsidianDir = join(root, 'apps', 'obsidian');

const args = process.argv.slice(2);
const checkOnly = args.includes('--check');
const tagFlagIndex = args.indexOf('--tag');
const expectedTag = tagFlagIndex >= 0 ? args[tagFlagIndex + 1] : undefined;

const SEMVER_RE = /^\d+\.\d+\.\d+$/;
const PLUGIN_ID_RE = /^[a-z0-9-]+$/;
// Obsidian plugin review guidelines require Basic Latin characters in `name`
// (letters, digits, spaces, hyphens, plus signs, parentheses).
const PLUGIN_NAME_RE = /^[A-Za-z0-9 ()+-]+$/;

async function readJson(filePath) {
  return JSON.parse(await readFile(filePath, 'utf8'));
}

function validateManifest(manifest, pkgVersion) {
  const errors = [];

  const requiredStringFields = ['id', 'name', 'version', 'minAppVersion', 'description', 'author'];
  for (const field of requiredStringFields) {
    if (typeof manifest[field] !== 'string' || manifest[field].trim().length === 0) {
      errors.push(`manifest.${field} must be a non-empty string`);
    }
  }

  if (typeof manifest.id === 'string') {
    if (!PLUGIN_ID_RE.test(manifest.id)) {
      errors.push(`manifest.id ("${manifest.id}") must contain only lowercase letters, numbers, and hyphens`);
    }
    if (manifest.id.includes('obsidian')) {
      errors.push(`manifest.id ("${manifest.id}") must not contain "obsidian"`);
    }
    if (manifest.id.endsWith('plugin')) {
      errors.push(`manifest.id ("${manifest.id}") must not end with "plugin"`);
    }
  }

  if (typeof manifest.name === 'string') {
    if (!PLUGIN_NAME_RE.test(manifest.name)) {
      errors.push(`manifest.name ("${manifest.name}") must use Basic Latin characters only (A-Z, a-z, 0-9, spaces, -, +, ())`);
    }
    if (/obsidian/i.test(manifest.name)) {
      errors.push(`manifest.name ("${manifest.name}") must not contain "Obsidian"`);
    }
  }

  if (typeof manifest.version === 'string') {
    if (!SEMVER_RE.test(manifest.version)) {
      errors.push(`manifest.version ("${manifest.version}") must be strict SemVer x.y.z (no "v" prefix)`);
    }
    if (pkgVersion && manifest.version !== pkgVersion) {
      errors.push(`manifest.version ("${manifest.version}") does not match apps/obsidian/package.json version ("${pkgVersion}")`);
    }
  }

  if (typeof manifest.minAppVersion === 'string' && !SEMVER_RE.test(manifest.minAppVersion)) {
    errors.push(`manifest.minAppVersion ("${manifest.minAppVersion}") must be strict SemVer x.y.z`);
  }

  if (typeof manifest.description === 'string') {
    if (manifest.description.length > 250) {
      errors.push(`manifest.description exceeds 250 characters (${manifest.description.length})`);
    }
    if (!manifest.description.endsWith('.')) {
      errors.push('manifest.description must end with a period (".")');
    }
    if (/^this (is a )?plugin\b/i.test(manifest.description)) {
      errors.push('manifest.description should not start with "This plugin" or "This is a plugin"');
    }
  }

  if (typeof manifest.isDesktopOnly !== 'boolean') {
    errors.push('manifest.isDesktopOnly must be a boolean');
  }

  if (manifest.authorUrl !== undefined) {
    if (typeof manifest.authorUrl !== 'string' || !/^https?:\/\//.test(manifest.authorUrl)) {
      errors.push(`manifest.authorUrl ("${manifest.authorUrl}") must be a valid http(s) URL`);
    }
  }

  if (expectedTag !== undefined) {
    if (!SEMVER_RE.test(expectedTag)) {
      errors.push(`Release tag ("${expectedTag}") must be bare SemVer x.y.z without a "v" prefix`);
    }
    if (expectedTag !== manifest.version) {
      errors.push(`Release tag ("${expectedTag}") must match manifest.version ("${manifest.version}")`);
    }
  }

  return errors;
}

const pkg = await readJson(join(obsidianDir, 'package.json'));
const product = await readJson(join(root, 'branding', 'product.json'));
const appManifestPath = join(obsidianDir, 'manifest.json');
const rootManifestPath = join(root, 'manifest.json');
const distManifestPath = join(obsidianDir, 'dist', 'manifest.json');
const appVersionsPath = join(obsidianDir, 'versions.json');
const rootVersionsPath = join(root, 'versions.json');

const appManifest = await readJson(appManifestPath);
const canonicalManifest = {
  ...appManifest,
  id: product.obsidianId,
  name: product.obsidianName || appManifest.name,
  version: pkg.version,
  author: product.owner,
  authorUrl: product.authorUrl,
};

const appVersions = existsSync(appVersionsPath) ? await readJson(appVersionsPath) : {};
const canonicalVersions = {
  ...appVersions,
  [canonicalManifest.version]: canonicalManifest.minAppVersion,
};

const validationErrors = validateManifest(canonicalManifest, pkg.version);
if (validationErrors.length > 0) {
  console.error('Obsidian manifest validation failed:');
  for (const err of validationErrors) console.error(`  - ${err}`);
  process.exit(1);
}

const manifestText = `${JSON.stringify(canonicalManifest, null, 2)}\n`;
const versionsText = `${JSON.stringify(canonicalVersions, null, 2)}\n`;

if (checkOnly) {
  const driftErrors = [];

  for (const [label, filePath, expected] of [
    ['apps/obsidian/manifest.json', appManifestPath, manifestText],
    ['manifest.json (repo root)', rootManifestPath, manifestText],
    ['apps/obsidian/versions.json', appVersionsPath, versionsText],
    ['versions.json (repo root)', rootVersionsPath, versionsText],
  ]) {
    if (!existsSync(filePath)) {
      driftErrors.push(`${label} is missing`);
      continue;
    }
    const actual = await readFile(filePath, 'utf8');
    if (actual !== expected) {
      driftErrors.push(`${label} is out of sync (run "npm run sync:obsidian-manifest")`);
    }
  }

  if (existsSync(distManifestPath)) {
    const distActual = await readFile(distManifestPath, 'utf8');
    if (distActual !== manifestText) {
      driftErrors.push('apps/obsidian/dist/manifest.json is out of sync (run "npm run build:obsidian")');
    }
  }

  if (driftErrors.length > 0) {
    console.error('Obsidian manifest/versions sync check failed:');
    for (const err of driftErrors) console.error(`  - ${err}`);
    process.exit(1);
  }

  console.log(
    `✓ Obsidian manifest & versions verified (${canonicalManifest.id} · "${canonicalManifest.name}" · v${canonicalManifest.version}, minAppVersion ${canonicalManifest.minAppVersion})`,
  );
} else {
  await writeFile(appManifestPath, manifestText);
  await writeFile(rootManifestPath, manifestText);
  await writeFile(appVersionsPath, versionsText);
  await writeFile(rootVersionsPath, versionsText);
  console.log(
    `✓ Synced root & apps/obsidian manifest.json + versions.json (${canonicalManifest.id} · "${canonicalManifest.name}" · v${canonicalManifest.version})`,
  );
}

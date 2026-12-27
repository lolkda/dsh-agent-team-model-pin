#!/usr/bin/env node
/**
 * Dev/CI helper (not shipped in the npm package): apply the dsh-dev-image
 * child-setup host patch to a DSH 0.4 installation.
 *
 * Stock @deepseek-ai/dsh-subagent@0.4.0-rc.1 does not provide
 * subagents.childSetupVersion / registerChildSetup(). The dsh-dev-image
 * runtime applies this exact patch at image build time. The plugin itself
 * only detects the capability and fails closed without it.
 */
import { createHash } from 'node:crypto';
import { access, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

const IMAGE_REPO = 'lolkda/dsh-dev-image';
const IMAGE_COMMIT = '11e28564861cbe74171dd4fd9a2945965e0072be';
const PATCH_PATH = 'patches/dsh-subagent-child-setup-v1.patch';
const PATCH_SHA256 = 'dbf9f0db25d3d320850a83643e0f1648c46df4c6c6875d68e152568a9e47581d';
const PATCH_URL = `https://raw.githubusercontent.com/${IMAGE_REPO}/${IMAGE_COMMIT}/${PATCH_PATH}`;
const USAGE = 'usage: node scripts/apply-dsh-host-patch.mjs [--root <dsh-install-root>] [--patch <local-patch-file>]';

function option(name) {
  const index = process.argv.indexOf(name);
  if (index === -1) return undefined;
  const value = process.argv[index + 1];
  if (value === undefined || value.startsWith('--')) throw new Error(`${name} requires a value\n${USAGE}`);
  return value;
}

if (process.argv.includes('--help') || process.argv.includes('-h')) {
  console.log(USAGE);
  process.exit(0);
}

const root = option('--root') ?? process.env.DSH_TEST_INSTALL_ROOT
  ?? join(execFileSync('npm', ['root', '--global'], { encoding: 'utf8' }).trim(), '@deepseek-ai/dsh');
const localPatch = option('--patch');
// Support both npm layouts: hoisted beside @deepseek-ai/dsh and nested under it.
const candidates = [
  join(root, 'node_modules', '@deepseek-ai', 'dsh-subagent'),
  join(dirname(root), 'dsh-subagent'),
  join(dirname(dirname(root)), '@deepseek-ai', 'dsh-subagent'),
];
let subagent;
for (const candidate of candidates) {
  try {
    await access(join(candidate, 'lib', 'index.js'));
    subagent = candidate;
    break;
  } catch {
    // Try the next npm installation layout.
  }
}
if (subagent === undefined) {
  throw new Error(`no @deepseek-ai/dsh-subagent beside ${root}; pass --root or set DSH_TEST_INSTALL_ROOT\n${USAGE}`);
}
const entry = join(subagent, 'lib', 'index.js');

const hasCapability = text => text.includes('get childSetupVersion') && text.includes('registerChildSetup');
if (hasCapability(await readFile(entry, 'utf8'))) {
  console.log(`DSH host already carries childSetupVersion=1: ${subagent}`);
  process.exit(0);
}

let patch;
if (localPatch !== undefined) {
  patch = await readFile(localPatch);
} else {
  const response = await fetch(PATCH_URL);
  if (!response.ok) throw new Error(`cannot download ${PATCH_URL}: HTTP ${response.status}`);
  patch = Buffer.from(await response.arrayBuffer());
}
const digest = createHash('sha256').update(patch).digest('hex');
if (digest !== PATCH_SHA256) {
  throw new Error(`host patch SHA-256 mismatch: expected ${PATCH_SHA256}, got ${digest}`);
}

const scratch = await mkdtemp(join(tmpdir(), 'dsh-host-patch-'));
try {
  const file = join(scratch, 'dsh-subagent-child-setup-v1.patch');
  await writeFile(file, patch);
  execFileSync('patch', ['--fuzz=0', '-p1', '-d', subagent, '-i', file], { stdio: 'inherit' });
} finally {
  await rm(scratch, { recursive: true, force: true });
}
if (!hasCapability(await readFile(entry, 'utf8'))) {
  throw new Error(`host patch applied but ${entry} still lacks childSetupVersion=1`);
}
console.log(`Applied ${IMAGE_REPO}@${IMAGE_COMMIT} ${PATCH_PATH} to ${subagent}`);

import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));

test('packaging: the lockfile describes the same release and SDK contract', async () => {
  const lock = JSON.parse(await readFile(new URL('../package-lock.json', import.meta.url), 'utf8'));
  assert.equal(lock.version, pkg.version);
  assert.equal(lock.packages[''].version, pkg.version);
  assert.deepEqual(lock.packages[''].peerDependencies, pkg.peerDependencies);
  assert.deepEqual(lock.packages[''].devDependencies, pkg.devDependencies);
});

test('packaging: a dual-face bundle mounts its bare package name, not a Host-only subpath', async () => {
  const patch = await readFile(new URL('../cordis.patch.yml', import.meta.url), 'utf8');
  const match = patch.match(/^\s+name:\s*['"]([^'"]+)['"]\s*$/m);
  assert.ok(match, 'bundle declares a plugin row');
  assert.equal(match[1], pkg.name,
    'DSH client-modules exactPackageSpecifier ignores package subpaths even when their Host entry is active');
});

test('packaging: the browser artifact registers the exact package module without executing it', async () => {
  const exported = pkg.exports['./client'];
  const entry = typeof exported === 'string' ? exported : exported.default;
  const code = await readFile(new URL(`../${entry}`, import.meta.url), 'utf8');
  let registration;
  runInNewContext(code, { window: { __ModuleLoader__: { load(value) { registration = value; } } } }, { timeout: 1000 });
  assert.equal(registration?.id, pkg.name);
  assert.equal(typeof registration.factory, 'function');
});

test('packaging: model-menu rows use shared React and the native model-options slot', async () => {
  assert.ok(pkg.dsh.client.inject.includes('@deepseek-ai/dsh-client-ui-commands'));
  assert.ok(pkg.dsh.client.inject.includes('@deepseek-ai/dsh-client-ui-model-selection'));
  assert.ok(pkg.dsh.client.inject.includes('@deepseek-ai/dsh-client-input-trigger'));
  assert.ok(!pkg.dsh.client.inject.includes('@deepseek-ai/dsh-client-ui-input-trigger'));
  assert.ok(!pkg.dsh.client.inject.includes('@deepseek-ai/dsh-client-ui-primitives'));
  assert.ok(!pkg.dsh.client.inject.includes('@deepseek-ai/dsh-client-ui-layout'));
  const code = await readFile(new URL('../dist/client.js', import.meta.url), 'utf8');
  assert.match(code, /require\(["']react(?:-dom)?["']\)/);
  assert.match(code, /conversation\.input\.model\.options/);
  assert.match(code, /conversation\.input\.model\.pane/);
  assert.doesNotMatch(code, /popupFor/);
  assert.doesNotMatch(code, /shell\.overlay|atmp-trigger|data-atmp-pane/);
});

test('packaging: only DSH 0.4 is declared and retired host patch files are not published', () => {
  assert.equal(pkg.engines?.dsh, '^0.4.0-rc.1');
  assert.equal(pkg.engines?.node, '^24.22.3 || >=26.13.1');
  assert.ok(!pkg.files?.includes('patches'));
  assert.equal(pkg.devDependencies?.['@deepseek-ai/dsh-experimental-agent-team'], undefined);
  assert.equal(pkg.devDependencies?.['@deepseek-ai/dsh-experimental-tool-agent-team'], undefined);
  assert.equal(pkg.devDependencies?.['@deepseek-ai/dsh-experimental-client-ui-agent-team'], undefined);
  assert.equal(pkg.devDependencies?.['react'], '^19.3.1');
});

test('packaging: current docs identify the dsh-dev-image host patch instead of calling child setup stock-native', async () => {
  for (const relative of ['../README.md', '../docs/PRESET-SPEC.md', '../docs/SPEC.md']) {
    const text = await readFile(new URL(relative, import.meta.url), 'utf8');
    assert.doesNotMatch(text, /DSH 0\.4 原生[^\n]{0,80}(?:childSetupVersion|registerChildSetup|child setup)/, relative);
    assert.match(text, /dsh-dev-image/, `${relative} must name the host repository that carries the patch`);
    assert.match(text, /dsh-subagent-child-setup-v1\.patch/, `${relative} must name the host patch`);
  }
});

test('packaging: active source no longer declares retired DSH 0.2 compatibility APIs', async () => {
  for (const name of await readdir(new URL('../src/', import.meta.url))) {
    if (!/\.(?:ts|tsx)$/.test(name)) continue;
    const text = await readFile(new URL(`../src/${name}`, import.meta.url), 'utf8');
    assert.doesNotMatch(text, /tryMembership|snapshotEvents|agent\/request|popupFor|searchMode:\s*'fuzzy-label'/, name);
  }
});

test('packaging: rebuilt dist contains no retired picker modules', async () => {
  const files = await readdir(new URL('../dist/', import.meta.url));
  assert.deepEqual(files.filter(name => /^(model-picker|picker-layout|client-runtime)\./.test(name)), []);
});

test('packaging: core SDKs remain host-owned instead of shadowing profile registry rows', () => {
  for (const dependency of Object.keys(pkg.dependencies ?? {})) {
    assert.doesNotMatch(dependency, /^@deepseek-ai\/(?:dsh-|cordis(?:$|-))/,
      dependency + ' must not install a second Host runtime in the profile');
  }
  // Reintroducing an exact/ranged SDK peer would block future runtime upgrades.
  assert.equal(pkg.peerDependencies?.['@deepseek-ai/dsh-agent'], '*');
  assert.ok(pkg.peerDependencies?.['@deepseek-ai/dsh-agent'], 'declare the supported official selector SDK');
  assert.equal(pkg.peerDependenciesMeta?.['@deepseek-ai/dsh-agent']?.optional, true,
    'the peer must not cause automatic installation; DSH supplies its own runtime fallback');
});

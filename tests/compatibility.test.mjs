import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import test from 'node:test';
import { findDshInstallation } from './fixtures/dsh-installation.mjs';
import { installedPackageFile } from './fixtures/installed-package.mjs';

const installation = await findDshInstallation();
const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));

// Use DSH's actual checker, including its prerelease policy, not a local
// imitation of semver acceptance.
test('compatibility: the 0.4-only manifest accepts 0.4 releases and rejects older eras', {
  skip: installation ? false : 'Install DSH or set DSH_TEST_INSTALL_ROOT for the real compatibility checker',
}, async () => {
  const { evaluatePluginCompatibility } = await import(pathToFileURL(
    installedPackageFile(installation, '@deepseek-ai/dsh-app-boot', 'lib/index.js'),
  ).href);
  for (const version of ['0.4.0-rc.1', '0.4.0-rc.2', '0.4.0', '0.4.1']) {
    assert.equal(evaluatePluginCompatibility(pkg, {}, version), undefined,
      `DSH ${version} must satisfy engines.dsh ${pkg.engines.dsh}`);
  }
  for (const version of ['0.1.7-rc.1', '0.2.2-rc.2', '0.3.0-rc.5', '0.5.0-rc.1', '0.5.0', '1.0.0']) {
    const refusal = evaluatePluginCompatibility(pkg, {}, version);
    assert.ok(refusal, `DSH ${version} must be rejected by engines.dsh ${pkg.engines.dsh}`);
    assert.deepEqual(refusal.requirements, { 'engines.dsh': pkg.engines.dsh },
      'the refusal must name engines.dsh as the deciding requirement');
  }
});

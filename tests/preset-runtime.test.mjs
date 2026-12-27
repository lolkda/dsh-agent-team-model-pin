// Real Cordis Loader + PresetRegistry + AgentLoop + TeamService + JSONL storage.
// Only model IO is stopped at the prepared request boundary; no paid API calls.
import test from 'node:test';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { installTeamPresetRuntime } from '../src/preset-runtime.ts';
import * as FullPlugin from '../src/index.ts';
import { findDshInstallation } from './fixtures/dsh-installation.mjs';
import { installedPackageFile } from './fixtures/installed-package.mjs';

// A DSH 0.4 host with the dsh-dev-image pre-publication child setup patch is
// required: stock `@deepseek-ai/dsh-subagent@0.4.0-rc.1` lacks
// childSetupVersion/registerChildSetup. The suite loads the complete runtime
// graph from the installation under test; mixing package instances breaks
// scope identity inside the host.
const installation = await findDshInstallation();
const fromInstall = name => import(pathToFileURL(
  installedPackageFile(installation, name, 'lib/index.js'),
).href);
const modules = installation === undefined ? {} : {
  cordis: await fromInstall('@deepseek-ai/cordis'),
  loader: await fromInstall('@deepseek-ai/cordis-plugin-loader'),
  agent: await fromInstall('@deepseek-ai/dsh-agent'),
  loop: await fromInstall('@deepseek-ai/dsh-agent-loop'),
  presetRegistry: await fromInstall('@deepseek-ai/dsh-agent-preset-registry'),
  sessionStore: await fromInstall('@deepseek-ai/dsh-session-store'),
  sessionData: await fromInstall('@deepseek-ai/dsh-session-data-persisted'),
  sessionProjection: await fromInstall('@deepseek-ai/dsh-session-projection'),
  persistence: await fromInstall('@deepseek-ai/dsh-session-persistence-jsonl'),
  query: await fromInstall('@deepseek-ai/dsh-session-query'),
  systemPrompt: await fromInstall('@deepseek-ai/dsh-system-prompt'),
  tools: await fromInstall('@deepseek-ai/dsh-tools'),
  nativeTools: await fromInstall('@deepseek-ai/dsh-tool-registry-native'),
  team: await fromInstall('@deepseek-ai/dsh-agent-team'),
  teamTools: await fromInstall('@deepseek-ai/dsh-tool-agent-team'),
  subagent: await fromInstall('@deepseek-ai/dsh-subagent'),
  fork: await fromInstall('@deepseek-ai/dsh-subagent-fork-in-process'),
  spawn: await fromInstall('@deepseek-ai/dsh-subagent-spawn-in-process'),
  llm: await fromInstall('@deepseek-ai/dsh-llm'),
};
const { Context } = modules.cordis ?? {};
const { Loader } = modules.loader ?? {};
const { AgentRegistry } = modules.agent ?? {};
const { AgentLoop } = modules.loop ?? {};
const PresetRegistry = modules.presetRegistry?.default;
const { SessionStore } = modules.sessionStore ?? {};
const { PersistedSessionDataService } = modules.sessionData ?? {};
const { SessionProjectionRegistry } = modules.sessionProjection ?? {};
const JsonlPersistence = modules.persistence;
const { SessionQueryEngine } = modules.query ?? {};
const { SystemPrompt } = modules.systemPrompt ?? {};
const { ToolRuntime } = modules.tools ?? {};
const NativeTools = modules.nativeTools;
const TeamService = modules.team?.default;
const TeamTools = modules.teamTools;
const SubagentRuntime = modules.subagent?.default;
const Fork = modules.fork;
const Spawn = modules.spawn;
const { createUserMessage } = modules.llm ?? {};
const presetSkip = typeof SubagentRuntime?.prototype?.registerChildSetup === 'function' ? false
  : 'Requires a DSH 0.4 host with the dsh-dev-image childSetupVersion=1 host patch (set DSH_TEST_INSTALL_ROOT)';
const testPreset = (name, options, fn) => test(name, { ...options, skip: presetSkip }, fn);

const blocks = text => [{ type: 'text', text }];
const tool = name => ({ name, description: name, parameters: { type: 'object', properties: {} },
  output: { schema: { type: 'string' }, render: (_args, value) => blocks(value) }, execute: async () => name });
const own = agent => agent.session.readEvents(agent.session.inheritedEventCount);
const choices = async agent => (await own(agent)).filter(e => e.type === 'agent-preset/selected').map(e => e.data.agentPreset);
const presetOf = (h, agent) => h.root.get('agentPresets').composedPreset(agent.ctx);

async function harness(t, requested = 'beta', fullPlugin = false, options = {}) {
  const home = await mkdtemp(join(tmpdir(), 'atmp-preset-team-'));
  const root = new Context();
  const handles = [];
  t.after(async () => {
    for (const handle of handles.reverse()) await handle.dispose();
    await root.fiber.dispose();
    await rm(home, { recursive: true, force: true });
  });
  const use = async (plugin, config) => { const fiber = await root.plugin(plugin, config); await fiber.await(); return fiber; };
  await use(Loader, { baseUrl: new URL('../', import.meta.url).href });
  await use(SessionStore);
  await use(PersistedSessionDataService);
  await use(SessionProjectionRegistry);
  await use(AgentRegistry);
  await use(SystemPrompt);
  await use(ToolRuntime);
  await use(NativeTools, {});
  await use(JsonlPersistence, { root: join(home, 'sessions'), compression: 'none' });
  await use(SessionQueryEngine);
  const initialized = new Map();
  const requests = [];
  let holdIO = true;
  const requestWaiters = [];
  const requestAfter = count => requests.length > count ? Promise.resolve() : new Promise(resolve => requestWaiters.push(resolve));
  const failures = [];
  const stopIO = new Error('captured model IO');
  root.on('agent/error', ({ error }) => failures.push(error));
  await use({ name: 'preset-team-fixture-io', apply(ctx) {
    ctx.provide('llm', { async prepareCall(config) { return { config, async *stream(request) {
      requests.push(request); for (const wake of requestWaiters.splice(0)) wake();
      if (holdIO) await new Promise(resolve => {
        if (request.signal.aborted) resolve();
        else request.signal.addEventListener('abort', resolve, { once: true });
      });
      request.signal.throwIfAborted();
      throw stopIO;
    } }; } });
    // These policy providers are test inputs; the real delegation code stamps
    // their monotonic child restrictions, whose durable events we assert below.
    ctx.provide('commands', { register() { return () => {}; } });
    ctx.provide('approval', {});
    ctx.provide('sandboxPolicy', { overrideOf: () => 'read-only' });
    ctx.provide('permissionPresets', { current: () => 'auto' });
  } });
  root.get('loader').builtins['fixture-preset'] = {
    name: 'fixture-preset', inject: ['systemPrompt', 'tools'], apply(ctx, config) {
      ctx.systemPrompt.section({ name: 'deployment:persona-prefix', order: 10, text: `PRESET=${config.id}` });
      ctx.tools.register(tool(`probe_${config.id}`));
      ctx.on('agent/created', ({ agent }) => {
        const seen = initialized.get(agent.id) ?? [];
        seen.push(config.id); initialized.set(agent.id, seen);
      });
    },
  };
  await use(PresetRegistry, { default: 'alpha' });
  const registrations = new Map();
  for (const id of ['alpha', 'beta', 'gamma']) {
    registrations.set(id, await root.get('agentPresets').register({ id, plugins: [{ name: 'cordis:fixture-preset', config: { id } }] }));
  }
  await use(AgentLoop, {});
  root.provide('workingDirectory', { get: () => home, async ensure() { return home; }, async set() {} });
  await use(SubagentRuntime, {});
  await use(Spawn, { providerName: 'fresh' });
  await use(Fork, {});
  await use(TeamService, { defaultEnabled: options.teamEnabled !== false });
  await use(TeamTools, {});
  let policy = requested;
  let captures = 0;
  const selector = fullPlugin ? await use(FullPlugin, {
    scope: 'teammates', presetDefault: requested,
    sessions: { lead: { provider: 'pinned', model: 'team-model', reasoningEffort: 'low' } },
    auditPath: join(home, 'audit.jsonl'),
  }) : await use({ name: 'fixture-team-preset-selector', apply(ctx) {
    installTeamPresetRuntime(ctx, () => { captures++; return policy; });
  } });
  const leadHandle = await root.get('agents').create({ sessionId: 'lead', meta: { cwd: home, agentPreset: 'alpha' },
    agentOptions: { provider: 'test', model: 'capture' },
    setup: async (ctx) => { await root.get('agentPresets').mount(ctx, 'alpha'); },
  });
  handles.push(leadHandle);
  const lead = leadHandle.agent;
  const runLead = async () => {
    holdIO = false;
    lead.followup(createUserMessage({ source: { kind: 'user' }, content: blocks('lead history') }));
    await lead.whenIdle();
    holdIO = true;
  };
  let number = 0;
  const activations = new Map();
  const spawn = async (context = 'fresh') => {
    const count = requests.length;
    const activation = await root.get('subagents').startActivation({
      provider: context === 'fork' ? 'fork' : 'fresh',
      label: 'fixture worker',
      name: `worker-${++number}`,
      prompt: blocks('work'),
      parent: lead,
      delivery: 'caller',
      signal: new AbortController().signal,
    });
    activations.set(activation.childId, activation);
    activation.result.catch(() => {});
    const child = root.get('agents').get(activation.childId);
    assert.ok(child, 'child stays live until the captured model request is cancelled');
    await requestAfter(count);
    return child;
  };
  const resume = async child => {
    const id = child.id;
    const activation = activations.get(id);
    assert.ok(activation, 'cold resume requires the spawned activation handle');
    await activation.dispose();
    activations.delete(id);
    assert.equal(root.get('agents').get(id), undefined);
    const count = requests.length;
    await root.get('subagents').sendMessage(lead, id, blocks('resume work'), { signal: new AbortController().signal });
    const restored = root.get('agents').get(id);
    assert.ok(restored);
    await requestAfter(count);
    return restored;
  };
  return { root, home, initialized, requests, failures, stopIO, lead, selector, registrations, runLead, spawn, resume, requestAfter, activations,
    captures: () => captures, setPolicy: value => { policy = value; } };
}

testPreset('real Team fresh: target preset initializes before publication; tools, delegation and Lead stay isolated', { timeout: 15000 }, async t => {
  const h = await harness(t);
  const child = await h.spawn();
  assert.equal(presetOf(h, child), 'beta');
  assert.equal(presetOf(h, h.lead), 'alpha');
  assert.deepEqual(h.initialized.get(child.id), ['beta']);
  assert.deepEqual(h.initialized.get(h.lead.id), ['alpha']);
  assert.deepEqual(await choices(child), ['beta']);
  const tools = h.root.get('tools');
  assert.ok(tools.get('probe_beta', child));
  assert.equal(tools.get('probe_alpha', child), undefined);
  assert.ok(tools.get('team_task_create', child), 'real Host-level Team tools survive target preset binding');
  const text = h.requests.at(-1).messages.flatMap(m => m.content.filter(b => b.type === 'text').map(b => b.text)).join('\n');
  assert.match(text, /PRESET=beta/);
  assert.doesNotMatch(text, /PRESET=alpha/);
  const childEvents = await own(child);
  assert.ok(childEvents.some(e => e.type === 'approval/policy' && e.data.policy === 'never'));
  assert.ok(childEvents.some(e => e.type === 'sandbox/mode' && e.data.mode === 'read-only'));
  assert.ok(childEvents.some(e => e.type === 'permission/preset' && e.data.preset === 'auto'));
  assert.ok(h.failures.every(e => e === h.stopIO));
});

testPreset('real Team fork: inherited history is preserved but only child-owned preset controls new initialization', { timeout: 15000 }, async t => {
  const h = await harness(t);
  h.lead.session.append('agent-preset/selected', { agentPreset: 'alpha' });
  await h.runLead();
  const child = await h.spawn('fork');
  assert.ok(child.session.inheritedEventCount > 0);
  const inherited = (await child.session.readEvents()).slice(0, child.session.inheritedEventCount);
  assert.ok(inherited.some(e => e.type === 'agent-preset/selected' && e.data.agentPreset === 'alpha'));
  assert.ok(inherited.some(e => e.type === 'turn/end'));
  assert.equal(presetOf(h, child), 'beta');
  assert.deepEqual(h.initialized.get(child.id), ['beta']);
  assert.deepEqual(await choices(child), ['beta']);
});

testPreset('real Team cold resume: policy changes affect future children only; native restore works after plugin removal', { timeout: 15000 }, async t => {
  const h = await harness(t);
  const first = await h.spawn();
  h.setPolicy('gamma');
  const second = await h.spawn();
  assert.equal(presetOf(h, second), 'gamma');
  assert.equal(presetOf(h, first), 'beta');
  const captures = h.captures();
  const restoredFirst = await h.resume(first);
  assert.equal(h.captures(), captures, 'cold resume never consults current creation policy');
  assert.equal(presetOf(h, restoredFirst), 'beta');
  assert.deepEqual(await choices(restoredFirst), ['beta']);
  assert.deepEqual(h.initialized.get(restoredFirst.id), ['beta', 'beta']);
  const removedPluginChild = await h.spawn();
  await h.selector.dispose();
  const restoredWithoutPlugin = await h.resume(removedPluginChild);
  assert.equal(presetOf(h, restoredWithoutPlugin), 'gamma', 'native restoration runs without the selector plugin');
  assert.deepEqual(await choices(restoredWithoutPlugin), ['gamma']);
  assert.ok(h.root.get('tools').get('team_task_create', restoredWithoutPlugin));
});

testPreset('real Team follow pins inherited identity; unknown preset fails creation without model IO', { timeout: 15000 }, async t => {
  const h = await harness(t, null);
  const child = await h.spawn();
  assert.equal(presetOf(h, child), 'alpha');
  assert.deepEqual(await choices(child), ['alpha']);
  h.setPolicy('missing-preset');
  const count = h.requests.length;
  const liveBefore = h.root.get('agents').list().map(agent => agent.id).sort();
  await assert.rejects(h.spawn(), /preset|预设/i);
  assert.equal(h.requests.length, count);
  assert.deepEqual(h.root.get('agents').list().map(agent => agent.id).sort(), liveBefore,
    'a rejected creation must not leave another live Agent');
});

testPreset('real Team preset choice is frozen before later setup callbacks change future policy', { timeout: 15000 }, async t => {
  const h = await harness(t);
  let changed = false;
  h.root.get('subagents').registerChildSetup(() => {
    if (!changed) { changed = true; h.setPolicy('gamma'); }
  });
  const first = await h.spawn();
  assert.equal(presetOf(h, first), 'beta');
  assert.deepEqual(await choices(first), ['beta']);
  const second = await h.spawn();
  assert.equal(presetOf(h, second), 'gamma');
});

testPreset('real Team missing persisted preset refuses cold resume instead of changing identity', { timeout: 15000 }, async t => {
  const h = await harness(t);
  const child = await h.spawn();
  const activation = h.activations.get(child.id);
  assert.ok(activation);
  await activation.dispose();
  h.activations.delete(child.id);
  await h.registrations.get('beta')();
  h.setPolicy('gamma');
  const count = h.requests.length;
  // Team mailbox may retain a failed delivery as queued; inspect the underlying
  // direct-child delivery boundary, which must reject the invalid restore.
  await assert.rejects(h.root.get('subagents').sendMessage(h.lead, child.id, blocks('retry'),
    { signal: new AbortController().signal }), /unavailable|preset|预设/i);
  assert.equal(h.root.get('agents').get(child.id), undefined);
  assert.equal(h.requests.length, count);
  assert.equal(presetOf(h, h.lead), 'alpha');
});

testPreset('real ordinary continuable subagent is not affected by Team creation policy', { timeout: 15000 }, async t => {
  const h = await harness(t, 'beta', false, { teamEnabled: false });
  const count = h.requests.length;
  const result = await h.root.get('subagents').startActivation({ delivery: 'caller', provider: 'fresh', label: 'ordinary child',
    prompt: blocks('ordinary'), parent: h.lead, signal: new AbortController().signal });
  const child = h.root.get('agents').get(result.childId);
  await h.requestAfter(count);
  assert.ok(child);
  assert.equal(presetOf(h, child), 'alpha');
  assert.deepEqual(h.initialized.get(child.id), ['alpha']);
  assert.deepEqual(await choices(child), []);
  assert.equal(h.captures(), 0);
  assert.equal(h.root.get('agentTeams').isEnabled(h.root.get('subagents').rootOf(child)), false);
});


testPreset('complete plugin: creation preset and request-time model/effort pins coexist on real Team child', { timeout: 15000 }, async t => {
  const h = await harness(t, 'beta', true);
  const child = await h.spawn();
  assert.equal(presetOf(h, child), 'beta');
  assert.deepEqual(h.initialized.get(child.id), ['beta']);
  assert.deepEqual(await choices(child), ['beta']);
  const request = h.requests.at(-1);
  assert.equal(request.provider, 'pinned');
  assert.equal(request.model, 'team-model');
  assert.equal(request.reasoningEffort, 'low');
  assert.equal(h.lead.options.model, 'capture');
  assert.equal(presetOf(h, h.lead), 'alpha');
});

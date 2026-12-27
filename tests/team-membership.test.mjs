import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveTeamMembership } from '../src/team-membership.ts';

const lead = { id: 'lead' };
const teammate = { id: 'teammate' };
const ordinary = { id: 'ordinary' };

function host({ enabled = true, names = {} } = {}) {
  return {
    get(name) {
      if (name === 'agentTeams') return { isEnabled: root => enabled && root.id === 'lead' };
      if (name === 'agents') return { get(id) { return id === 'lead' ? lead : id === 'teammate' ? teammate : undefined; } };
      if (name === 'subagents') return {
        rootOf(agent) {
          if (agent.id === 'teammate') return lead;
          if (agent.id === 'ordinary') return { id: 'ordinary-root' };
          return agent;
        },
        namesOf(agent) { return { self: names[agent.id] ?? agent.id }; },
      };
    },
  };
}

test('DSH 0.4 membership: Team root is lead, descendant is teammate, disabled/ordinary trees are excluded', () => {
  const h = host({ names: { teammate: 'lead/reviewer', lead: 'lead' } });
  assert.deepEqual(resolveTeamMembership(h, lead), { root: lead, id: 'lead', role: 'lead', name: 'lead' });
  assert.deepEqual(resolveTeamMembership(h, teammate), { root: lead, id: 'lead', role: 'teammate', name: 'lead/reviewer' });
  assert.equal(resolveTeamMembership(host({ enabled: false }), teammate), undefined);
  assert.deepEqual(resolveTeamMembership(host({ enabled: false }), lead),
    { root: lead, id: 'lead', role: 'lead', name: 'lead', teamEnabled: false });
  assert.equal(resolveTeamMembership(host(), ordinary), undefined);
  // Remote RPC callers pass only a durable { id }; resolve it before touching
  // subagents.rootOf(), which requires the live Agent object.
  assert.deepEqual(resolveTeamMembership(h, { id: 'lead' }), { root: lead, id: 'lead', role: 'lead', name: 'lead' });
  assert.deepEqual(resolveTeamMembership(h, { id: 'teammate' }), { root: lead, id: 'lead', role: 'teammate', name: 'lead/reviewer' });
});

test('DSH 0.4 membership: missing services or root lookup failures are treated as non-members', () => {
  assert.equal(resolveTeamMembership({ get() { return undefined; } }, lead), undefined);
  const broken = {
    get(name) {
      if (name === 'agentTeams') return { isEnabled() { return true; } };
      if (name === 'subagents') return { rootOf() { throw new Error('tree unavailable'); }, namesOf() { return undefined; } };
      return undefined;
    },
  };
  assert.equal(resolveTeamMembership(broken, lead), undefined);
});

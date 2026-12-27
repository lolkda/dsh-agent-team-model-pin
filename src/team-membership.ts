/**
 * Team membership in DSH 0.4.
 *
 * Agent Teams are an ordinary subagent tree: `subagents.rootOf()` resolves
 * the tree root, `subagents.namesOf()` supplies the model-facing name, and
 * `agentTeams.isEnabled()` says whether that root runs in Team mode.
 */

/** Minimal Agent shape needed to resolve membership. */
export interface TeamMemberAgent { id: string }

export interface TeamMembership<TAgent extends TeamMemberAgent = TeamMemberAgent> {
  readonly root: TAgent;
  readonly id: string;
  readonly role: 'lead' | 'teammate';
  readonly name: string;
  /** Present and false when the root is a Lead but Team mode is not enabled. */
  readonly teamEnabled?: boolean;
}

interface TeamServiceLike<TAgent extends TeamMemberAgent> {
  isEnabled(root: TAgent): boolean;
}

interface SubagentServiceLike<TAgent extends TeamMemberAgent> {
  rootOf(agent: TAgent): TAgent;
  namesOf(agent: TAgent): { readonly self?: string } | undefined;
}

interface AgentLookup<TAgent extends TeamMemberAgent> {
  get(id: string): TAgent | undefined;
}

interface ServiceHost {
  get(name: string): unknown;
}

/** Read a service from the context. */
function service<T>(host: ServiceHost, name: string): T | undefined {
  try {
    return host.get(name) as T | undefined;
  } catch {
    return undefined;
  }
}

/**
 * Resolve one exact live Agent's Team membership.
 *
 * A disabled root is not treated as a Team, so ordinary subagents remain
 * unaffected by Team-only model/preset policy.
 *
 * @param host - plugin or command host carrying the two services.
 * @param agent - exact live agent to classify.
 * @returns membership, or undefined for a non-Team or unattached Agent.
 */
export function resolveTeamMembership<TAgent extends TeamMemberAgent>(
  host: ServiceHost,
  agent: TAgent,
): TeamMembership<TAgent> | undefined {
  // Remote RPC entry points pass a durable { id } reference, while DSH's
  // subagent tree APIs require the exact live Agent object. Resolve the live
  // identity before consulting the tree.
  const agents = service<AgentLookup<TAgent>>(host, 'agents');
  let live = agent;
  try { live = agents?.get(agent.id) ?? agent; } catch { live = agent; }

  const teams = service<TeamServiceLike<TAgent>>(host, 'agentTeams');
  const subagents = service<SubagentServiceLike<TAgent>>(host, 'subagents');
  if (typeof teams?.isEnabled !== 'function' || typeof subagents?.rootOf !== 'function') return undefined;
  try {
    const root = subagents.rootOf(live);
    if (root === undefined || typeof root.id !== 'string') return undefined;
    const teamEnabled = teams.isEnabled(root);
    // A root Lead is configurable for a future Team even before Team mode is
    // enabled, while ordinary subagents fall outside Team scope.
    if (!teamEnabled && root.id !== live.id) return undefined;
    const name = typeof subagents.namesOf === 'function' ? subagents.namesOf(live)?.self : undefined;
    return {
      root,
      id: root.id,
      role: root.id === live.id ? 'lead' : 'teammate',
      name: typeof name === 'string' && name.length > 0 ? name : live.id,
      ...(teamEnabled ? {} : { teamEnabled: false }),
    };
  } catch {
    return undefined;
  }
}

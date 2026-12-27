/** Explicit native seam; never infer support just from a package version. */
export function supportsTeamPresetRuntime(host: { get(name: string): unknown }): boolean {
  const api = host.get('subagents') as { childSetupVersion?: unknown; registerChildSetup?: unknown } | undefined;
  return api?.childSetupVersion === 1 && typeof api.registerChildSetup === 'function';
}
export const PRESET_RUNTIME_REQUIRED = '当前 DSH 宿主缺少安全的队友创建前预设接口（childSetupVersion=1）。需要运行带 dsh-dev-image 宿主补丁的 DSH 0.4（stock 0.4.0-rc.1 不含该接口）；未保存具体预设设置。选择「跟随主 Agent」不需要该接口，可以正常保存。';

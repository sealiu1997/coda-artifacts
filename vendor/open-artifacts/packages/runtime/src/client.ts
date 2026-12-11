// 已修改（Coda Artifacts）：导出 installedRuntime（宿主预先装好的运行时），编辑器只用它；去掉 createRuntime、installRuntime 和它们的提供者接口（OA 自己装运行时的路径，Coda 里走不到）。见 vendor/open-artifacts/CHANGES.md。
/**
 * The runtime the host installed at `window.openartifacts` (Coda Artifacts'
 * view installs it before the editor loads), and a never-throwing `use()`.
 */

import {
  type CapabilityMap,
  type CapabilityName,
  type OpenArtifactsRuntime,
} from './capabilities.ts';

export { LEGACY_SHELL_PARAMS, adoptLegacyBrowserStorage, adoptLegacyStorage, type StorageList } from '@openartifactsai/protocol/legacy-wire';

/** The global's name before the rename: editors built on an older runtime look for `window.openartifact`. */
export const LEGACY_RUNTIME_GLOBAL = 'openartifact';
const LEGACY_GLOBAL = LEGACY_RUNTIME_GLOBAL;

/** The runtime installed on this page, under its name or the one from before the rename. */
export const installedRuntime = (): OpenArtifactsRuntime | undefined =>
  globalThis.window?.openartifacts ?? (globalThis.window as { [LEGACY_GLOBAL]?: OpenArtifactsRuntime } | undefined)?.[LEGACY_GLOBAL];

/** Shortcut for `window.openartifacts?.use(name)` that never throws. */
export async function useCapability<K extends CapabilityName>(name: K): Promise<CapabilityMap[K] | null> {
  const runtime = installedRuntime();
  if (!runtime) return null;
  try {
    return await runtime.use(name);
  } catch {
    return null;
  }
}

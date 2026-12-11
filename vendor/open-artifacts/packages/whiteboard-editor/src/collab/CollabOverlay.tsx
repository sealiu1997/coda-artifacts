// 已修改（Coda Artifacts）：去掉多人协作：别人的光标和光标聊天。见 vendor/open-artifacts/CHANGES.md。
/**
 * Collaboration drawings in screen units, above the board: the labels of
 * the agent's claims, comment pins and cards, the corner grip of an area
 * being asked or commented about, and the idea mark.
 *
 * The root never takes pointer events itself; only the controls in it do
 * (each carries `data-wb-chrome`, so the board starts no gesture on them).
 */

import { CLAIM_FADE_MS } from '@openartifactsai/whiteboard-core';
import { boardToScreen } from '../lib/camera.ts';
import { useCamera } from '../state/camera.ts';
import { AreaGrips } from './AreaGrip.tsx';
import { CommentPins } from './CommentPins.tsx';
import { useClaimViews, useFading } from './hooks.ts';
import { IdeaMark } from './IdeaMark.tsx';

/** The labels of the agent's claims: what it is doing there, and for whom. */
function ClaimLabels() {
  const claims = useFading(useClaimViews(), CLAIM_FADE_MS);
  const camera = useCamera((state) => state.camera);
  return (
    <>
      {claims.map((claim) => {
        const at = boardToScreen(camera, { x: claim.frame.x, y: claim.frame.y });
        return (
          <div
            key={claim.key}
            className="wb-claim-label"
            data-leaving={claim.leaving ? '' : undefined}
            style={{ transform: `translate(${at.x}px, ${at.y - 26}px)`, ['--wb-peer' as string]: claim.color }}
            aria-hidden="true"
          >
            <span className="wb-shimmer">{claim.label}…</span>
          </div>
        );
      })}
    </>
  );
}

/** Collaboration drawings in screen units (place inside the board's overlay). */
export function CollabOverlay() {
  return (
    <div className="wb-collab-overlay">
      <ClaimLabels />
      <AreaGrips />
      <CommentPins />
      <IdeaMark />
    </div>
  );
}

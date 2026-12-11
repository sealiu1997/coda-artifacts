// 已修改（Coda Artifacts）：去掉别的页面的上传占位（多人协作已裁掉）。见 vendor/open-artifacts/CHANGES.md。
/**
 * Upload placeholders in the camera layer (board units), in front of the
 * elements: this page's uploads as the picture itself, faded, with a
 * spinner (see `uploads.ts`). The spinner keeps its screen size at any zoom.
 */

import { useCamera } from '../state/camera.ts';
import { useUploads } from './uploads.ts';

/** The spinner, at its screen size. */
function Spinner() {
  const zoom = useCamera((state) => state.camera.zoom);
  return <i className="wb-upload-spin" style={{ scale: String(1 / zoom) }} />;
}

/** Every upload placeholder. */
export function UploadPlaceholders() {
  const own = useUploads((state) => state.own);
  if (own.length === 0) return null;
  return (
    <>
      {own.map((upload) => (
        <div key={upload.id} className="wb-el wb-upload" style={{ left: upload.x, top: upload.y, width: upload.w, height: upload.h }} aria-hidden="true">
          {upload.preview !== undefined ? <img src={upload.preview} alt="" draggable={false} /> : null}
          <Spinner />
        </div>
      ))}
    </>
  );
}

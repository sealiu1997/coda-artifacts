// 已修改（Coda Artifacts）：去掉多人协作：不再经 room 告诉别的页面上传落在哪、也不再画别的页面的上传占位，只留这一页自己的。见 vendor/open-artifacts/CHANGES.md。
/**
 * Upload placeholders: while pictures or videos upload, this page draws
 * each as the picture itself, faded, with a spinner, where it will land
 * ({@link showUpload} … {@link endUpload}).
 */

import { create } from 'zustand';
import type { Box } from '@openartifactsai/whiteboard-core';

/** Where an upload will land (board units). */
export interface UploadBox extends Box {
  id: string;
}

/** One of this page's uploads in progress. */
export interface OwnUpload extends UploadBox {
  /** The picture itself (an object URL), when known. */
  preview?: string;
}

interface UploadsState {
  /** This page's uploads in progress. */
  own: readonly OwnUpload[];
}

/** This page's upload placeholders. */
export const useUploads = create<UploadsState>()(() => ({ own: [] }));

/** Shows upload `box` here (with `preview`, the picture itself). */
export function showUpload(box: UploadBox, preview?: string): void {
  useUploads.setState({ own: [...useUploads.getState().own.filter((upload) => upload.id !== box.id), { ...box, ...(preview !== undefined ? { preview } : {}) }] });
}

/** Ends upload `id` (saved as an element or failed): its placeholder goes. */
export function endUpload(id: string): void {
  const own = useUploads.getState().own;
  if (own.some((upload) => upload.id === id)) useUploads.setState({ own: own.filter((upload) => upload.id !== id) });
}

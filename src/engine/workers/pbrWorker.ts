import { computeBasePBRFromRGBA } from '../TexturePBRGenerator';

interface PbrWorkerRequest {
  id: number;
  width: number;
  height: number;
  data: Uint8ClampedArray;
  maxResolution: number;
}

const workerScope = self as unknown as {
  onmessage: ((event: MessageEvent<PbrWorkerRequest>) => void) | null;
  postMessage: (message: unknown, transfer?: Transferable[]) => void;
};

workerScope.onmessage = (event: MessageEvent<PbrWorkerRequest>) => {
  const { id, width, height, data, maxResolution } = event.data;
  try {
    const result = computeBasePBRFromRGBA({ width, height, data }, maxResolution);
    const transfers: Transferable[] = [
      result.lum.buffer,
      result.cavity.buffer,
      result.baseNormalData.buffer,
      result.baseAoData.buffer,
      result.baseHeightData.buffer,
    ];
    workerScope.postMessage({ id, ok: true, result }, transfers);
  } catch (err) {
    workerScope.postMessage({
      id,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    });
  }
};

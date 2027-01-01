import { useQuery } from '@tanstack/react-query';
import type { Recognise } from '../../../../src/lib/signRead';
import type { SignReading } from '../../../../src/lib/signText';
import { imageBlob } from '../../lib/api';
import { photoPath, type Report } from './reportLogic';

const ocr = (path: string) => `/console/ocr/${__OCR_DIGEST__}/${path}`;

/** The photo's pixels, the way up it was taken, at the size the reader was tuned at. */
async function pixels(photo: Blob, size: number): Promise<ImageData> {
  const bitmap = await createImageBitmap(photo, { imageOrientation: 'from-image' });
  try {
    const scale = Math.min(1, size / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    const g = canvas.getContext('2d', { willReadFrequently: true })!;
    g.imageSmoothingQuality = 'high';
    g.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return g.getImageData(0, 0, canvas.width, canvas.height);
  } finally { bitmap.close(); }
}

/** Reads the sign in this browser: the photo goes to no other service. */
async function read(path: string): Promise<SignReading[]> {
  const photo = await imageBlob(path);
  if (!photo) throw new Error('The photo is not here.');
  // Loaded when a sign is read, not with the console.
  const [{ readSign, SIGN_PHOTO_SIZE }, { createWorker, OEM, PSM }] = await Promise.all([import('../../../../src/lib/signRead'), import('tesseract.js')]);
  const image = await pixels(photo, SIGN_PHOTO_SIZE);
  const worker = await createWorker('eng', OEM.LSTM_ONLY, {
    workerPath: ocr('worker.min.js'), corePath: ocr('core/'), langPath: ocr('lang'), gzip: false, workerBlobURL: false, cacheMethod: 'none',
    errorHandler: (e: unknown) => console.error('[sign]', e),
  }, { load_system_dawg: '0', load_freq_dawg: '0' });
  try {
    await worker.setParameters({ user_defined_dpi: '300' });
    const recognise: Recognise = async (pgm, block) => {
      await worker.setParameters({ tessedit_pageseg_mode: block ? PSM.SINGLE_BLOCK : PSM.SINGLE_LINE });
      return (await worker.recognize(new Blob([pgm]))).data;
    };
    return await readSign(image, recognise);
  } finally { await worker.terminate(); }
}

/** What the sign on a report's photo says; read once while the console is open. */
export function useSign(r: Pick<Report, 'id'> | undefined, enabled = true) {
  return useQuery({
    queryKey: ['report-sign', r?.id], enabled: enabled && !!r, staleTime: Infinity, gcTime: Infinity, retry: false, refetchOnWindowFocus: false,
    queryFn: () => read(photoPath(r!)),
  });
}

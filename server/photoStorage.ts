import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

export interface PhotoStorage {
  put(key: string, bytes: Buffer, contentType: string): Promise<void>;
  get(key: string): Promise<Buffer>;
}

export function localPhotos(root: string): PhotoStorage {
  return {
    async put(key, bytes) {
      const target = join(root, key);
      // A prefixed key (one folder per context) needs its folder as well as the root.
      await mkdir(dirname(target), { recursive: true, mode: 0o700 });
      const temporary = `${target}.${randomUUID()}.tmp`;
      try {
        await writeFile(temporary, bytes, { flag: 'wx', mode: 0o600 });
        await rename(temporary, target);
      } finally {
        await rm(temporary, { force: true });
      }
    },
    get: (key) => readFile(join(root, key)),
  };
}

export function s3Photos(client: S3Client, bucket: string): PhotoStorage {
  return {
    async put(key, bytes, contentType) {
      await client.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: bytes, ContentType: contentType }));
    },
    async get(key) {
      const result = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
      if (!result.Body) throw new Error('Photo storage returned an empty response');
      return Buffer.from(await result.Body.transformToByteArray());
    },
  };
}

/** Storage seen through a key prefix: one context's photos kept apart from another's (WS4 S1a). */
export function prefixedPhotos(inner: PhotoStorage, prefix: string): PhotoStorage {
  if (!/^[0-9a-z-]+\/$/.test(prefix)) throw new Error('Invalid photo prefix.');
  return { ...inner, put: (key, bytes, contentType) => inner.put(prefix + key, bytes, contentType), get: (key) => inner.get(prefix + key) };
}

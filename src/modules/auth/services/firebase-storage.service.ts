import { Inject, Injectable } from '@nestjs/common';
import type { Bucket } from '@google-cloud/storage';
import { randomUUID } from 'node:crypto';
import { FIREBASE_STORAGE_BUCKET } from '../firebase/firebase.constants';

export interface UploadFileOptions {
  contentType?: string;
  public?: boolean;
}

@Injectable()
export class FirebaseStorageService {
  constructor(
    @Inject(FIREBASE_STORAGE_BUCKET) private readonly bucket: Bucket,
  ) {}

  async uploadFile(
    path: string,
    data: Buffer,
    options: UploadFileOptions = {},
  ): Promise<string> {
    const file = this.bucket.file(path);
    const downloadToken = randomUUID();
    await file.save(data, {
      contentType: options.contentType,
      metadata: {
        metadata: { firebaseStorageDownloadTokens: downloadToken },
      },
      resumable: false,
    });
    if (options.public) await file.makePublic();
    return options.public
      ? this.getPublicUrl(path)
      : this.getPublicUrl(path, downloadToken);
  }

  async deleteFile(path: string): Promise<void> {
    await this.bucket.file(path).delete({ ignoreNotFound: true });
  }

  getPublicUrl(path: string, downloadToken?: string): string {
    const encoded = encodeURIComponent(path);
    return downloadToken
      ? `https://firebasestorage.googleapis.com/v0/b/${this.bucket.name}/o/${encoded}?alt=media&token=${downloadToken}`
      : `https://storage.googleapis.com/${this.bucket.name}/${encoded}`;
  }
}

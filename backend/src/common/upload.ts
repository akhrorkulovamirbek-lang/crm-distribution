/** What every multipart upload handler receives from multer's memory storage. */
export interface UploadedFileLike {
  originalname: string;
  buffer: Buffer;
}

/** Browsers send the multipart file name as UTF-8 bytes, which multer reads as latin1 — without
 * this a Cyrillic name arrives as mojibake. */
export function decodeFileName(name: string): string {
  const decoded = Buffer.from(name, 'latin1').toString('utf8');
  return decoded.includes('�') ? name : decoded;
}

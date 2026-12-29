/**
 * Decrypts HashPay's encrypted webhook envelope.
 *
 * Envelope: an RSA-OAEP-256-wrapped AES-256-GCM key, plus AES-256-GCM
 * ciphertext (tag appended to the end). Node's decipher needs the GCM tag
 * passed separately via setAuthTag, so the trailing 16 bytes of `data`
 * must be split off first — per HashPay's own docs, this is the single
 * most common integration mistake.
 */

import { constants, createDecipheriv, createPrivateKey, privateDecrypt } from 'crypto';

const PRIVATE_KEY_PEM = process.env.HASHPAY_PRIVATE_KEY || '';

export interface HashPayNotifyPayload {
  amount: number;
  currency: string;
  merchantNo: string;
  orderId: string;
  payment: Record<string, unknown>;
  status: 'pending' | 'paid' | 'expired' | 'invalid';
}

export function decryptHashPayNotify(rawBody: string): { payload: HashPayNotifyPayload; timestamp: number } {
  if (!PRIVATE_KEY_PEM) {
    throw new Error('HASHPAY_PRIVATE_KEY not configured');
  }

  const envelope = JSON.parse(rawBody) as { alg: string; key: string; iv: string; data: string };
  if (envelope.alg !== 'RSA-OAEP-256+A256GCM') {
    throw new Error(`Unsupported HashPay envelope alg: ${envelope.alg}`);
  }

  const aesKey = privateDecrypt(
    {
      key: createPrivateKey(PRIVATE_KEY_PEM),
      padding: constants.RSA_PKCS1_OAEP_PADDING,
      oaepHash: 'sha256',
    },
    Buffer.from(envelope.key, 'base64')
  );

  const data = Buffer.from(envelope.data, 'base64');
  const tag = data.subarray(data.length - 16);
  const ciphertext = data.subarray(0, data.length - 16);

  const decipher = createDecipheriv('aes-256-gcm', aesKey, Buffer.from(envelope.iv, 'base64'));
  decipher.setAuthTag(tag);
  const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');

  return JSON.parse(plaintext) as { payload: HashPayNotifyPayload; timestamp: number };
}

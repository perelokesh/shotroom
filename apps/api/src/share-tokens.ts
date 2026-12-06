import { createHmac, hkdfSync, timingSafeEqual } from 'node:crypto';

/**
 * The secret part of a client's address, for example /s/AZOT8ZXBcUCJ1xLRmW8cSgS3n0b8pIu2ZqgP7cX0aBw.
 *
 * A token is the link's id (16 bytes) followed by 16 bytes of an HMAC of that id, in base64url.
 * Nothing secret is stored: the studio can be shown the same address again at any time, and a copy
 * of the database is not enough to open a gallery. Guessing a valid token means guessing 128 bits.
 *
 * The key is derived from the login secret, so there is no second secret to manage. Changing
 * BETTER_AUTH_SECRET therefore turns off every link (and signs everyone out).
 */
export interface ShareTokens {
  tokenFor(shareLinkId: string): string;
  /** The link id inside a token, or null when the token is malformed or was not made by us. */
  idFromToken(token: string): string | null;
}

const ID_BYTES = 16;
const MAC_BYTES = 16;
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function createShareTokens(secret: string): ShareTokens {
  const key = Buffer.from(hkdfSync('sha256', secret, '', 'shotroom share links v1', 32));
  const mac = (id: Buffer) => createHmac('sha256', key).update(id).digest().subarray(0, MAC_BYTES);

  return {
    tokenFor(shareLinkId) {
      if (!UUID.test(shareLinkId)) throw new Error('A share link id is a uuid.');
      const id = Buffer.from(shareLinkId.replaceAll('-', ''), 'hex');
      return Buffer.concat([id, mac(id)]).toString('base64url');
    },

    idFromToken(token) {
      if (!TOKEN.test(token)) return null;
      const bytes = Buffer.from(token, 'base64url');
      if (bytes.length !== ID_BYTES + MAC_BYTES) return null;
      // The last character carries 2 unused bits, and decoding ignores them. Only the one exact
      // spelling of a token is accepted, so a link never has several addresses.
      if (bytes.toString('base64url') !== token) return null;
      const id = bytes.subarray(0, ID_BYTES);
      if (!timingSafeEqual(bytes.subarray(ID_BYTES), mac(id))) return null;
      const hex = id.toString('hex');
      return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
    },
  };
}

'use strict';

const { createHash, createHmac, randomBytes, timingSafeEqual } = require('node:crypto');
const difficulty = 16;
const lifetime = 180;

function validProof(salt, nonce, bits) {
  const hash = createHash('sha256').update(salt + ':' + nonce).digest();
  const bytes = Math.floor(bits / 8);
  return hash.subarray(0, bytes).every(byte => byte === 0) && hash[bytes] >> (8 - bits % 8) === 0;
}

function solveAccountChallenge({ token, salt, difficulty }) {
  for (let nonce = 0; ; nonce++) {
    if (validProof(salt, nonce, difficulty)) return { token, nonce };
  }
}

function accountChallenges(secret, clock, consume) {
  const sign = (payload, peer) => createHmac('sha256', secret).update('account-pow\0' + peer + '\0' + payload).digest();
  return {
    issue(peer) {
      const salt = randomBytes(16).toString('hex');
      const payload = salt + '.' + (clock() + lifetime);
      return { token: payload + '.' + sign(payload, peer).toString('hex'), salt, difficulty };
    },
    verify(proof, peer) {
      if (typeof proof?.token !== 'string' || proof.token.length > 112 ||
          !Number.isSafeInteger(proof.nonce) || proof.nonce < 0) return false;
      const match = /^([0-9a-f]{32})\.(\d{1,12})\.([0-9a-f]{64})$/.exec(proof.token);
      if (!match) return false;
      const [, salt, expiry, signature] = match;
      const now = clock();
      if (+expiry <= now || +expiry > now + lifetime ||
          !timingSafeEqual(Buffer.from(signature, 'hex'), sign(salt + '.' + expiry, peer)) ||
          !validProof(salt, proof.nonce, difficulty)) return false;
      return consume(salt, +expiry, now);
    },
  };
}

module.exports = { accountChallenges, solveAccountChallenge, validProof };

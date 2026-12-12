import assert from 'node:assert/strict';
import test from 'node:test';
import { cloudinaryUrl } from './config.js';

test('ad delivery uses automatic format and a 900px maximum', () => {
  const url = 'https://res.cloudinary.com/mpbvtc5j/image/upload/v1/stock-store/ad-example.jpg';
  assert.equal(
    cloudinaryUrl(url, 'ad'),
    'https://res.cloudinary.com/mpbvtc5j/image/upload/f_auto,q_auto,w_900,c_limit/v1/stock-store/ad-example.jpg'
  );
});

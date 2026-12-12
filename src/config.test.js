import assert from 'node:assert/strict';
import test from 'node:test';
import { cloudinaryUrl, responsiveCardUrls } from './config.js';

test('ad delivery uses automatic format and a 900px maximum', () => {
  const url = 'https://res.cloudinary.com/mpbvtc5j/image/upload/v1/stock-store/ad-example.jpg';
  assert.equal(
    cloudinaryUrl(url, 'ad'),
    'https://res.cloudinary.com/mpbvtc5j/image/upload/f_auto,q_auto,w_900,c_limit/v1/stock-store/ad-example.jpg'
  );
});

test('mobile card delivery uses a 360px maximum', () => {
  const url = 'https://res.cloudinary.com/mpbvtc5j/image/upload/v1/stock-store/product.jpg';
  assert.equal(
    cloudinaryUrl(url, 'cardMobile'),
    'https://res.cloudinary.com/mpbvtc5j/image/upload/f_auto,q_auto,w_360,c_limit/v1/stock-store/product.jpg'
  );
});

test('fallback Unsplash cards get mobile and desktop variants', () => {
  const url = 'https://images.unsplash.com/photo-123?auto=format&fit=crop&w=900&h=1125&q=80';
  const urls = responsiveCardUrls(url);
  assert.equal(new URL(urls.mobile).searchParams.get('w'), '360');
  assert.equal(new URL(urls.desktop).searchParams.get('w'), '500');
});

// «مشاركة»: a link shared to the site (Share sheet text, a Shortcut) is found inside any text.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { youtubeUrlIn } from '../public/js/shared/text.js';

test('youtubeUrlIn finds the YouTube link in what a share sends', () => {
  assert.equal(youtubeUrlIn('https://youtu.be/dQw4w9WgXcQ'), 'https://youtu.be/dQw4w9WgXcQ');
  assert.equal(youtubeUrlIn('Never Gonna Give You Up\nhttps://youtu.be/dQw4w9WgXcQ?si=abc123'), 'https://youtu.be/dQw4w9WgXcQ?si=abc123');
  assert.equal(youtubeUrlIn('شوف هذا الفيديو (https://www.youtube.com/watch?v=dQw4w9WgXcQ).'), 'https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  assert.equal(youtubeUrlIn('https://m.youtube.com/shorts/abcdefghijk'), 'https://m.youtube.com/shorts/abcdefghijk');
  assert.equal(youtubeUrlIn('https://example.com/watch?v=1'), '');
  assert.equal(youtubeUrlIn('no link here'), '');
  assert.equal(youtubeUrlIn(null), '');
});

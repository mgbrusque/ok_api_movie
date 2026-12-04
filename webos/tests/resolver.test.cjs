const { test } = require('node:test');
const assert = require('node:assert/strict');
const resolver = require('../service/resolver');

test('only HTTPS media on real provider hosts is accepted', () => {
  assert.equal(resolver.safeMedia('https://ok6-30.vkuser.net/video.mp4'), true);
  for (const value of ['http://okcdn.ru/file', 'https://okcdn.ru.evil.example/file',
    'https://user:pass@okcdn.ru/file', 'https://okcdn.ru:444/file', undefined]) {
    assert.equal(resolver.safeMedia(value), false, value);
  }
});

test('named qualities without dimensions stay distinct and HLS remains optional', () => {
  const result = resolver.sources({ videos: [
    { name: 'mobile', url: 'https://video.okcdn.ru/mobile.mp4' },
    { name: 'full', url: 'https://video.okcdn.ru/full.mp4' },
    { name: 'hd', url: 'https://video.okcdn.ru/hd.mp4' },
    { name: 'full', url: 'https://video.okcdn.ru/full.mp4' },
    { name: 'hd', url: 'https://evil.example/video.mp4' },
  ], hlsManifestUrl: 'https://video.okcdn.ru/master.m3u8' }, '123');
  assert.deepEqual(result.sources.map(s => s.label), ['Full HD · MP4', 'HD · MP4', 'Móvel · MP4', 'Automática · HLS']);
  assert.deepEqual(result.sources.map(s => s.height), [0, 0, 0, 0]);
  assert.equal(result.embedUrl, 'https://ok.ru/videoembed/123');
});

test('parses HTML entities without evaluating scripts and chooses the requested player', () => {
  const player = { videoId: '123', flashvars: { metadata: { videos: [] } } };
  const encoded = JSON.stringify(player).replace(/"/g, '&quot;');
  const html = '<div data-options="invalid"></div><div data-options="' + encoded + '"></div>';
  assert.deepEqual(resolver.playerFromHtml(html, '123'), player.flashvars);
  assert.throws(() => resolver.playerFromHtml(html, '999'));
});

test('rejects arbitrary targets and header injection before any network request', () => {
  for (const [id, agent] of [['https://private.example', 'Browser'], ['123', 'bad\r\nCookie: secret']]) {
    let called = false;
    resolver.resolve(id, agent, error => { assert.ok(error); called = true; });
    assert.equal(called, true);
  }
});

'use strict';
// ES5 for the older Node runtime provided by webOS. No cookies, shell commands,
// accounts, arbitrary URLs or video proxy: only public OK player metadata.
var https = require('https');
var url = require('url');
var fs = require('fs');
var MAX_BYTES = 4 * 1024 * 1024;
var qualities = { mobile: [144, 'Móvel'], lowest: [240, 'Baixa'], low: [360, 'SD baixa'],
  sd: [480, 'SD'], hd: [720, 'HD'], full: [1080, 'Full HD'], quad: [1440, '2K'], ultra: [2160, '4K'] };

function safeMedia(value) {
  try {
    var parsed = url.parse(value);
    return parsed.protocol === 'https:' && !parsed.auth && (!parsed.port || parsed.port === '443') &&
      /(^|\.)(ok\.ru|okcdn\.ru|mycdn\.me|cdn-vk\.ru|vkcdn\.ru|vkuser\.net)$/.test(parsed.hostname || '');
  } catch (error) { return false; }
}

function sources(metadata, id) {
  var output = [], seen = Object.create(null);
  (metadata.videos || []).forEach(function (video) {
    if (!safeMedia(video.url) || seen[video.url]) return;
    seen[video.url] = true;
    var quality = Object.prototype.hasOwnProperty.call(qualities, video.name) ? qualities[video.name] : [0, 'Automática'];
    output.push({ url: video.url, type: 'video/mp4', label: quality[1] + ' · MP4',
      height: 0, quality: quality[0], nativeHls: false });
  });
  output.sort(function (a, b) { return b.quality - a.quality; });
  [metadata.hlsMasterPlaylistUrl, metadata.hlsManifestUrl, metadata.ondemandHls].forEach(function (value) {
    if (!safeMedia(value) || seen[value]) return;
    seen[value] = true;
    output.push({ url: value, type: 'application/vnd.apple.mpegurl', label: 'Automática · HLS',
      height: 0, quality: 0, nativeHls: true });
  });
  return { sources: output, embedUrl: 'https://ok.ru/videoembed/' + id };
}

function entities(value) {
  return value.replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
    .replace(/&#(x[0-9a-f]+|[0-9]+);/gi, function (_, code) {
      return String.fromCharCode(parseInt(code.charAt(0).toLowerCase() === 'x' ? code.slice(1) : code,
        code.charAt(0).toLowerCase() === 'x' ? 16 : 10));
    }).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
}

function playerFromHtml(html, id) {
  var regex = /data-options=(["'])([\s\S]*?)\1/g, match;
  while ((match = regex.exec(html))) {
    if (match[2].indexOf(id) < 0) continue;
    try {
      var player = JSON.parse(entities(match[2]));
      if (player.flashvars && (player.flashvars.metadata || player.flashvars.metadataUrl)) return player.flashvars;
    } catch (error) { /* Try the next public player block. */ }
  }
  throw new Error('Não foi possível obter os formatos públicos deste vídeo.');
}

function download(target, agent, post, callback, redirects) {
  var parsed;
  try { parsed = url.parse(target); } catch (error) { return callback(new Error('Endereço inválido.')); }
  if (parsed.protocol !== 'https:' || parsed.hostname !== 'ok.ru' || parsed.auth || (parsed.port && parsed.port !== '443')) {
    return callback(new Error('Origem de metadados inválida.'));
  }
  var completed = false;
  function finish(error, value) { if (!completed) { completed = true; callback(error, value); } }
  var options = { hostname: 'ok.ru', path: parsed.path, method: post ? 'POST' : 'GET',
    headers: { 'User-Agent': agent, 'Accept-Encoding': 'identity' } };
  // Use the TV's current trust store while preserving TLS certificate checks.
  var certs = '/etc/ssl/certs/ca-certificates.crt';
  if (fs.existsSync(certs)) options.ca = fs.readFileSync(certs);
  if (post) {
    options.headers['Content-Type'] = 'application/x-www-form-urlencoded';
    options.headers['Content-Length'] = Buffer.byteLength(post);
  }
  var request = https.request(options, function (response) {
    if (response.statusCode >= 300 && response.statusCode < 400 && response.headers.location && (redirects || 0) < 2) {
      response.resume();
      download(url.resolve(target, response.headers.location), agent, null, finish, (redirects || 0) + 1);
      return;
    }
    if (response.statusCode !== 200) { response.resume(); return finish(new Error('O OK.ru não disponibilizou este vídeo.')); }
    var chunks = [], bytes = 0;
    response.on('data', function (chunk) {
      bytes += chunk.length;
      if (bytes > MAX_BYTES) { request.abort(); finish(new Error('Resposta de metadados muito grande.')); }
      else chunks.push(chunk);
    });
    response.on('end', function () { finish(null, Buffer.concat(chunks).toString('utf8')); });
    response.on('error', function () { finish(new Error('Falha ao receber metadados do vídeo.')); });
  });
  request.setTimeout(12000, function () { request.abort(); finish(new Error('O OK.ru demorou para responder.')); });
  request.on('error', function () { finish(new Error('Não foi possível conectar ao OK.ru pela TV.')); });
  if (post) request.write(post);
  request.end();
}

function resolve(id, agent, callback) {
  if (typeof id !== 'string' || !/^[0-9]{1,20}$/.test(id)) return callback(new Error('Vídeo inválido.'));
  if (typeof agent !== 'string' || !agent || agent.length > 1024 || /[\r\n]/.test(agent)) return callback(new Error('Navegador inválido.'));
  download('https://ok.ru/videoembed/' + id, agent, null, function (error, html) {
    if (error) return callback(error);
    var flashvars;
    try {
      flashvars = playerFromHtml(html, id);
      if (flashvars.metadata) {
        var metadata = typeof flashvars.metadata === 'string' ? JSON.parse(flashvars.metadata) : flashvars.metadata;
        return callback(null, sources(metadata, id));
      }
    } catch (parseError) { return callback(new Error('Não foi possível obter os formatos públicos deste vídeo.')); }
    var target;
    try { target = decodeURIComponent(flashvars.metadataUrl); } catch (invalidUrl) { return callback(new Error('Metadados inválidos.')); }
    download(target, agent, 'st.location=' + encodeURIComponent(flashvars.location || ''), function (failure, body) {
      if (failure) return callback(failure);
      try { callback(null, sources(JSON.parse(body), id)); }
      catch (invalidMetadata) { callback(new Error('O OK.ru retornou metadados inválidos.')); }
    });
  });
}

module.exports = { resolve: resolve, sources: sources, playerFromHtml: playerFromHtml, safeMedia: safeMedia };

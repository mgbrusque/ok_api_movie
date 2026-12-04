'use strict';
var Service = require('webos-service');
var resolver = require('./resolver');
var service = new Service('com.miseriaflix.tv.service');
service.register('resolve', function (message) {
  resolver.resolve(message.payload.videoId, message.payload.userAgent, function (error, result) {
    if (error) message.respond({ returnValue: false, errorCode: 1, errorText: error.message });
    else message.respond({ returnValue: true, sources: result.sources, embedUrl: result.embedUrl });
  });
});

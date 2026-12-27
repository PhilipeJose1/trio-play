/* Acesso à rede: pelo servidor (navegador), pela ponte nativa (Android) ou direto (Tizen/webOS). */
(function (root) {
  'use strict';
  function NetError(code, message, status) {
    var e = new Error(message);
    e.code = code;
    e.status = status || 0;
    return e;
  }

  function basicValue(basic) {
    return 'Basic ' + btoa(unescape(encodeURIComponent(basic.username + ':' + basic.password)));
  }

  function xhr(method, url, headers, body) {
    return new Promise(function (resolve, reject) {
      var req = new XMLHttpRequest();
      req.open(method, url);
      req.timeout = 60000;
      Object.keys(headers).forEach(function (h) { req.setRequestHeader(h, headers[h]); });
      req.onload = function () {
        var code = req.getResponseHeader('X-Proxy-Error');
        if (code) {
          var message = 'Não foi possível falar com o servidor da playlist.';
          if (code !== 'UPSTREAM') { try { message = JSON.parse(req.responseText).error; } catch (e) { /* mantém a padrão */ } }
          return reject(NetError(code, message));
        }
        if (req.status >= 400) return reject(NetError('HTTP', 'O servidor respondeu com erro ' + req.status + '.', req.status));
        resolve(req.responseText);
      };
      req.onerror = function () { reject(NetError('NETWORK', 'Não foi possível conectar. Confira a URL e a internet.')); };
      req.ontimeout = function () { reject(NetError('TIMEOUT', 'O servidor demorou demais para responder.')); };
      req.send(body || null);
    });
  }

  root.Net = {
    text: function (url, basic) {
      if (Platform.transport === 'proxy') {
        return xhr('POST', '/api/fetch', { 'Content-Type': 'application/json' }, JSON.stringify({ url: url, basic: basic }));
      }
      var headers = basic ? { Authorization: basicValue(basic) } : {};
      if (Platform.transport === 'android') return xhr('GET', '/net?u=' + encodeURIComponent(url), headers);
      return xhr('GET', url, headers);
    },
    streamUrl: function (url) {
      if (Platform.transport !== 'proxy') return Promise.resolve(url);
      return xhr('POST', '/api/stream-url', { 'Content-Type': 'application/json' }, JSON.stringify({ url: url }))
        .then(function (text) { return new URL(JSON.parse(text).url, location.href).href; });
    },
    imageUrl: function (url) {
      if (!/^https?:\/\//i.test(url || '')) return '';
      if (Platform.transport === 'proxy' && location.protocol === 'https:' && /^http:/i.test(url)) {
        return '/api/image?u=' + encodeURIComponent(url);
      }
      return url;
    },
  };
})(window);

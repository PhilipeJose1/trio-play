/* Histórico de filmes e séries: o que foi assistido e onde parou. Fica só neste aparelho. */
(function (root) {
  'use strict';
  var STORE = 'playertv.progress';
  var LIMIT = 100;       // por conta
  var MIN = 15;          // abrir e fechar logo em seguida não conta como assistido
  var DONE = 0.95;       // daqui em diante são só os créditos
  var REWIND = 10;       // volta um pouco para a pessoa se situar
  var MASK = '{conta}';
  var owner = '', secrets = [];

  // Os endereços de vídeo levam login e senha: são guardados sem eles e remontados na leitura.
  function setAccount(account) {
    var id = account.url + '\n' + account.username, hash = 5381;
    for (var i = 0; i < id.length; i++) hash = ((hash * 33) ^ id.charCodeAt(i)) >>> 0;
    owner = hash.toString(36);
    secrets = !account.username || !account.password ? [] : [
      '/' + encodeURIComponent(account.username) + '/' + encodeURIComponent(account.password) + '/',
      '/' + account.username + '/' + account.password + '/',
    ];
  }
  function hide(url) {
    secrets.forEach(function (secret) { url = url.split(secret).join('/' + MASK + '/'); });
    return url;
  }
  function reveal(url) { return secrets.length ? url.split('/' + MASK + '/').join(secrets[0]) : url; }

  function readAll() {
    try { return JSON.parse(localStorage.getItem(STORE)) || {}; } catch (e) { return {}; }
  }
  function read() { return readAll()[owner] || []; }
  function write(entries) {
    var all = readAll();
    all[owner] = entries.slice(0, LIMIT);
    try { localStorage.setItem(STORE, JSON.stringify(all)); } catch (e) { /* sem espaço: segue sem histórico */ }
  }

  // Uma série ocupa um lugar só, no último episódio visto.
  function keyOf(item) { return item.show ? 'series:' + item.show.id : item.kind + ':' + hide(item.sources[0].url); }

  function save(item, position, duration, ended) {
    if (item.kind === 'live' || (!ended && position < MIN)) return;
    var key = keyOf(item);
    var entry = {
      key: key, id: item.id, kind: item.kind, name: item.name, logo: item.logo, detail: item.detail, show: item.show,
      sources: item.sources.map(function (s) { return { url: hide(s.url), type: s.type }; }),
      position: Math.floor(position), duration: Math.floor(duration),
      done: !!ended || (duration > 0 && position >= duration * DONE),
    };
    write([entry].concat(read().filter(function (e) { return e.key !== key; })));
  }
  function list() {
    return read().map(function (entry) {
      return Object.assign({}, entry, {
        sources: entry.sources.map(function (s) { return { url: reveal(s.url), type: s.type }; }),
      });
    });
  }
  function remove(key) { write(read().filter(function (e) { return e.key !== key; })); }
  function resumeAt(entry) { return entry.done ? 0 : Math.max(0, entry.position - REWIND); }

  root.Progress = { setAccount: setAccount, save: save, list: list, remove: remove, resumeAt: resumeAt, keyOf: keyOf };
})(window);

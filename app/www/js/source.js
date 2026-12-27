/* Leitura da playlist. Aceita Xtream Codes (player_api.php) e listas M3U. */
(function (root) {
  'use strict';

  function LoginError(message) {
    var e = new Error(message);
    e.code = 'LOGIN';
    return e;
  }

  // Devolve os endereços a tentar, em ordem. Sem protocolo digitado, HTTPS vem primeiro.
  function candidateUrls(input) {
    var text = String(input || '').trim();
    if (!text) return [];
    var list = /^https?:\/\//i.test(text) ? [text] : ['https://' + text, 'http://' + text];
    return list.filter(function (value) {
      try { return !/\s/.test(value) && !!new URL(value).hostname; } catch (e) { return false; }
    });
  }

  function isPlaylistFile(url) { return /\.m3u8?$/i.test(new URL(url).pathname); }

  function apiBase(value) {
    var url = new URL(value);
    var path = url.pathname.replace(/\/(get|player_api|xmltv|panel_api)\.php$/i, '').replace(/\/+$/, '');
    return url.origin + path;
  }

  function typeOf(url) {
    var path = url.split(/[?#]/)[0].toLowerCase();
    if (/\.m3u8$/.test(path)) return 'hls';
    if (/\.(ts|m2ts)$/.test(path)) return 'ts';
    if (/\.(mp4|mkv|avi|mov|webm|m4v|mpg|mpeg|flv|wmv|mp3|aac)$/.test(path)) return 'file';
    return '';
  }

  // Os painéis mandam a imagem em campos e formatos diferentes; usa a primeira que servir.
  function pickImage(values, base) {
    for (var i = 0; i < values.length; i++) {
      var value = Array.isArray(values[i]) ? values[i][0] : values[i];
      if (typeof value !== 'string' || !value.trim() || /^(null|n\/a)$/i.test(value.trim())) continue;
      try {
        var url = new URL(value.trim(), base ? base + '/' : undefined);
        if (/^https?:$/.test(url.protocol)) return url.href;
      } catch (e) { /* tenta a próxima */ }
    }
    return '';
  }

  function parseM3u(text) {
    var items = [];
    var info = null;
    text.split(/\r?\n/).forEach(function (raw) {
      var line = raw.trim();
      if (!line) return;
      if (/^#EXTINF:/i.test(line)) {
        var attrs = {};
        var rest = line.replace(/([\w-]+)="([^"]*)"/g, function (m, key, value) { attrs[key.toLowerCase()] = value; return ''; });
        var comma = rest.indexOf(',');
        var name = comma < 0 ? '' : rest.slice(comma + 1).trim();
        info = { name: name || attrs['tvg-name'] || 'Sem nome', logo: attrs['tvg-logo'] || '', group: attrs['group-title'] || '' };
      } else if (/^#EXTGRP:/i.test(line)) {
        if (info && !info.group) info.group = line.slice(8).trim();
      } else if (line[0] !== '#') {
        if (/^https?:\/\//i.test(line)) {
          var item = info || { name: line.split('/').pop(), logo: '', group: '' };
          item.url = line;
          items.push(item);
        }
        info = null;
      }
    });
    return items;
  }

  function parseEpisode(name) {
    var m = /^(.*?)[\s\-_.|]*\bS(\d{1,2})\s*[EX](\d{1,4})\b/i.exec(name);
    return m && m[1].trim() ? { series: m[1].trim(), season: Number(m[2]) } : null;
  }

  function groupBy(list, keyOf) {
    var map = new Map();
    list.forEach(function (item) {
      var key = keyOf(item);
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(item);
    });
    return map;
  }

  function M3uSource(items, base) {
    var kinds = { live: [], movie: [], series: [] };
    items.forEach(function (it, i) {
      var type = typeOf(it.url);
      var episode = parseEpisode(it.name);
      var isFile = type === 'file' || /\/(movie|series)\//i.test(it.url);
      var kind = isFile ? ((/\/series\//i.test(it.url) || episode) ? 'series' : 'movie') : 'live';
      var sources = type ? [{ url: it.url, type: type }]
        : (isFile ? [{ url: it.url, type: 'file' }] : [{ url: it.url, type: 'ts' }, { url: it.url, type: 'hls' }]);
      kinds[kind].push({ id: String(i), name: it.name, logo: pickImage([it.logo], base), group: it.group || 'Outros', kind: kind, sources: sources, episode: episode });
    });
    var all = function (kind, cat) {
      return kinds[kind].filter(function (it) { return cat === null || it.group === cat; });
    };
    return {
      categories: function (kind) {
        return Promise.resolve(Array.from(groupBy(kinds[kind], function (it) { return it.group; }).keys())
          .map(function (g) { return { id: g, name: g }; }));
      },
      items: function (kind, cat) {
        if (kind !== 'series') return Promise.resolve(all(kind, cat));
        var shows = groupBy(all(kind, cat), function (it) { return it.episode ? it.episode.series : it.name; });
        return Promise.resolve(Array.from(shows).map(function (entry) {
          return { id: entry[0], name: entry[0], logo: entry[1][0].logo, kind: 'series', episodes: entry[1] };
        }));
      },
      seasons: function (show) {
        // Vindo do histórico, a série traz só o nome.
        var episodes = show.episodes || kinds.series.filter(function (it) { return (it.episode ? it.episode.series : it.name) === show.id; });
        var map = groupBy(episodes, function (it) { return it.episode ? it.episode.season : 1; });
        return Promise.resolve(Array.from(map).sort(function (a, b) { return a[0] - b[0]; })
          .map(function (entry) { return { name: 'Temporada ' + entry[0], episodes: entry[1] }; }));
      },
    };
  }

  function XtreamSource(net, base, user, pass, formats) {
    var auth = 'username=' + encodeURIComponent(user) + '&password=' + encodeURIComponent(pass);
    var streamPath = '/' + encodeURIComponent(user) + '/' + encodeURIComponent(pass) + '/';
    var ACTIONS = {
      live: ['get_live_categories', 'get_live_streams'],
      movie: ['get_vod_categories', 'get_vod_streams'],
      series: ['get_series_categories', 'get_series'],
    };
    function api(query) {
      return net.text(base + '/player_api.php?' + auth + '&' + query).then(function (text) {
        try { return JSON.parse(text); } catch (e) { throw new Error('O servidor enviou uma resposta inválida.'); }
      });
    }
    // Alguns painéis devolvem objeto em vez de lista, ou null quando está vazio.
    function toList(data) {
      if (Array.isArray(data)) return data;
      return data && typeof data === 'object' ? Object.keys(data).map(function (k) { return data[k]; }) : [];
    }
    function liveSources(id) {
      var root = base + '/live' + streamPath + id;
      var list = [];
      if (formats.indexOf('m3u8') >= 0) list.push({ url: root + '.m3u8', type: 'hls' });
      if (formats.indexOf('ts') >= 0) list.push({ url: root + '.ts', type: 'ts' });
      return list;
    }
    return {
      categories: function (kind) {
        return api('action=' + ACTIONS[kind][0]).then(function (data) {
          return toList(data).map(function (c) { return { id: String(c.category_id), name: c.category_name || 'Sem nome' }; });
        });
      },
      items: function (kind, cat) {
        var filter = cat === null ? '' : '&category_id=' + encodeURIComponent(cat);
        return api('action=' + ACTIONS[kind][1] + filter).then(function (data) {
          return toList(data).map(function (it) {
            var id = String(kind === 'series' ? it.series_id : it.stream_id);
            var item = { id: id, kind: kind, name: it.name || 'Sem nome', logo: pickImage([it.stream_icon, it.cover, it.cover_big, it.movie_image, it.backdrop_path], base) };
            if (kind === 'live') item.sources = liveSources(encodeURIComponent(id));
            if (kind === 'movie') {
              item.sources = [{ url: base + '/movie' + streamPath + encodeURIComponent(id) + '.' + (it.container_extension || 'mp4'), type: 'file' }];
            }
            return item;
          });
        });
      },
      seasons: function (show) {
        return api('action=get_series_info&series_id=' + encodeURIComponent(show.id)).then(function (data) {
          var seasons = (data && data.episodes) || {};
          return Object.keys(seasons).map(function (key) {
            var episodes = toList(seasons[key]);
            return {
              name: 'Temporada ' + (episodes[0] && episodes[0].season !== undefined ? episodes[0].season : key),
              episodes: episodes.map(function (ep) {
                return {
                  id: String(ep.id), kind: 'series', name: ep.title || 'Episódio ' + ep.episode_num,
                  logo: pickImage([ep.info && ep.info.movie_image, ep.info && ep.info.cover_big, show.logo], base),
                  sources: [{ url: base + '/series' + streamPath + encodeURIComponent(ep.id) + '.' + (ep.container_extension || 'mp4'), type: 'file' }],
                };
              }),
            };
          }).filter(function (s) { return s.episodes.length; });
        });
      },
    };
  }

  function loadM3u(net, url, basic) {
    // Pede sem login primeiro: hospedagens comuns (GitHub Pages, por exemplo) recusam o pedido
    // da TV quando ele leva credenciais, e assim elas só saem do aparelho se o servidor exigir.
    return net.text(url).catch(function (err) {
      if (basic && (err.status === 401 || err.status === 403 || err.code === 'NETWORK')) return net.text(url, basic);
      throw err;
    }).then(function (text) {
      if (!/^\uFEFF?\s*#EXTM3U/i.test(text)) return null;
      var items = parseM3u(text);
      if (!items.length) throw new Error('A playlist está vazia.');
      return M3uSource(items, new URL('.', url).href.replace(/\/$/, ''));
    });
  }

  function denied(err) {
    if (err.status === 401 || err.status === 403) throw LoginError('Login ou senha incorretos.');
    throw err;
  }

  function connectTo(net, url, user, pass) {
    if (isPlaylistFile(url)) {
      return loadM3u(net, url, user ? { username: user, password: pass } : undefined).then(function (source) {
        if (!source) throw new Error('O endereço não contém uma playlist M3U.');
        return source;
      }, denied);
    }
    var base = apiBase(url);
    var query = 'username=' + encodeURIComponent(user) + '&password=' + encodeURIComponent(pass);
    return net.text(base + '/player_api.php?' + query).then(function (text) {
      var info = null;
      try { info = JSON.parse(text).user_info; } catch (e) { /* não é Xtream */ }
      if (!info) return null;
      if (Number(info.auth) !== 1) throw LoginError('Login ou senha incorretos.');
      if (info.status && !/^active$/i.test(info.status)) {
        throw LoginError(/expired/i.test(info.status) ? 'Esta conta expirou.' : 'Esta conta não está ativa.');
      }
      var formats = (info.allowed_output_formats || []).filter(function (f) { return f === 'm3u8' || f === 'ts'; });
      return XtreamSource(net, base, user, pass, formats.length ? formats : ['m3u8', 'ts']);
    }, function (err) {
      if (err.status === 404) return null;
      return denied(err);
    }).then(function (source) {
      if (source) return source;
      return loadM3u(net, base + '/get.php?' + query + '&type=m3u_plus&output=ts').catch(function (err) {
        if (err.status === 404) return null;
        return denied(err);
      });
    }).then(function (source) {
      if (!source) throw new Error('Nenhuma playlist encontrada nesse endereço.');
      return source;
    });
  }

  function connect(net, input, user, pass) {
    var urls = candidateUrls(input);
    if (!urls.length) return Promise.reject(new Error('Digite uma URL válida, como https://seudominio.com.'));
    return connectTo(net, urls[0], user, pass).catch(function (err) {
      if (err.code === 'LOGIN' || err.code === 'BLOCKED' || urls.length < 2) throw err;
      return connectTo(net, urls[1], user, pass);
    });
  }

  /* Busca: ignora acento, maiúscula e pontuação, e aceita as palavras em qualquer ordem. */
  function searchKey(text) {
    return String(text).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[\s\-_.:;,'"’()[\]|/]+/g, ' ').trim();
  }
  function search(items, term) {
    var key = searchKey(term);
    var words = key.split(' ');
    var first = [], rest = [];
    items.forEach(function (it) {
      if (it.key === undefined) it.key = searchKey(it.name);
      for (var i = 0; i < words.length; i++) if (it.key.indexOf(words[i]) < 0) return;
      (it.key.indexOf(key) === 0 ? first : rest).push(it);
    });
    return first.concat(rest);
  }

  var api = { search: search, searchKey: searchKey, connect: connect, parseM3u: parseM3u, candidateUrls: candidateUrls, apiBase: apiBase, pickImage: pickImage, M3uSource: M3uSource };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Source = api;
})(typeof window !== 'undefined' ? window : this);

/* Login, catálogo e teclado. */
(function (root) {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var STORE = 'playertv.account';
  var CHUNK = 60;
  var source = null;
  var kind = 'live', category = null, show = null;
  var items = null;                        // lista da tela atual; null enquanto carrega
  var shown = [], groups = {}, cards = [];  // o que está desenhado: a lista ou o resultado da busca
  var catalog = {};                        // catálogo completo por seção, guardado após a primeira busca
  var term = '', searchId = 0, fromSearch = null;
  var PREVIEW = 14;                        // resultados por tipo antes do botão "Ver todos"
  var more = {}, expanded = null;
  var request = 0, filterTimer;

  /* ---------- Conta ---------- */
  function saved() {
    try { return JSON.parse(localStorage.getItem(STORE) || sessionStorage.getItem(STORE)); } catch (e) { return null; }
  }
  function forget() { localStorage.removeItem(STORE); sessionStorage.removeItem(STORE); }
  function remember(account, keep) {
    forget();
    (keep ? localStorage : sessionStorage).setItem(STORE, JSON.stringify(account));
  }
  function setRemember(on) { $('f-remember').setAttribute('aria-checked', String(on)); }

  function showScreen(id) {
    ['login', 'home', 'catalog'].forEach(function (name) { $(name).hidden = name !== id; });
  }
  function showLogin(error) {
    source = null;
    $('login').classList.remove('connecting');
    showScreen('login');
    $('login-error').textContent = error || '';
    $('f-url').focus();
  }
  function busy(on) {
    $('login-submit').disabled = on;
    $('login-submit').textContent = on ? 'Conectando…' : 'Entrar';
  }
  function login(account, keep) {
    busy(true);
    $('login-error').textContent = '';
    return Source.connect(Net, account.url, account.username, account.password).then(function (result) {
      busy(false);
      source = result;
      catalog = {};
      remember(account, keep);
      Progress.setAccount(account);
      $('login').classList.remove('connecting');
      showHome('live');
    }).catch(function (err) {
      busy(false);
      showLogin(err.message);
    });
  }

  $('login-form').addEventListener('submit', function (e) {
    e.preventDefault();
    // Na TV, OK dentro de um campo abre o teclado; só o botão Entrar envia.
    if (Platform.isTv && document.activeElement.tagName === 'INPUT') return;
    var account = { url: $('f-url').value.trim(), username: $('f-user').value.trim(), password: $('f-pass').value };
    var missing = !account.url ? 'f-url' : !account.username ? 'f-user' : !account.password ? 'f-pass' : null;
    if (missing) {
      $('login-error').textContent = 'Preencha URL, login e senha.';
      return $(missing).focus();
    }
    login(account, $('f-remember').getAttribute('aria-checked') === 'true');
  });
  $('f-remember').addEventListener('click', function () {
    setRemember($('f-remember').getAttribute('aria-checked') !== 'true');
  });
  $('logout').addEventListener('click', function () {
    request++;
    forget();
    $('f-pass').value = '';
    showLogin();
  });

  /* ---------- Menu inicial ---------- */
  function showHome(focusKind) {
    request++;
    showScreen('home');
    document.querySelector('#menu [data-kind=' + focusKind + ']').focus();
  }
  Array.prototype.forEach.call($('menu').children, function (b) {
    b.addEventListener('click', function () {
      showScreen('catalog');
      openKind(b.getAttribute('data-kind'), true);
    });
  });
  $('to-home').addEventListener('click', function () { showHome(kind); });

  /* ---------- Catálogo ---------- */
  function mark(container, active) {
    Array.prototype.forEach.call(container.querySelectorAll('button'), function (b) {
      b.setAttribute('aria-current', String(b === active));
    });
  }
  function button(text, onClick) {
    var b = document.createElement('button');
    b.type = 'button';
    b.setAttribute('data-focus', '');
    b.textContent = text;
    b.addEventListener('click', onClick);
    return b;
  }
  function clearGrid(text) {
    items = null;
    draw([], text);
  }
  // Ignora respostas de uma tela que a pessoa já deixou.
  function run(promise, done) {
    var mine = ++request;
    return promise.then(function (value) { if (mine === request) return done(value); }, function (err) {
      if (mine === request && !term) $('status').textContent = err.message;
    });
  }

  function openKind(next, focus) {
    kind = next;
    document.body.setAttribute('data-section', kind);
    leaveShow();
    var tab = document.querySelector('#tabs [data-kind=' + kind + ']');
    mark($('tabs'), tab);
    if (focus) tab.focus();
    $('cats').textContent = '';
    $('heading').textContent = '';
    category = null;
    clearGrid('Carregando…');
    return run(source.categories(kind), function (cats) {
      var entries = cats.concat([{ id: null, name: 'Todos' }]);
      var first = entries[0];
      if (kind !== 'live') entries.unshift({ history: true, name: 'Continue assistindo' });
      entries.forEach(function (cat) {
        var b = button(cat.name, function () { openCategory(cat, b); });
        $('cats').appendChild(b);
      });
      return openCategory(first, $('cats').children[entries.indexOf(first)]);
    });
  }
  function openCategory(cat, b) {
    category = cat;
    leaveShow();
    mark($('cats'), b);
    $('heading').textContent = cat.name;
    if (cat.history) {
      request++;
      showItems(historyList());
      return Promise.resolve();
    }
    clearGrid('Carregando…');
    return run(source.items(kind, cat.id), showItems);
  }
  function episodesOf(item, seasons) {
    var episodes = [];
    var info = { id: item.id, name: item.name, logo: item.logo };
    seasons.forEach(function (s) {
      s.episodes.forEach(function (ep) {
        episodes.push(Object.assign({}, ep, { show: info }, seasons.length > 1 ? { detail: s.name } : {}));
      });
    });
    return episodes;
  }
  function openShow(item) {
    fromSearch = term ? { term: $('filter').value, id: item.id, expanded: expanded } : null;
    stopSearch();
    $('heading').textContent = item.name;
    clearGrid('Carregando…');
    show = item;
    $('back').hidden = false;
    $('back').focus();
    run(source.seasons(item), function (seasons) {
      showItems(episodesOf(item, seasons));
      if (document.activeElement === $('back')) focusItem(0);
    });
  }
  function leaveShow() {
    show = null;
    fromSearch = null;
    $('back').hidden = true;
    stopSearch();
  }
  function currentCategory() { return document.querySelector('#cats [aria-current=true]'); }
  function reopenCategory() {
    var current = currentCategory();
    return current ? openCategory(category, current) : openKind(kind);
  }
  function backFromShow() {
    var id = show.id;
    if (fromSearch) {
      var back = fromSearch;
      leaveShow();
      items = null;
      $('filter').value = back.term;
      $('filter').focus();
      return startSearch().then(function () {
        if (document.activeElement !== $('filter')) return;
        if (back.expanded) expand(back.expanded);
        focusShow(back.id);
      });
    }
    var current = currentCategory();
    current.focus();
    openCategory(category, current).then(function () { if (document.activeElement === current) focusShow(id); });
  }

  function showItems(list) {
    items = list;
    if (!term) drawItems();
  }
  function drawItems() { draw(items, items.length ? '' : isHistory() ? (kind === 'movie' ? 'Os filmes' : 'As séries') + ' que você assistir aparecem aqui.' : 'Esta lista está vazia.'); }

  /* ---------- Busca em todo o catálogo ---------- */
  var KIND_NAMES = { movie: 'Filmes', series: 'Séries', live: 'TV ao vivo' };

  function fullList(name) {
    if (!catalog[name]) {
      catalog[name] = source.items(name, null);
      catalog[name].catch(function () { delete catalog[name]; });
    }
    return catalog[name];
  }
  function stopSearch() {
    searchId++;
    term = '';
    clearTimeout(filterTimer);
    $('filter').value = '';
  }
  function closeSearch() {
    stopSearch();
    restoreList();
  }
  function restoreList() {
    if (!items) return reopenCategory();
    $('heading').textContent = show ? show.name : category.name;
    drawItems();
  }
  // Uma seção por vez, começando pela aberta: aparelhos simples não aguentam baixar tudo junto.
  function startSearch() {
    var text = $('filter').value.trim();
    if (Source.searchKey(text).length < 2) {
      // Apagou quase tudo: volta à lista, mas mantém o que está digitado.
      if (term) {
        stopSearch();
        restoreList();
        $('filter').value = text;
      }
      return Promise.resolve();
    }
    term = text;
    var mine = ++searchId;
    var failed = [];
    var order = [kind].concat(['movie', 'series', 'live'].filter(function (k) { return k !== kind; }));
    $('heading').textContent = 'Resultados para “' + text + '”';
    draw([], '');
    return order.reduce(function (previous, name) {
      return previous.then(function () {
        if (mine !== searchId) return null;
        $('status').textContent = 'Buscando em ' + KIND_NAMES[name] + '…';
        return fullList(name).then(function (list) {
          if (mine === searchId) append(Source.search(list, text), KIND_NAMES[name]);
        }, function () { failed.push(KIND_NAMES[name]); });
      });
    }, Promise.resolve()).then(function () {
      if (mine !== searchId) return;
      $('status').textContent = failed.length ? 'Não foi possível buscar em: ' + failed.join(', ') + '.'
        : shown.length ? '' : 'Nada encontrado com esse nome.';
    });
  }

  /* ---------- Cartões ---------- */
  function draw(list, status) {
    shown = list;
    groups = {};
    more = {};
    expanded = null;
    cards = [];
    $('grid').textContent = '';
    $('grid').classList.toggle('posters', !!term || (kind !== 'live' && !show));
    $('status').textContent = status;
    document.querySelector('.content').scrollTop = 0;
    renderMore();
  }
  function append(list, title) {
    if (!list.length) return;
    var wasComplete = cards.length === shown.length;
    groups[shown.length] = title + ' (' + list.length + ')';
    shown = shown.concat(list.length > PREVIEW + 1 ? list.slice(0, PREVIEW) : list);
    if (list.length > PREVIEW + 1) more[shown.length - 1] = { title: title, list: list };
    if (wasComplete) renderMore();
  }
  // Um tipo só, completo. Voltar retorna ao resumo com todos os tipos.
  function expand(group) {
    searchId++;
    draw([], '');
    expanded = group;
    groups[0] = group.title + ' (' + group.list.length + ')';
    shown = group.list;
    renderMore();
    focusItem(0);
  }
  // Listas podem ter dezenas de milhares de itens; os cartões são criados aos poucos.
  function renderMore() {
    var fragment = document.createDocumentFragment();
    var end = Math.min(shown.length, cards.length + CHUNK);
    for (var at = cards.length; at < end; at++) {
      if (groups[at]) {
        var title = document.createElement('h3');
        title.className = 'group';
        title.textContent = groups[at];
        fragment.appendChild(title);
      }
      cards.push(card(shown[at], at));
      fragment.appendChild(isHistory() ? historyEntry(cards[at], shown[at]) : cards[at]);
      if (more[at]) fragment.appendChild(moreButton(more[at]));
    }
    $('grid').appendChild(fragment);
  }
  function moreButton(group) {
    var b = button('Ver todos: ' + group.title + ' (' + group.list.length + ')', function () { expand(group); });
    b.className = 'ghost more';
    return b;
  }
  /* ---------- Continue assistindo ---------- */
  function isHistory() { return !!category && !!category.history && !show && !term; }
  function historyList() { return Progress.list().filter(function (entry) { return entry.kind === kind; }); }
  function historyEntry(cardButton, entry) {
    var box = document.createElement('div');
    box.className = 'entry';
    var where = document.createElement('span');
    where.className = 'where';
    where.textContent = entry.done ? 'Assistido' : 'Parou em ' + PlayerUI.clock(entry.position);
    var bar = document.createElement('span');
    bar.className = 'seen';
    bar.style.width = (entry.done ? 100 : entry.duration ? Math.min(100, entry.position / entry.duration * 100) : 0) + '%';
    cardButton.querySelector('.thumb').appendChild(bar);
    if (entry.show && entry.name.indexOf(entry.show.name) !== 0) {
      cardButton.querySelector('.name').textContent = entry.show.name + ' · ' + (entry.detail ? entry.detail + ' · ' : '') + entry.name;
    }
    cardButton.appendChild(where);
    var removeButton = button('Remover', function () {
      var at = shown.indexOf(entry);
      Progress.remove(entry.key);
      showItems(historyList());
      if (shown.length) focusItem(Math.min(at, shown.length - 1));
      else currentCategory().focus();
    });
    removeButton.className = 'ghost remove';
    removeButton.setAttribute('aria-label', 'Remover ' + entry.name);
    box.appendChild(cardButton);
    box.appendChild(removeButton);
    return box;
  }
  function openHistory(entry) {
    function play(list, at, from) {
      $('status').textContent = '';
      PlayerUI.open(list, at, function (last) {
        if (!isHistory()) return;
        showItems(historyList());
        var key = Progress.keyOf(last);
        focusItem(Math.max(0, shown.findIndex(function (it) { return it.key === key; })));
      }, from);
    }
    var from = Progress.resumeAt(entry);
    if (!entry.show) return play([entry], 0, from);
    // Com a lista de episódios, o próximo entra sozinho. Sem ela, toca só o que ficou guardado.
    $('status').textContent = 'Carregando…';
    return run(source.seasons(entry.show).catch(function () { return []; }), function (seasons) {
      if (!isHistory()) return;
      var episodes = episodesOf(entry.show, seasons);
      var at = episodes.findIndex(function (ep) { return ep.sources[0].url === entry.sources[0].url; });
      if (at < 0) return play([entry], 0, from);
      play(episodes, entry.done && at < episodes.length - 1 ? at + 1 : at, from);
    });
  }

  function card(item, at) {
    var b = button('', function () { choose(item); });
    b.className = item.kind === 'live' ? 'card channel' : 'card';
    b.addEventListener('focus', function () { if (at >= cards.length - 20 && cards.length < shown.length) renderMore(); });
    var thumb = document.createElement('span');
    thumb.className = 'thumb';
    // A logo fica atrás da foto: aparece enquanto ela carrega, se falhar ou se não existir.
    thumb.appendChild(document.querySelector('#home .mark').cloneNode(true));
    var logo = Net.imageUrl(item.logo);
    if (logo) {
      var img = document.createElement('img');
      img.alt = '';
      img.loading = 'lazy';
      img.decoding = 'async';
      img.onerror = function () { img.remove(); };
      img.src = logo;
      thumb.appendChild(img);
    }
    var name = document.createElement('span');
    name.className = 'name';
    name.textContent = item.detail ? item.detail + ' · ' + item.name : item.name;
    b.appendChild(thumb);
    b.appendChild(name);
    return b;
  }
  function focusItem(at) {
    while (cards.length <= at && cards.length < shown.length) renderMore();
    if (cards[at]) cards[at].focus();
  }
  function focusShow(id) {
    focusItem(shown.findIndex(function (it) { return !it.sources && it.id === id; }));
  }
  function choose(item) {
    if (!item.sources) return openShow(item);
    if (isHistory()) return openHistory(item);
    // Anterior e próximo andam só entre itens do mesmo tipo.
    var list = shown.filter(function (it) { return it.sources && it.kind === item.kind; });
    PlayerUI.open(list, list.indexOf(item), function (last) { focusItem(shown.indexOf(last)); });
  }

  Array.prototype.forEach.call($('tabs').children, function (b) {
    b.addEventListener('click', function () { openKind(b.getAttribute('data-kind')); });
  });
  $('back').addEventListener('click', backFromShow);
  $('filter').addEventListener('input', function () {
    clearTimeout(filterTimer);
    filterTimer = setTimeout(startSearch, 500);
  });
  document.querySelector('.content').addEventListener('scroll', function (e) {
    var c = e.target;
    if (cards.length < shown.length && c.scrollTop + c.clientHeight > c.scrollHeight - 800) renderMore();
  });

  /* ---------- Teclado e controle remoto ---------- */
  function goBack() {
    if (PlayerUI.isOpen()) return PlayerUI.close();
    if (!$('catalog').hidden) {
      if (show && !term) return backFromShow();
      if (expanded) {
        $('filter').focus();
        return startSearch().then(function () { if (document.activeElement === $('filter')) focusItem(0); });
      }
      if (term || $('filter').value) {
        closeSearch();
        return (show ? $('back') : currentCategory() || $('to-home')).focus();
      }
      var cat = currentCategory();
      if (cat && document.activeElement.closest('#grid')) return cat.focus();
      return showHome(kind);
    }
    Platform.exit();
  }
  document.addEventListener('keydown', function (e) {
    var name = Platform.key(e);
    if (!name || e.ctrlKey || e.altKey || e.metaKey) return;
    if (PlayerUI.isOpen()) {
      // Com Tab, o teclado do computador aciona o botão em foco.
      if ((name === 'enter' || e.keyCode === 32) && document.activeElement.closest('#player')) return;
      e.preventDefault();
      return PlayerUI.key(name);
    }
    if (name === 'back') { e.preventDefault(); return goBack(); }
    if (['up', 'down', 'left', 'right'].indexOf(name) >= 0) {
      var input = document.activeElement;
      if (input.tagName === 'INPUT' && (name === 'left' || name === 'right')) {
        // Dentro do campo, as setas movem o cursor até chegar à borda. (type=url/search expõem selectionStart)
        var edge = name === 'left' ? 0 : input.value.length;
        if (input.selectionStart !== edge || input.selectionEnd !== edge) return;
      }
      e.preventDefault();
      return Nav.move(document.querySelector('.screen:not([hidden])'), name);
    }
  });
  // Chamado pelo Android para as teclas que o WebView não entrega.
  root.App = {
    key: function (name) {
      if (PlayerUI.isOpen()) PlayerUI.key(name);
      else if (name === 'back') goBack();
    },
  };

  /* ---------- Início ---------- */
  setRemember(Platform.isTv);
  var account = saved();
  if (account) {
    $('f-url').value = account.url;
    $('f-user').value = account.username;
    $('f-pass').value = account.password;
    var keep = !!localStorage.getItem(STORE);
    setRemember(keep);
    $('login').classList.add('connecting');
    showScreen('login');
    login(account, keep);
  } else {
    showLogin();
  }
})(window);

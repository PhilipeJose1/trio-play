/* Tela de reprodução: controles, troca de canal, avanço e novas tentativas. */
(function (root) {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var LIVE_RETRIES = 3;
  var STEP = 10;
  var SAVE_EVERY = 10000;
  var el = $('player');
  var player = null;
  var list = [], index = 0, sourceIndex = 0, retries = 0, attempt = 0;
  var opened = false, paused = false, live = false, failed = false;
  var position = 0, duration = 0, target = null;
  var resumeAt = null;  // ponto de retomada, enquanto o vídeo não abre
  var settling = null;  // retomada pedida ao player, que ainda pode avisar a posição antiga
  var savedAt = 0;
  var idleTimer, retryTimer, seekTimer, stallTimer, onClose;

  function clock(seconds) {
    if (!isFinite(seconds) || seconds < 0) return '0:00';
    var s = Math.floor(seconds), h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60;
    var two = function (n) { return (n < 10 ? '0' : '') + n; };
    return (h ? h + ':' + two(m) : m) + ':' + two(s % 60);
  }
  function message(text) { $('p-message').textContent = text; }
  function wake() {
    el.classList.remove('idle');
    clearTimeout(idleTimer);
    idleTimer = setTimeout(function () {
      if (paused || failed) return;
      el.classList.add('idle');
      if (focused()) focused().blur();
    }, 4000);
  }
  function drawTime() {
    var shown = target === null ? position : target;
    $('p-time').textContent = clock(shown);
    $('p-duration').textContent = clock(duration);
    $('p-seek').value = duration ? Math.round(shown / duration * 1000) : 0;
  }
  function setPaused(value) {
    paused = value;
    $('p-toggle').classList.toggle('paused', value);
    $('p-toggle').setAttribute('aria-label', value ? 'Reproduzir' : 'Pausar');
  }
  // Algumas TVs travam no carregamento sem avisar erro.
  function watchStall() {
    clearTimeout(stallTimer);
    stallTimer = setTimeout(function () { handle('error'); }, 25000);
  }

  function record(ended) {
    if (live || resumeAt !== null || settling !== null) return;
    savedAt = Date.now();
    root.Progress.save(list[index], position, duration, ended);
  }
  // Depois de uma falha, a nova tentativa continua de onde estava.
  function holdPosition() {
    if (live || resumeAt !== null) return;
    record();
    var from = settling !== null ? settling : position - STEP;
    settling = null;
    resumeAt = from > 0 ? from : null;
  }
  function trackResume() {
    if (resumeAt !== null && duration) {
      settling = position = Math.min(resumeAt, Math.max(0, duration - 1));
      resumeAt = null;
      player.seek(settling);
    } else if (settling !== null && position > settling - STEP) settling = null;
  }

  function handle(event, data) {
    if (!opened) return;
    if (event === 'buffering') { message('Carregando…'); watchStall(); return; }
    clearTimeout(stallTimer);
    if (event === 'playing') { message(''); setPaused(false); wake(); }
    if (event === 'paused') { message(''); setPaused(true); wake(); record(); }
    if (event === 'time') {
      position = data.position || 0;
      duration = isFinite(data.duration) ? data.duration : 0;
      if (position > 5) retries = 0;
      trackResume();
      if (Date.now() - savedAt > SAVE_EVERY) record();
      drawTime();
    }
    if (event === 'ended') { record(true); position = 0; if (live) retry(); else if (index < list.length - 1 && list[index].kind === 'series') go(1); else close(); }
    if (event === 'error') retry();
  }

  function retry() {
    holdPosition();
    player.close();
    var sources = list[index].sources;
    if (sourceIndex < sources.length - 1) { sourceIndex++; return load(); }
    if (live && retries < LIVE_RETRIES) {
      retries++;
      sourceIndex = 0;
      message('Sinal interrompido. Reconectando…');
      clearTimeout(retryTimer);
      retryTimer = setTimeout(load, 3000);
      return;
    }
    failed = true;
    setPaused(true);
    message(live ? 'Não foi possível abrir este canal. Ele pode estar fora do ar ou a conta pode estar em uso em outro aparelho.' : 'Não foi possível reproduzir este vídeo neste aparelho.');
    wake();
  }

  function load() {
    var mine = ++attempt;
    var source = list[index].sources[sourceIndex];
    if (!retries) message('Carregando…');
    watchStall();
    Net.streamUrl(source.url).then(function (url) {
      if (mine === attempt && opened) player.open({ url: url, type: source.type }, live);
    }, function () { if (mine === attempt && opened) { clearTimeout(stallTimer); retry(); } });
  }

  function start(from) {
    clearTimeout(retryTimer); clearTimeout(seekTimer);
    var item = list[index];
    live = item.kind === 'live';
    sourceIndex = 0; retries = 0; position = 0; duration = 0; target = null; failed = false;
    resumeAt = from > 0 && !live ? from : null; settling = null; savedAt = Date.now();
    setPaused(false);
    $('p-title').textContent = item.name;
    $('p-progress').hidden = live;
    $('p-prev').hidden = $('p-next').hidden = list.length < 2;
    $('p-hint').textContent = !Platform.isTv ? '' : live ? 'Cima e baixo trocam de canal' : 'Esquerda e direita avançam 10 segundos. Baixo leva aos botões';
    drawTime();
    wake();
    load();
  }
  function go(step) {
    if (list.length < 2) return;
    record();
    player.close();
    index = (index + step + list.length) % list.length;
    start();
  }
  function toggle(want) {
    wake();
    if (failed) return start(resumeAt);
    var play = want === undefined ? paused : want;
    if (play) player.play(); else player.pause();
  }
  // Toques seguidos somam e só o destino final é enviado ao player.
  function seekTo(seconds) {
    if (live || !duration) return;
    resumeAt = settling = null;
    target = Math.max(0, Math.min(duration - 1, seconds));
    drawTime();
    wake();
    clearTimeout(seekTimer);
    seekTimer = setTimeout(function () { player.seek(target); position = target; target = null; }, 350);
  }
  function seekBy(step) { seekTo((target === null ? position : target) + step); }

  function open(items, at, closed, from) {
    if (!player) player = root.createPlayer(handle);
    list = items; index = at; onClose = closed; opened = true;
    el.hidden = false;
    document.body.classList.add('playing');
    if (document.activeElement) document.activeElement.blur();
    Platform.keepAwake(true);
    start(from);
  }
  function close() {
    if (!opened) return;
    record();
    opened = false;
    attempt++;
    [idleTimer, retryTimer, seekTimer, stallTimer].forEach(clearTimeout);
    player.close();
    if (document.fullscreenElement) document.exitFullscreen();
    el.hidden = true;
    message('');
    document.body.classList.remove('playing');
    Platform.keepAwake(false);
    onClose(list[index]);
  }

  /* Botões pelas setas. Ao vivo, esquerda e direita já andam entre eles; em filmes e séries essas
     teclas avançam o vídeo, então a seta para baixo entra nos botões e a para cima sai. */
  function focused() {
    var active = document.activeElement;
    return active && active.closest('.p-buttons') ? active : null;
  }
  function moveFocus(step) {
    wake();
    var buttons = Array.prototype.filter.call(el.querySelectorAll('.p-buttons button'), function (b) { return b.getClientRects().length; });
    var at = buttons.indexOf(focused());
    var next = at < 0 ? $('p-toggle') : buttons[Math.max(0, Math.min(buttons.length - 1, at + step))];
    next.focus();
  }

  function key(name) {
    if (name === 'back' || name === 'stop') return close();
    if (name === 'enter' && focused()) return focused().click();
    if (name === 'enter' || name === 'toggle') return toggle();
    if (name === 'play') return toggle(true);
    if (name === 'pause') return toggle(false);
    if (name === 'channelUp' || (live && name === 'up')) return go(1);
    if (name === 'channelDown' || (live && name === 'down')) return go(-1);
    if (name === 'down') return moveFocus(0);
    if (name === 'up') { if (focused()) focused().blur(); return wake(); }
    if (name === 'left' && (live || focused())) return moveFocus(-1);
    if (name === 'right' && (live || focused())) return moveFocus(1);
    if (name === 'left' || name === 'rewind') return live ? wake() : seekBy(-STEP);
    if (name === 'right' || name === 'forward') return live ? wake() : seekBy(STEP);
    wake();
  }

  function click(id, fn) {
    $(id).addEventListener('click', function (e) { e.stopPropagation(); if (!Platform.isTv) e.currentTarget.blur(); fn(); });
  }
  click('p-close', close);
  click('p-toggle', function () { toggle(); });
  click('p-prev', function () { go(-1); });
  click('p-next', function () { go(1); });
  click('p-full', function () {
    if (document.fullscreenElement) document.exitFullscreen();
    else if (document.documentElement.requestFullscreen) document.documentElement.requestFullscreen();
  });
  $('p-seek').addEventListener('input', function (e) { seekTo(e.target.value / 1000 * duration); });
  // Sair do app na TV pode encerrá-lo sem aviso.
  document.addEventListener('visibilitychange', function () { if (opened && document.hidden) record(); });
  ['mousemove', 'touchstart', 'click'].forEach(function (name) { el.addEventListener(name, wake, { passive: true }); });

  root.PlayerUI = { clock: clock, open: open, close: close, key: key, isOpen: function () { return opened; } };
})(window);

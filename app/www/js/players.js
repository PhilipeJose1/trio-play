/* Um player por plataforma, todos com a mesma interface:
   open({url, type}, live), play(), pause(), seek(segundos), close()
   e avisos por emit(evento, dados): playing, paused, buffering, time, ended, error. */
(function (root) {
  'use strict';
  var surface = document.getElementById('surface');

  function Html5Player(emit) {
    var video = document.createElement('video');
    video.setAttribute('playsinline', '');
    surface.appendChild(video);
    var engine = null;
    var active = false;
    // Na LG o player nativo vem primeiro. Onde ele não toca o formato (simulador, por exemplo),
    // entram as bibliotecas usadas no navegador.
    var webos = Platform.name === 'webos';
    var skipNative = {};
    var session = 0;
    var fallbackType = null;
    var nativeTimer;
    var nativeFailed = null; // só existe enquanto o nativo ainda não começou a tocar

    function on(name, fn) { video.addEventListener(name, function () { if (active) fn(); }); }
    on('playing', function () {
      clearTimeout(nativeTimer);
      nativeFailed = null;
      // Só abandona o nativo depois que a biblioteca provou funcionar: o canal podia estar fora do ar.
      if (fallbackType) { skipNative[fallbackType] = true; fallbackType = null; }
      emit('playing');
    });
    on('pause', function () { if (!video.ended) emit('paused'); });
    on('waiting', function () { emit('buffering'); });
    on('ended', function () { emit('ended'); });
    on('error', function () {
      if (engine) return;
      if (nativeFailed) nativeFailed(); else emit('error');
    });
    on('timeupdate', function () { emit('time', { position: video.currentTime, duration: video.duration }); });

    // Na TV, sair do app não o encerra: pausa para o som não continuar por trás.
    if (webos) {
      var resume = false;
      document.addEventListener('visibilitychange', function () {
        if (!active) return;
        if (document.hidden) { resume = !video.paused; video.pause(); }
        else if (resume) { resume = false; start(); }
      });
    }

    function start() {
      var p = video.play();
      if (p) p.catch(function (err) { if (active && err.name === 'NotAllowedError') emit('paused'); });
    }
    function release() {
      active = false;
      session++;
      fallbackType = null;
      clearTimeout(nativeTimer);
      nativeFailed = null;
      if (engine) { try { engine.destroy(); } catch (e) { /* já encerrado */ } engine = null; }
      video.removeAttribute('src');
      while (video.firstChild) video.removeChild(video.firstChild);
      video.load();
    }
    function openHls(url) {
      var recovered = false;
      engine = new root.Hls();
      engine.on(root.Hls.Events.ERROR, function (event, data) {
        if (!data.fatal || !active) return;
        if (data.type === root.Hls.ErrorTypes.MEDIA_ERROR && !recovered) {
          recovered = true;
          return engine.recoverMediaError();
        }
        emit('error');
      });
      engine.on(root.Hls.Events.MANIFEST_PARSED, start);
      engine.loadSource(url);
      engine.attachMedia(video);
    }
    function openTs(url, live) {
      engine = root.mpegts.createPlayer({ type: 'mpegts', isLive: live, url: url });
      engine.on(root.mpegts.Events.ERROR, function () { if (active) emit('error'); });
      engine.attachMediaElement(video);
      engine.load();
      start();
    }

    function openWithLibrary(source, live) {
      if (source.type === 'hls' && root.Hls && root.Hls.isSupported()) { openHls(source.url); return true; }
      if (source.type === 'ts' && root.mpegts && root.mpegts.isSupported()) { openTs(source.url, live); return true; }
      return false;
    }
    function openNativeLive(source, live) {
      var mine = session;
      function failed() {
        if (mine !== session) return;
        release();
        active = true;
        fallbackType = source.type;
        if (!openWithLibrary(source, live)) emit('error');
      }
      var el = document.createElement('source');
      el.src = source.url;
      el.type = source.type === 'hls' ? 'application/x-mpegURL' : 'video/mp2t';
      el.addEventListener('error', failed);
      video.appendChild(el);
      video.load();
      nativeFailed = failed;
      nativeTimer = setTimeout(failed, 12000);
      start();
    }

    return {
      open: function (source, live) {
        release();
        active = true;
        if (webos && source.type !== 'file' && !skipNative[source.type]) return openNativeLive(source, live);
        if (openWithLibrary(source, live)) return;
        video.src = source.url;
        start();
      },
      play: start,
      pause: function () { video.pause(); },
      seek: function (seconds) { video.currentTime = seconds; },
      close: release,
    };
  }

  function TizenPlayer(emit) {
    var av = root.webapis.avplay;
    var object = document.createElement('object');
    object.type = 'application/avplayer';
    surface.appendChild(object);
    var session = 0;
    var suspended = false;

    function state() { try { return av.getState(); } catch (e) { return 'NONE'; } }
    function close() {
      session++;
      suspended = false;
      try { if (state() !== 'NONE' && state() !== 'IDLE') av.stop(); } catch (e) { /* já parado */ }
      try { if (state() !== 'NONE') av.close(); } catch (e) { /* já fechado */ }
    }
    // Ao trocar de app a Samsung exige liberar o decodificador.
    document.addEventListener('visibilitychange', function () {
      try {
        if (document.hidden && /PLAYING|PAUSED|READY/.test(state())) { av.suspend(); suspended = true; }
        else if (!document.hidden && suspended) { suspended = false; av.restore(); }
      } catch (e) { emit('error'); }
    });

    return {
      open: function (source) {
        close();
        var mine = session;
        var guard = function (fn) { return function (arg) { if (mine === session) fn(arg); }; };
        try {
          av.open(source.url);
          av.setDisplayRect(0, 0, 1920, 1080);
          av.setDisplayMethod('PLAYER_DISPLAY_MODE_LETTER_BOX');
          av.setListener({
            onbufferingstart: guard(function () { emit('buffering'); }),
            onbufferingcomplete: guard(function () { emit(state() === 'PAUSED' ? 'paused' : 'playing'); }),
            oncurrentplaytime: guard(function (ms) { emit('time', { position: ms / 1000, duration: av.getDuration() / 1000 }); }),
            onstreamcompleted: guard(function () { emit('ended'); }),
            onerror: guard(function () { emit('error'); }),
          });
          av.prepareAsync(guard(function () { av.play(); emit('playing'); }), guard(function () { emit('error'); }));
        } catch (e) { emit('error'); }
      },
      play: function () { try { av.play(); emit('playing'); } catch (e) { emit('error'); } },
      pause: function () { try { av.pause(); emit('paused'); } catch (e) { /* ao vivo pode não permitir */ } },
      seek: function (seconds) { try { av.seekTo(Math.round(seconds * 1000)); } catch (e) { /* posição indisponível */ } },
      close: close,
    };
  }

  function AndroidPlayer(emit) {
    // O código nativo chama NativePlayer.emit; a sessão descarta avisos do vídeo anterior.
    var session = 0;
    root.NativePlayer = { emit: function (id, event, data) { if (id === session) emit(event, data); } };
    var bridge = root.AndroidTV;
    return {
      open: function (source) { session++; bridge.open(session, source.url, source.type); },
      play: function () { bridge.play(); },
      pause: function () { bridge.pause(); },
      seek: function (seconds) { bridge.seek(seconds); },
      close: function () { session++; bridge.close(); },
    };
  }

  root.createPlayer = function (emit) {
    if (Platform.name === 'tizen') return TizenPlayer(emit);
    if (Platform.name === 'android') return AndroidPlayer(emit);
    return Html5Player(emit);
  };
})(window);

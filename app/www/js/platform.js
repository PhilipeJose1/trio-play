/* Detecta onde o app está rodando e isola as diferenças de cada TV. */
(function (root) {
  'use strict';
  var ua = navigator.userAgent;
  var packaged = !/^https?:$/.test(location.protocol);
  var name = 'web';
  if (root.AndroidTV) name = 'android';
  else if (root.tizen && root.webapis && root.webapis.avplay) name = 'tizen';
  else if (/Web0S|webOS/i.test(ua) && packaged) name = 'webos';

  var isTv = name === 'android' ? root.AndroidTV.isTv() : name !== 'web' || /Web0S|SMART-TV|SmartTV|Tizen.*TV/i.test(ua);
  document.documentElement.classList.toggle('tv', isTv);
  document.documentElement.classList.add('on-' + name);
  document.body.classList.toggle('native-video', name === 'tizen' || name === 'android');

  var KEYS = {
    13: 'enter', 37: 'left', 38: 'up', 39: 'right', 40: 'down',
    27: 'back', 461: 'back', 10009: 'back',
    415: 'play', 19: 'pause', 413: 'stop', 417: 'forward', 412: 'rewind', 10252: 'toggle', 179: 'toggle',
    427: 'channelUp', 428: 'channelDown', 33: 'channelUp', 34: 'channelDown', 32: 'toggle',
  };

  if (name === 'tizen') {
    ['MediaPlay', 'MediaPause', 'MediaStop', 'MediaPlayPause', 'MediaFastForward', 'MediaRewind', 'ChannelUp', 'ChannelDown']
      .forEach(function (key) {
        try { root.tizen.tvinputdevice.registerKey(key); } catch (e) { /* tecla ausente neste controle */ }
      });
  }

  root.Platform = {
    name: name,
    isTv: isTv,
    // Onde o app roda dentro de uma página comum, as requisições passam pelo nosso servidor.
    transport: name === 'android' ? 'android' : (packaged ? 'direct' : 'proxy'),
    key: function (event) { return KEYS[event.keyCode] || null; },
    keepAwake: function (on) {
      if (name === 'android') root.AndroidTV.keepAwake(on);
      if (name === 'tizen') {
        try {
          var state = root.webapis.appcommon.AppCommonScreenSaverState;
          root.webapis.appcommon.setScreenSaver(on ? state.SCREEN_SAVER_OFF : state.SCREEN_SAVER_ON);
        } catch (e) { /* recurso opcional */ }
      }
    },
    exit: function () {
      if (name === 'android') root.AndroidTV.exit();
      else if (name === 'tizen') root.tizen.application.getCurrentApplication().exit();
      else if (name === 'webos') {
        // A LG exige que Voltar, na primeira tela, leve à tela inicial da TV.
        var system = root.webOSSystem || root.PalmSystem;
        if (system && system.platformBack) system.platformBack();
        else root.close();
      }
    },
  };
})(window);

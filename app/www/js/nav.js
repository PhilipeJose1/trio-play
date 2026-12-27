/* Navegação por setas: leva o foco ao elemento mais próximo na direção pressionada. */
(function (root) {
  'use strict';
  function visible(el) { return !el.disabled && el.getClientRects().length > 0; }

  function move(scope, direction) {
    var items = Array.prototype.filter.call(scope.querySelectorAll('[data-focus]'), visible);
    var current = document.activeElement;
    if (items.indexOf(current) < 0) { if (items[0]) items[0].focus(); return; }
    var from = current.getBoundingClientRect();
    var horizontal = direction === 'left' || direction === 'right';
    // Das categorias, a direita entra sempre na lista, mesmo que as abas do topo estejam mais perto.
    if (direction === 'right' && current.closest('.cats')) {
      var inside = items.filter(function (el) { return el.closest('.content'); });
      if (inside.length) items = inside;
    }
    var best = null;
    var bestScore = Infinity;
    items.forEach(function (el) {
      if (el === current) return;
      var to = el.getBoundingClientRect();
      var ahead = { left: from.left - to.right, right: to.left - from.right, up: from.top - to.bottom, down: to.top - from.bottom }[direction];
      if (ahead < -4) return;
      var side = horizontal
        ? Math.max(0, to.top - from.bottom, from.top - to.bottom) + Math.abs(to.top + to.bottom - from.top - from.bottom) / 8
        : Math.max(0, to.left - from.right, from.left - to.right) + Math.abs(to.left - from.left) / 8;
      var score = ahead + side * 3;
      if (score < bestScore) { bestScore = score; best = el; }
    });
    if (!best) return;
    // Voltar às categorias cai sempre na que está aberta.
    var cats = best.closest('.cats');
    if (cats && !current.closest('.cats')) best = cats.querySelector('[aria-current=true]') || best;
    best.focus({ preventScroll: true });
    best.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  root.Nav = { move: move };
})(window);

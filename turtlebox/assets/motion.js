/* Scroll scenes for the Turtlebox motion pages (see motion.css). Sets CSS variables on each [data-scene] inside .mo as the page scrolls. */
(function () {
  var reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  var clamp = function (v, a, b) { return Math.min(b === undefined ? 1 : b, Math.max(a || 0, v)); };
  var easeOut = function (t) { return 1 - Math.pow(1 - t, 3); };
  var easeInOut = function (t) { return t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; };
  var scenes = [].slice.call(document.querySelectorAll('.mo [data-scene]'));
  if (!scenes.length) return;
  var chapters = scenes.filter(function (s) { return s.dataset.scene === 'ch'; });
  var fin = document.querySelector('.mo .finale');
  var badge = document.getElementById('mo-badge');
  var bN = document.getElementById('mo-badge-n'), bT = document.getElementById('mo-badge-t'), lastActive = -2;
  var titles = chapters.map(function (c) { var e = c.querySelector('.eyebrow'); return e ? e.textContent.replace(/^\s*\d+\s*/, '').trim() : ''; });
  var set = function (el, k, v) { el.style.setProperty(k, v.toFixed(4)); };

  function frame() {
    var vh = innerHeight, active = -1;
    scenes.forEach(function (s) {
      var r = s.getBoundingClientRect(), len = s.offsetHeight - vh;
      var p = reduce ? 1 : clamp(-r.top / len);                 // progress while pinned
      var g = reduce ? .5 : clamp((vh - r.top) / (s.offsetHeight + vh)); // whole pass through the viewport
      var enter = reduce ? 1 : clamp((vh - r.top) / vh);         // 0 when the scene's top reaches the bottom, 1 when it pins
      var kind = s.dataset.scene;
      set(s, '--p', p); set(s, '--g', g);
      if (kind === 'ch') {
        set(s, '--in', easeOut(clamp(enter * 1.05)));
        set(s, '--in2', easeOut(clamp((enter - .55) / .45 + p * 2.2)));
        set(s, '--t', easeOut(clamp((enter - .6) / .4)));
        set(s, '--out', reduce ? 0 : easeInOut(clamp((p - .82) / .18)));

        // animated moments: --m and the beats, counters and typing inside them
        var mo = s.querySelector('.moment');
        if (mo) {
          var m = reduce ? 1 : clamp(easeOut(clamp((enter - .55) / .45)) * .3 + clamp(p / .62) * .7);
          s.style.setProperty('--m', m.toFixed(4));
          [].forEach.call(mo.querySelectorAll('[data-at]'), function (el) { el.classList.toggle('on', m >= parseFloat(el.dataset.at)); });
          [].forEach.call(mo.querySelectorAll('[data-count]'), function (el) {
            var a = parseFloat(el.dataset.a || 0), b = parseFloat(el.dataset.b || 1), k = easeOut(clamp((m - a) / (b - a)));
            var from = parseFloat(el.dataset.from || 0), to = parseFloat(el.dataset.count), v = from + (to - from) * k, f = el.dataset.fmt || '';
            var t = Math.round(v).toLocaleString('en-US');
            el.textContent = f === '$' ? '$' + t : f === '%' ? t + '%' : f === '$k' ? '$' + (v / 1000).toFixed(1) + 'k' : f === '$M' ? '$' + (v / 1e6).toFixed(2) + 'M' : t;
          });
          [].forEach.call(mo.querySelectorAll('[data-type]'), function (el) {
            var a = parseFloat(el.dataset.a || 0), b = parseFloat(el.dataset.b || 1), k = clamp((m - a) / (b - a)), txt = el.dataset.type;
            el.textContent = txt.slice(0, Math.round(txt.length * k)); el.classList.toggle('typing', k > 0 && k < 1);
          });
          [].forEach.call(mo.querySelectorAll('[data-var]'), function (el) {
            var a = parseFloat(el.dataset.a || 0), b = parseFloat(el.dataset.b || 1);
            el.style.setProperty(el.dataset.var, easeInOut(clamp((m - a) / (b - a))).toFixed(4));
          });
        }
        [].forEach.call(s.querySelectorAll('.benefit'), function (b) {
          b.classList.toggle('on', reduce || (enter > .75 && p >= parseFloat(b.dataset.at)));
        });
        var i = chapters.indexOf(s);
        if (r.top <= vh * .5 && r.bottom >= vh * .5) active = i;
      } else if (kind === 'collage') {
        var q = reduce ? 1 : clamp((vh - r.top) / (vh + len * .7));
        [0, .1, .2, .3, .4, .62].forEach(function (d, n) { set(s, '--c' + (n + 1), easeOut(clamp((q - d) / .45))); });
      } else if (kind === 'finale') {
        var f = reduce ? 1 : clamp((vh - r.top) / (vh + len * .45));
        set(s, '--f', easeInOut(f));
        set(s, '--b', reduce ? 1 : easeOut(clamp((f - .8) / .2)));
      }
    });
    document.documentElement.style.setProperty('--wave', (reduce ? 0 : Math.sin(scrollY / 380) * 36).toFixed(1));
    document.documentElement.style.setProperty('--spin', (reduce ? 0 : scrollY * 0.12).toFixed(1) + 'deg');
    if (badge && active !== lastActive && active >= 0) { bN.textContent = ('0' + (active + 1)).slice(-2); bT.textContent = titles[active]; }
    lastActive = active;
    if (badge) {
      badge.classList.toggle('show', scrollY > innerHeight * .9 && (!fin || fin.getBoundingClientRect().top > innerHeight * .5));
      badge.classList.toggle('bare', active < 0);
    }
  }
  var queued = false;
  function onScroll() { if (!queued) { queued = true; requestAnimationFrame(function () { queued = false; frame(); }); } }
  addEventListener('scroll', onScroll, { passive: true });
  addEventListener('resize', onScroll);
  frame();

})();

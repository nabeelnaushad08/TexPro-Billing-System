// While an update is being put live, a browser can be given this site's front page in place of a program file, and then keep
// it for a year, which leaves a blank screen. This notices it, gets the right file, and opens the page again.
(function () {
  var busy = false, tries = 0;
  function wrong(url, how) { return fetch(url, { cache: how }).then(function (r) { return !r.ok || /text\/html/.test(r.headers.get('content-type') || ''); }, function () { return false; }); }
  function check(extra) {
    if (busy) return; busy = true;
    var urls = [].map.call(document.querySelectorAll('script[src*="/assets/"],link[href*="/assets/"]'), function (e) { return e.src || e.href; }).concat(extra || []);
    Promise.all(urls.map(function (u) { return wrong(u, 'default').then(function (bad) { return bad && u; }); })).then(function (list) {
      list = list.filter(Boolean);
      if (!list.length) { busy = false; return; }
      return Promise.all(list.map(function (u) { return wrong(u, 'reload'); })).then(function (still) {
        // Still wrong: the update has not reached this place yet, or this page is older than the update.
        if (still.some(Boolean) && ++tries < 6) { setTimeout(function () { busy = false; check(extra); }, 3000); return; }
        var last = Number(sessionStorage.getItem('healed') || 0);
        if (Date.now() - last > 30000) { sessionStorage.setItem('healed', String(Date.now())); location.reload(); }
      });
    });
  }
  window.addEventListener('error', function (e) { var u = e.target && (e.target.src || e.target.href); if (u && /\/assets\//.test(u)) check(); }, true);
  if (document.readyState === 'complete') check(); else window.addEventListener('load', function () { check(); });
})();

/* ============================================================
   전체 웹앱 결과물 — index.html 과 view.html 이 함께 쓰는 코드
   ============================================================ */
(function (w) {
  'use strict';

  /* ------------------------------------------------------------
     [교사 수정 구역]
     좋아요 서버(Apps Script 웹 앱)의 /exec 주소.
     비워 두면 좋아요 기능이 통째로 숨겨진다. 나머지는 그대로 동작한다.
     ------------------------------------------------------------ */
  var LIKE_API = 'https://script.google.com/macros/s/AKfycbxgxWBxwxKRAHbdgsjrQxSOtH941vxCLtfasMX2gVgM9WIKZVGWjeJ_3-Xv-FJ_zjzjZA/exec';
  /* ---------------------- [교사 수정 구역 끝] ---------------------- */


  /* ==========================================================
     1. 순서 섞기
     갤러리와 작품 화면이 같은 순서를 보여줘야 이전/다음이 맞는다.
     두 페이지가 이 파일 하나를 함께 쓰므로 어긋날 일이 없다.
     ========================================================== */

  function seed() {
    var k = 'gallery_seed', v = null;
    try { v = sessionStorage.getItem(k); } catch (e) {}
    if (!v) {
      v = String(Math.floor(Math.random() * 2147483647));
      try { sessionStorage.setItem(k, v); } catch (e) {}
    }
    return Number(v) >>> 0;
  }

  function mulberry32(a) {
    return function () {
      a |= 0; a = a + 0x6D2B79F5 | 0;
      var t = Math.imul(a ^ a >>> 15, 1 | a);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }

  function shuffle(arr, rnd) {
    var a = arr.slice();
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(rnd() * (i + 1));
      var t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }

  /* --- 정렬 방식: 섞기(기본) 또는 좋아요순 ---------------------
     좋아요순일 때는 '그 순간의 숫자'를 따로 적어 두고 그걸로 줄을 세운다.
     30초마다 숫자가 갱신될 때 보던 카드가 움직이면 안 되기 때문이다.
     갤러리와 작품 화면이 같은 값을 보도록 세션에 넣어 둔다. ------- */

  function sortMode() {
    try { return sessionStorage.getItem('gallery_sort') === 'likes' ? 'likes' : 'shuffle'; }
    catch (e) { return 'shuffle'; }
  }

  function sortSnapshot() {
    try { return JSON.parse(sessionStorage.getItem('gallery_sortsnap') || '{}'); }
    catch (e) { return {}; }
  }

  /** mode 가 'likes' 면 지금 숫자를 찍어 둔다. 같은 모드로 다시 부르면 숫자를 새로 찍는다. */
  function setSortMode(mode, counts) {
    try {
      if (mode === 'likes') {
        sessionStorage.setItem('gallery_sort', 'likes');
        sessionStorage.setItem('gallery_sortsnap', JSON.stringify(counts || {}));
      } else {
        sessionStorage.setItem('gallery_sort', 'shuffle');
        sessionStorage.removeItem('gallery_sortsnap');
      }
    } catch (e) {}
  }

  /**
   * manifest 를 화면에 나올 차례대로 정리한다.
   * 반환: { groups: [{group, topics:[{code,label,items:[]}], total}], byGroup: {id:[item]} }
   */
  function buildOrder(m) {
    var rnd = mulberry32(seed());
    var byTopic = {};
    m.items.forEach(function (it) {
      (byTopic[it.topic] = byTopic[it.topic] || []).push(it);
    });

    var snap = (sortMode() === 'likes') ? sortSnapshot() : null;

    var groups = [], byGroup = {};
    m.groups.forEach(function (g) {
      var total = g.topics.reduce(function (s, t) { return s + ((byTopic[t] || []).length); }, 0);
      if (total === 0) return;

      var topics = [], flat = [];
      g.topics.forEach(function (code) {
        var items = byTopic[code];
        if (!items || !items.length) return;

        // 섞기는 정렬 여부와 상관없이 항상 같은 횟수로 돌린다.
        // 그래야 두 페이지의 난수가 어긋나지 않고, 동점끼리의 차례도 같아진다.
        var ordered = shuffle(items, rnd);

        if (snap) {
          // 자바스크립트 정렬은 동점의 차례를 흩뜨리지 않는다 → 동점은 섞인 순서 그대로
          ordered = ordered.slice().sort(function (a, b) {
            return (snap[b.folder] || 0) - (snap[a.folder] || 0);
          });
        }

        topics.push({ code: code, label: (m.topics && m.topics[code]) || code, items: ordered });
        ordered.forEach(function (it) { flat.push(it); });
      });

      groups.push({ group: g, topics: topics, total: total });
      byGroup[g.id] = flat;
    });

    return { groups: groups, byGroup: byGroup };
  }

  /* ==========================================================
     2. 좋아요
     ========================================================== */

  var Likes = {
    enabled: !!LIKE_API,
    counts: {},
    _subs: [],
    _timer: null
  };

  /* --- 서버 호출. fetch 가 막히면 JSONP 로 한 번 더 시도한다 --- */

  function call(params) {
    if (!LIKE_API) return Promise.reject(new Error('no_api'));
    var qs = Object.keys(params)
      .map(function (k) { return encodeURIComponent(k) + '=' + encodeURIComponent(params[k]); })
      .join('&');

    return fetch(LIKE_API + '?' + qs, { method: 'GET' })
      .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
      .catch(function () { return jsonp(LIKE_API + '?' + qs); });
  }

  var jsonpSeq = 0;
  function jsonp(url) {
    return new Promise(function (resolve, reject) {
      var name = '__like_cb_' + (++jsonpSeq) + '_' + Date.now();
      var s = document.createElement('script');
      var done = false;

      function cleanup() {
        if (s.parentNode) s.parentNode.removeChild(s);
        try { delete w[name]; } catch (e) { w[name] = undefined; }
      }
      w[name] = function (data) { done = true; cleanup(); resolve(data); };
      s.onerror = function () { cleanup(); reject(new Error('jsonp_failed')); };
      s.src = url + '&callback=' + name;
      document.head.appendChild(s);

      setTimeout(function () {
        if (!done) { cleanup(); reject(new Error('jsonp_timeout')); }
      }, 15000);
    });
  }

  /* --- 상태 --- */

  function token() {
    try { return sessionStorage.getItem('like_token') || ''; } catch (e) { return ''; }
  }
  Likes.unlocked = function () { return !!token(); };

  Likes.alreadyLiked = function (id) {
    try { return sessionStorage.getItem('liked_' + id) === '1'; } catch (e) { return false; }
  };
  function setLiked(id, on) {
    try {
      if (on) sessionStorage.setItem('liked_' + id, '1');
      else sessionStorage.removeItem('liked_' + id);
    } catch (e) {}
  }

  Likes.countOf = function (id) { return Likes.counts[id] || 0; };

  /** 숫자가 바뀔 때마다 부르고 싶은 함수를 등록한다. */
  Likes.onChange = function (fn) { Likes._subs.push(fn); };
  function fire() { Likes._subs.forEach(function (f) { try { f(Likes.counts); } catch (e) {} }); }

  /* --- 동작 --- */

  Likes.refresh = function () {
    if (!Likes.enabled) return Promise.resolve();
    return call({ action: 'counts' })
      .then(function (r) {
        if (r && r.ok && r.counts) { Likes.counts = r.counts; fire(); }
      })
      .catch(function () { /* 조용히 넘어간다. 숫자는 다음 차례에 맞춰진다 */ });
  };

  /** 30초마다 갱신. 다른 탭을 보고 있을 때는 쉰다. */
  Likes.startPolling = function (sec) {
    if (!Likes.enabled || Likes._timer) return;
    var ms = (sec || 30) * 1000;
    Likes._timer = setInterval(function () {
      if (document.visibilityState === 'visible') Likes.refresh();
    }, ms);
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible') Likes.refresh();
    });
  };

  /** 비밀번호 확인. 맞으면 토큰을 받아 세션에 둔다. */
  Likes.unlock = function (pw) {
    if (!Likes.enabled) return Promise.resolve({ ok: false, reason: 'disabled' });
    return call({ action: 'auth', pw: pw })
      .then(function (r) {
        if (r && r.ok && r.token) {
          try { sessionStorage.setItem('like_token', r.token); } catch (e) {}
          return { ok: true };
        }
        return { ok: false, reason: (r && r.reason) || 'bad_password' };
      })
      .catch(function () { return { ok: false, reason: 'network' }; });
  };

  /**
   * 좋아요 켜기/끄기. 이미 누른 작품을 다시 누르면 취소된다.
   * 화면에는 바로 반영하고, 서버가 거절하면 되돌린다.
   */
  Likes.toggle = function (id) {
    if (!Likes.enabled) return Promise.resolve({ ok: false, reason: 'disabled' });
    if (!token()) return Promise.resolve({ ok: false, reason: 'locked' });

    var on = !Likes.alreadyLiked(id);

    setLiked(id, on);
    Likes.counts[id] = Math.max(0, (Likes.counts[id] || 0) + (on ? 1 : -1));
    fire();

    function 되돌림() {
      setLiked(id, !on);
      Likes.counts[id] = Math.max(0, (Likes.counts[id] || 0) + (on ? -1 : 1));
      fire();
    }

    return call({ action: 'like', t: token(), id: id, op: on ? 'on' : 'off' })
      .then(function (r) {
        if (r && r.ok) {
          if (typeof r.count === 'number') { Likes.counts[id] = r.count; fire(); }
          return { ok: true, on: on };
        }
        되돌림();
        if (r && r.reason === 'bad_token') { try { sessionStorage.removeItem('like_token'); } catch (e) {} }
        return { ok: false, reason: (r && r.reason) || 'failed' };
      })
      .catch(function () {
        되돌림();
        return { ok: false, reason: 'network' };
      });
  };

  Likes.안내문 =
    '마음에 드는 작품에 자유롭게 좋아요를 눌러 주세요! 작품당 한 번씩, ' +
    '여러 작품에 누를 수 있어요. 한 번 더 누르면 취소됩니다.\n' +
    '바이브코딩 꿈나무(선생님)의 희망을 짓밟는 이상한 장난은 절대 하지 말아주세요…ㅠㅠ';

  Likes.message = function (reason) {
    switch (reason) {
      case 'bad_password': return '비밀번호가 맞지 않습니다';
      case 'too_fast':     return '너무 빠릅니다. 잠시 뒤에 다시';
      case 'locked':       return '비밀번호를 먼저 입력하세요';
      case 'bad_token':    return '사용 기간이 지났습니다. 비밀번호를 다시 입력하세요';
      case 'network':      return '연결이 되지 않습니다';
      default:             return '잠시 뒤에 다시 시도해 주세요';
    }
  };

  w.GalleryCommon = {
    buildOrder: buildOrder, seed: seed, Likes: Likes,
    sortMode: sortMode, setSortMode: setSortMode
  };

})(window);

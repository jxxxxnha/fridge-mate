/*
 * 01 홈 문에 붙는 자석을 매일 바꾸기
 *
 * 규칙
 *  - 숫자 자석(assets/magnets/numbers)은 날짜에만 쓴다. 여기서는 고르지 않는다.
 *  - 포스트잇(오늘 먹을 것 메모, 폴라로이드)에는 알파벳 소문자 자석 26개 + 과일·채소 자석 23개 중에서 고른다.
 *  - 대문자 자석은 쓰지 않는다.
 *  - 같은 날에는 몇 번을 열어도 같은 자석 (날짜로 정해짐). 자정(기기 시간)이 지나면 바뀐다.
 *  - 어제와 오늘 자석이 겹치지 않는다. 한 화면의 두 자석도 서로 다르다.
 *  - userId 를 넣으면 사람마다 순서가 다르다 (같은 날 친구와 다른 자석).
 *
 * 브라우저: window.DailyMagnets / node: require('./daily-magnets.js')
 */
(function (root) {
  'use strict';

  var LETTERS = 'abcdefghijklmnopqrstuvwxyz'.split('');
  var PRODUCE = [
    'apple', 'banana', 'broccoli', 'carrot', 'cherry', 'corn', 'cucumber', 'eggplant', 'grape',
    'green_pepper', 'mangosteen', 'mushroom', 'mushroom_red', 'napa_cabbage', 'peach', 'pear',
    'radish', 'raspberry', 'red_pepper', 'strawberry', 'tomato', 'watermelon', 'yellow_pepper'
  ];

  // 파일 경로는 assets/magnets/ 기준
  var POOL = LETTERS.map(function (l) { return { kind: 'letter', name: l, file: 'letters/' + l + '.webp' }; })
    .concat(PRODUCE.map(function (p) { return { kind: 'produce', name: p, file: 'produce/' + p + '.webp' }; }));

  var SLOTS = ['memo', 'polaroid'];   // 홈 문에서 자석이 붙는 자리 (왼쪽 메모, 오른쪽 폴라로이드)
  var TILT = 12;                      // 자석 기울기 범위 ±12°

  function hash(str) {                // FNV-1a 32bit
    var h = 0x811c9dc5;
    for (var i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
    return h >>> 0;
  }
  function rng(seed) {                // mulberry32
    var a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      var t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function shuffled(list, seed) {
    var r = rng(seed), a = list.slice();
    for (var i = a.length - 1; i > 0; i--) { var j = Math.floor(r() * (i + 1)); var t = a[i]; a[i] = a[j]; a[j] = t; }
    return a;
  }
  // 'YYYY-MM-DD' → 1970-01-01 부터 며칠째 (시간대 영향 없이 날짜 글자만 본다)
  function dayNumber(iso) {
    var p = iso.split('-').map(Number);
    return Math.floor(Date.UTC(p[0], p[1] - 1, p[2]) / 86400000);
  }
  // 기기 시간 기준 오늘 'YYYY-MM-DD'
  function todayISO(now) {
    var d = now || new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }

  /*
   * dailyMagnets('2026-12-16', { userId: 'abc' })
   * → { memo: { kind, name, file, rotate }, polaroid: { ... } }
   * 사람마다 한 번 섞은 순서(49개)를 하루에 2칸씩 넘긴다 → 49일 동안 같은 날짜 조합이 다시 안 나온다.
   */
  function dailyMagnets(iso, opts) {
    opts = opts || {};
    var order = shuffled(POOL, hash('magnets|' + (opts.userId || '')));
    var n = dayNumber(iso || todayISO());
    var tilt = rng(hash('tilt|' + iso + '|' + (opts.userId || '')));
    var out = {};
    SLOTS.forEach(function (slot, i) {
      var m = order[(((n * SLOTS.length + i) % order.length) + order.length) % order.length];
      out[slot] = { kind: m.kind, name: m.name, file: m.file, rotate: Math.round((tilt() * 2 - 1) * TILT) + 0 };
    });
    return out;
  }

  var api = { POOL: POOL, LETTERS: LETTERS, PRODUCE: PRODUCE, dailyMagnets: dailyMagnets, todayISO: todayISO };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.DailyMagnets = api;
})(this);

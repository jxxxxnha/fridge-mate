/*
 * 냉장고 안 장면 배치 규칙 (시안 02 기준)
 * - 화면 좌표는 시안 그대로 390 x 844 기준. 실제 화면에서는 scale(s)를 곱해서 쓴다.
 * - 프레임워크와 상관없는 순수 함수. React 컴포넌트에서 그대로 불러 써도 된다.
 * - 브라우저: window.FridgeLayout / node: require('./fridge-layout.js')
 */
(function (root) {
  'use strict';

  var STAGE_W = 390;
  var STAGE_H = 844;
  var BASE = 72;            // 재료 그림 기본 크기 (px)
  var URGENT_DAYS = 2;      // 남은 날 2일 이하(지남 포함) = 임박. 팀 기준이 따로 있으면 이 값만 바꾼다
  var START = 380;          // 털기: 첫 재료가 떨어지기 시작하는 시간 (ms)
  var GAP = 48;             // 털기: 재료끼리 떨어지는 간격 (ms)

  /*
   * 칸(slot) 표. 시안 02에서 뽑은 값.
   *  cx, floor : 재료가 놓이는 가운데 x, 선반 바닥 y (그림 아래 끝이 floor에 닿는다)
   *  tx, ty    : 털기 후 이동 거리 (px)
   *  hop       : 떨어지기 전 살짝 튀어 오르는 높이 (음수 = 위로)
   *  spin, sc  : 떨어진 뒤 회전(deg), 크기 배율
   *  z         : 떨어진 뒤 겹치는 순서
   *  k         : 떨어지는 순서 (작을수록 먼저. 아래 칸부터 떨어진다)
   *  du        : 떨어지는 데 걸리는 시간 (ms)
   * fridge 배열 순서 = 채우는 순서 (눈높이 가운데 칸부터)
   */
  var SLOTS = {
    freezer: [
      { id: 'F1', cx: 92,  floor: 216, tx: 4,    ty: 346, hop: -20, spin: -10, sc: 0.875, z: 4, k: 11, du: 873 },
      { id: 'F2', cx: 196, floor: 216, tx: -36,  ty: 344, hop: -20, spin: 14,  sc: 0.878, z: 4, k: 12, du: 872 },
      { id: 'F3', cx: 298, floor: 216, tx: -6,   ty: 347, hop: -20, spin: -18, sc: 0.891, z: 4, k: 13, du: 874 }
    ],
    fridge: [
      // 선반 A (눈높이, 임박 재료가 먼저 앉는 줄)
      { id: 'A2', cx: 160, floor: 373, tx: 28,   ty: 255, hop: -20, spin: 35,  sc: 0.893, z: 7, k: 8,  du: 828 },
      { id: 'A3', cx: 242, floor: 373, tx: 24,   ty: 253, hop: -20, spin: 100, sc: 0.893, z: 7, k: 9,  du: 826 },
      { id: 'A1', cx: 78,  floor: 371, tx: 34,   ty: 253, hop: -20, spin: 12,  sc: 0.909, z: 7, k: 7,  du: 826 },
      { id: 'A4', cx: 322, floor: 370, tx: 12,   ty: 250, hop: -20, spin: 30,  sc: 0.94,  z: 6, k: 10, du: 825 },
      // 선반 B
      { id: 'B1', cx: 78,  floor: 512, tx: 148,  ty: 46,  hop: -30, spin: 0,   sc: 0.875, z: 4, k: 3,  du: 723 },
      { id: 'B2', cx: 160, floor: 511, tx: -114, ty: 111, hop: -30, spin: 25,  sc: 0.897, z: 6, k: 4,  du: 756 },
      { id: 'B3', cx: 242, floor: 512, tx: -6,   ty: 76,  hop: -30, spin: -20, sc: 0.912, z: 5, k: 5,  du: 738 },
      { id: 'B4', cx: 322, floor: 512, tx: 22,   ty: 56,  hop: -30, spin: 16,  sc: 0.855, z: 4, k: 6,  du: 728 },
      // 선반 C (맨 아래)
      { id: 'C1', cx: 64,  floor: 624, tx: 6,    ty: -34, hop: -30, spin: 30,  sc: 0.919, z: 5, k: 0,  du: 717 },
      { id: 'C2', cx: 138, floor: 624, tx: 168,  ty: -32, hop: -30, spin: -15, sc: 0.909, z: 5, k: 1,  du: 716 },
      { id: 'C3', cx: 284, floor: 624, tx: -124, ty: -40, hop: -30, spin: 40,  sc: 0.769, z: 5, k: 2,  du: 720 }
    ]
  };

  /*
   * 재료별 그림 정보 (선택). 없으면 scale 1, rotate 0.
   * scale: 기본 크기(72) 대비 배율. rotate: 선반에 놓인 기울기(deg).
   * 시안에 나온 재료만 적었다. 새 재료는 file만 넣어도 된다.
   */
  var CATALOG = {
    tofu:        { file: 'tofu.webp',        scale: 0.92, rotate: -6 },
    enoki:       { file: 'enoki.webp',       scale: 1.17, rotate: -14 },
    zucchini:    { file: 'zucchini.webp',    scale: 1.17, rotate: -30 },
    egg:         { file: 'egg.webp',         scale: 0.7,  rotate: 8 },
    kimchi:      { file: 'kimchi.webp',      scale: 1.1,  rotate: 0 },
    tomato:      { file: 'tomato.webp',      scale: 0.8,  rotate: -8 },
    potato:      { file: 'potato.webp',      scale: 0.86, rotate: -12 },
    onion:       { file: 'onion.webp',       scale: 0.92, rotate: 6 },
    spinach:     { file: 'spinach.webp',     scale: 1.1,  rotate: 10 },
    broccoli:    { file: 'broccoli.webp',    scale: 1.05, rotate: -4 },
    green_onion: { file: 'green_onion.webp', scale: 1.6,  rotate: 45 },
    pork_belly:  { file: 'pork_belly.webp',  scale: 1.1,  rotate: -6 },
    beef:        { file: 'beef.webp',        scale: 1.03, rotate: 8 },
    anchovy:     { file: 'anchovy.webp',     scale: 0.9,  rotate: 0 }
  };

  function isUrgent(daysLeft) {
    return daysLeft !== null && daysLeft !== undefined && daysLeft <= URGENT_DAYS;
  }

  function dayLabel(daysLeft) {
    if (daysLeft === null || daysLeft === undefined) return '소비기한 모름';
    if (daysLeft < 0) return (-daysLeft) + '일 지남';
    if (daysLeft === 0) return '오늘까지';
    return daysLeft + '일 남음';
  }

  function byDays(a, b) {
    var x = a.daysLeft === null || a.daysLeft === undefined ? 9999 : a.daysLeft;
    var y = b.daysLeft === null || b.daysLeft === undefined ? 9999 : b.daysLeft;
    return x - y;
  }

  /*
   * items: [{ id, name, key, storage: 'fridge' | 'freezer' | 'room', daysLeft: number | null }]
   *   key  : CATALOG 키 (그림 파일 찾기용). 그림이 없으면 placed[i].image 가 null → 대체 모양을 그린다
   * 반환: { items: placed[], counts, endAt }
   *   placed: { ...item, slot, x, y, w, r, urgent, tag, image, pour: { tx, ty, hop, spin, sc, z, du, delay } }
   *   좌표는 전부 390 x 844 기준 (scale 곱하기 전)
   */
  function layoutFridge(items, opts) {
    opts = opts || {};
    var catalog = opts.catalog || CATALOG;
    var list = items || [];

    var freezer = list.filter(function (i) { return i.storage === 'freezer'; }).sort(byDays);
    var fridge = list.filter(function (i) { return i.storage === 'fridge'; }).sort(function (a, b) {
      var u = (isUrgent(b.daysLeft) ? 1 : 0) - (isUrgent(a.daysLeft) ? 1 : 0);
      return u !== 0 ? u : byDays(a, b);
    });

    var placed = [];
    function put(group, slots) {
      group.slice(0, slots.length).forEach(function (it, i) {
        var s = slots[i];
        var c = catalog[it.key] || {};
        var w = Math.round(BASE * (c.scale || 1));
        var urgent = isUrgent(it.daysLeft);
        placed.push(Object.assign({}, it, {
          slot: s.id,
          x: Math.round(s.cx - w / 2),
          y: s.floor - w,
          w: w,
          r: c.rotate || 0,
          urgent: urgent,
          tag: urgent ? dayLabel(it.daysLeft) : '',
          image: c.file || null,
          pour: { tx: s.tx, ty: s.ty, hop: s.hop, spin: s.spin, sc: s.sc, z: s.z, du: s.du, k: s.k, delay: 0 }
        }));
      });
    }
    put(freezer, SLOTS.freezer);
    put(fridge, SLOTS.fridge);

    // 떨어지는 순서: 칸의 k 순서대로 START + 순위 * GAP
    var order = placed.map(function (p, i) { return i; }).sort(function (a, b) { return placed[a].pour.k - placed[b].pour.k; });
    order.forEach(function (idx, rank) { placed[idx].pour.delay = START + rank * GAP; });

    var endAt = 0;
    placed.forEach(function (p) { endAt = Math.max(endAt, p.pour.delay + p.pour.du); });
    if (placed.length) endAt += 120; // 마지막 재료가 멈추고 잠깐 뒤에 완료 창

    var shown = list.filter(function (i) { return i.storage !== 'room'; });
    return {
      items: placed,
      counts: {
        fridge: fridge.length,
        freezer: freezer.length,
        urgent: shown.filter(function (i) { return isUrgent(i.daysLeft); }).length,
        hiddenFridge: Math.max(0, fridge.length - SLOTS.fridge.length),
        hiddenFreezer: Math.max(0, freezer.length - SLOTS.freezer.length)
      },
      endAt: endAt
    };
  }

  /* 화면 크기에 맞춘 배율. 장면 전체(390 x 844)가 보이도록 작은 쪽에 맞춘다 */
  function stageScale(width, height) {
    return Math.min(width / STAGE_W, height / STAGE_H);
  }

  var api = {
    STAGE_W: STAGE_W, STAGE_H: STAGE_H, BASE: BASE, URGENT_DAYS: URGENT_DAYS, START: START, GAP: GAP,
    SLOTS: SLOTS, CATALOG: CATALOG,
    isUrgent: isUrgent, dayLabel: dayLabel, layoutFridge: layoutFridge, stageScale: stageScale
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.FridgeLayout = api;
})(this);

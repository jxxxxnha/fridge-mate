// 홈 [냉장고 열기]를 누르면 냉장고 문이 열리며 냉장고 안(/fridge)이 보이는 움직임 (DESIGN-5, 시안 01 → 02).
// 홈의 문 화면([data-door-stage])을 그대로 복사해 위 문(냉동)과 아래 문(냉장)으로 자르고, 왼쪽 경첩으로 연다.
// 복사한 문은 body 맨 끝에 따로 두어서 홈이 냉장고 안으로 바뀌는 동안에도 그대로 보인다 (모양과 시간은 globals.css의 fm-doors).
// 냉장고 안이 준비되면(markSceneReady, scene-pager.tsx) 연다. 데이터가 늦어도 1초 뒤에는 연다.
// 움직임 줄이기를 켠 사용자에게는 문을 덮지 않고 바로 냉장고 안을 보여 준다

/**
 * 시안 그림(390 × 844)에서 위 문과 아래 문이 나뉘는 높이. 문 그림(door-closed.webp)의 문 틈 가운데다.
 * 시안 v7 홈은 문 그림을 조금 키워 깔아서 문 틈이 326(시안 fridge-motion.css의 .fm-door.top)에서 344로 내려왔다
 */
const DOOR_SPLIT = 344;
const PICTURE_WIDTH = 390;
const PICTURE_HEIGHT = 844;
/** 문이 닫힌 채 보이는 가장 짧은 시간 (시안 250ms) */
const MIN_CLOSED_MS = 250;
/** 냉장고 안 준비를 기다리는 가장 긴 시간 */
const MAX_CLOSED_MS = 1000;
/** 열기 시작해서 두 문이 다 사라질 때까지 (시안 1050ms) */
const OPEN_MS = 1050;
/** 문으로 들어왔다는 표시가 유효한 시간. 그사이 냉장고 안이 뜨지 않으면(오류 화면 등) 버린다 */
const ENTRY_TTL_MS = 3000;

let entryAt = Number.NEGATIVE_INFINITY;
let current: { doors: HTMLElement; onReady: () => void; stop: () => void } | null = null;

/**
 * 위 문과 아래 문이 나뉘는 높이(px, 문 화면 위끝에서 잰다).
 * 문 그림은 화면을 꽉 채우도록(object-cover) 가운데 기준으로 늘어나서, 늘어난 배율 k와 위로 잘려 나간 길이를 같이 계산한다
 */
export function doorSplitY(width: number, height: number): number {
  const k = Math.max(width / PICTURE_WIDTH, height / PICTURE_HEIGHT);
  return (height - PICTURE_HEIGHT * k) / 2 + DOOR_SPLIT * k;
}

/** 홈 [냉장고 열기]를 누를 때 부른다 (open-fridge-button.tsx). 문을 복사해 덮고, 냉장고 안이 준비되면 연다 */
export function startDoorOpening(): void {
  entryAt = performance.now();
  removeDoors();
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  // 숨겨 둔 화면(Activity)에도 같은 표시가 남아 있을 수 있어서 지금 보이는 것을 고른다
  const stage = findVisible("[data-door-stage]");
  if (!stage) return;

  const rect = stage.getBoundingClientRect();
  const split = doorSplitY(rect.width, rect.height);
  const doors = document.createElement("div");
  doors.className = "fm-doors";
  // 보여 주기만 하는 복사본이다. 화면 읽기 프로그램은 읽지 않는다
  doors.setAttribute("aria-hidden", "true");
  doors.append(
    doorHalf(stage, rect, 0, split, "fm-door"),
    doorHalf(stage, rect, split, rect.height - split, "fm-door fm-door-bottom"),
  );
  const button = findVisible("[data-open-fridge]");
  if (button) doors.append(copyButton(button));
  document.body.append(doors);

  const startedAt = performance.now();
  let opened = false;
  const open = () => {
    if (opened || current?.doors !== doors) return;
    opened = true;
    doors.classList.add("is-open");
    window.setTimeout(() => removeDoors(doors), OPEN_MS);
  };
  // 문이 닫혀 있는 동안 문을 누르면 문이 받아서 아무 일도 없다 (globals.css의 .fm-doors). 두 번 눌러도 뒤의 [냉장고 털기]가 눌리지 않는다.
  // 문 위에 있는 탭 바나 + 버튼을 누르거나 뒤로 가면, 다른 화면 위로 문이 열리지 않게 문을 바로 치운다
  const onClick = (event: MouseEvent) => {
    if (!(event.target instanceof Node && doors.contains(event.target))) removeDoors(doors);
  };
  const onPopState = () => removeDoors(doors);
  document.addEventListener("click", onClick, true);
  window.addEventListener("popstate", onPopState);
  current = {
    doors,
    // 데이터가 아주 빨리 와도 닫힌 문을 잠깐 보여 준 뒤 연다
    onReady: () => window.setTimeout(open, Math.max(0, MIN_CLOSED_MS - (performance.now() - startedAt))),
    stop: () => {
      document.removeEventListener("click", onClick, true);
      window.removeEventListener("popstate", onPopState);
    },
  };
  window.setTimeout(open, MAX_CLOSED_MS);
}

/** 냉장고 안이 다 그려지면 부른다 (scene-pager.tsx). 문이 닫혀 있으면 연다 */
export function markSceneReady(): void {
  current?.onReady();
}

/** 방금 문으로 들어왔는지. 한 번 읽으면 지운다. 문으로 들어오면 늘 첫 장을 보여 준다 */
export function takeDoorEntry(): boolean {
  const fresh = performance.now() - entryAt < ENTRY_TTL_MS;
  entryAt = Number.NEGATIVE_INFINITY;
  return fresh;
}

function findVisible(selector: string): HTMLElement | null {
  for (const element of document.querySelectorAll<HTMLElement>(selector)) {
    const rect = element.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) return element;
  }
  return null;
}

/** 문 화면을 복사해 top부터 height만큼만 보이게 자른 문 한 짝 */
function doorHalf(stage: HTMLElement, rect: DOMRect, top: number, height: number, className: string): HTMLElement {
  const door = document.createElement("div");
  door.className = className;
  Object.assign(door.style, {
    left: `${rect.left}px`,
    top: `${rect.top + top}px`,
    width: `${rect.width}px`,
    height: `${height}px`,
  });
  const copy = stage.cloneNode(true) as HTMLElement;
  copy.removeAttribute("data-door-stage");
  for (const element of copy.querySelectorAll("[id]")) element.removeAttribute("id");
  // 복사한 홈의 링크로 포커스가 가지 않게 한다. 누름은 그 아래의 문 한 짝이 받는다
  copy.inert = true;
  // 원래 문은 화면에 고정(fixed)돼 있다. 복사본은 자른 문 안에서 원래 자리에 오게 옮긴다
  Object.assign(copy.style, {
    position: "absolute",
    inset: "auto",
    left: "0",
    top: `${-top}px`,
    width: `${rect.width}px`,
    height: `${rect.height}px`,
    maxWidth: "none",
    margin: "0",
  });
  door.append(copy);
  return door;
}

/** [냉장고 열기]를 복사해 같은 자리에 둔다. 문이 열리기 시작하면 사라진다 */
function copyButton(button: HTMLElement): HTMLElement {
  const rect = button.getBoundingClientRect();
  const copy = button.cloneNode(true) as HTMLElement;
  copy.removeAttribute("data-open-fridge");
  copy.removeAttribute("href");
  copy.inert = true;
  copy.classList.add("fm-door-button");
  // 원래 버튼은 가운데 맞춤(-translate-x-1/2)과 바닥 기준 자리를 쓴다. 복사본은 화면에서 잰 자리에 그대로 둔다
  Object.assign(copy.style, {
    left: `${rect.left}px`,
    top: `${rect.top}px`,
    bottom: "auto",
    width: `${rect.width}px`,
    height: `${rect.height}px`,
    translate: "none",
  });
  return copy;
}

function removeDoors(doors?: HTMLElement): void {
  if (!current || (doors && current.doors !== doors)) return;
  current.stop();
  current.doors.remove();
  current = null;
}

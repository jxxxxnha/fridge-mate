/** 가짜 navigator.locks. 한 브라우저의 모든 탭이 하나를 같이 쓴다. 이름이 다른 잠금은 서로 기다리지 않는다 */
export function createLocks() {
  const locks = new Map();
  return {
    request: (name, ...rest) => {
      if (!locks.has(name)) locks.set(name, createLock());
      const work = rest.pop();
      return locks.get(name)(rest[0] ?? {}, work);
    },
  };
}

function createLock() {
  /** 지금 쥐고 있는 것들의 mode */
  const held = [];
  const queue = [];
  const free = (mode) => held.length === 0 || (mode === "shared" && held.every((other) => other === "shared"));

  async function hold(mode, work) {
    held.push(mode);
    try {
      return await work({ mode });
    } finally {
      held.splice(held.indexOf(mode), 1);
      while (queue.length > 0 && free(queue[0].mode)) queue.shift().start();
    }
  }

  return async ({ mode = "exclusive", ifAvailable = false }, work) => {
    if (queue.length === 0 && free(mode)) return hold(mode, work);
    if (ifAvailable) return work(null);
    return new Promise((resolve, reject) => {
      queue.push({ mode, start: () => void hold(mode, work).then(resolve, reject) });
    });
  };
}

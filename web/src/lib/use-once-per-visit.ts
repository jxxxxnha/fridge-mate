import { useCallback, useLayoutEffect, useRef } from "react";

/**
 * 링크를 누른 기록이 한 번만 남게 한다 (LOG-3).
 * 다음 화면이 뜨기 전에 여러 번 누르면 처음만 true다. 화면을 떠났다가 돌아오면 다시 true가 된다.
 */
export function useOncePerVisit(): () => boolean {
  const done = useRef(false);

  // 다른 화면으로 가도 Next.js가 이 화면을 숨겨 두고 상태를 남긴다 (Cache Components의 Activity).
  // 숨길 때도 이 정리 함수는 돈다
  useLayoutEffect(() => {
    return () => {
      done.current = false;
    };
  }, []);

  return useCallback(() => {
    if (done.current) return false;
    done.current = true;
    return true;
  }, []);
}

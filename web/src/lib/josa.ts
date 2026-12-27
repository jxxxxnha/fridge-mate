// 이름 뒤에 붙는 조사를 받침에 맞춘다. "생강을", "양파를", "콩나물로", "생강으로"

const FORMS = {
  "을/를": ["을", "를"],
  "으로/로": ["으로", "로"],
} as const;

const RIEUL = 8;

export function withJosa(name: string, josa: keyof typeof FORMS): string {
  const [closed, open] = FORMS[josa];
  const code = name.charCodeAt(name.length - 1) - 0xac00;
  // 한글이 아닌 글자로 끝나면 받침이 없는 것으로 본다
  const final = code >= 0 && code < 11172 ? code % 28 : 0;
  // ㄹ 받침 뒤에는 "으로"가 아니라 "로"가 붙는다
  const usesOpen = final === 0 || (josa === "으로/로" && final === RIEUL);
  return `${name}${usesOpen ? open : closed}`;
}

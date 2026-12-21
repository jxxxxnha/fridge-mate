// 글자 복사 (NOTI-6). 화면 코드에서만 쓴다.

/**
 * 복사했으면 true. 버튼의 누름 처리 안에서 부르고, 그 버튼을 넘긴다.
 * 카카오톡 같은 앱 안의 브라우저는 새 복사 기능을 막아 두기도 해서, 안 되면 글자를 선택해서 복사하는 옛 방식으로 한 번 더 한다.
 */
export async function copyText(text: string, button: HTMLElement): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return copyBySelecting(text, button);
  }
}

function copyBySelecting(text: string, button: HTMLElement): boolean {
  const area = document.createElement("textarea");
  area.value = text;
  // 휴대폰 키보드가 올라오지 않게 한다
  area.readOnly = true;
  area.setAttribute("aria-hidden", "true");
  area.className = "fixed top-0 left-0 opacity-0";
  // 아래에서 올라온 창 안에서는 창 밖을 선택할 수 없어서 버튼 옆에 둔다
  button.after(area);
  area.select();
  // 아이폰은 select()만으로 선택되지 않을 때가 있다
  area.setSelectionRange(0, text.length);
  try {
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    area.remove();
    button.focus();
  }
}

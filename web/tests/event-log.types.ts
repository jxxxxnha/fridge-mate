import type { EventLog } from "../src/lib/event-log"

const opened: EventLog = { event_name: "app_opened", properties: {} }
void opened

// @ts-expect-error LOG-1 목록 밖의 이름은 컴파일되지 않는다.
const unknownEvent: EventLog = { event_name: "made_up", properties: {} }
void unknownEvent

// @ts-expect-error 이름에 맞지 않는 properties는 컴파일되지 않는다.
const wrongProperties: EventLog = { event_name: "recipe_clicked", properties: {} }
void wrongProperties

// @ts-expect-error 요리 완료는 complete_cooking DB 함수만 기록한다.
const duplicateCooking: EventLog = { event_name: "cooking_completed", properties: {} }
void duplicateCooking

// @ts-expect-error 레시피 클릭은 들어온 목록(entry)을 같이 남긴다.
const noEntry: EventLog = { event_name: "recipe_clicked", properties: { recipe_id: 1 } }
void noEntry

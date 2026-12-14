import type { EventLog } from "../src/lib/event-log"

const opened: EventLog = { event_name: "app_opened", properties: {} }
void opened

// @ts-expect-error LOG-1 목록 밖의 이름은 컴파일되지 않는다.
const unknownEvent: EventLog = { event_name: "made_up", properties: {} }
void unknownEvent

// @ts-expect-error 이름에 맞지 않는 properties는 컴파일되지 않는다.
const wrongProperties: EventLog = { event_name: "recipe_clicked", properties: {} }
void wrongProperties

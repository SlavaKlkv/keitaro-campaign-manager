/** Технические префиксы Pydantic v2 в msg кастомных валидаторов. */
const PYDANTIC_MSG_PREFIXES = ["Value error, ", "Assertion failed, "] as const;

/** Убирает префикс Pydantic из текста ошибки валидации для показа в UI. */
export function humanizeValidationMsg(msg: string): string {
  for (const prefix of PYDANTIC_MSG_PREFIXES) {
    if (msg.startsWith(prefix)) {
      return msg.slice(prefix.length);
    }
  }
  return msg;
}

export class ApiError extends Error {
  status: number;
  code?: string;
  requestId?: string;

  constructor(
    message: string,
    status: number,
    code?: string,
    requestId?: string,
  ) {
    super(message);
    this.status = status;
    this.code = code;
    this.requestId = requestId;
  }
}

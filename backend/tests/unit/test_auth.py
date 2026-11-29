"""Проверки Basic Auth с UTF-8 и некорректными заголовками."""

import base64

from pydantic import SecretStr

from app.auth import verify_basic_auth_header
from app.config import Settings


def test_unicode_basic_auth_credentials() -> None:
    """Неверные и корректные Unicode-пароли возвращают результат вместо HTTP 500."""
    settings = Settings(auth_username="оператор", auth_password=SecretStr("пароль"))
    for raw, expected in (("оператор:пароль", "оператор"), ("оператор:ошибка", None), ("чужой:пароль", None)):
        header = "Basic " + base64.b64encode(raw.encode()).decode()
        assert verify_basic_auth_header(header, settings) == expected

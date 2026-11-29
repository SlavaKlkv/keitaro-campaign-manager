"""Контракты API: validation."""


def _normalize_country_list(values: list[str]) -> list[str]:
    """Нормализует список двухбуквенных ISO-кодов стран без дубликатов."""
    cleaned: list[str] = []
    seen: set[str] = set()
    for val in values:
        code = val.strip().upper()
        if len(code) != 2 or not code.isalpha():
            raise ValueError(f"Некорректный GEO-код '{val}': требуется 2 латинские буквы")
        if code not in seen:
            seen.add(code)
            cleaned.append(code)
    return cleaned

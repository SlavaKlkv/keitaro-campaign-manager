"""Общие операции Keitaro: публичные импорты сохраняют совместимость со старым модулем."""

from app.services.keitaro_ops.campaigns import (
    apply_campaign_name_prefix,
    create_standard_campaign_with_streams,
    fetch_all_campaigns,
    find_catalog_row,
    rollback_created_campaign,
    to_campaign_summary,
)
from app.services.keitaro_ops.primitives import (
    escape_like,
    gather_bounded,
    parse_optional_float,
    parse_optional_int,
    safe_int,
    sanitize_csv_cell,
)
from app.services.keitaro_ops.streams import (
    build_stream_info,
    build_updated_country_filters,
    extract_country_codes,
    normalize_stream_offers,
)

__all__ = [
    "apply_campaign_name_prefix",
    "build_stream_info",
    "build_updated_country_filters",
    "create_standard_campaign_with_streams",
    "escape_like",
    "extract_country_codes",
    "fetch_all_campaigns",
    "find_catalog_row",
    "gather_bounded",
    "normalize_stream_offers",
    "parse_optional_float",
    "parse_optional_int",
    "rollback_created_campaign",
    "safe_int",
    "sanitize_csv_cell",
    "to_campaign_summary",
]

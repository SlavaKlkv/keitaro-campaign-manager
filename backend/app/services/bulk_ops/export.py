"""Массовые операции: export."""

import csv
import io
import json
from typing import Any, Literal

from fastapi import Response

from app.exceptions import ValidationAppError
from app.keitaro import KeitaroClientProtocol, KeitaroError
from app.keitaro_helpers import extract_rows
from app.services.keitaro_ops import (
    extract_country_codes,
    fetch_all_campaigns,
    gather_bounded,
    sanitize_csv_cell,
)


def _parse_campaign_ids_param(campaign_ids: str | None) -> set[int] | None:
    """Разбирает строку campaign_ids через запятую и отклоняет нечисловые значения."""
    if not campaign_ids or not campaign_ids.strip():
        return None
    parsed: set[int] = set()
    invalid: list[str] = []
    for raw_part in campaign_ids.split(","):
        part = raw_part.strip()
        if not part:
            continue
        if not part.isdigit() or int(part) <= 0:
            invalid.append(part)
        else:
            parsed.add(int(part))
    if invalid:
        raise ValidationAppError(f"Некорректные ID кампаний в campaign_ids: {', '.join(invalid)}")
    return parsed or None


async def export_campaigns_service(
    fmt: Literal["json", "csv"], campaign_ids: str | None, client: KeitaroClientProtocol
) -> Response:
    """Экспортирует конфигурации кампаний и их потоков в JSON или CSV (бэкап/перенос)."""
    allowed_ids = _parse_campaign_ids_param(campaign_ids)
    all_campaigns = await fetch_all_campaigns(client)
    campaigns = [row for row in all_campaigns if allowed_ids is None or int(row["id"]) in allowed_ids]

    async def _fetch_streams_for_export(cmp_row: dict[str, Any]) -> dict[str, Any]:
        cid = int(cmp_row["id"])
        try:
            streams_raw = await client.list_campaign_streams(cid)
            streams = extract_rows(streams_raw)
        except KeitaroError:
            streams = []
        return {"campaign": cmp_row, "streams": streams}

    exported = await gather_bounded([_fetch_streams_for_export(c) for c in campaigns], limit=8)
    if fmt == "json":
        content = json.dumps(exported, ensure_ascii=False, indent=2)
        return Response(
            content=content,
            media_type="application/json; charset=utf-8",
            headers={"Content-Disposition": 'attachment; filename="keitaro-campaigns-export.json"'},
        )
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(
        [
            "campaign_id",
            "campaign_name",
            "alias",
            "state",
            "domain",
            "group",
            "stream_id",
            "stream_name",
            "schema",
            "countries",
            "redirect_url",
            "offers",
        ]
    )
    for entry in exported:
        cmp_row = entry["campaign"]
        streams = entry["streams"] or [{}]
        for st in streams:
            countries = ",".join(extract_country_codes(st)) if isinstance(st, dict) and st else ""
            raw_offers = st.get("offers") if isinstance(st, dict) else None
            offers_str = (
                ";".join(
                    f"{o.get('offer_id')}:{o.get('share', 0)}%"
                    for o in raw_offers
                    if isinstance(o, dict) and o.get("offer_id") is not None
                )
                if isinstance(raw_offers, list)
                else ""
            )
            writer.writerow(
                [
                    sanitize_csv_cell(cmp_row.get("id", "")),
                    sanitize_csv_cell(cmp_row.get("name", "")),
                    sanitize_csv_cell(cmp_row.get("alias", "")),
                    sanitize_csv_cell(cmp_row.get("state", "")),
                    sanitize_csv_cell(cmp_row.get("domain", "")),
                    sanitize_csv_cell(cmp_row.get("group", "")),
                    sanitize_csv_cell(st.get("id", "") if isinstance(st, dict) else ""),
                    sanitize_csv_cell(st.get("name", "") if isinstance(st, dict) else ""),
                    sanitize_csv_cell(st.get("schema", "") if isinstance(st, dict) else ""),
                    sanitize_csv_cell(countries),
                    sanitize_csv_cell(st.get("action_payload", "") if isinstance(st, dict) else ""),
                    sanitize_csv_cell(offers_str),
                ]
            )
    return Response(
        content=buf.getvalue(),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": 'attachment; filename="keitaro-campaigns-export.csv"'},
    )

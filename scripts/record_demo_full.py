"""Запись полного 3-минутного демо-скринкaста KT Studio в docs/assets/demo-full.mp4.

Переиспользует механику курсора macOS и плавного ведения из
``scripts/record_demo.py``, расширяя сценарий на все разделы приложения:
темы оформления, создание одной кампании, редактор потоков, пакетное создание,
клонирование по GEO, все вкладки пакетных операций, справочники и журнал.
"""

from __future__ import annotations

import json
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import time
import urllib.error
import urllib.request

from playwright.sync_api import sync_playwright  # pyright: ignore[reportMissingImports]
from record_demo import (
    API_URL,
    BASE_URL,
    CURSOR_LAYER_JS,
    ROOT,
    VIEWPORT,
    Recorder,
    cursor_assets,
)

OUTPUT_FULL_MP4 = ROOT / "docs" / "assets" / "demo-full.mp4"


def cleanup_campaign(campaign_id: int) -> None:
    """Отключает демонстрационную кампанию после записи с передачей ревизии If-Match."""
    try:
        with urllib.request.urlopen(
            f"{API_URL}/api/v1/campaigns/{campaign_id}/streams",
            timeout=15,
        ) as resp:
            revision = json.loads(resp.read().decode()).get("revision")
        headers = {"Content-Type": "application/json"}
        if revision:
            headers["If-Match"] = revision
        req = urllib.request.Request(
            f"{API_URL}/api/v1/campaigns/{campaign_id}/disable",
            method="POST",
            data=b"{}",
            headers=headers,
        )
        with urllib.request.urlopen(req, timeout=15) as resp:
            print(f"Cleanup DISABLE /api/v1/campaigns/{campaign_id}: {resp.status}")
    except urllib.error.HTTPError as exc:
        print(f"Cleanup warning for #{campaign_id}: HTTP {exc.code}")


def convert_webm_to_mp4(webm_path: Path, mp4_path: Path, trim_start: float = 0.0) -> None:
    """Конвертирует запись Playwright WebM в MP4 (H.264, yuv420p, faststart)."""
    mp4_path.parent.mkdir(parents=True, exist_ok=True)
    cmd = ["ffmpeg", "-y", "-i", str(webm_path)]
    if trim_start > 0:
        cmd.extend(["-ss", f"{trim_start:.2f}"])
    cmd.extend(
        [
            "-c:v",
            "libx264",
            "-pix_fmt",
            "yuv420p",
            "-preset",
            "medium",
            "-crf",
            "22",
            "-movflags",
            "+faststart",
            str(mp4_path),
        ]
    )
    subprocess.run(cmd, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)


def smooth_scroll(rec: Recorder, delta: float, step: int = 20, wait: int = 20) -> None:
    """Плавно прокручивает страницу с естественным темпом."""
    rec._wheel_by(delta, step=step, wait=wait)


def scroll_to_top(rec: Recorder) -> None:
    """Плавно возвращает прокрутку к началу страницы."""
    current_y = rec.page.evaluate("() => window.scrollY")
    if current_y > 10:
        smooth_scroll(rec, -float(current_y), step=24, wait=16)


def main() -> None:
    """Записывает полный ~3-минутный обзор функционала KT Studio в docs/assets/demo-full.mp4."""
    assets = cursor_assets()
    init_cursor_script = f"({CURSOR_LAYER_JS})({json.dumps(assets)});"

    tmp_dir = Path(tempfile.mkdtemp(prefix="kcm-demo-full-"))
    created_campaign_id: int | None = None

    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True)
            context = browser.new_context(
                viewport=VIEWPORT,
                color_scheme="dark",
                record_video_dir=str(tmp_dir),
                record_video_size=VIEWPORT,
            )
            context.add_init_script(init_cursor_script)
            page = context.new_page()
            recording_started = time.monotonic()
            rec = Recorder(page)

            # 1. Старт и переключение тем оформления (1.0s → 1.0s → 0.8s)
            page.goto(BASE_URL, wait_until="networkidle")
            page.locator('[aria-label="API: ok · DB: ok"]').wait_for(timeout=15000)
            page.locator('button[type="submit"]:not(:disabled)').wait_for(timeout=20000)
            page.wait_for_timeout(150)
            trim_start = max(0.0, time.monotonic() - recording_started)

            rec.pointer(640, 340)
            rec.pause(1.0)
            rec.click(page.locator('button[aria-label="Светлая тема"]'), pause_after=1.0)
            rec.click(page.locator('button[aria-label="Системная тема"]'), pause_after=0.8)

            # 2. Создать → «Одна кампания»
            campaign_name = f"test_kulikov_full_{int(time.time()) % 100000}"
            rec.type_text(
                page.locator("#cmp-name"),
                campaign_name,
                delay=45,
                pause_after=0.6,
            )
            rec.click(
                page.locator(".geo-chips button", has_text="AU"),
                settle=0.16,
                pause_after=0.7,
            )

            rec.type_text(page.locator("#cmp-offer"), "18001", delay=48, pause_after=0.6)
            first_offer = page.locator(".autocomplete-list .autocomplete-item").first
            first_offer.wait_for(timeout=10000)
            rec.click(first_offer, pause_after=0.9)

            smooth_scroll(rec, 180)
            rec.pause(0.9)

            rec.click(
                page.get_by_role("button", name="Создать кампанию"),
                settle=0.18,
                pause_after=0.2,
            )

            result_heading = page.locator(".result-card h2")
            result_heading.wait_for(timeout=25000)
            match = re.search(r"#(\d+)", result_heading.inner_text())
            if match:
                created_campaign_id = int(match.group(1))
            rec.pause(1.8)

            rec.click(
                page.get_by_role("button", name="Открыть в редакторе"),
                settle=0.16,
                pause_after=0.6,
            )

            # 3. Редактор кампании: потоки, доли, Pin, PUSH TO KT, REMOVE/BRING BACK/CANCEL
            page.locator("input.share-input:not(:disabled)").first.wait_for(timeout=20000)
            rec.pause(1.4)

            add_input = page.locator('input[aria-label="Поиск оффера для добавления в поток"]')
            add_btn = page.get_by_role("button", name="ADD", exact=True)
            for offer_code in ("18002", "18003"):
                rec.type_text(add_input, offer_code, delay=42, pause_after=0.5)
                item = page.locator(".autocomplete-list .autocomplete-item").first
                item.wait_for(timeout=5000)
                rec.click(item, settle=0.14, pause_after=0.5)
                rec.click(add_btn, settle=0.14, pause_after=1.1)

            share_inputs = page.locator("input.share-input:not(:disabled)")
            rec.type_text(share_inputs.nth(2), "25", delay=55, pause_after=0.6)
            rec.click(
                page.locator("button.pin-btn:not(:disabled)").nth(2),
                settle=0.14,
                pause_after=1.2,
            )

            rec.click(
                page.get_by_role("button", name="PUSH TO KT"),
                settle=0.16,
                pause_after=0.2,
            )
            page.get_by_text("Изменения сохранены в Keitaro").wait_for(timeout=20000)
            rec.pause(1.8)

            # REMOVE → BRING BACK → REMOVE → CANCEL
            rec.click(
                page.get_by_role("button", name="REMOVE", exact=True).nth(2),
                settle=0.14,
                pause_after=1.3,
            )
            rec.click(
                page.get_by_role("button", name="BRING BACK", exact=True).first,
                settle=0.14,
                pause_after=1.2,
            )
            rec.click(
                page.get_by_role("button", name="REMOVE", exact=True).nth(2),
                settle=0.14,
                pause_after=1.0,
            )
            rec.click(
                page.get_by_role("button", name="CANCEL", exact=True),
                settle=0.16,
                pause_after=1.3,
            )

            # Обзор параметров кампании и остальной части редактора (Flow 2)
            rec.click(
                page.get_by_role("button", name="Параметры", exact=True),
                settle=0.16,
                pause_after=2.2,
            )
            rec.click(
                page.get_by_role("button", name="Скрыть параметры", exact=True),
                settle=0.16,
                pause_after=1.0,
            )

            smooth_scroll(rec, 420)
            rec.pause(2.2)
            smooth_scroll(rec, 360)
            rec.pause(2.0)
            scroll_to_top(rec)
            rec.pause(1.2)

            # 4. Создание → «Пакет» и «По GEO»
            rec.click(
                page.locator('nav[aria-label="Разделы приложения"] button', has_text="Создание"),
                settle=0.16,
                pause_after=1.2,
            )
            rec.click(
                page.locator('button[role="tab"]', has_text="Пакет"),
                settle=0.16,
                pause_after=2.5,
            )
            smooth_scroll(rec, 320)
            rec.pause(2.4)
            scroll_to_top(rec)
            rec.pause(1.2)

            rec.click(
                page.locator('button[role="tab"]', has_text="По GEO"),
                settle=0.16,
                pause_after=2.5,
            )
            smooth_scroll(rec, 260)
            rec.pause(2.2)
            scroll_to_top(rec)
            rec.pause(1.2)

            # 5. Вкладка «Операции»: все 6 подразделов
            rec.click(
                page.locator("nav.nav-tabs button", has_text="Операции"),
                settle=0.16,
                pause_after=1.5,
            )
            page.get_by_text("Замена или отключение оффера").wait_for(timeout=10000)
            rec.click(
                page.get_by_role("button", name="Предпросмотр"),
                settle=0.16,
                pause_after=0.3,
            )
            page.locator(".data-table tbody tr").first.wait_for(timeout=15000)
            rec.pause(2.8)
            smooth_scroll(rec, 260)
            rec.pause(2.2)
            scroll_to_top(rec)
            rec.pause(1.0)

            # Статус
            rec.click(
                page.locator('div[aria-label="Пакетные операции"] button[role="tab"]', has_text="Статус"),
                settle=0.16,
                pause_after=2.5,
            )
            smooth_scroll(rec, 340)
            rec.pause(2.5)
            scroll_to_top(rec)
            rec.pause(1.0)

            # Домен
            rec.click(
                page.locator('div[aria-label="Пакетные операции"] button[role="tab"]', has_text="Домен"),
                settle=0.16,
                pause_after=3.0,
            )
            smooth_scroll(rec, 220)
            rec.pause(2.0)
            scroll_to_top(rec)
            rec.pause(0.9)

            # Фильтры и URL
            rec.click(
                page.locator('div[aria-label="Пакетные операции"] button[role="tab"]', has_text="Фильтры и URL"),
                settle=0.16,
                pause_after=3.0,
            )
            smooth_scroll(rec, 220)
            rec.pause(2.0)
            scroll_to_top(rec)
            rec.pause(0.9)

            # Сравнение
            rec.click(
                page.locator('div[aria-label="Пакетные операции"] button[role="tab"]', has_text="Сравнение"),
                settle=0.16,
                pause_after=3.0,
            )
            smooth_scroll(rec, 220)
            rec.pause(2.0)
            scroll_to_top(rec)
            rec.pause(0.9)

            # Использование
            rec.click(
                page.locator('div[aria-label="Пакетные операции"] button[role="tab"]', has_text="Использование"),
                settle=0.16,
                pause_after=1.8,
            )
            rec.click(
                page.get_by_role("button", name="Найти использования"),
                settle=0.16,
                pause_after=3.0,
            )
            smooth_scroll(rec, 260)
            rec.pause(2.4)
            scroll_to_top(rec)
            rec.pause(1.0)

            # 6. Справочники: Офферы (поиск + детали + где используется), Группы, Домены, Источники
            rec.click(
                page.locator("nav.nav-tabs button", has_text="Справочники"),
                settle=0.16,
                pause_after=1.8,
            )
            page.get_by_text("Справочники Keitaro").wait_for(timeout=10000)

            search_input = page.locator('input[aria-label="Поиск по справочнику"]')
            rec.type_text(search_input, "1800", delay=55, pause_after=1.8)

            detail_btn = page.get_by_role("button", name="Подробнее").first
            detail_btn.wait_for(timeout=10000)
            rec.click(detail_btn, settle=0.14, pause_after=2.6)

            usage_btn = page.get_by_role("button", name="Где используется").first
            rec.click(usage_btn, settle=0.14, pause_after=2.8)

            # Очистить поиск перед переключением разделов
            rec.click(search_input, settle=0.12, pause_after=0.1)
            page.keyboard.press("ControlOrMeta+a")
            page.keyboard.press("Backspace")
            rec.pause(1.2)

            for ref_tab in ("Группы", "Домены", "Источники"):
                rec.click(
                    page.locator('div[aria-label="Разделы справочников"] button[role="tab"]', has_text=ref_tab),
                    settle=0.16,
                    pause_after=2.8,
                )
                smooth_scroll(rec, 200)
                rec.pause(1.8)
                scroll_to_top(rec)
                rec.pause(0.9)

            # 7. Журнал операций
            rec.click(
                page.locator("nav.nav-tabs button", has_text="Журнал"),
                settle=0.16,
                pause_after=0.5,
            )
            page.locator(".data-table tbody tr").first.wait_for(timeout=10000)
            rec.pause(2.8)
            smooth_scroll(rec, 440, step=20, wait=20)
            rec.pause(2.5)
            smooth_scroll(rec, 420, step=20, wait=20)
            rec.pause(2.4)
            scroll_to_top(rec)
            rec.pause(2.0)

            elapsed = time.monotonic() - recording_started - trim_start
            print(f"Recorded elapsed active duration: {elapsed:.2f}s (trim_start={trim_start:.2f}s)")

            video = page.video
            context.close()
            browser.close()
            assert video is not None
            webm_path = Path(video.path())

        convert_webm_to_mp4(webm_path, OUTPUT_FULL_MP4, trim_start=trim_start)
        print(f"Saved full screencast to {OUTPUT_FULL_MP4} ({OUTPUT_FULL_MP4.stat().st_size} bytes)")
    finally:
        if created_campaign_id is not None:
            cleanup_campaign(created_campaign_id)
        shutil.rmtree(tmp_dir, ignore_errors=True)


if __name__ == "__main__":
    main()

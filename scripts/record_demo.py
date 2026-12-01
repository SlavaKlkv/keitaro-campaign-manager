"""Запись демо-ролика работы KT Studio в docs/assets/demo.mp4.

Курсор и плавное ведение перенесены из ``ai_operations_agent/tools/record_demo.py``:
- реальные формы указателя macOS (``default``, ``pointer``, ``text``, ``grabbing``)
  переключаются по ``getComputedStyle(elementFromPoint(x, y)).cursor``;
- движение с кубическим ease-out и удержанием нажатия, человеческий набор текста
  и плавная прокрутка колесом.
"""

from __future__ import annotations

import base64
from dataclasses import dataclass
import json
import math
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import time
import urllib.error
import urllib.request

from playwright.sync_api import Locator, Page, sync_playwright  # pyright: ignore[reportMissingImports]

ROOT = Path(__file__).resolve().parent.parent
CURSOR_DIR = ROOT / "docs" / "assets" / "cursor-shapes"
OUTPUT_MP4 = ROOT / "docs" / "assets" / "demo.mp4"
BASE_URL = "http://localhost:5173"
API_URL = "http://localhost:8000"

VIEWPORT = {"width": 1280, "height": 800}

SCROLL_STEP = 24
SCROLL_WAIT_MS = 16

CURSOR_SCALE = 0.55
CURSOR_SHAPES = {
    "default": ("default.png", 0.12, 0.08),
    "pointer": ("pointer.png", 0.35, 0.10),
    "text": ("text.png", 0.50, 0.50),
    "grabbing": ("grab.png", 0.50, 0.50),
}


@dataclass(frozen=True)
class Point:
    """Координаты указателя на экране."""

    x: float
    y: float


def cursor_assets() -> dict[str, dict[str, object]]:
    """Загружает вырезки форм курсора macOS в data URI."""
    assets: dict[str, dict[str, object]] = {}
    for name, (filename, hot_x, hot_y) in CURSOR_SHAPES.items():
        path = CURSOR_DIR / filename
        if not path.exists():
            raise SystemExit(f"Нет формы курсора {path}. Положите вырезки в docs/assets/cursor-shapes перед записью.")
        data = base64.b64encode(path.read_bytes()).decode()
        assets[name] = {
            "src": f"data:image/png;base64,{data}",
            "hotX": hot_x,
            "hotY": hot_y,
        }
    return assets


CURSOR_LAYER_JS = """
(assets) => {
  const SCALE = __SCALE__;
  const layer = document.createElement('div');
  layer.id = '__demo_cursor';
  Object.assign(layer.style, {
    position: 'fixed',
    left: '0px',
    top: '0px',
    zIndex: '2147483647',
    pointerEvents: 'none',
    willChange: 'transform',
    transform: 'translate(-1000px, -1000px)',
  });

  const images = {};
  const applySize = (img, info) => {
    if (!img.naturalWidth) return;
    const w = img.naturalWidth * SCALE;
    const h = img.naturalHeight * SCALE;
    img.style.width = w + 'px';
    img.style.height = h + 'px';
    img.style.left = -(w * info.hotX) + 'px';
    img.style.top = -(h * info.hotY) + 'px';
  };
  for (const [name, info] of Object.entries(assets)) {
    const img = new Image();
    img.src = info.src;
    Object.assign(img.style, { position: 'absolute', display: 'none' });
    img.onload = () => applySize(img, info);
    applySize(img, info);
    images[name] = img;
    layer.append(img);
  }

  const show = (name) => {
    for (const [key, img] of Object.entries(images)) {
      img.style.display = key === name ? 'block' : 'none';
    }
  };
  show('default');

  const mount = () => {
    const root = document.documentElement;
    if (!root) return;
    const z = parseFloat(getComputedStyle(root).zoom) || 1;
    layer.style.zoom = z !== 1 ? String(1 / z) : '1';
    if (!layer.isConnected) root.append(layer);
  };
  mount();
  document.addEventListener('DOMContentLoaded', mount);

  let lastX = -1000;
  let lastY = -1000;
  window.__demoCursor = {
    shape: 'default',
    move(x, y) {
      lastX = x;
      lastY = y;
      mount();
      layer.style.transform = `translate(${x}px, ${y}px)`;
      const el = document.elementFromPoint(x, y);
      let shape = 'default';
      if (el) {
        const css = getComputedStyle(el).cursor;
        if (css === 'pointer') shape = 'pointer';
        else if (css === 'text') shape = 'text';
        else if (css === 'grab' || css === 'grabbing') shape = 'grabbing';
      }
      this.shape = shape;
      show(shape);
    },
    refresh() {
      if (lastX >= 0 && lastY >= 0) this.move(lastX, lastY);
    },
  };

  document.addEventListener(
    'mousemove',
    (event) => window.__demoCursor.move(event.clientX, event.clientY),
    true,
  );
  document.addEventListener(
    'scroll',
    () => window.__demoCursor.refresh(),
    true,
  );
}
""".replace("__SCALE__", str(CURSOR_SCALE))


class Recorder:
    """Ведёт курсор, клавиатуру и прокрутку так, как это делает человек."""

    def __init__(self, page: Page) -> None:
        self.page = page
        self.pos = Point(VIEWPORT["width"] * 0.5, VIEWPORT["height"] * 0.5)

    def move_to(self, x: float, y: float, duration: float = 0.18) -> None:
        """Подводит курсор с кубическим замедлением у цели (ease-out)."""
        start = self.pos
        steps = max(10, int(duration / 0.016))
        step_ms = max(12, int((duration * 1000) / steps))
        for i in range(1, steps + 1):
            t = i / steps
            eased = 1 - math.pow(1 - t, 3)
            self.page.mouse.move(
                start.x + (x - start.x) * eased,
                start.y + (y - start.y) * eased,
            )
            self.page.wait_for_timeout(step_ms)
        self.pos = Point(x, y)

    def pointer(self, x: float, y: float) -> None:
        """Коротким движением ставит указатель на исходную точку."""
        self.move_to(x, y, duration=0.18)

    def _wheel_by(
        self,
        delta: float,
        step: int = SCROLL_STEP,
        wait: int = SCROLL_WAIT_MS,
    ) -> None:
        """Прокручивает окно равномерными шагами колеса."""
        direction = 1 if delta > 0 else -1
        remaining = abs(delta)
        while remaining > 0.5:
            amount = min(step, remaining)
            self.page.mouse.wheel(0, direction * amount)
            self.page.wait_for_timeout(wait)
            remaining -= amount

    def scroll_to(
        self,
        locator: Locator,
        align: float = 0.5,
        tolerance: float = 24,
    ) -> None:
        """Плавно подводит элемент к нужной позиции в кадре при необходимости."""
        locator.wait_for(state="visible")
        self.page.wait_for_timeout(40)
        for _ in range(5):
            box = locator.bounding_box()
            if box is None:
                return
            if 40 <= box["y"] and box["y"] + box["height"] <= VIEWPORT["height"] - 40:
                return
            delta = box["y"] + box["height"] / 2 - VIEWPORT["height"] * align
            if abs(delta) <= tolerance:
                return
            info = self.page.evaluate(
                "() => ({y: window.scrollY,"
                " max: Math.max(0, document.documentElement.scrollHeight - window.innerHeight)})"
            )
            reach = min(max(info["y"] + delta, 0.0), info["max"]) - info["y"]
            if abs(reach) <= tolerance:
                return
            self._wheel_by(reach)
            self.page.wait_for_timeout(100)

    def hover(
        self,
        locator: Locator,
        duration: float = 0.18,
        settle: float = 0.12,
    ) -> Locator:
        """Плавно наводит курсор на элемент и выдерживает форму указателя."""
        self.scroll_to(locator)
        box = locator.bounding_box()
        if box is None:
            raise RuntimeError("Элемент не виден на странице")
        self.move_to(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2, duration)
        self.pause(settle)
        return locator

    def click(
        self,
        locator: Locator,
        duration: float = 0.18,
        settle: float = 0.12,
        pause_after: float = 0.18,
    ) -> None:
        """Наводит курсор, выдерживает паузу, нажимает с естественным удержанием 70 мс."""
        self.hover(locator, duration, settle)
        self.page.mouse.down()
        self.page.wait_for_timeout(70)
        self.page.mouse.up()
        if pause_after > 0:
            self.pause(pause_after)

    def type_text(
        self,
        locator: Locator,
        text: str,
        delay: float = 30,
        pause_after: float = 0.16,
    ) -> None:
        """Ставит каретку кликом, выдерживает паузу и набирает текст посимвольно."""
        self.click(locator, settle=0.12, pause_after=0.0)
        self.page.wait_for_timeout(120)
        self.page.keyboard.press("ControlOrMeta+a")
        self.page.keyboard.type(text, delay=delay)
        if pause_after > 0:
            self.pause(pause_after)

    def pause(self, seconds: float) -> None:
        """Пауза для чтения результата действия."""
        self.page.wait_for_timeout(int(seconds * 1000))


def cleanup_campaign(campaign_id: int) -> None:
    """Отключает демонстрационную кампанию после записи; удаление — в админке Keitaro."""
    req = urllib.request.Request(
        f"{API_URL}/api/v1/campaigns/{campaign_id}/disable",
        method="POST",
        data=b"{}",
        headers={"Content-Type": "application/json"},
    )
    try:
        with urllib.request.urlopen(req, timeout=15) as resp:
            print(f"Cleanup DISABLE /api/v1/campaigns/{campaign_id}: {resp.status}")
    except urllib.error.HTTPError as exc:
        print(f"Cleanup warning for #{campaign_id}: HTTP {exc.code}")


def convert_webm_to_mp4(webm_path: Path, mp4_path: Path, trim_start: float = 0.0) -> None:
    """Конвертирует запись Playwright WebM в MP4 (H.264, yuv420p, faststart)."""
    mp4_path.parent.mkdir(parents=True, exist_ok=True)
    cmd = [
        "ffmpeg",
        "-y",
        "-i",
        str(webm_path),
    ]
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


def main() -> None:
    """Выполняет сценарий записи демо-ролика и сохраняет его в docs/assets/demo.mp4."""
    assets = cursor_assets()
    init_cursor_script = f"({CURSOR_LAYER_JS})({json.dumps(assets)});"

    tmp_dir = Path(tempfile.mkdtemp(prefix="kcm-demo-"))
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

            # 1. Знакомство с темами (тайминги не меняем: 1.0s → 1.0s → 0.6s)
            page.goto(BASE_URL, wait_until="networkidle")
            page.locator('.health-badge[aria-label="API: ok · DB: ok"]').wait_for(timeout=15000)
            page.locator('button[type="submit"]:not(:disabled)').wait_for(timeout=20000)
            page.mouse.move(640, 340)
            rec.pos = Point(640, 340)
            page.wait_for_timeout(150)
            trim_start = max(0.0, time.monotonic() - recording_started)
            rec.pause(1.0)

            rec.click(page.locator('button[aria-label="Светлая тема"]'), pause_after=1.0)
            rec.click(page.locator('button[aria-label="Системная тема"]'), pause_after=0.6)

            # 2. Создание кампаний: имя, переключение Geo ES (по умолчанию) → AU, оффер
            demo_name = f"test_kulikov_demo_{int(time.time()) % 1000:03d}"
            rec.type_text(page.locator("#cmp-name"), demo_name, delay=32)
            rec.click(
                page.locator(".geo-chips button", has_text="AU"),
                settle=0.14,
                pause_after=0.3,
            )

            rec.type_text(page.locator("#cmp-offer"), "18001", delay=36, pause_after=0.3)
            first_offer = page.locator(".autocomplete-list .autocomplete-item").first
            first_offer.wait_for(timeout=10000)
            rec.click(first_offer, pause_after=0.35)

            rec.click(
                page.get_by_role("button", name="Создать кампанию"),
                settle=0.16,
                pause_after=0.15,
            )

            result_heading = page.locator(".result-card h2")
            result_heading.wait_for(timeout=25000)
            match = re.search(r"#(\d+)", result_heading.inner_text())
            if match:
                created_campaign_id = int(match.group(1))
            rec.pause(0.45)

            rec.click(
                page.get_by_role("button", name="Открыть в редакторе"),
                settle=0.14,
                pause_after=0.25,
            )

            # 3. Редактор кампании: ждём загрузки потоков (Flow 1 + Flow 2)
            page.get_by_text("Stream: Офферы").wait_for(timeout=20000)
            rec.pause(0.35)

            # Добавляем 2 оффера (100% → 50/50 → 34/33/33) со спокойными паузами
            add_input = page.locator('input[aria-label="Поиск оффера для добавления в поток"]')
            add_btn = page.get_by_role("button", name="ADD", exact=True)
            for offer_code in ("18002", "18003"):
                rec.type_text(add_input, offer_code, delay=30, pause_after=0.2)
                item = page.locator(".autocomplete-list .autocomplete-item").first
                item.wait_for(timeout=5000)
                rec.click(item, settle=0.12, pause_after=0.18)
                rec.click(add_btn, settle=0.12, pause_after=0.22)

            # Ввод Share 25% + явный клик по Pin → пересчёт 38% / 37% / 25%
            share_inputs = page.locator("input.share-input:not(:disabled)")
            rec.type_text(share_inputs.nth(2), "25", delay=35, pause_after=0.25)
            rec.click(
                page.locator("button.pin-btn:not(:disabled)").nth(2),
                settle=0.12,
                pause_after=0.38,
            )

            # PUSH TO KT (38% / 37% / 25%) и пауза на результате
            rec.click(
                page.get_by_role("button", name="PUSH TO KT"),
                settle=0.14,
                pause_after=0.15,
            )
            page.get_by_text("Изменения сохранены в Keitaro").wait_for(timeout=20000)
            rec.pause(0.45)

            # REMOVE (0% / removed / BRING BACK) и откат через CANCEL
            rec.click(
                page.get_by_role("button", name="REMOVE", exact=True).nth(2),
                settle=0.12,
                pause_after=0.38,
            )
            rec.click(
                page.get_by_role("button", name="CANCEL", exact=True),
                settle=0.14,
                pause_after=0.30,
            )

            # 4. Вкладка «Операции»: предпросмотр замены оффера
            rec.click(
                page.locator("nav.nav-tabs button", has_text="Операции"),
                settle=0.14,
                pause_after=0.25,
            )
            page.get_by_text("Замена или отключение оффера").wait_for(timeout=10000)
            rec.click(
                page.get_by_role("button", name="Предпросмотр"),
                settle=0.14,
                pause_after=0.15,
            )
            page.locator(".data-table tbody tr").first.wait_for(timeout=15000)
            rec.pause(0.35)

            # 5. Переключение на вкладку Журнал операций
            rec.click(
                page.locator("nav.nav-tabs button", has_text="Журнал"),
                settle=0.14,
                pause_after=0.2,
            )
            page.locator(".data-table tbody tr").first.wait_for(timeout=10000)
            rec.pause(0.25)
            rec._wheel_by(420, step=24, wait=16)
            rec.pause(0.50)

            video = page.video
            context.close()
            browser.close()
            assert video is not None
            webm_path = Path(video.path())

        convert_webm_to_mp4(webm_path, OUTPUT_MP4, trim_start=trim_start)
        print(f"Saved screencast to {OUTPUT_MP4} ({OUTPUT_MP4.stat().st_size} bytes)")
    finally:
        if created_campaign_id is not None:
            cleanup_campaign(created_campaign_id)
        shutil.rmtree(tmp_dir, ignore_errors=True)


if __name__ == "__main__":
    main()

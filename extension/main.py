"""Punto de entrada del asistente visual discreto de cuestionarios."""

from __future__ import annotations

import logging
import signal
import sys
import threading

from ai_client import GeminiQuizClient, verdict_to_overlay_state
from capture import capture_screen_with_pointer
from config import OverlayState
from input_monitor import InputMonitor
from overlay import PixelOverlay, enable_windows_dpi_awareness

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(message)s",
)
logger = logging.getLogger(__name__)


class QuizAssistantApp:
    """Coordina el overlay, la monitorización de entrada y el análisis con IA."""

    def __init__(self) -> None:
        enable_windows_dpi_awareness()
        self._ai_client = GeminiQuizClient()
        self._overlay = PixelOverlay()
        self._scan_lock = threading.Lock()
        self._is_scanning = False
        self._monitor = InputMonitor(on_trigger=self._on_scan_trigger)

    def _on_scan_trigger(self, x: int, y: int, reason: str) -> None:
        with self._scan_lock:
            if self._is_scanning:
                return
            self._is_scanning = True

        worker = threading.Thread(
            target=self._run_scan_worker,
            args=(x, y, reason),
            name="ScanWorker",
            daemon=True,
        )
        worker.start()

    def _run_scan_worker(self, x: int, y: int, reason: str) -> None:
        try:
            self._overlay.set_state(OverlayState.SCANNING)
            logger.info("Escaneo iniciado (%s) en (%d, %d)", reason, x, y)

            jpeg_bytes = capture_screen_with_pointer(x, y)
            verdict = self._ai_client.analyze_screenshot(jpeg_bytes)
            next_state = verdict_to_overlay_state(verdict)

            logger.info("Resultado IA: %s -> %s", verdict, next_state.value)
            self._overlay.set_state(next_state)
        except Exception as exc:
            logger.exception("Error durante el escaneo: %s", exc)
            self._overlay.set_state(OverlayState.IDLE)
        finally:
            with self._scan_lock:
                self._is_scanning = False

    def start(self) -> None:
        """Inicia los listeners en segundo plano y el bucle de Tkinter en el hilo principal."""
        def _handle_sigint(_sig: int, _frame: object) -> None:
            logger.info("Cerrando asistente...")
            self.stop()

        signal.signal(signal.SIGINT, _handle_sigint)

        logger.info(
            "Asistente activo. Píxel 6x6 en (0,0). "
            "Disparadores: quieto 0.8s, clic central o Ctrl+Shift+Q."
        )
        self._monitor.start()
        try:
            self._overlay.run()
        finally:
            self.stop()

    def stop(self) -> None:
        """Detiene el monitor de entrada y cierra el overlay."""
        self._monitor.stop()
        self._overlay.stop()


def main() -> int:
    try:
        app = QuizAssistantApp()
        app.start()
        return 0
    except ValueError as exc:
        logger.error("%s", exc)
        return 1


if __name__ == "__main__":
    sys.exit(main())

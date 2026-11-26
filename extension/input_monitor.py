"""Monitorización de ratón y atajos en segundo plano usando pynput."""

from __future__ import annotations

import math
import threading
import time
from collections.abc import Callable

from pynput import keyboard, mouse

from config import DWELL_SECONDS, HOTKEY_SCAN, MOVE_THRESHOLD_PX

TriggerCallback = Callable[[int, int, str], None]


class InputMonitor:
    """Detecta inactividad del ratón (dwell) o atajos manuales para lanzar escaneos."""

    def __init__(
        self,
        on_trigger: TriggerCallback,
        dwell_seconds: float = DWELL_SECONDS,
        move_threshold_px: int = MOVE_THRESHOLD_PX,
        hotkey: str = HOTKEY_SCAN,
        poll_interval: float = 0.05,
    ) -> None:
        self._on_trigger = on_trigger
        self._dwell_seconds = dwell_seconds
        self._move_threshold_px = move_threshold_px
        self._hotkey = hotkey
        self._poll_interval = poll_interval

        self._lock = threading.Lock()
        self._stop_event = threading.Event()

        self._mouse_pos: tuple[int, int] = (0, 0)
        self._last_move_pos: tuple[int, int] = (0, 0)
        self._last_move_time: float = time.monotonic()
        self._pending_dwell_scan: bool = False

        self._mouse_listener: mouse.Listener | None = None
        self._hotkey_listener: keyboard.GlobalHotKeys | None = None
        self._dwell_thread: threading.Thread | None = None

    def handle_mouse_move(self, x: int, y: int, now: float | None = None) -> None:
        """Registra movimiento significativo del ratón y reinicia el temporizador de espera."""
        timestamp = time.monotonic() if now is None else now
        ix, iy = int(x), int(y)
        with self._lock:
            self._mouse_pos = (ix, iy)
            dist = math.hypot(ix - self._last_move_pos[0], iy - self._last_move_pos[1])
            if dist >= self._move_threshold_px:
                self._last_move_pos = (ix, iy)
                self._last_move_time = timestamp
                self._pending_dwell_scan = True

    def handle_mouse_click(
        self, x: int, y: int, button: mouse.Button, pressed: bool
    ) -> None:
        """Lanza un escaneo manual al pulsar el botón central del ratón."""
        if pressed and button == mouse.Button.middle:
            ix, iy = int(x), int(y)
            with self._lock:
                self._mouse_pos = (ix, iy)
                self._pending_dwell_scan = False
            self._on_trigger(ix, iy, "middle_click")

    def handle_hotkey(self) -> None:
        """Lanza un escaneo manual usando la posición actual del cursor."""
        with self._lock:
            x, y = self._mouse_pos
            self._pending_dwell_scan = False
        self._on_trigger(x, y, "hotkey")

    def check_dwell(self, now: float | None = None) -> bool:
        """Comprueba si el ratón lleva quieto el tiempo configurado y dispara el callback."""
        timestamp = time.monotonic() if now is None else now
        trigger_pos: tuple[int, int] | None = None
        with self._lock:
            if (
                self._pending_dwell_scan
                and (timestamp - self._last_move_time) >= self._dwell_seconds
            ):
                self._pending_dwell_scan = False
                trigger_pos = self._mouse_pos

        if trigger_pos is not None:
            self._on_trigger(trigger_pos[0], trigger_pos[1], "dwell")
            return True
        return False

    def _dwell_loop(self) -> None:
        while not self._stop_event.wait(self._poll_interval):
            self.check_dwell()

    def start(self) -> None:
        """Inicia los listeners de ratón, teclado y el hilo de control de inactividad."""
        self._stop_event.clear()

        # Captura la posición inicial del cursor si es posible.
        try:
            controller = mouse.Controller()
            pos = controller.position
            with self._lock:
                self._mouse_pos = (int(pos[0]), int(pos[1]))
                self._last_move_pos = self._mouse_pos
                self._last_move_time = time.monotonic()
        except Exception:
            pass

        self._mouse_listener = mouse.Listener(
            on_move=self.handle_mouse_move,
            on_click=self.handle_mouse_click,
        )
        self._mouse_listener.daemon = True
        self._mouse_listener.start()

        self._hotkey_listener = keyboard.GlobalHotKeys(
            {self._hotkey: self.handle_hotkey}
        )
        self._hotkey_listener.daemon = True
        self._hotkey_listener.start()

        self._dwell_thread = threading.Thread(
            target=self._dwell_loop,
            name="DwellMonitor",
            daemon=True,
        )
        self._dwell_thread.start()

    def stop(self) -> None:
        """Detiene los listeners y el hilo de inactividad."""
        self._stop_event.set()
        if self._mouse_listener is not None:
            self._mouse_listener.stop()
        if self._hotkey_listener is not None:
            self._hotkey_listener.stop()
        if self._dwell_thread is not None and self._dwell_thread.is_alive():
            self._dwell_thread.join(timeout=1.0)

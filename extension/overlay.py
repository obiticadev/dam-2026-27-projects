"""Overlay discreto de 6x6 píxeles en Tkinter, siempre encima y click-through en Windows."""

from __future__ import annotations

import ctypes
import queue
import sys
import tkinter as tk

from config import (
    OVERLAY_POLL_MS,
    OVERLAY_POS_X,
    OVERLAY_POS_Y,
    OVERLAY_SIZE_PX,
    STATE_COLORS,
    OverlayState,
)


def enable_windows_dpi_awareness() -> None:
    """Activa DPI awareness en Windows para que las coordenadas de ratón y captura coincidan."""
    if sys.platform != "win32":
        return
    try:
        # PROCESS_PER_MONITOR_DPI_AWARE = 2
        ctypes.windll.shcore.SetProcessDpiAwareness(2)
    except Exception:
        try:
            ctypes.windll.user32.SetProcessDPIAware()
        except Exception:
            pass


def _make_window_click_through_windows(hwnd: int) -> None:
    """Aplica estilos extendidos Win32 para hacer la ventana transparente a clics y sin foco."""
    if sys.platform != "win32" or not hwnd:
        return
    try:
        gwl_exstyle = -20
        ws_ex_layered = 0x00080000
        ws_ex_transparent = 0x00000020
        ws_ex_toolwindow = 0x00000080
        ws_ex_noactivate = 0x08000000
        lwa_alpha = 0x00000002

        user32 = ctypes.windll.user32
        ex_style = user32.GetWindowLongW(hwnd, gwl_exstyle)
        new_style = (
            ex_style
            | ws_ex_layered
            | ws_ex_transparent
            | ws_ex_toolwindow
            | ws_ex_noactivate
        )
        user32.SetWindowLongW(hwnd, gwl_exstyle, new_style)
        # Necesario al activar WS_EX_LAYERED para mantener la opacidad completa (255).
        user32.SetLayeredWindowAttributes(hwnd, 0, 255, lwa_alpha)
    except Exception:
        # Si falla en alguna versión concreta de Windows, el overlay sigue funcionando sin click-through.
        pass


class PixelOverlay:
    """Ventana Tkinter diminuta de 6x6 píxeles fijada en la esquina superior izquierda."""

    def __init__(
        self,
        size: int = OVERLAY_SIZE_PX,
        x: int = OVERLAY_POS_X,
        y: int = OVERLAY_POS_Y,
    ) -> None:
        self._size = size
        self._x = x
        self._y = y
        self._state_queue: queue.Queue[OverlayState] = queue.Queue()
        self._current_state = OverlayState.IDLE

        self._root = tk.Tk()
        self._root.title("QuizOverlay")
        self._root.overrideredirect(True)
        self._root.geometry(f"{self._size}x{self._size}+{self._x}+{self._y}")
        self._root.attributes("-topmost", True)
        self._root.resizable(False, False)

        initial_color = STATE_COLORS[OverlayState.IDLE]
        self._root.configure(bg=initial_color)

        self._indicator = tk.Frame(
            self._root,
            width=self._size,
            height=self._size,
            bg=initial_color,
            highlightthickness=0,
            bd=0,
        )
        self._indicator.pack(fill=tk.BOTH, expand=True)

        self._root.update_idletasks()
        self._apply_platform_attributes()

    def _apply_platform_attributes(self) -> None:
        if sys.platform == "win32":
            try:
                hwnd = ctypes.windll.user32.GetParent(self._root.winfo_id())
                if not hwnd:
                    hwnd = self._root.winfo_id()
                _make_window_click_through_windows(hwnd)
            except Exception:
                pass

    @property
    def current_state(self) -> OverlayState:
        """Devuelve el último estado aplicado en la interfaz."""
        return self._current_state

    def set_state(self, state: OverlayState) -> None:
        """Encola de forma segura para hilos un cambio de estado visual."""
        self._state_queue.put(state)

    def _process_queue(self) -> None:
        latest_state: OverlayState | None = None
        while True:
            try:
                latest_state = self._state_queue.get_nowait()
            except queue.Empty:
                break

        if latest_state is not None and latest_state != self._current_state:
            color = STATE_COLORS[latest_state]
            self._root.configure(bg=color)
            self._indicator.configure(bg=color)
            self._current_state = latest_state

        # Reafirma -topmost periódicamente por si otra app intenta cubrirlo.
        try:
            self._root.attributes("-topmost", True)
        except tk.TclError:
            return

        self._root.after(OVERLAY_POLL_MS, self._process_queue)

    def stop(self) -> None:
        """Cierra la ventana Tkinter de forma segura desde cualquier hilo."""
        try:
            self._root.after(0, self._root.quit)
        except tk.TclError:
            pass

    def run(self) -> None:
        """Inicia el bucle principal de Tkinter (debe ejecutarse en el hilo principal)."""
        self._root.after(OVERLAY_POLL_MS, self._process_queue)
        self._root.mainloop()

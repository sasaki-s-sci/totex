"""Use real X input for GTK drag sessions and native web pages outside WebDriver."""

import ctypes as c
import sys
import time

x11 = c.CDLL("libX11.so.6")
xtest = c.CDLL("libXtst.so.6")
x11.XOpenDisplay.restype = c.c_void_p
display = c.c_void_p(x11.XOpenDisplay(sys.argv[1].encode()))
if not display.value:
    raise RuntimeError("Could not open the test display")
x, y = map(int, sys.argv[2:4])


def move(left, top):
    xtest.XTestFakeMotionEvent(display, -1, left, top, c.c_ulong(0))
    x11.XFlush(display)
    time.sleep(0.06)


def button(pressed):
    xtest.XTestFakeButtonEvent(display, 1, int(pressed), c.c_ulong(0))
    x11.XFlush(display)
    time.sleep(0.08)


move(x, y)
button(True)
try:
    if len(sys.argv) > 4:
        to_x, to_y = map(int, sys.argv[4:])
        move(x + 12, y)
        for step in range(1, 11):
            move(round(x + 12 + (to_x - x - 12) * step / 10), round(y + (to_y - y) * step / 10))
        move(to_x + 1, to_y)
finally:
    button(False)
    x11.XCloseDisplay(display)

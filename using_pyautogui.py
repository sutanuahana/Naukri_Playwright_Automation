import pyautogui
import time

# Get screen size
def close_window():
    screen_width, screen_height = pyautogui.size()

    pyautogui.moveTo(screen_width - 5, 10, duration=1)

    time.sleep(0.5)

    pyautogui.click()

import os
import time
from dotenv import load_dotenv
from pywinauto.application import Application

from using_pyautogui import close_window
from task_kill import kill_edge

load_dotenv()
# Load shortcut path from environment/config


NOUKRI_LOGIN_LAUNCHER = os.getenv("NOUKRI_LOGIN_LAUNCHER")


def login_naukri():
    # Step 1: Launch Naukri Desktop App using shortcut from env
    os.startfile(NOUKRI_LOGIN_LAUNCHER)
    print("Launching Naukri Launcher...")
    time.sleep(10)  # wait for app to open

     #Attach to running process
    app = Application(backend="uia").connect(title_re=".*Online Job Posting Website.*")
    print("Application connected successfully.")
    dlg = app.window(title_re=".*Online Job Posting Website.*")
    dlg.set_focus()
    time.sleep(2)

     # Enter Email
    dlg.child_window(title="Enter your email ID/username", control_type="Edit").type_keys("Career@ahanait.com", with_spaces=True)
    
    # Enter Password
    dlg.child_window(title="Enter your Password", control_type="Edit").type_keys("November@2025", with_spaces=True)
    
    # Click Log in button
    dlg.child_window(title="Log in", control_type="Button").click_input()

if __name__ == "__main__":
        login_naukri()
        print("Logged into Naukri application.")
        time.sleep(6)

        close_window()
        print("Closed the edge tab")
        time.sleep(5)

        kill_edge()
        time.sleep(3)
    
   

   
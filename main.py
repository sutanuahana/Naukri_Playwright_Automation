# main.py
import os
import time
import traceback
from dotenv import load_dotenv

from selenium import webdriver
from selenium.webdriver.common.by import By
from selenium.webdriver.edge.service import Service
from selenium.webdriver.edge.options import Options
from selenium.webdriver.common.action_chains import ActionChains
from selenium.webdriver.support.ui import WebDriverWait
from selenium.webdriver.support import expected_conditions as EC
from selenium.webdriver.common.keys import Keys

# Your helper modules (keep these files as you already have)
# from login import login_naukri
# from using_pyautogui import close_window
# from task_kill import kill_edge
from attached_cv import click_attached_cv

load_dotenv()  # load variables from .env

# Read configuration (use defaults if .env missing values)
KEYWORDS_FOLDER = os.getenv("KEYWORDS_FOLDER", os.path.join(os.getcwd(), "Keyword_files"))
RESUME_FOLDER = os.getenv("RESUME_FOLDER", os.path.join(os.getcwd(), "Resumes"))
EDGE_USER_DATA = os.getenv("EDGE_USER_DATA", "")
EDGE_BINARY = os.getenv("EDGE_BINARY")
EDGE_DRIVER = os.getenv("EDGE_DRIVER", "msedgedriver.exe")
EDGE_PROFILE = os.getenv("EDGE_PROFILE", "Default")

def get_driver(download_dir):
    options = Options()
    if EDGE_USER_DATA:
        options.add_argument(f"user-data-dir={EDGE_USER_DATA}")
    if EDGE_PROFILE:
        options.add_argument(f"profile-directory={EDGE_PROFILE}")

    options.add_argument("--disable-dev-shm-usage")
    options.add_argument("--no-sandbox")
    options.add_argument("--start-maximized")

    # set binary if provided
    if EDGE_BINARY:
        options.binary_location = EDGE_BINARY

    prefs = {
        "download.default_directory": download_dir,
        "download.prompt_for_download": False,
        "download.directory_upgrade": True,
        "safebrowsing.enabled": True
    }
    options.add_experimental_option("prefs", prefs)

    service = Service(EDGE_DRIVER)
    return webdriver.Edge(service=service, options=options)

def main():
    # make sure folders exist
    os.makedirs(KEYWORDS_FOLDER, exist_ok=True)
    os.makedirs(RESUME_FOLDER, exist_ok=True)

    try:
        # login flow (your existing function)
        # login_naukri()
        # print("Logged into Naukri application.")
        # time.sleep(6)

        # close_window()
        # print("Closed the edge tab")
        # time.sleep(5)

        # kill_edge()
        # time.sleep(3)

        skipped_profiles = {}

        # loop through keyword files
        for file_name in os.listdir(KEYWORDS_FOLDER):
            if not file_name.lower().endswith(".txt"):
                continue

            file_path = os.path.join(KEYWORDS_FOLDER, file_name)
            role_name = os.path.splitext(file_name)[0]
            role_download_dir = os.path.join(RESUME_FOLDER, role_name)
            print(role_download_dir)
            os.makedirs(role_download_dir, exist_ok=True)

            print(f"\nProcessing role: {role_name}, saves -> {role_download_dir}")

            driver = get_driver(role_download_dir)
            wait = WebDriverWait(driver, 40)

            try:
                driver.get("https://recruit.naukri.com/")
                driver.maximize_window()

                # Hover over Resdex
                resdex_menu = wait.until(EC.visibility_of_element_located((By.XPATH, "(//div[contains(text(),'Resdex')])[1]")))
                driver.execute_script(
                    "var evt = new MouseEvent('mouseover', {bubbles: true, cancelable: true, view: window});"
                    "arguments[0].dispatchEvent(evt);",
                    resdex_menu
                )

                # Click "Search Resumes"
                search_resumes = wait.until(EC.element_to_be_clickable((By.XPATH, "//a[contains(text(),'Search Resumes')]")))
                search_resumes.click()

                # Read keywords
                with open(file_path, "r", encoding="utf-8") as f:
                    keywords_list = [line.strip() for line in f if line.strip()]

                for keyword in keywords_list:
                    print(f"Searching for keyword: {keyword}")
                    try:
                        keyword_input = wait.until(EC.visibility_of_element_located((By.XPATH, "//input[@placeholder='Enter keywords like skills, designation and company']")))
                        keyword_input.clear()
                        keyword_input.send_keys(keyword)
                        keyword_input.send_keys(Keys.ESCAPE)
                        time.sleep(2)

                        # Employment Details -> Notice period -> Active in -> Search
                        emp_details = wait.until(EC.presence_of_element_located((By.XPATH, "//h4[contains(text(),'Employment Details')]")))
                        driver.execute_script("arguments[0].scrollIntoView(true);", emp_details)
                        time.sleep(1)
                        ActionChains(driver).move_to_element(emp_details).click().perform()

                        notice_period = wait.until(EC.presence_of_element_located((By.XPATH, "//span[contains(text(),'15 days')]")))
                        driver.execute_script("arguments[0].scrollIntoView({block: 'center'});", notice_period)
                        time.sleep(1)
                        driver.execute_script("arguments[0].click();", notice_period)

                        active_in = wait.until(EC.element_to_be_clickable((By.XPATH, "//*[@id='adv-active-in']")))
                        active_in.click()
                        time.sleep(1)
                        active_in_option = wait.until(EC.element_to_be_clickable((By.XPATH, "//li[@index='2']")))
                        active_in_option.click()
                        time.sleep(1)

                        search_btn = wait.until(EC.element_to_be_clickable((By.XPATH, "//button[text()='Search candidates']")))
                        search_btn.click()
                        time.sleep(3)

                        # Loop first 10 profiles
                        for i in range(1, 11):
                            try:
                                profile = WebDriverWait(driver, 30).until(EC.element_to_be_clickable((By.XPATH, f"(//a[contains(@class,'candidate-name')])[{i}]")))
                                driver.execute_script("arguments[0].click();", profile)
                                time.sleep(2)

                                driver.switch_to.window(driver.window_handles[-1])

                                # try clicking attached CV using your helper
                                try:
                                    if not click_attached_cv(driver):
                                        raise Exception("Attached CV not found or not clickable")
                                except Exception as e:
                                    skipped_profiles[f"{role_name}_profile{i}"] = f"Attached CV not found: {e}"
                                    driver.close()
                                    driver.switch_to.window(driver.window_handles[0])
                                    continue

                                # click download resume
                                try:
                                    download_btn = WebDriverWait(driver, 20).until(EC.element_to_be_clickable((By.XPATH, "//button[@aria-label='Download Resume']")))
                                    download_btn.click()
                                    print(f"Resume download started for profile {i}")
                                    time.sleep(3)

                                    file_downloaded = False
                                    for _ in range(20):
                                        files = os.listdir(role_download_dir)
                                        if any(f.endswith((".pdf", ".doc", ".docx")) for f in files):
                                            file_downloaded = True
                                            break
                                        time.sleep(1)

                                    if not file_downloaded:
                                        skipped_profiles[f"{role_name}_profile{i}"] = "Resume did not download in time"

                                except Exception as e:
                                    skipped_profiles[f"{role_name}_profile{i}"] = f"Download failed: {e}"

                            except Exception as e:
                                skipped_profiles[f"{role_name}_profile{i}"] = f"Profile open failed: {e}"
                            finally:
                                if len(driver.window_handles) > 1:
                                    driver.close()
                                    driver.switch_to.window(driver.window_handles[0])

                    except Exception as e:
                        print(f"Keyword '{keyword}' failed: {e}")

            except Exception as e:
                print(f"Role {role_name} failed: {e}")
                traceback.print_exc()
            finally:
                driver.quit()

        if skipped_profiles:
            print("\n===== Skipped Profiles =====")
            for profile, reason in skipped_profiles.items():
                print(f"{profile}: {reason}")

    except Exception as e:
        print("Error occurred:", str(e))
        traceback.print_exc()

if __name__ == "__main__":
    main()

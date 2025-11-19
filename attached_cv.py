from selenium.webdriver.common.by import By
from selenium.webdriver.support.ui import WebDriverWait
from selenium.webdriver.support import expected_conditions as EC
import time

def click_attached_cv(driver, timeout=15, retries=3):
    time.sleep(3)
    xpath = "//div[contains(text(), 'Attached CV')]"
    for attempt in range(retries):
        try:
            # Wait for a fresh clickable element
            attached_btn = WebDriverWait(driver, timeout).until(
                EC.element_to_be_clickable((By.XPATH, xpath))
            )

            # Scroll into center (avoid sticky headers/footers)
            driver.execute_script("arguments[0].scrollIntoView({block: 'center'});", attached_btn)
            time.sleep(0.5)

            # Try JS click first
            try:
                driver.execute_script("arguments[0].click();", attached_btn)
            except:
                attached_btn.click()  # fallback to native click

            print("✅ Attached CV clicked")
            return True
        except Exception as e:
            print(f"⚠️ Attempt {attempt+1} failed: {e}")
            time.sleep(1)  # wait before retry

    print("❌ Could not click Attached CV after retries")
    return False

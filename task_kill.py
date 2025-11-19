import subprocess

def kill_edge():
    processes = ["msedge.exe", "msedgedriver.exe"]
    for process in processes:
        result = subprocess.run(
            ["taskkill", "/F", "/IM", process],
            capture_output=True,
            text=True
        )
        # Print both success and error messages (just like taskkill in CMD)
        if result.stdout.strip():
            print(result.stdout.strip())
        if result.stderr.strip():
            print(result.stderr.strip())

    return

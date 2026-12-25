"""Shows a Windows notification, and sends one to your phone if you turned that on."""
import json
import os
import secrets
import subprocess
import urllib.request
import winreg
from xml.sax.saxutils import escape, quoteattr

IRCTC = "https://www.irctc.co.in/nget/train-search"
NTFY = "https://ntfy.sh"
APP, POWERSHELL = "SeatAlert", r"{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\WindowsPowerShell\v1.0\powershell.exe"

# The text arrives in environment variables, so nothing in it can ever run as a command.
SHOW = r"""
$ErrorActionPreference = 'Stop'
[void][Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime]
[void][Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime]
$xml = New-Object Windows.Data.Xml.Dom.XmlDocument
$xml.LoadXml($env:TOAST_XML)
foreach ($app in $env:TOAST_APPS -split '\|') {
  try {
    $to = [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($app)
    $state = "$($to.Setting)"
    if ($state -ne 'Enabled' -and $state -ne '') { "off:$state"; exit }
    $to.Show((New-Object Windows.UI.Notifications.ToastNotification $xml))
    "shown:$app"; exit
  } catch { $last = $_ }
}
"failed:$last"
"""


def register() -> None:
    """Gives the notifications their own name in Windows. Without it they say "Windows PowerShell"."""
    with winreg.CreateKey(winreg.HKEY_CURRENT_USER, rf"Software\Classes\AppUserModelId\{APP}") as k:
        winreg.SetValueEx(k, "DisplayName", 0, winreg.REG_SZ, "Seat Alert")


def toast_xml(title: str, text: str, seats: bool) -> str:
    lines = "".join(f"<text>{escape(t)}</text>" for t in (title, text))
    buttons = f'<action content="Open IRCTC" activationType="protocol" arguments={quoteattr(IRCTC)}/>' if seats else ""
    opens = f' activationType="protocol" launch={quoteattr(IRCTC)}' if seats else ""
    # A "reminder" stays on the screen until you close it.
    return (f'<toast scenario="reminder"{opens}><visual><binding template="ToastGeneric">{lines}'
            f'</binding></visual><actions>{buttons}<action content="Close" activationType="system" arguments="dismiss"/></actions>'
            '<audio src="ms-winsoundevent:Notification.Reminder"/></toast>')


def on_pc(title: str, text: str, seats: bool) -> str:
    """Returns "" if Windows showed it, or what went wrong."""
    env = {**os.environ, "TOAST_XML": toast_xml(title, text, seats), "TOAST_APPS": f"{APP}|{POWERSHELL}"}
    try:
        out = subprocess.run(["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", SHOW], env=env, capture_output=True, text=True, timeout=30,
                             stdin=subprocess.DEVNULL, creationflags=subprocess.CREATE_NO_WINDOW).stdout.strip()
    except (OSError, subprocess.TimeoutExpired) as e:
        return f"Windows could not show a notification ({type(e).__name__})."
    if out.startswith("shown:"):
        return ""
    if out.startswith("off:"):
        return "Notifications are turned off in Windows. Turn them on in Settings > System > Notifications."
    return f"Windows could not show a notification ({out[:150] or 'no answer'})."


def new_topic() -> str:
    """The phone channel's name. Anyone who knows it can read the alerts, so it is long and random."""
    return "seat-alert-" + secrets.token_hex(10)


def on_phone(topic: str, title: str, text: str, seats: bool, server: str = NTFY) -> str:
    """Returns "" if ntfy accepted it, or what went wrong."""
    body = {"topic": topic, "title": title, "message": text, "priority": 5 if seats else 4, **({"click": IRCTC} if seats else {})}
    request = urllib.request.Request(server, json.dumps(body).encode(), {"Content-Type": "application/json", "User-Agent": "seat-alert"})
    for attempt in (1, 2):
        try:
            with urllib.request.urlopen(request, timeout=15):
                return ""
        except OSError as e:
            problem = f"The phone alert could not be sent ({getattr(e, 'reason', e)})."
    return problem

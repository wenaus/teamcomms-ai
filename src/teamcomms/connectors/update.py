"""Update this host's connector to the service's release and move its running receivers onto it.

The native sessions are never touched. Undelivered messages wait in the service's inbox
and the local cursor, dispatch and outbox records persist, so a receiver can be replaced
under an open session.
"""

import asyncio
import importlib.util
import os
from pathlib import Path
import re
import shutil
import signal
import subprocess
import sys
import time

from teamcomms import __version__
from teamcomms.release import REPOSITORY, behind, checkout, commit

from .client import ServiceClient, ServiceError
from .startup import spawn
from .state import Store, private_directory, session_lock

# A receiver finishes its current delivery and its open stream (at most 25 seconds) before it stops.
RESTART_SECONDS = 75
# The process of a connector command, whichever interpreter path the system reports for it.
COMMAND = re.compile(r"^\S*[Pp]ython\S* (?:-\S+ )*?(?:-m teamcomms\.connectors\.cli|\S*teamcomms-connect) "
                     r"--config (?P<config>.+?) (?P<command>receive|record|mattermost|worker|supervise)(?: (?P<arguments>.*))?$")
# The arguments as startup.spawn writes them, for receivers that predate restart in place.
SPAWNED = re.compile(r"--client (?P<client>\S+) --native-id (?P<native_id>\S+) --socket (?P<socket>.*?) --pid (?P<owner_pid>\d+)"
                     r" --name (?P<name>.*?) --cwd (?P<cwd>.*?) --model (?P<model>.*?) --transcript ?(?P<transcript>.*?)(?: --takeover)?$")


def label(version, revision):
    return version + (f" ({revision[:7]})" if revision else "")


async def service_release(config):
    service = ServiceClient(config)
    try:
        return await service.get("/release")
    except ServiceError as error:
        if error.status in {404, 405}:
            raise RuntimeError("This service does not report a connector release") from None
        raise
    finally:
        await service.close()


def installer():
    if importlib.util.find_spec("pip"):
        return [sys.executable, "-m", "pip", "install", "--quiet", "--upgrade"]
    if shutil.which("uv"):
        return ["uv", "pip", "install", "--quiet", "--python", sys.executable, "--reinstall-package", "teamcomms-ai"]
    raise RuntimeError("This environment has neither pip nor uv, so the release cannot be installed")


def execute(*command):
    """Run one installation step; its output is shown only when it fails."""
    result = subprocess.run(command, text=True, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
    if result.returncode:
        raise RuntimeError(f"{' '.join(command)} failed; nothing was restarted\n{result.stdout.strip()[-2000:]}")


def install(version):
    """Install one tagged release where this connector is installed; a failure leaves the present one running."""
    tag, directory = f"v{version}", checkout()
    if directory:
        # Fast-forward only: local commits and conflicting edits in a checkout stop the update.
        execute("git", "-C", directory, "fetch", "--quiet", REPOSITORY, f"refs/tags/{tag}:refs/tags/{tag}")
        execute("git", "-C", directory, "merge", "--quiet", "--ff-only", tag)
        requirement = ["--editable", f"{directory}[connectors]"]
    else:
        requirement = [f"teamcomms-ai[connectors] @ git+{REPOSITORY}@{tag}"]
    execute(*installer(), *requirement)


def processes(config_path):
    """This user's connector processes that use this configuration."""
    listing = subprocess.check_output(["ps", "-ww", "-u", str(os.getuid()), "-o", "pid=,ppid=,args="], text=True)
    rows = {}
    for line in listing.splitlines():
        pid, parent, arguments = (line.split(None, 2) + [""])[:3]
        rows[int(pid)] = (int(parent), arguments)
    for pid, (parent, arguments) in rows.items():
        match = COMMAND.match(arguments)
        if match and Path(match["config"]).expanduser().resolve() == Path(config_path).resolve():
            yield {"pid": pid, "command": match["command"], "arguments": match["arguments"] or "",
                   "supervised": " supervise " in rows.get(parent, (0, ""))[1]}


def recorded(config, process):
    """The receiver's own record of its release, or None for a receiver that predates the record."""
    from .cli import state_path
    client = re.search(r"--client (\S+)", process["arguments"])
    native_id = re.search(r"--native-id (\S+)", process["arguments"])
    if not client or not native_id:
        return None
    directory = state_path(config, client[1], native_id[1])
    process["directory"] = directory
    if not (directory / "state.sqlite3").is_file():
        return None
    store = Store(directory)
    try:
        return store.get("receiver")
    finally:
        store.close()


def native_environment(pid, socket_path):
    """The environment holding a session's private messaging token, or None when it cannot be read."""
    if socket_path and os.environ.get("CLAUDE_CODE_MESSAGING_SOCKET") == socket_path:
        return dict(os.environ)  # The update runs inside this session.
    try:
        items = Path(f"/proc/{pid}/environ").read_bytes().split(b"\0")
    except OSError:
        return None
    return dict(os.fsdecode(item).split("=", 1) for item in items if b"=" in item)


def restart(config, config_path, process):
    """Ask one receiver to move to the installed release; returns the reason when it cannot."""
    state = recorded(config, process)
    if state and state["pid"] == process["pid"]:
        # Only a receiver that recorded itself handles this signal; it would end any other process.
        os.kill(process["pid"], signal.SIGUSR1)
        return ""
    if process["supervised"]:
        os.kill(process["pid"], signal.SIGTERM)  # Its supervisor starts the replacement.
        return ""
    match = SPAWNED.search(process["arguments"])
    if not match:
        return "started by hand; stop it and start it again"
    environment = native_environment(process["pid"], match["socket"])
    if environment is None:
        return "restart its session once to move it; later updates need no restart"
    os.kill(process["pid"], signal.SIGTERM)
    # The replacement waits for the session's lock, so the two never deliver at the same time.
    spawn(config, config_path, client=match["client"], native_id=match["native_id"], owner_pid=int(match["owner_pid"]),
          socket_path=match["socket"], name=match["name"], cwd=match["cwd"], model=match["model"],
          transcript=match["transcript"], takeover=True, env=environment)
    return ""


def restart_receivers(config, config_path):
    """Restart the receivers of other releases and report each one; true when all run this release."""
    waiting, complete, current = [], True, 0
    revision = commit()
    for process in list(processes(config_path)):
        if process["command"] != "receive":
            print(f"Still on its previous release: {process['command']} (process {process['pid']}); restart it the way it was started.")
            continue
        named = re.search(r"--name (.*?)(?: --cwd |$)", process["arguments"])
        process["name"] = named[1] if named else f"process {process['pid']}"
        state = recorded(config, process)
        if state and state["pid"] == process["pid"] and (state["version"], state["commit"]) == (__version__, revision):
            current += 1
            continue
        reason = restart(config, config_path, process)
        if reason:
            complete = False
            print(f"Not restarted: {process['name']}: {reason}")
        else:
            process["asked"] = time.time()
            waiting.append(process)
    if current:
        print(f"Already on {__version__}: {current} session{'s' if current != 1 else ''}")
    if waiting:
        print(f"Restarting {len(waiting)} receiver{'s' if len(waiting) != 1 else ''}; sessions stay open…", flush=True)
    deadline = time.monotonic() + RESTART_SECONDS
    while waiting and time.monotonic() < deadline:
        time.sleep(.5)
        for process in list(waiting):
            state = recorded(config, process)
            if state and state["started"] >= process["asked"] and state["version"] == __version__:
                print(f"Now on {__version__}: {process['name']}", flush=True)
                waiting.remove(process)
    for process in waiting:
        print(f"No confirmation from {process['name']} after {RESTART_SECONDS} seconds; see {process['directory']}/receiver.log")
    return complete and not waiting


def update(config, config_path, *, check=False, installed=False):
    config_path = str(Path(config_path).expanduser().resolve())
    latest = asyncio.run(service_release(config))
    outdated = behind(__version__, latest["version"])
    if not installed or outdated:
        print(f"Installed: {label(__version__, commit())}\nCurrent release: {latest['version']}", flush=True)
    if check:
        print("An update is available." if outdated else "This connector is current.")
        return 0
    with session_lock(private_directory(config.state_dir) / "update"):
        if outdated:
            if installed:
                raise RuntimeError(f"The installation finished but this environment still has {__version__}")
            print(f"Installing {latest['version']}…", flush=True)
            install(latest["version"])
        else:
            return 0 if restart_receivers(config, config_path) else 1
    # The new release restarts the receivers with its own code.
    command = [sys.executable, "-m", "teamcomms.connectors.cli", "--config", config_path, "update", "--installed"]
    os.execv(sys.executable, command)

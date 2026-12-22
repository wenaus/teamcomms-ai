"""Rehearse a connector update under an open session, on a private PostgreSQL cluster.

A receiver of an older release delivers to a stand-in Claude session. The check then
installs the present source as a release, runs `update`, raises the release once more and
runs `update` again. Messages sent during each restart must arrive exactly once, with the
session's private token. Nothing outside the temporary directory is touched; the package
index and GitHub are read to build the client environment.

    .venv/bin/python tests/check_connector_update.py --old COMMIT
"""

import argparse
import json
import os
from pathlib import Path
import re
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
import time
from uuid import uuid4

import httpx

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))
from teamcomms import __version__  # noqa: E402
from teamcomms.release import REPOSITORY  # noqa: E402

TOKEN = "private-session-token"


def run(*command, **options):
    return subprocess.run([str(c) for c in command], check=True, text=True, capture_output=True, **options).stdout


def until(condition, seconds, what):
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        value = condition()
        if value:
            return value
        time.sleep(.2)
    raise SystemExit(f"FAIL: {what}")


class ClaudeSession:
    """A stand-in session: its registry record, its owning process and its private inbox socket."""

    def __init__(self, home):
        self.native_id, self.frames = str(uuid4()), []
        self.path = home / "inbox.sock"
        self.listener = socket.socket(socket.AF_UNIX)
        self.listener.bind(str(self.path))
        self.path.chmod(0o600)
        self.listener.listen()
        self.owner = subprocess.Popen(["sleep", "3600"])
        registry = home / ".claude/sessions"
        registry.mkdir(parents=True)
        (registry / "one.json").write_text(json.dumps({"sessionId": self.native_id, "pid": self.owner.pid,
            "messagingSocketPath": str(self.path), "status": "idle", "name": "open session"}))
        threading.Thread(target=self.accept, daemon=True).start()

    def accept(self):
        while True:
            connection, _ = self.listener.accept()
            with connection, connection.makefile() as lines:
                self.frames.append([json.loads(line) for line in lines])

    def received(self, text):
        return [f for f in self.frames if any(text in str(part.get("message")) for part in f)]


class Service:
    """The service from one source tree, on the private cluster."""

    def __init__(self, root, env):
        self.root, self.env, self.process = root, env, None
        with socket.socket() as probe:
            probe.bind(("127.0.0.1", 0))
            self.port = probe.getsockname()[1]
        self.url = f"http://127.0.0.1:{self.port}"

    def cli(self, source, *arguments):
        code = "import sys; from teamcomms.service.cli import main; sys.exit(main())"
        return [sys.executable, "-c", code, *arguments], {**self.env, "PYTHONPATH": str(source / "src")}

    def start(self, source):
        if self.process:
            self.process.terminate()
            self.process.wait(30)
        command, env = self.cli(source, "serve", "--port", str(self.port))
        self.process = subprocess.Popen(command, env=env, stdout=(self.root / "service.log").open("a"), stderr=subprocess.STDOUT)

        def ready():
            try:
                return httpx.get(self.url + "/health").status_code == 200
            except httpx.HTTPError:
                return False
        until(ready, 30, "the service did not start")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--old", required=True, help="Commit of the older connector")
    old = parser.parse_args().old
    bindir = Path(run("pg_config", "--bindir").strip())
    root = Path(tempfile.mkdtemp(prefix="tc-upd-"))
    print("evidence:", root)
    home, data = root / "home", root / "data"
    home.mkdir()
    env = {**{k: v for k, v in os.environ.items() if not k.startswith(("CLAUDE", "TEAMCOMMS"))},
           "TEAMCOMMS_DATABASE_URL": f"postgresql:///postgres?host={root}", "TEAMCOMMS_SECRET_KEY": "isolated-check-only",
           "TEAMCOMMS_ALLOWED_HOSTS": "localhost,127.0.0.1", "DJANGO_SETTINGS_MODULE": "teamcomms.service.settings"}
    run(bindir / "initdb", "-D", data, "--auth=trust", "--no-locale", "--encoding=UTF8")
    run(bindir / "pg_ctl", "-D", data, "-l", root / "postgres.log", "-o", f"-k {root} -c listen_addresses=''", "-w", "start")
    service, session, receivers = Service(root, env), ClaudeSession(home), set()
    try:
        # Two releases of the present source, tagged in a repository that stands in for GitHub.
        releases = root / "releases"
        run("git", "clone", "--quiet", ROOT, releases)
        shutil.copytree(ROOT / "src", releases / "src", dirs_exist_ok=True, ignore=shutil.ignore_patterns("__pycache__"))
        shutil.copy(ROOT / "pyproject.toml", releases / "pyproject.toml")
        git = ["git", "-C", releases, "-c", "user.name=check", "-c", "user.email=check@localhost"]
        following = __version__.rsplit(".", 1)[0] + "." + str(int(__version__.rsplit(".", 1)[1]) + 1)
        for version in (__version__, following):
            init = releases / "src/teamcomms/__init__.py"
            init.write_text(init.read_text().replace(f'"{__version__}"', f'"{version}"'))
            run(*git, "add", "-A")
            run(*git, "commit", "--quiet", "--allow-empty", "-m", version)
            run(*git, "tag", "-f", "v" + version)
        run(*git, "checkout", "--quiet", "v" + __version__)
        redirected = {**{k: v for k, v in env.items() if not k.startswith(("TEAMCOMMS", "DJANGO"))}, "HOME": str(home),
                      "GIT_CONFIG_COUNT": "1", "GIT_CONFIG_KEY_0": f"url.file://{releases}.insteadOf", "GIT_CONFIG_VALUE_0": REPOSITORY}

        command, service_env = service.cli(ROOT, "migrate")
        run(*command, env=service_env)

        def sql(statement):
            return run(bindir / "psql", "-h", root, "postgres", "-Atc", statement).strip()

        default = sql("select column_default from information_schema.columns "
                      "where table_name='teamcomms_comms_session' and column_name='data'")
        assert default == "'{}'::jsonb", default  # The previous release inserts sessions without the field.
        code = "import django, sys; django.setup(); from django.core.management import call_command as c; c('makemigrations', check=True, dry_run=True)"
        run(sys.executable, "-c", code, env=service_env)
        command, service_env = service.cli(ROOT, "bootstrap", "--team", "Team", "--owner", "Operator", "--token-file", str(root / "owner"))
        run(*command, env=service_env)
        service.start(ROOT)
        owner = httpx.Client(base_url=service.url, headers={"Authorization": "Bearer " + (root / "owner").read_text().strip()}, timeout=30)

        def api(method, path, body=None):
            response = owner.request(method, path, **({"json": body} if method == "POST" else {"params": body or {}}))
            assert response.status_code == 200, (path, response.status_code, response.text)
            return response.json()

        operator = api("GET", "/api/whoami")["participant_id"]
        member = api("POST", "/api/participants", {"name": "Member AI", "kind": "ai", "operator_id": operator})["participant_id"]
        issued = api("POST", "/api/credentials", {"participant_id": member,
            "scopes": ["directory:read", "sessions:write", "comms:read", "comms:write", "dialog:read", "dialog:write"]})
        (home / "token").write_text(next(v for v in issued.values() if isinstance(v, str) and v.startswith("tc_")))
        (home / "token").chmod(0o600)
        config = home / "connector.json"
        config.write_text(json.dumps({"url": service.url, "token_file": str(home / "token"), "host": "laptop",
                                      "state_dir": str(home / "state"), "greeting": False, "dialog_recording": False}))

        environment = root / "client"
        run(sys.executable, "-m", "venv", environment)
        python = environment / "bin/python"
        run(python, "-m", "pip", "install", "--quiet", f"teamcomms-ai[connectors] @ git+{REPOSITORY}@{old}",
            env={k: v for k, v in redirected.items() if not k.startswith("GIT_CONFIG")})

        def rows():
            listing = run("ps", "-ww", "-u", os.getuid(), "-o", "pid=,args=")
            found = [int(line.split()[0]) for line in listing.splitlines()
                     if f"--config {config} receive" in line and str(python) in line.split()[1]]
            receivers.update(found)
            return found

        def current(version):
            page = api("GET", "/api/comms/connectors")
            return next((c for c in page["connectors"] if c["host"] == "laptop" and c["connector_version"] == version), None)

        def send(text):
            target = next(s["session_id"] for s in api("GET", "/api/comms/sessions", {"include_offline": True})["sessions"]
                          if s["native_id"] == session.native_id)
            api("POST", "/api/comms/messages", {"message_id": str(uuid4()), "audience": {"session_ids": [target]}, "content": text})

        def delivered(text):
            frames = until(lambda: session.received(text), 60, f"{text!r} did not arrive")
            time.sleep(2)
            assert len(session.received(text)) == 1, f"{text!r} arrived {len(session.received(text))} times"
            assert frames[0][0] == {"type": "auth", "token": TOKEN}, "the session's private token was lost"

        subprocess.Popen([str(python), "-m", "teamcomms.connectors.cli", "--config", str(config), "receive",
            "--client", "claude", "--native-id", session.native_id, "--socket", str(session.path), "--pid", str(session.owner.pid),
            "--name", "open session", "--cwd", "/work dir", "--model", "", "--transcript", ""],
            env={**redirected, "CLAUDE_CODE_MESSAGING_SOCKET": str(session.path), "CLAUDE_CODE_MESSAGING_TOKEN": TOKEN},
            stdin=subprocess.DEVNULL, stdout=(root / "old-receiver.log").open("w"), stderr=subprocess.STDOUT, start_new_session=True)
        before = until(lambda: current(""), 30, "the older receiver did not register")
        assert before["behind"] and before["open"] == [{"version": "", "sessions": 1}], before
        send("first message")
        delivered("first message")
        first = rows()
        print(f"older connector {old[:7]}: delivers, and is listed with no version and behind")
        sql("update teamcomms_comms_session set data = data || '{\"other\": 1}'")

        def update(expect):
            process = subprocess.Popen([str(python), "-m", "teamcomms.connectors.cli", "--config", str(config), "update"],
                                       env=redirected, text=True, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
            started = time.monotonic()
            time.sleep(1.5)
            send(f"sent while moving to {expect}")
            output = process.communicate(timeout=300)[0]
            print("  " + output.strip().replace("\n", "\n  "))
            assert process.returncode == 0, "update failed"
            delivered(f"sent while moving to {expect}")
            row = until(lambda: current(expect), 30, f"{expect} was not reported")
            assert row["behind"] is False and row["open"] == [{"version": expect, "sessions": 1}], row
            assert re.fullmatch("[0-9a-f]{40}", row["connector_commit"]), row
            print(f"update to {expect}: {time.monotonic() - started:.0f} s, message sent meanwhile arrived once")

        # The first update installs by hand: the older release has no update command.
        run(python, "-m", "pip", "install", "--quiet", "--upgrade",
            f"teamcomms-ai[connectors] @ git+{REPOSITORY}@v{__version__}", env=redirected)
        update(__version__)
        second = rows()
        assert len(second) == 1 and second != first, (first, second)

        run(*git, "checkout", "--quiet", "v" + following)
        service.start(releases)
        update(following)
        third = rows()
        assert third == second, f"the receiver changed process: {second} to {third}"
        print("the second update kept the receiver's process", third[0])
        stored = json.loads(sql("select data from teamcomms_comms_session"))
        assert stored["other"] == 1 and stored["connector"]["version"] == following, stored
        print("session data:", stored)
        page = owner.get("/clients")
        assert page.status_code == 200 and "__" not in re.sub(r"[a-z]+__", "", page.text).replace("__main__", ""), page.text[:300]
        for asset in ("clients.js", "clients.css", "theme.js", "interface.css"):
            assert owner.get("/assets/" + asset).status_code == 200, asset
        print("clients page and its assets: 200")
        for pid in rows():
            started = time.monotonic()
            os.kill(pid, 15)
            until(lambda: pid not in rows(), 10, "the receiver did not stop promptly")
            print(f"receiver stopped {time.monotonic() - started:.1f} s after SIGTERM")
        print("PASS")
    finally:
        for pid in receivers:
            try:
                os.kill(pid, 15)
            except ProcessLookupError:
                pass
        session.owner.kill()
        if service.process:
            service.process.terminate()
        subprocess.run([str(bindir / "pg_ctl"), "-D", str(data), "-m", "fast", "stop"], stdout=subprocess.DEVNULL)


if __name__ == "__main__":
    main()

"""What the tests (conftest.py) and the check of the screens (screens/serve.py) both need: a throwaway database, one clock."""
import contextlib
import os
import pwd
import shutil
import socket
import subprocess
import tempfile
from collections.abc import Iterator
from pathlib import Path

PG_BIN = Path(os.environ.get("PG_BIN", "/usr/lib/postgresql/16/bin"))
BACKEND = Path(__file__).resolve().parents[1]


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def _run(cmd: list[str], as_user: str | None) -> None:
    if as_user:
        cmd = ["runuser", "-u", as_user, "--", *cmd]
    subprocess.run(cmd, check=True, capture_output=True, text=True)


@contextlib.contextmanager
def throwaway_database() -> Iterator[str]:
    """The address of an empty PostgreSQL 16 from local binaries, gone afterwards."""
    as_user = "postgres" if os.geteuid() == 0 else None  # postgres refuses to run as root
    tmp = Path(tempfile.mkdtemp(prefix="sportapp-pg-"))
    if as_user:
        os.chown(tmp, pwd.getpwnam(as_user).pw_uid, pwd.getpwnam(as_user).pw_gid)
    data, port = tmp / "data", free_port()
    _run([str(PG_BIN / "initdb"), "-D", str(data), "-A", "trust", "-U", "sport", "-E", "UTF8", "--locale=C.UTF-8"], as_user)
    _run([str(PG_BIN / "pg_ctl"), "-D", str(data), "-w", "-l", str(tmp / "log"),
          "-o", f"-p {port} -k {tmp} -c listen_addresses=127.0.0.1 -c fsync=off", "start"], as_user)
    try:
        _run([str(PG_BIN / "createdb"), "-h", "127.0.0.1", "-p", str(port), "-U", "sport", "sport_test"], as_user)
        yield f"postgresql+psycopg://sport@127.0.0.1:{port}/sport_test"
    finally:
        subprocess.run(["runuser", "-u", as_user, "--"] * bool(as_user)
                       + [str(PG_BIN / "pg_ctl"), "-D", str(data), "-m", "immediate", "stop"],
                       capture_output=True)
        shutil.rmtree(tmp, ignore_errors=True)


def stamp_by_app_clock() -> None:
    """Rows are stamped by the app's clock (services/clock.py), not by the database's: a test that sets the clock would
    otherwise compare two times that have nothing to do with each other and pass on some weekdays only."""
    from sqlalchemy import ColumnDefault

    from app.models import Base
    from app.services import clock
    for table in Base.metadata.tables.values():
        for c in table.columns:
            if c.name in ("created_at", "updated_at") and c.server_default is not None:
                ColumnDefault(lambda: clock.now())._set_parent_with_dispatch(c)
                if c.onupdate is not None:
                    ColumnDefault(lambda: clock.now(), for_update=True)._set_parent_with_dispatch(c)

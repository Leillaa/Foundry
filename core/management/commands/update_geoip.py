"""Downloads the DB-IP Lite country database (free, CC BY 4.0) for the visitor counter.

    python manage.py update_geoip               — download now
    python manage.py update_geoip --if-older 30 — only if the database is missing or older than 30 days

The database is published monthly. The file is replaced only when the new one downloaded and opens.
"""

import gzip
import os
import shutil
import tempfile
import time
import urllib.request
from datetime import date
from pathlib import Path

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError

URL = "https://download.db-ip.com/free/dbip-country-lite-{month}.mmdb.gz"


def months():
    """This month and the previous one: early in a month the fresh file may not be out yet."""
    today = date.today()
    previous = date(today.year - (today.month == 1), 12 if today.month == 1 else today.month - 1, 1)
    return [today.strftime("%Y-%m"), previous.strftime("%Y-%m")]


class Command(BaseCommand):
    help = "Download the country database for the visitor counter"

    def add_arguments(self, parser):
        parser.add_argument("--if-older", type=int, default=0, metavar="DAYS")

    def handle(self, *args, **options):
        target = Path(settings.GEOIP_DB)
        if options["if_older"] and target.exists() and time.time() - target.stat().st_mtime < options["if_older"] * 86400:
            self.stdout.write("The country database is fresh.")
            return
        target.parent.mkdir(parents=True, exist_ok=True)
        last_error = None
        for month in months():
            fd, temporary = tempfile.mkstemp(dir=target.parent, suffix=".mmdb")
            os.close(fd)
            try:
                request = urllib.request.Request(URL.format(month=month), headers={"User-Agent": "geoip-update"})
                with urllib.request.urlopen(request, timeout=60) as response, gzip.GzipFile(fileobj=response) as packed, open(temporary, "wb") as out:
                    shutil.copyfileobj(packed, out)
                import maxminddb

                with maxminddb.open_database(temporary) as reader:
                    reader.get("8.8.8.8")
                os.chmod(temporary, 0o644)
                os.replace(temporary, target)
                self.stdout.write(f"The country database is updated ({month}).")
                return
            except Exception as error:  # noqa: BLE001 — try the previous month
                last_error = error
            finally:
                if os.path.exists(temporary):
                    os.remove(temporary)
        raise CommandError(f"Could not download the country database: {last_error}")

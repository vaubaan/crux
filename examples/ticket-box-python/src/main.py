"""Production wiring ("edge" zone): the same app, real adapters, a real store."""
import json
import sys

from crux import MemoryStore, create_runtime

from app import app
from clouds.payments.adapter import payments_adapter


def start(payments_url, payments_key, mailer):
    return create_runtime(
        app,
        adapters={"payments": payments_adapter(payments_url, payments_key), "mailer": mailer},
        store=MemoryStore(),  # replace with a transactional store
        log=lambda record: sys.stdout.write(json.dumps(record) + "\n"),
    )

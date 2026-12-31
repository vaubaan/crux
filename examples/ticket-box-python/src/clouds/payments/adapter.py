"""Real payment adapter. This file is in the "edge" zone: it is never loaded by the
simulation and a change here always gets a review."""
import json
import urllib.request


def payments_adapter(base_url, api_key):
    def call(request):
        http = urllib.request.Request(
            f'{base_url}/{request["op"]}',
            data=json.dumps(request["input"]).encode(),
            method="POST",
            headers={
                "authorization": f"Bearer {api_key}",
                "content-type": "application/json",
                "idempotency-key": request["key"],
            },
        )
        with urllib.request.urlopen(http, timeout=10) as response:
            return json.load(response)

    return call

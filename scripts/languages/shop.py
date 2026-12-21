import sys
from opentelemetry.instrumentation.auto_instrumentation import initialize

initialize()

from flask import Flask
import requests

app = Flask(__name__)


@app.get("/checkout")
def checkout():
    result = requests.get(f"http://127.0.0.1:{int(sys.argv[1])}/stock", timeout=10)
    return "", result.status_code


with app.test_client() as client:
    assert client.get("/checkout").status_code == 503

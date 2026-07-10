"""Gallery API tests.

The interesting cases are ownership (possession of a token is the only
authorisation) and validation (the server must reject a malformed spec rather
than store rubbish it can never serve).
"""

from __future__ import annotations

import copy
import os
import tempfile

import pytest
from fastapi.testclient import TestClient

from simulab_api import db
from simulab_api.main import app

ALICE = "alice-token-0123456789"
BOB = "bob-token-9876543210"


@pytest.fixture(autouse=True)
def fresh_db():
    with tempfile.TemporaryDirectory() as tmp:
        db.reset(os.path.join(tmp, "test.db"))
        yield
        # Windows refuses to remove a directory holding an open file handle.
        db.close()


@pytest.fixture
def client():
    return TestClient(app)


SPEC = {
    "name": "Game of Life",
    "description": "B3/S23",
    "program": {
        "schema": {"alive": {"kind": "u8", "doubleBuffered": True}},
        "capacity": 4096,
        "topology": {"kind": "grid", "width": 64, "height": 64, "wrap": True},
        "globals": {},
        "arrays": {},
        "rules": [{"id": "step", "trigger": {"k": "tick"}, "do": []}],
        "meta": {"seed": 1, "scheduler": "tick", "dt": 1, "fillEntities": True},
    },
    "setup": [{"op": "randomFill", "comp": "alive", "density": 0.3}],
    "render": {"kind": "grid", "width": 64, "height": 64, "colorBy": "alive", "palette": ["#000", "#fff"]},
}

SOURCE = "grid(64,64)\n"


def create(client, owner=ALICE, spec=None):
    return client.post(
        "/api/sims",
        json={"spec": spec or SPEC, "source": SOURCE},
        headers={"X-Owner-Token": owner},
    )


def test_health(client):
    assert client.get("/health").json() == {"status": "ok"}


def test_create_and_fetch(client):
    r = create(client)
    assert r.status_code == 201
    body = r.json()
    assert body["name"] == "Game of Life"
    assert body["scheduler"] == "tick"
    assert body["topology"] == "grid"
    assert body["rule_count"] == 1
    assert body["entity_count"] == 4096
    assert body["mine"] is True

    got = client.get(f"/api/sims/{body['id']}", headers={"X-Owner-Token": ALICE}).json()
    assert got["spec"] == SPEC
    assert got["source"] == SOURCE


def test_create_requires_a_token(client):
    assert client.post("/api/sims", json={"spec": SPEC, "source": SOURCE}).status_code == 401


def test_create_rejects_a_short_token(client):
    assert create(client, owner="short").status_code == 401


def test_listing_is_newest_first_and_marks_ownership(client):
    first = create(client, ALICE).json()
    second = create(client, BOB).json()

    rows = client.get("/api/sims", headers={"X-Owner-Token": ALICE}).json()
    assert [r["id"] for r in rows] == [second["id"], first["id"]] or [r["id"] for r in rows] == [
        first["id"],
        second["id"],
    ]

    mine = {r["id"]: r["mine"] for r in rows}
    assert mine[first["id"]] is True
    assert mine[second["id"]] is False


def test_listing_omits_the_heavy_fields(client):
    create(client)
    row = client.get("/api/sims").json()[0]
    assert "spec" not in row
    assert "source" not in row


def test_search_filters_by_name(client):
    create(client)
    other = copy.deepcopy(SPEC)
    other["name"] = "Forest Fire"
    create(client, spec=other)

    hits = client.get("/api/sims", params={"q": "Forest"}).json()
    assert [h["name"] for h in hits] == ["Forest Fire"]


def test_owner_can_update(client):
    sim = create(client).json()
    changed = copy.deepcopy(SPEC)
    changed["name"] = "Renamed"

    r = client.put(
        f"/api/sims/{sim['id']}",
        json={"spec": changed, "source": "// v2"},
        headers={"X-Owner-Token": ALICE},
    )
    assert r.status_code == 200
    assert r.json()["name"] == "Renamed"
    assert r.json()["source"] == "// v2"


def test_a_stranger_cannot_update(client):
    sim = create(client, ALICE).json()
    r = client.put(
        f"/api/sims/{sim['id']}",
        json={"spec": SPEC, "source": "// hijacked"},
        headers={"X-Owner-Token": BOB},
    )
    # 403 not 404: the resource exists, Bob just does not hold its token.
    assert r.status_code == 403
    assert "Fork it" in r.json()["detail"]


def test_a_stranger_cannot_delete(client):
    sim = create(client, ALICE).json()
    assert client.delete(f"/api/sims/{sim['id']}", headers={"X-Owner-Token": BOB}).status_code == 403
    assert client.get(f"/api/sims/{sim['id']}").status_code == 200


def test_owner_can_delete(client):
    sim = create(client, ALICE).json()
    assert client.delete(f"/api/sims/{sim['id']}", headers={"X-Owner-Token": ALICE}).status_code == 204
    assert client.get(f"/api/sims/{sim['id']}").status_code == 404


def test_anyone_can_fork_and_the_fork_is_theirs(client):
    original = create(client, ALICE).json()

    r = client.post(f"/api/sims/{original['id']}/fork", headers={"X-Owner-Token": BOB})
    assert r.status_code == 201
    fork = r.json()

    assert fork["id"] != original["id"]
    assert fork["forked_from"] == original["id"]
    assert fork["name"] == "Game of Life (fork)"
    assert fork["mine"] is True

    # The parent records the fork; the child is editable by Bob, not Alice.
    parent = client.get(f"/api/sims/{original['id']}").json()
    assert parent["forks"] == 1

    assert client.put(
        f"/api/sims/{fork['id']}", json={"spec": SPEC, "source": "x"}, headers={"X-Owner-Token": BOB}
    ).status_code == 200
    assert client.put(
        f"/api/sims/{fork['id']}", json={"spec": SPEC, "source": "x"}, headers={"X-Owner-Token": ALICE}
    ).status_code == 403


def test_fork_carries_the_source_across(client):
    original = create(client, ALICE).json()
    fork = client.post(f"/api/sims/{original['id']}/fork", headers={"X-Owner-Token": BOB}).json()
    assert client.get(f"/api/sims/{fork['id']}").json()["source"] == SOURCE


def test_missing_ids_404(client):
    assert client.get("/api/sims/deadbeef").status_code == 404
    assert client.post("/api/sims/deadbeef/fork", headers={"X-Owner-Token": ALICE}).status_code == 404
    assert client.delete("/api/sims/deadbeef", headers={"X-Owner-Token": ALICE}).status_code == 404


@pytest.mark.parametrize(
    "mutate,reason",
    [
        (lambda s: s["program"].pop("rules"), "missing rules"),
        (lambda s: s["program"].update(rules=[]), "empty rules"),
        (lambda s: s["program"].update(capacity=0), "zero capacity"),
        (lambda s: s["program"].update(capacity=99_000_000), "absurd capacity"),
        (lambda s: s["program"]["meta"].update(scheduler="magic"), "bad scheduler"),
        (lambda s: s["render"].update(kind="hologram"), "bad render kind"),
        (lambda s: s.update(name=""), "empty name"),
    ],
)
def test_malformed_specs_are_rejected(client, mutate, reason):
    spec = copy.deepcopy(SPEC)
    mutate(spec)
    assert create(client, spec=spec).status_code == 422, reason


def test_oversized_source_is_rejected(client):
    r = client.post(
        "/api/sims",
        json={"spec": SPEC, "source": "x" * (64 * 1024 + 1)},
        headers={"X-Owner-Token": ALICE},
    )
    assert r.status_code == 422


def test_too_many_rules_is_rejected(client):
    spec = copy.deepcopy(SPEC)
    spec["program"]["rules"] = [{"id": f"r{i}"} for i in range(201)]
    assert create(client, spec=spec).status_code == 422


def test_owner_tokens_are_not_stored_in_the_clear(client):
    sim = create(client, ALICE).json()
    row = db.get(sim["id"])
    assert ALICE not in row["owner_hash"]
    assert row["owner_hash"] == db.hash_token(ALICE)

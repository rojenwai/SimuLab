"""SimuLab gallery API.

Save, browse and fork simulations. There is no user account system: a client
generates an opaque owner token once and keeps it in localStorage. Possession
of the token is what authorises editing, and only its hash is stored.

The server treats a simulation as inert data. It never compiles the DSL source
and never evaluates the rule IR -- both are just columns. Running a simulation
happens entirely in the visitor's browser, against their own engine build.
"""

from __future__ import annotations

import json
import os
from contextlib import asynccontextmanager
from typing import Annotated

from fastapi import Depends, FastAPI, Header, HTTPException, Query, Response
from fastapi.middleware.cors import CORSMiddleware

from . import db
from .models import Sim, SimCreate, SimSummary, SimUpdate


@asynccontextmanager
async def lifespan(_: FastAPI):
    db.connect()
    yield
    db.close()


app = FastAPI(
    title="SimuLab Gallery",
    version="0.1.0",
    description="Store and share rule-based simulations as data.",
    lifespan=lifespan,
)

# The browser app is the only client. Configure for deployment.
app.add_middleware(
    CORSMiddleware,
    allow_origins=os.environ.get("SIMULAB_CORS", "http://localhost:3000").split(","),
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)

OwnerToken = Annotated[str | None, Header(alias="X-Owner-Token")]


def _row_to_summary(row, owner: str | None) -> SimSummary:
    return SimSummary(
        id=row["id"],
        name=row["name"],
        description=row["description"],
        scheduler=row["scheduler"],
        topology=row["topology"],
        rule_count=row["rule_count"],
        entity_count=row["entity_count"],
        forked_from=row["forked_from"],
        forks=row["forks"],
        created_at=row["created_at"],
        updated_at=row["updated_at"],
        mine=db.owns(row, owner),
    )


def _row_to_sim(row, owner: str | None) -> Sim:
    return Sim(
        **_row_to_summary(row, owner).model_dump(),
        spec=json.loads(row["spec"]),
        source=row["source"],
    )


def require_owner(token: OwnerToken = None) -> str:
    # The default matters: without it FastAPI marks the header required and
    # answers 422 for an anonymous request, where 401 is the honest status.
    if not token or len(token) < 8:
        raise HTTPException(status_code=401, detail="Missing or malformed X-Owner-Token")
    return token


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/api/sims", response_model=list[SimSummary])
def list_sims(
    owner: OwnerToken = None,
    limit: int = Query(50, ge=1, le=200),
    offset: int = Query(0, ge=0),
    q: str | None = Query(None, max_length=120),
) -> list[SimSummary]:
    return [_row_to_summary(r, owner) for r in db.listing(limit, offset, q)]


@app.get("/api/sims/{sim_id}", response_model=Sim)
def get_sim(sim_id: str, owner: OwnerToken = None) -> Sim:
    row = db.get(sim_id)
    if not row:
        raise HTTPException(status_code=404, detail="No such simulation")
    return _row_to_sim(row, owner)


@app.post("/api/sims", response_model=Sim, status_code=201)
def create_sim(body: SimCreate, owner: Annotated[str, Depends(require_owner)]) -> Sim:
    sim_id = db.create(body.spec.model_dump(), body.source, owner)
    row = db.get(sim_id)
    assert row is not None
    return _row_to_sim(row, owner)


@app.put("/api/sims/{sim_id}", response_model=Sim)
def update_sim(sim_id: str, body: SimUpdate, owner: Annotated[str, Depends(require_owner)]) -> Sim:
    row = db.get(sim_id)
    if not row:
        raise HTTPException(status_code=404, detail="No such simulation")
    if not db.owns(row, owner):
        # 403, not 404: the resource exists, you just do not hold its token.
        raise HTTPException(status_code=403, detail="Not your simulation. Fork it instead.")

    db.update(sim_id, body.spec.model_dump(), body.source)
    updated = db.get(sim_id)
    assert updated is not None
    return _row_to_sim(updated, owner)


@app.post("/api/sims/{sim_id}/fork", response_model=Sim, status_code=201)
def fork_sim(sim_id: str, owner: Annotated[str, Depends(require_owner)]) -> Sim:
    parent = db.get(sim_id)
    if not parent:
        raise HTTPException(status_code=404, detail="No such simulation")

    spec = json.loads(parent["spec"])
    spec["name"] = f"{spec['name']} (fork)"
    new_id = db.create(spec, parent["source"], owner, forked_from=sim_id)
    row = db.get(new_id)
    assert row is not None
    return _row_to_sim(row, owner)


@app.delete("/api/sims/{sim_id}", status_code=204)
def delete_sim(sim_id: str, owner: Annotated[str, Depends(require_owner)]) -> Response:
    row = db.get(sim_id)
    if not row:
        raise HTTPException(status_code=404, detail="No such simulation")
    if not db.owns(row, owner):
        raise HTTPException(status_code=403, detail="Not your simulation")
    db.delete(sim_id)
    return Response(status_code=204)

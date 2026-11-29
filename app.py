"""OrbitHunter's public API and static web application."""
import asyncio
import base64
import gzip
import hashlib
import json
import sqlite3
import io
import os
import re
import sys
import tempfile
from datetime import date
from functools import lru_cache
from pathlib import Path
from urllib.parse import quote
from zipfile import ZIP_DEFLATED, ZipFile

import httpx
import numpy as np
from fastapi import FastAPI, File, Form, HTTPException, Query, Request, UploadFile
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import FileResponse, JSONResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT / "engine"))
from orbithunter.search import search
from server import archive, cube
from server.demo import synthetic_search

app = FastAPI(title="Chronosky", docs_url=None, redoc_url=None)
STATIC = ROOT / "dist"
search_slot = asyncio.Lock()
UPLOAD_LIMIT = 565 * 1024 * 1024
FILE_LIMIT = 96 * 1024 * 1024


def uploads_enabled():
    return os.getenv("ORBITHUNTER_UPLOADS", "0" if os.getenv("VERCEL") else "1") == "1"

@app.middleware("http")
async def enforce_upload_limit(request: Request, call_next):
    if request.url.path == "/api/search/fits":
        if not uploads_enabled():
            return JSONResponse({"detail": "Full-frame uploads are available on the local OrbitHunter server."}, 503)
        length = request.headers.get("content-length", "")
        if not length.isdecimal():
            return JSONResponse({"detail": "A content length is required for FITS uploads."}, 411)
        if int(length) > UPLOAD_LIMIT:
            return JSONResponse({"detail": "The FITS files exceed the upload limit."}, 413)
    return await call_next(request)


@app.post("/api/candidate-reports")
async def candidate_report(request: Request):
    path = os.environ.get("ORBITHUNTER_REVIEW_DB")
    token = os.environ.get("BLOB_READ_WRITE_TOKEN")
    if not path and not token:
        raise HTTPException(503, "The review queue is offline. Your entries can still be exported.")
    body = bytearray()
    async for chunk in request.stream():
        body.extend(chunk)
        if len(body) > 250_000:
            raise HTTPException(413, "Export a smaller investigation for review.")
    try:
        entries = json.loads(body)["entries"]
        if not isinstance(entries, list) or not 1 <= len(entries) <= 200 or not all(
            isinstance(e, dict) and isinstance(e.get("id"), str) and isinstance(e.get("note"), str)
            for e in entries
        ):
            raise ValueError()
    except (ValueError, KeyError, TypeError) as error:
        raise HTTPException(422, "The report needs saved notebook entries.") from error
    payload = json.dumps(entries, sort_keys=True)
    identifier = hashlib.sha256(payload.encode()).hexdigest()[:24]
    if token and not path:
        async with httpx.AsyncClient(timeout=15) as client:
            response = await client.put("https://vercel.com/api/blob/",
                params={"pathname": f"unverified/{identifier}.json"},
                headers={"authorization": f"Bearer {token}", "x-api-version": "13",
                         "x-vercel-blob-access": "private", "x-content-type": "application/json",
                         "x-add-random-suffix": "0", "x-allow-overwrite": "1"},
                json={"id": identifier, "status": "unverified", "entries": entries})
        if not response.is_success:
            raise HTTPException(503, "The review store could not accept this report. Your notebook is saved locally.")
        return {"id": identifier, "status": "unverified"}
    def store():
        with sqlite3.connect(path) as db:
            db.execute("CREATE TABLE IF NOT EXISTS reports (id TEXT PRIMARY KEY, entries TEXT, status TEXT DEFAULT 'unverified', received TEXT DEFAULT CURRENT_TIMESTAMP)")
            db.execute("INSERT OR IGNORE INTO reports (id, entries) VALUES (?, ?)", (identifier, payload))
    await run_in_threadpool(store)
    return {"id": identifier, "status": "unverified"}


@lru_cache(maxsize=1)
def asteroid_catalogue():
    return json.loads((STATIC / "assets" / "asteroids.json").read_text())


@app.get("/api/asteroids/{index}.fits")
def asteroid_fits(index: int):
    rows = asteroid_catalogue()
    if not 0 <= index < len(rows):
        raise HTTPException(404)
    name = rows[index]["file"]
    with ZipFile(STATIC / "assets" / f"asteroid-part-{index//25}.zip") as archive_file:
        payload = archive_file.read(name)
    return Response(payload, media_type="application/fits", headers={
        "Content-Disposition": f'attachment; filename="{name}"',
        "Cache-Control": "public, max-age=86400"})


@lru_cache(maxsize=24)
def asteroid_plane(index):
    from astropy.io import fits
    from astropy.wcs import WCS
    from scipy.ndimage import map_coordinates
    with fits.open(io.BytesIO(asteroid_fits(index).body)) as hdus:
        hdu = hdus[0]
        row = asteroid_catalogue()[index]
        grid, sky = archive.reference_grid(row["ra"], row["dec"], .06, 80)
        x, y = WCS(hdu.header).celestial.world_to_pixel_values(*sky)
        values = map_coordinates(hdu.data.astype("float32"), [y,x], order=0, mode="constant", cval=np.nan)
        return values[::-1].copy(), row


@app.get("/api/asteroids/{index}.pixels")
def asteroid_pixels(index: int):
    values, row = asteroid_plane(index)
    return {"value":base64.b64encode(values.astype("<f4").tobytes()).decode(), "width":80,"height":80,
            "grid":{"ra":row["ra"],"dec":row["dec"],"size":.06}}


@app.get("/api/asteroids/{index}.png")
def asteroid_preview(index: int):
    from astropy.io import fits
    from PIL import Image
    values, _ = asteroid_plane(index)
    low, high = np.nanpercentile(values, [17, 99.8])
    stretch = np.clip((values-low) / max(high-low, 1e-12), 0, 1)
    gray = np.nan_to_num(255*np.arcsinh(11*stretch)/np.arcsinh(11)).astype("uint8")
    output = io.BytesIO()
    Image.fromarray(gray).save(output, format="PNG")
    return Response(output.getvalue(), media_type="image/png", headers={"Cache-Control":"public, max-age=86400"})


@app.get("/api/vesta-science/{index}")
def vesta_science(index: int):
    if index not in (0,1,2):
        raise HTTPException(404)
    return Response((STATIC / "assets" / f"vesta-science-{index}.gz").read_bytes(),
                    media_type="application/json", headers={"Content-Encoding":"gzip","Cache-Control":"public, max-age=86400"})


@app.get("/api/health")
def health():
    return {"status": "ok", "fits_uploads": uploads_enabled()}


@app.get("/api/observations")
def observations(ra: float = Query(ge=0, lt=360), dec: float = Query(ge=-90, le=90),
                 radius: float = Query(default=0.005, ge=0, le=0.25),
                 collection: str = "spherex_dr1", detector: int | None = Query(default=None, ge=1, le=6),
                 start: date | None = None, end: date | None = None,
                 wavelength: float | None = Query(default=None, ge=0.7, le=5.05),
                 page: int = Query(default=1, ge=1), page_size: int = Query(default=100, ge=1, le=250)):
    if collection not in (*archive.COLLECTIONS, "all"):
        raise HTTPException(422, "Choose a supported SPHEREx release.")
    if start and end and start > end:
        raise HTTPException(422, "Choose an end date after the start date.")
    try:
        if (ra, dec, radius, collection) == (83.822, -5.391, .25, "all") and not any((detector, start, end, wavelength)):
            with gzip.open(STATIC / "assets" / "orion-field.json.gz", "rt") as saved:
                rows, summary = json.load(saved)
        else:
            rows, summary = archive.archive_metadata(ra, dec, radius, collection, detector,
                                        str(start) if start else None, str(end) if end else None, wavelength)
    except (httpx.HTTPError, ValueError) as error:
        raise HTTPException(502, "NASA’s archive is temporarily unavailable. Try again or open a saved field.") from error
    first = (page - 1) * page_size
    return JSONResponse({"observations": rows[first:first + page_size], "summary": summary,
                         "page": page, "page_size": page_size, "source": "NASA / IPAC IRSA"},
                        headers={"Cache-Control": "no-store" if summary["partial"] else "public, max-age=120, s-maxage=180"})


@app.get("/api/context")
def context(ra: float = Query(ge=0, lt=360), dec: float = Query(ge=-90, le=90),
            fov: float = Query(ge=.03, le=55), height: int = Query(ge=200, le=720)):
    try:
        content = archive.context_image(ra, dec, fov, height)
    except (ValueError, httpx.HTTPError) as error:
        raise HTTPException(502, "The sky context image is temporarily unavailable.") from error
    return Response(content, media_type="image/jpeg", headers={"Cache-Control": "public, max-age=900"})


@app.get("/api/cube/bands")
def cube_bands():
    try:
        return JSONResponse({"bands": cube.bands(), "source": "SPHEREx DR1 · NASA / IPAC IRSA"},
                            headers={"Cache-Control": "public, max-age=3600"})
    except (httpx.HTTPError, KeyError, ValueError) as error:
        raise HTTPException(502, "The SPHEREx spectral bands are temporarily unavailable.") from error


@app.get("/api/cube/map")
def cube_map(ra: float = Query(ge=0, lt=360), dec: float = Query(ge=-90, le=90),
             fov: float = Query(ge=.03, le=55), height: int = Query(ge=200, le=720),
             band: int = Query(ge=1, le=102)):
    try:
        content = cube.render(ra, dec, fov, height, band)
    except (httpx.HTTPError, ValueError, OSError) as error:
        raise HTTPException(502, "The SPHEREx sky map is temporarily unavailable.") from error
    return Response(content, media_type="image/png", headers={"Cache-Control": "public, max-age=86400"})


@app.get("/api/cube/composite")
def cube_composite(ra: float = Query(ge=0, lt=360), dec: float = Query(ge=-90, le=90),
                   fov: float = Query(ge=.03, le=55), height: int = Query(ge=200, le=720),
                   ranges: str = Query(max_length=90)):
    try:
        limits = tuple(tuple(map(float, pair.split("-"))) for pair in ranges.split(","))
        if len(limits) != 3 or any(len(pair) != 2 or not .7 <= pair[0] <= pair[1] <= 5.05 for pair in limits):
            raise ValueError()
        content = cube.composite(ra, dec, fov, height, limits)
    except ValueError as error:
        raise HTTPException(422, "Choose three valid infrared ranges with published coverage.") from error
    except (httpx.HTTPError, OSError) as error:
        raise HTTPException(502, "The archive cube is unavailable.") from error
    return Response(content, media_type="image/png", headers={"Cache-Control": "public, max-age=86400"})


@app.get("/api/tap/coverage")
def tap_coverage(ra: float = Query(ge=0, lt=360), dec: float = Query(ge=-90, le=90)):
    try:
        return {"collections": archive.tap_field(ra, dec, date.today().isoformat())}
    except (httpx.HTTPError, ValueError) as error:
        raise HTTPException(502, "IRSA TAP coverage is temporarily unavailable.") from error


@app.get("/api/resolve")
def resolve(name: str = Query(min_length=2, max_length=80)):
    try:
        response = httpx.get("https://cds.unistra.fr/cgi-bin/nph-sesame/-oI/SNV?" + quote(name, safe=""),
                             timeout=8)
        response.raise_for_status()
    except httpx.HTTPError as error:
        raise HTTPException(502, "The name service is unavailable. You can enter coordinates.") from error
    match = re.search(r"^%J\s+([\d.+-]+)\s+([\d.+-]+)", response.text, re.M)
    if not match:
        raise HTTPException(404, "No coordinates found for that name.")
    return {"ra": float(match[1]), "dec": float(match[2])}


class Sequence(BaseModel):
    ra: float = Field(ge=0, lt=360)
    dec: float = Field(ge=-90, le=90)
    size: float = Field(default=0.2, ge=0.02, le=0.36)
    products: list[str] = Field(min_length=1, max_length=5)
    stretch: str = Field(default="asinh", pattern="^(asinh|linear)$")


@app.get("/api/frame")
def archive_frame(product: str = Query(max_length=280), ra: float = Query(ge=0, lt=360),
                  dec: float = Query(ge=-90, le=90), size: float = Query(default=.18, ge=.02, le=.48),
                  view: str = Query(default="image", pattern="^(image|mask|native|fits|metadata|investigation)$"),
                  stretch: str = Query(default="asinh", pattern="^(asinh|linear|log|zscale)$"),
                  anchor: str | None = Query(default=None, max_length=280),
                  pixels: int | None = Query(default=None, ge=32, le=288)):
    try:
        archive.product_url(product)
        if anchor is not None:
            archive.product_url(anchor)
        if view == "native":
            return Response(archive.cutout(product, ra, dec, size), media_type="application/fits",
                            headers={"Content-Disposition": "attachment; filename=observation-cutout.fits",
                                     "Cache-Control": "public, max-age=86400"})
        if view in ("fits", "investigation"):
            image, meta, grid, layers = archive.investigation_frame(product, ra, dec, size, pixels)
            if view == "investigation":
                return JSONResponse(archive.investigation_payload(image, meta, layers),
                                    headers={"Cache-Control": "public, max-age=86400"})
        else:
            image, meta, grid = archive.aligned_frame(product, ra, dec, size)
        if view == "metadata":
            return JSONResponse(meta, headers={"Cache-Control": "public, max-age=86400"})
        if view == "fits":
            content = archive.frame_fits(image, meta, grid, layers)
            media = "application/fits"
        elif view == "mask":
            content = archive.png((~np.isfinite(image)).astype(float), 0, 1, palette="gray", stretch="linear")
            media = "image/png"
        else:
            try:
                low, high = archive.display_limits(anchor or product, ra, dec, size, True) if stretch == "zscale" else archive.display_limits(anchor or product, ra, dec, size)
            except (ValueError, httpx.HTTPError):
                low, high = archive.display_limits(product, ra, dec, size)
            content = archive.png(image, low, high, stretch=stretch)
            media = "image/png"
    except (ValueError, httpx.HTTPError) as error:
        raise HTTPException(422, "That archive image could not be opened at this location.") from error
    return Response(content, media_type=media, headers={"Cache-Control": "public, max-age=86400"})


@app.get("/api/observation-fits.py")
def browser_fits_quality():
    return FileResponse(ROOT / "server" / "observation_fits.py", media_type="text/plain")


@app.post("/api/sequence")
def sequence(request: Sequence):
    try:
        from concurrent.futures import ThreadPoolExecutor
        for product in request.products:
            archive.product_url(product)
        with ThreadPoolExecutor(max_workers=5) as pool:
            fits = list(pool.map(lambda product: archive.cutout(product, request.ra, request.dec,
                                                                min(0.52, request.size * 1.45)), request.products))
        aligned, wcs, low, high = archive.align(fits, request.ra, request.dec, request.size)
        count = len(aligned)
        frames = []
        for data, meta in aligned:
            image = archive.png(data, low, high, stretch=request.stretch)
            mask = archive.png((~np.isfinite(data)).astype(float), 0, 1, palette="gray",
                               stretch="linear")
            frames.append({**meta, "image": "data:image/png;base64," + base64.b64encode(image).decode(),
                           "mask": "data:image/png;base64," + base64.b64encode(mask).decode()})
        return {"title": "Archive field", "kind": "archive", "source": "NASA / IPAC IRSA",
                "ra": request.ra, "dec": request.dec, "size": request.size, "frames": frames,
                "alignment": "Common ICRS tangent plane and shared intensity stretch",
                "wcs": dict(wcs.to_header()), "count": count}
    except (ValueError, httpx.HTTPError) as error:
        raise HTTPException(422, "Unable to align those cutouts. Choose images that cover the center of this region.") from error


@app.post("/api/search/synthetic")
async def search_practice():
    if search_slot.locked():
        raise HTTPException(429, "A search is already running. Try again in a moment.")
    async with search_slot:
        return await run_in_threadpool(synthetic_search)


@lru_cache(maxsize=1)
def browser_engine_archive():
    package = ROOT / "engine" / "orbithunter"
    buffer = io.BytesIO()
    with ZipFile(buffer, "w", compression=ZIP_DEFLATED) as archive_file:
        for module in sorted(package.glob("*.py")):
            archive_file.write(module, f"orbithunter/{module.name}")
    return buffer.getvalue()


@app.get("/api/search/engine")
def browser_engine():
    return Response(browser_engine_archive(), media_type="application/zip")


@app.post("/api/search/fits")
async def search_fits(d3: list[UploadFile] = File(), d6: list[UploadFile] = File(),
                      wave: UploadFile = File(), angle: UploadFile = File(),
                      speed_max: float = Form(90, gt=2, le=120)):
    if not uploads_enabled():
        raise HTTPException(503, "Full-frame uploads are available on the local OrbitHunter server.")
    if len(d3) != 3 or len(d6) != 3:
        raise HTTPException(422, "Add three D3 frames, three D6 frames and both D6 calibration maps.")
    if search_slot.locked():
        raise HTTPException(429, "A search is already running. Try again in a moment.")
    async with search_slot:
        with tempfile.TemporaryDirectory(prefix="orbithunter-") as folder:
            paths = []
            total = 0
            for index, upload in enumerate([*d3, *d6, wave, angle]):
                path = Path(folder) / f"input-{index}.fits"
                size = 0
                with path.open("wb") as output:
                    while chunk := await upload.read(1024 * 1024):
                        if not size and not chunk.startswith(b"SIMPLE  ="):
                            raise HTTPException(422, "Each input must be an uncompressed FITS file.")
                        size += len(chunk)
                        total += len(chunk)
                        if size > FILE_LIMIT or total > UPLOAD_LIMIT:
                            raise HTTPException(413, "The FITS files exceed the upload limit.")
                        output.write(chunk)
                paths.append(path)
            try:
                result = await run_in_threadpool(lambda: search(paths[:3], paths[3:6], *paths[6:], speed_max=speed_max))
            except (ValueError, TypeError, KeyError, IndexError, OSError) as error:
                raise HTTPException(422, str(error)[:260]) from error
    return {"kind": "upload", "title": "Uploaded field", "result": result}


app.mount("/assets", StaticFiles(directory=STATIC / "assets", check_dir=False), name="assets")


@app.get("/")
def home():
    return FileResponse(STATIC / "index.html")


@app.get("/{file_name}")
def static_file(file_name: str):
    if file_name == "sky-pictures.html":
        from fastapi.responses import RedirectResponse
        return RedirectResponse("/#movie")
    if file_name not in {"app.js", "styles.css", "favicon.svg", "sky-pictures.html"}:
        raise HTTPException(404)
    return FileResponse(STATIC / file_name)

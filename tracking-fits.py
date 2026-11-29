"""Read FITS images and celestial coordinates in OrbitHunter's browser worker."""
import json
import warnings

import numpy as np
from astropy.io import fits
from astropy.wcs import WCS
from astropy.time import Time

coordinates = {}


def open_frame(key):
    with warnings.catch_warnings(), fits.open("/tracking-input/frame.fits", memmap=False) as file:
        warnings.simplefilter("ignore")
        candidates = [h for h in file if getattr(h,"is_image",False) and h.shape and len(h.shape)>=2
                      and all(n == 1 for n in h.shape[:-2]) and h.name not in
                      ("VARIANCE","ERR","DQ","FLAGS","EPSF","ZODI","OHSTATUS","WAVE_CTR","WAVE_WIDTH")]
        image = next((h for h in candidates if h.name in ("IMAGE","SCI","SCIENCE","FLUX")),next(iter(candidates),None))
        if image is None:
            raise ValueError("This file has no 2D science image. Choose an image FITS or a spatial cutout.")
        height, width = image.shape[-2:]
        if height * width > 40_000_000:
            raise ValueError("This FITS plane exceeds the image size limit.")
        step = max(1, int(np.ceil(max(height, width) / 1440)))
        with np.errstate(over="ignore", invalid="ignore"):
            data = np.array(image.data.reshape(height,width)[::step, ::step], dtype=np.float32, order="C")
        header = file[0].header.copy()
        header.update(image.header)
        known = spherex_flags(header)
        flags = plane(file, "FLAGS", image.shape)
        if flags is None and not known:
            flags = plane(file, "DQ", image.shape)
        if flags is not None:
            flags = np.array(flags[::step, ::step], dtype=np.uint32)
        variance = plane(file, "VARIANCE", image.shape)
        if variance is not None:
            variance = variance[::step, ::step]
        derived = plane(file, "OHSTATUS", image.shape) if header.get("OHFLAGS") == "SPHEREX" else None
        status = derived[::step, ::step] if derived is not None else display_status(data, flags, known)
        if flags is not None and not known:
            status[flags != 0] |= 4
        saturation = header.get("SATURATE")
        if isinstance(saturation, (int, float)) and np.isfinite(saturation):
            status[data >= saturation] |= 4
        data[status != 0] = np.nan
        y, x = np.indices(data.shape)
        wave, bandwidth, method = spectral_layers(file, image, x * step, y * step)
        date = None
        try:
            if header.get("DATE-AVG") or header.get("DATE-OBS"):
                date = Time(header.get("DATE-AVG") or header["DATE-OBS"], scale="utc").isot + "Z"
            elif "MJD-OBS" in header:
                date = Time(header["MJD-OBS"], format="mjd", scale="utc").isot + "Z"
        except (ValueError, TypeError):
            pass
        try:
            wcs = WCS(image.header, fobj=file).celestial
            if wcs.has_celestial:
                coordinates[key] = (wcs, step)
        except (ValueError, TypeError, RuntimeError, MemoryError):
            pass
        metadata = {"width": data.shape[1], "height": data.shape[0], "nativeWidth": width,
                    "nativeHeight": height, "factorX": step, "factorY": step, "date": date,
                    "wcs": key in coordinates, "detector": header.get("DETECTOR"),
                    "unit": str(header.get("BUNIT", "")).strip() or None,
                    "fits": True, "headers": metadata_headers(header), "flag_schema": ("spherex" if known else "unknown") if flags is not None else None,
                    "spectral_calibration": method, "valid": float(np.isfinite(data).mean())}
        metadata["psf"] = psf_profile(file, step)
        if key in coordinates:
            world = coordinates[key][0].pixel_to_world(width / 2 - .5, height / 2 - .5).icrs
            if np.isfinite([world.ra.deg, world.dec.deg]).all():
                metadata["center"] = [world.ra.deg, world.dec.deg]
        def flat(values, dtype):
            return np.ascontiguousarray(values, dtype=dtype).reshape(-1) if values is not None else np.zeros(0, dtype=dtype)
        return (json.dumps(metadata), flat(data,"f4"), flat(status,"u1"), flat(flags,"u4"),
                flat(variance,"f4"), flat(wave,"f4"), flat(bandwidth,"f4"))


def position_batch(key, ref, locations):
    points = np.asarray(json.loads(locations), dtype=float).reshape(-1, 2)
    if key not in coordinates:
        return "{}"
    with warnings.catch_warnings(), np.errstate(all="ignore"):
        warnings.simplefilter("ignore")
        wcs, step = coordinates[key]
        world = wcs.pixel_to_world(points[:, 0] * step, points[:, 1] * step).icrs
        result = {"sky": np.column_stack([world.ra.deg, world.dec.deg]).tolist()}
        if ref in coordinates:
            grid, ref_step = coordinates[ref]
            x, y = grid.world_to_pixel(world)
            result["reference"] = np.column_stack([x / ref_step, y / ref_step]).tolist()

    def valid_rows(values):
        return [p if all(np.isfinite(p)) else None for p in values]

    return json.dumps({name: valid_rows(values) for name, values in result.items()}, allow_nan=False)

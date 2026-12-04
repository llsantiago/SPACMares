#!/usr/bin/env python3
"""Coletor reproduzivel de dados meteo-oceanograficos (2026+) para os portos do SPAC.

Modos de operacao:
- Completo (padrao): coleta todo o historico desde 2026-01-01 usando CPTEC/INPE WW3
  (ftp.cptec.inpe.br) + complemento horario Open-Meteo (vento/chuva/temp e lacuna Fev-Abr/2026).
- Incremental (--incremental [--days-back 7]): preserva o historico salvo em data/meteo_2026.json
  e atualiza apenas os dias recentes/previsao exclusivamente a partir do CPTEC/INPE
  (WW3 FTP + BrasilAPI /cptec/v1/ondas e /clima/previsao), ideal para execucao diaria no GitHub Actions.
"""

from __future__ import annotations

import argparse
import csv
import datetime
import json
import math
import re
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path
from typing import Any

import requests
from requests.adapters import HTTPAdapter
from urllib3.util.retry import Retry

PORTS_META = [
    {
        "id": "areia_branca",
        "shortName": "Areia Branca (Termisa)",
        "state": "RN",
        "lat": -4.825,
        "lon": -37.040,
        "cptecCityId": 612,
    },
    {
        "id": "natal",
        "shortName": "Natal (Redinha / Praia do Meio)",
        "state": "RN",
        "lat": -5.767,
        "lon": -35.202,
        "cptecCityId": 235,
    },
    {
        "id": "natal_ponta_negra",
        "shortName": "Natal (Via Costeira / Ponta Negra)",
        "state": "RN",
        "lat": -5.882,
        "lon": -35.166,
        "cptecCityId": 235,
    },
    {
        "id": "recife",
        "shortName": "Recife",
        "state": "PE",
        "lat": -8.057,
        "lon": -34.867,
        "cptecCityId": 239,
    },
]

THREE_HOUR_SLOTS = ["00:00", "03:00", "06:00", "09:00", "12:00", "15:00", "18:00", "21:00"]
COMPASS_16 = [
    "N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE",
    "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW",
]


def make_session() -> requests.Session:
    sess = requests.Session()
    retry = Retry(
        total=3,
        backoff_factor=0.6,
        status_forcelist=[429, 500, 502, 503, 504],
        allowed_methods=["GET"],
    )
    adapter = HTTPAdapter(max_retries=retry, pool_connections=16, pool_maxsize=16)
    sess.mount("https://", adapter)
    sess.mount("http://", adapter)
    sess.headers.update({"User-Agent": "SPAC-MeteoCollector/1.1"})
    return sess


def deg_to_compass(deg: float | None) -> str:
    if deg is None or math.isnan(deg):
        return "-"
    idx = int((deg % 360.0) / 22.5 + 0.5) % 16
    return COMPASS_16[idx]


def classify_agitation(hs: float | None) -> str:
    if hs is None:
        return "-"
    if hs < 1.5:
        return "Fraco"
    if hs <= 2.5:
        return "Moderado"
    return "Forte"


def mode_or_first(items: list[str]) -> str:
    clean = [x for x in items if x and x != "-"]
    if not clean:
        return "-"
    counts: dict[str, int] = {}
    for x in clean:
        counts[x] = counts.get(x, 0) + 1
    return max(counts.items(), key=lambda kv: kv[1])[0]


def list_href_dirs(sess: requests.Session, url: str) -> list[str]:
    r = sess.get(url, timeout=20)
    if r.status_code == 404:
        return []
    r.raise_for_status()
    hrefs = re.findall(r'href="([^"]+)"', r.text)
    return [
        h for h in hrefs
        if h.endswith("/") and not h.startswith("/") and not h.startswith("?") and not h.startswith("http")
    ]


def discover_ww3_runs(sess: requests.Session, min_year: int) -> list[tuple[datetime.datetime, str]]:
    base_root = "https://ftp.cptec.inpe.br/modelos/tempo/WWatch/gl_0p25/tabelas/"
    year_dirs = sorted(list_href_dirs(sess, base_root))
    runs: list[tuple[datetime.datetime, str]] = []
    for y_dir in year_dirs:
        if not re.fullmatch(r"20\d{2}/", y_dir):
            continue
        yr = int(y_dir.rstrip("/"))
        if yr < min_year:
            continue
        y_url = base_root + y_dir
        months = sorted(list_href_dirs(sess, y_url))
        for m_dir in months:
            m_num = int(m_dir.rstrip("/"))
            days = sorted(list_href_dirs(sess, y_url + m_dir))
            for d_dir in days:
                d_num = int(d_dir.rstrip("/"))
                run_dt_utc = datetime.datetime(yr, m_num, d_num, 0, 0, tzinfo=datetime.timezone.utc)
                file_url = f"{y_url}{m_dir}{d_dir}00/ww3.br.tab"
                runs.append((run_dt_utc, file_url))
    return runs


def discover_recent_ww3_runs(days_back: int) -> list[tuple[datetime.datetime, str]]:
    now_utc = datetime.datetime.now(datetime.timezone.utc).replace(hour=0, minute=0, second=0, microsecond=0)
    runs: list[tuple[datetime.datetime, str]] = []
    for delta in range(days_back, -2, -1):
        dt = now_utc - datetime.timedelta(days=delta)
        url = (
            f"https://ftp.cptec.inpe.br/modelos/tempo/WWatch/gl_0p25/tabelas/"
            f"{dt.year}/{dt.month:02d}/{dt.day:02d}/00/ww3.br.tab"
        )
        runs.append((dt, url))
    return runs


def match_ww3_points(sample_text: str) -> dict[str, tuple[float, float]]:
    pts: set[tuple[float, float]] = set()
    for ln in sample_text.splitlines():
        parts = ln.split()
        if len(parts) == 10:
            try:
                pts.add((float(parts[0]), float(parts[1])))
            except ValueError:
                pass
    if not pts:
        raise RuntimeError("Nenhum ponto encontrado em ww3.br.tab")

    matched: dict[str, tuple[float, float]] = {}
    for p in PORTS_META:
        best = min(
            pts,
            key=lambda pt: (pt[1] - p["lat"]) ** 2 + (((pt[0] - 360.0 if pt[0] > 180.0 else pt[0]) - p["lon"]) ** 2),
        )
        matched[p["id"]] = best
    return matched


def parse_ww3_tab(
    text: str,
    run_dt_utc: datetime.datetime,
    target_coords: dict[str, tuple[float, float]],
) -> list[tuple[str, datetime.datetime, float, dict[str, Any]]]:
    results: list[tuple[str, datetime.datetime, float, dict[str, Any]]] = []
    current_utc: datetime.datetime | None = None
    tz_br = datetime.timezone(datetime.timedelta(hours=-3))

    for ln in text.splitlines():
        stripped = ln.strip()
        if stripped.startswith("Time :"):
            m = re.search(r"Time\s*:\s*(\d{4}/\d{2}/\d{2}\s+\d{2}:\d{2}:\d{2})", stripped)
            if m:
                current_utc = datetime.datetime.strptime(m.group(1), "%Y/%m/%d %H:%M:%S").replace(
                    tzinfo=datetime.timezone.utc
                )
            continue

        if current_utc is None:
            continue

        parts = ln.split()
        if len(parts) != 10:
            continue
        try:
            lon_raw = float(parts[0])
            lat = float(parts[1])
        except ValueError:
            continue

        matched_pid = None
        for pid, (tlon, tlat) in target_coords.items():
            if abs(lon_raw - tlon) <= 0.03 and abs(lat - tlat) <= 0.03:
                matched_pid = pid
                break
        if matched_pid is None:
            continue

        try:
            hs = float(parts[2])
            tr = float(parts[4])
            dir_deg = float(parts[5])
            fp = float(parts[7])
        except ValueError:
            continue

        tp = round(1.0 / fp, 1) if fp > 0.01 else round(tr, 1)
        lead_h = (current_utc - run_dt_utc).total_seconds() / 3600.0
        local_dt = current_utc.astimezone(tz_br)
        results.append((
            matched_pid,
            local_dt,
            lead_h,
            {
                "hs": round(hs, 2),
                "tp": tp,
                "dirDeg": round(dir_deg % 360.0, 0),
                "dirComp": deg_to_compass(dir_deg),
                "agitation": classify_agitation(hs),
            },
        ))
    return results


def fetch_ww3_runs(
    sess: requests.Session,
    runs: list[tuple[datetime.datetime, str]],
    min_year: int,
) -> tuple[dict[str, dict[str, dict[str, Any]]], dict[str, tuple[float, float]], int]:
    if not runs:
        return {p["id"]: {} for p in PORTS_META}, {}, 0

    def download_one(run_info: tuple[datetime.datetime, str]) -> tuple[datetime.datetime, str | None]:
        rdt, url = run_info
        try:
            resp = sess.get(url, timeout=25)
            if resp.status_code == 200:
                return rdt, resp.text
        except Exception:
            pass
        return rdt, None

    downloaded: list[tuple[datetime.datetime, str]] = []
    with ThreadPoolExecutor(max_workers=8) as pool:
        futures = [pool.submit(download_one, r) for r in runs]
        for fut in as_completed(futures):
            rdt, txt = fut.result()
            if txt:
                downloaded.append((rdt, txt))

    if not downloaded:
        return {p["id"]: {} for p in PORTS_META}, {}, 0

    downloaded.sort(key=lambda item: item[0])
    target_coords = match_ww3_points(downloaded[-1][1])
    stitched: dict[str, dict[str, tuple[float, dict[str, Any]]]] = {p["id"]: {} for p in PORTS_META}

    for rdt, txt in downloaded:
        recs = parse_ww3_tab(txt, rdt, target_coords)
        for pid, local_dt, lead_h, data in recs:
            if local_dt.year < min_year:
                continue
            key = local_dt.strftime("%Y-%m-%d %H:%M")
            prev = stitched[pid].get(key)
            if prev is None or (0.0 <= lead_h < prev[0]):
                stitched[pid][key] = (lead_h, data)

    clean = {pid: {k: v[1] for k, v in mp.items()} for pid, mp in stitched.items()}
    return clean, target_coords, len(downloaded)


def fetch_cptec_api_for_port(sess: requests.Session, city_id: int) -> tuple[dict[str, dict[str, Any]], dict[str, dict[str, Any]]]:
    """Busca previsao oficial CPTEC (BrasilAPI /ondas e /clima/previsao) para os proximos 6 dias."""
    ondas_slots: dict[str, dict[str, Any]] = {}
    clima_days: dict[str, dict[str, Any]] = {}

    try:
        r_on = sess.get(f"https://brasilapi.com.br/api/cptec/v1/ondas/{city_id}/6", timeout=15)
        if r_on.status_code == 200:
            payload = r_on.json()
            for day_obj in payload.get("ondas") or []:
                d_iso = day_obj.get("data")
                if not d_iso:
                    continue
                base_date = datetime.date.fromisoformat(d_iso)
                for item in day_obj.get("dados_ondas") or []:
                    hora = str(item.get("hora") or "")
                    if len(hora) < 2 or not hora[:2].isdigit():
                        continue
                    hr_utc = int(hora[:2])
                    hr_loc = hr_utc - 3
                    target_date = base_date
                    if hr_loc < 0:
                        hr_loc += 24
                        target_date = base_date - datetime.timedelta(days=1)
                    ts_key = f"{target_date.isoformat()} {hr_loc:02d}:00"
                    hs = item.get("altura_onda")
                    wind = item.get("vento")
                    ondas_slots[ts_key] = {
                        "hs": round(float(hs), 2) if isinstance(hs, (int, float)) else None,
                        "waveDir": item.get("direcao_onda") or "-",
                        "agitation": item.get("agitation") or classify_agitation(hs if isinstance(hs, (int, float)) else None),
                        "wind": round(float(wind), 1) if isinstance(wind, (int, float)) else None,
                        "windDir": item.get("direcao_vento") or "-",
                    }
    except Exception:
        pass

    try:
        r_cl = sess.get(f"https://brasilapi.com.br/api/cptec/v1/clima/previsao/{city_id}/6", timeout=15)
        if r_cl.status_code == 200:
            payload = r_cl.json()
            for c in payload.get("clima") or []:
                d_iso = c.get("data")
                if not d_iso:
                    continue
                clima_days[d_iso] = {
                    "condicaoDesc": c.get("condicao_desc") or "",
                    "tempMin": float(c["min"]) if isinstance(c.get("min"), (int, float)) else None,
                    "tempMax": float(c["max"]) if isinstance(c.get("max"), (int, float)) else None,
                }
    except Exception:
        pass

    return ondas_slots, clima_days


def fetch_open_meteo_for_port(
    sess: requests.Session,
    port: dict[str, Any],
    start_date: str,
    end_date_archive: str,
) -> tuple[dict[str, dict[str, Any]], dict[str, dict[str, Any]]]:
    lat, lon = port["lat"], port["lon"]
    atmo_hourly: dict[str, dict[str, Any]] = {}
    wave_hourly: dict[str, dict[str, Any]] = {}

    def ingest_atmo(payload: dict[str, Any], overwrite: bool = True) -> None:
        h = payload.get("hourly") or {}
        times = h.get("time") or []
        temps = h.get("temperature_2m") or []
        rains = h.get("precipitation") or []
        winds = h.get("wind_speed_10m") or []
        gusts = h.get("wind_gusts_10m") or []
        wdirs = h.get("wind_direction_10m") or []
        for i, ts in enumerate(times):
            key = ts.replace("T", " ")
            if not overwrite and key in atmo_hourly and atmo_hourly[key].get("wind") is not None:
                continue
            wd = wdirs[i] if i < len(wdirs) else None
            atmo_hourly[key] = {
                "temp": round(temps[i], 1) if i < len(temps) and temps[i] is not None else None,
                "rain": round(rains[i], 2) if i < len(rains) and rains[i] is not None else 0.0,
                "wind": round(winds[i], 1) if i < len(winds) and winds[i] is not None else None,
                "gust": round(gusts[i], 1) if i < len(gusts) and gusts[i] is not None else None,
                "windDirDeg": round(wd % 360.0, 0) if wd is not None else None,
                "windDirComp": deg_to_compass(wd),
            }

    arch_url = (
        "https://archive-api.open-meteo.com/v1/archive"
        f"?latitude={lat}&longitude={lon}"
        "&hourly=temperature_2m,precipitation,wind_speed_10m,wind_gusts_10m,wind_direction_10m"
        f"&timezone=America%2FRecife&start_date={start_date}&end_date={end_date_archive}"
    )
    r_arch = sess.get(arch_url, timeout=30)
    r_arch.raise_for_status()
    ingest_atmo(r_arch.json(), overwrite=True)

    fc_url = (
        "https://api.open-meteo.com/v1/forecast"
        f"?latitude={lat}&longitude={lon}"
        "&hourly=temperature_2m,precipitation,wind_speed_10m,wind_gusts_10m,wind_direction_10m"
        "&timezone=America%2FRecife&past_days=7&forecast_days=7"
    )
    r_fc = sess.get(fc_url, timeout=30)
    if r_fc.status_code == 200:
        ingest_atmo(r_fc.json(), overwrite=False)

    mar_url = (
        "https://marine-api.open-meteo.com/v1/marine"
        f"?latitude={lat}&longitude={lon}"
        "&hourly=wave_height,wave_direction,wave_period"
        f"&timezone=America%2FRecife&start_date={start_date}&end_date={end_date_archive}"
    )
    r_mar = sess.get(mar_url, timeout=30)
    if r_mar.status_code == 200:
        mh = r_mar.json().get("hourly") or {}
        mtimes = mh.get("time") or []
        mhs = mh.get("wave_height") or []
        mdir = mh.get("wave_direction") or []
        mper = mh.get("wave_period") or []
        for i, ts in enumerate(mtimes):
            key = ts.replace("T", " ")
            hv = mhs[i] if i < len(mhs) else None
            if hv is None:
                continue
            dv = mdir[i] if i < len(mdir) else None
            pv = mper[i] if i < len(mper) else None
            wave_hourly[key] = {
                "hs": round(hv, 2),
                "tp": round(pv, 1) if pv is not None else None,
                "dirDeg": round(dv % 360.0, 0) if dv is not None else None,
                "dirComp": deg_to_compass(dv),
                "agitation": classify_agitation(hv),
            }

    return atmo_hourly, wave_hourly


def recompute_day_summary(day_obj: dict[str, Any]) -> dict[str, Any]:
    slots = day_obj.get("slots") or []
    hs_vals = [s["hs"] for s in slots if s.get("hs") is not None]
    tp_vals = [s["tp"] for s in slots if s.get("tp") is not None]
    dir_vals = [s.get("waveDir", "-") for s in slots if s.get("waveDir") and s.get("waveDir") != "-"]
    wind_vals = [s["wind"] for s in slots if s.get("wind") is not None]
    gust_vals = [s["gust"] for s in slots if s.get("gust") is not None]
    wdir_vals = [s.get("windDir", "-") for s in slots if s.get("windDir") and s.get("windDir") != "-"]

    hs_max = round(max(hs_vals), 2) if hs_vals else day_obj.get("hsMax")
    hs_min = round(min(hs_vals), 2) if hs_vals else day_obj.get("hsMin")
    hs_mean = round(sum(hs_vals) / len(hs_vals), 2) if hs_vals else day_obj.get("hsMean")
    tp_mean = round(sum(tp_vals) / len(tp_vals), 1) if tp_vals else day_obj.get("tpMean")

    if wind_vals:
        prev_wmax = day_obj.get("windMax")
        cur_wmax = round(max(wind_vals), 1)
        day_obj["windMax"] = max(prev_wmax, cur_wmax) if prev_wmax is not None and not day_obj.get("_fromCptecOnly") else cur_wmax
    if gust_vals:
        day_obj["gustMax"] = round(max(gust_vals), 1)

    day_obj["hsMin"] = hs_min
    day_obj["hsMax"] = hs_max
    day_obj["hsMean"] = hs_mean
    day_obj["tpMean"] = tp_mean
    day_obj["waveDirDom"] = mode_or_first(dir_vals) or day_obj.get("waveDirDom", "-")
    day_obj["agitation"] = classify_agitation(hs_max)
    if wdir_vals and (day_obj.get("windDirDom") in (None, "-")):
        day_obj["windDirDom"] = mode_or_first(wdir_vals)
    elif wdir_vals:
        day_obj["windDirDom"] = mode_or_first(wdir_vals)
    day_obj.pop("_fromCptecOnly", None)
    return day_obj


def write_outputs(data_dir: Path, payload: dict[str, Any], year: int) -> None:
    json_path = data_dir / f"meteo_{year}.json"
    js_path = data_dir / f"meteo_{year}.js"
    csv_path = data_dir / f"historico_cptec_{year}.csv"

    json_compact = json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
    json_path.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    js_path.write_text(
        f"/* Gerado automaticamente por coletar_cptec_2026.py */\nwindow.METEO_DATA = {json_compact};\n",
        encoding="utf-8",
    )

    with csv_path.open("w", encoding="utf-8-sig", newline="") as f:
        writer = csv.writer(f, delimiter=";")
        writer.writerow([
            "Data", "Hora_UTC-03", "Porto", "Fonte_Ondas",
            "Hs_m", "Tp_s", "Dir_Onda", "Agitacao",
            "Vento_kmh", "Rajada_kmh", "Dir_Vento", "Chuva_mm", "Temp_C",
        ])
        for port in payload["ports"]:
            days = port["days"]
            for d_str in sorted(days.keys()):
                day = days[d_str]
                for s in day.get("slots") or []:
                    writer.writerow([
                        d_str,
                        s["time"],
                        port["shortName"],
                        day.get("waveSource", ""),
                        f"{s['hs']:.2f}" if s.get("hs") is not None else "",
                        f"{s['tp']:.1f}" if s.get("tp") is not None else "",
                        s.get("waveDir") or "",
                        s.get("agitation") or "",
                        f"{s['wind']:.1f}" if s.get("wind") is not None else "",
                        f"{s['gust']:.1f}" if s.get("gust") is not None else "",
                        s.get("windDir") or "",
                        f"{s['rain']:.2f}" if s.get("rain") is not None else "",
                        f"{s['temp']:.1f}" if s.get("temp") is not None else "",
                    ])

    print(f"Arquivos gerados:\n  - {json_path}\n  - {js_path}\n  - {csv_path}")


def run_incremental(data_dir: Path, year: int, days_back: int) -> int:
    json_path = data_dir / f"meteo_{year}.json"
    if not json_path.exists():
        print("Base meteo_2026.json nao encontrada; executando coleta completa...")
        return run_full(data_dir, year)

    existing = json.loads(json_path.read_text(encoding="utf-8"))
    sess = make_session()
    tz_br = datetime.timezone(datetime.timedelta(hours=-3))
    now_br = datetime.datetime.now(tz_br)

    recent_runs = discover_recent_ww3_runs(days_back)
    print(f"Atualizacao incremental CPTEC/INPE (ultimos {days_back} dias)...")
    ww3_by_port, ww3_coords, ok_runs = fetch_ww3_runs(sess, recent_runs, year)
    print(f"  [OK] {ok_runs} rodadas ww3.br.tab recentes processadas.")

    for port_entry in existing["ports"]:
        pid = port_entry["id"]
        city_id = port_entry.get("cptecCityId")
        days_map: dict[str, dict[str, Any]] = port_entry.get("days", {})
        ww3_map = ww3_by_port.get(pid, {})
        ondas_api, clima_api = fetch_cptec_api_for_port(sess, city_id) if city_id else ({}, {})

        candidate_dates = sorted(
            ({k[:10] for k in ww3_map.keys()} | {k[:10] for k in ondas_api.keys()} | set(clima_api.keys()))
        )

        for d_str in candidate_dates:
            if d_str < f"{year}-01-01":
                continue
            ww3_count = sum(1 for hh in THREE_HOUR_SLOTS if f"{d_str} {hh}" in ww3_map)
            api_count = sum(1 for hh in THREE_HOUR_SLOTS if f"{d_str} {hh}" in ondas_api)

            day_obj = days_map.get(d_str)
            if day_obj is None:
                day_obj = {
                    "date": d_str,
                    "waveSource": "CPTEC/INPE WW3" if ww3_count >= 2 else "CPTEC/INPE Ondas",
                    "hsMin": None,
                    "hsMax": None,
                    "hsMean": None,
                    "tpMean": None,
                    "waveDirDom": "-",
                    "agitation": "-",
                    "windMax": None,
                    "gustMax": None,
                    "windDirDom": "-",
                    "rainMm": None,
                    "tempMin": None,
                    "tempMax": None,
                    "_fromCptecOnly": True,
                    "slots": [
                        {
                            "time": hh, "hs": None, "tp": None, "waveDir": "-", "waveDirDeg": None,
                            "agitation": "-", "wind": None, "gust": None, "windDir": "-",
                            "windDirDeg": None, "rain": None, "temp": None,
                        }
                        for hh in THREE_HOUR_SLOTS
                    ],
                }
                days_map[d_str] = day_obj

            if ww3_count >= 2:
                day_obj["waveSource"] = "CPTEC/INPE WW3"
            elif api_count >= 1 and day_obj.get("waveSource") != "CPTEC/INPE WW3":
                day_obj["waveSource"] = "CPTEC/INPE Ondas"

            slots_by_time = {s["time"]: s for s in day_obj.get("slots", [])}
            for hh in THREE_HOUR_SLOTS:
                ts_key = f"{d_str} {hh}"
                slot = slots_by_time.get(hh)
                if slot is None:
                    slot = {
                        "time": hh, "hs": None, "tp": None, "waveDir": "-", "waveDirDeg": None,
                        "agitation": "-", "wind": None, "gust": None, "windDir": "-",
                        "windDirDeg": None, "rain": None, "temp": None,
                    }
                    day_obj["slots"].append(slot)

                w = ww3_map.get(ts_key)
                if w:
                    slot["hs"] = w["hs"]
                    slot["tp"] = w["tp"]
                    slot["waveDir"] = w["dirComp"]
                    slot["waveDirDeg"] = w["dirDeg"]
                    slot["agitation"] = w["agitation"]

                oa = ondas_api.get(ts_key)
                if oa:
                    if slot["hs"] is None and oa["hs"] is not None:
                        slot["hs"] = oa["hs"]
                        slot["waveDir"] = oa["waveDir"]
                        slot["agitation"] = oa["agitation"]
                    if oa["wind"] is not None:
                        slot["wind"] = oa["wind"]
                        slot["windDir"] = oa["windDir"]

            cl = clima_api.get(d_str)
            if cl:
                if cl.get("condicaoDesc"):
                    day_obj["condicaoDesc"] = cl["condicaoDesc"]
                if cl.get("tempMin") is not None:
                    day_obj["tempMin"] = cl["tempMin"]
                if cl.get("tempMax") is not None:
                    day_obj["tempMax"] = cl["tempMax"]

            recompute_day_summary(day_obj)

        valid_dates = sorted(days_map.keys())
        cptec_days = sum(1 for d in valid_dates if "CPTEC/INPE" in (days_map[d].get("waveSource") or ""))
        fallback_days = sum(1 for d in valid_dates if "Open-Meteo" in (days_map[d].get("waveSource") or ""))

        port_entry["days"] = {d: days_map[d] for d in valid_dates}
        port_entry["stats"] = {
            "totalDays": len(valid_dates),
            "cptecDays": cptec_days,
            "fallbackWaveDays": fallback_days,
            "minDate": valid_dates[0] if valid_dates else None,
            "maxDate": valid_dates[-1] if valid_dates else None,
        }
        print(
            f"  [OK] {port_entry['shortName']}: {len(valid_dates)} dias "
            f"({valid_dates[0]} a {valid_dates[-1]}) | CPTEC={cptec_days}d | Lacuna={fallback_days}d"
        )

    existing["generatedAt"] = now_br.isoformat(timespec="seconds")
    existing["lastIncrementalRuns"] = ok_runs
    write_outputs(data_dir, existing, year)
    return 0


def run_full(data_dir: Path, year: int) -> int:
    tz_br = datetime.timezone(datetime.timedelta(hours=-3))
    now_br = datetime.datetime.now(tz_br)
    yesterday_str = (now_br - datetime.timedelta(days=1)).strftime("%Y-%m-%d")
    start_date = f"{year}-01-01"
    end_archive = yesterday_str

    sess = make_session()
    print(f"Coletando rodadas CPTEC/INPE WW3 (>= {year}) em ftp.cptec.inpe.br...")
    runs = discover_ww3_runs(sess, year)
    ww3_by_port, ww3_coords, ok_runs = fetch_ww3_runs(sess, runs, year)
    print(f"  [OK] {ok_runs} rodadas ww3.br.tab processadas.")

    ports_out: list[dict[str, Any]] = []

    for port in PORTS_META:
        pid = port["id"]
        print(f"Coletando complemento meteorologico/lacunas para {port['shortName']}...")
        atmo_hourly, marine_hourly = fetch_open_meteo_for_port(sess, port, start_date, end_archive)

        ww3_map = ww3_by_port.get(pid, {})
        all_dates_set = {k[:10] for k in ww3_map.keys()} | {k[:10] for k in atmo_hourly.keys()}
        ordered_dates = sorted(d for d in all_dates_set if d >= start_date)

        days_out: dict[str, dict[str, Any]] = {}
        cptec_days = 0
        fallback_days = 0

        for d_str in ordered_dates:
            ww3_slots_count = sum(1 for hh in THREE_HOUR_SLOTS if f"{d_str} {hh}" in ww3_map)
            use_ww3 = ww3_slots_count >= 2
            wave_source = "CPTEC/INPE WW3" if use_ww3 else "Open-Meteo Marine (lacuna FTP)"

            slots_list: list[dict[str, Any]] = []
            hs_vals: list[float] = []
            tp_vals: list[float] = []
            dir_vals: list[str] = []
            wind_vals: list[float] = []
            gust_vals: list[float] = []
            wdir_vals: list[str] = []

            for hh in THREE_HOUR_SLOTS:
                ts_key = f"{d_str} {hh}"
                w = ww3_map.get(ts_key) if use_ww3 else marine_hourly.get(ts_key)
                at = atmo_hourly.get(ts_key, {})

                slot_obj = {
                    "time": hh,
                    "hs": w["hs"] if w else None,
                    "tp": w["tp"] if w else None,
                    "waveDir": w["dirComp"] if w else "-",
                    "waveDirDeg": w["dirDeg"] if w else None,
                    "agitation": w["agitation"] if w else "-",
                    "wind": at.get("wind"),
                    "gust": at.get("gust"),
                    "windDir": at.get("windDirComp", "-"),
                    "windDirDeg": at.get("windDirDeg"),
                    "rain": at.get("rain"),
                    "temp": at.get("temp"),
                }
                slots_list.append(slot_obj)

                if slot_obj["hs"] is not None:
                    hs_vals.append(slot_obj["hs"])
                if slot_obj["tp"] is not None:
                    tp_vals.append(slot_obj["tp"])
                if slot_obj["waveDir"] != "-":
                    dir_vals.append(slot_obj["waveDir"])
                if slot_obj["wind"] is not None:
                    wind_vals.append(slot_obj["wind"])
                if slot_obj["gust"] is not None:
                    gust_vals.append(slot_obj["gust"])
                if slot_obj["windDir"] != "-":
                    wdir_vals.append(slot_obj["windDir"])

            day_rains = [v["rain"] for k, v in atmo_hourly.items() if k.startswith(d_str) and v.get("rain") is not None]
            day_temps = [v["temp"] for k, v in atmo_hourly.items() if k.startswith(d_str) and v.get("temp") is not None]
            day_winds = [v["wind"] for k, v in atmo_hourly.items() if k.startswith(d_str) and v.get("wind") is not None]
            day_gusts = [v["gust"] for k, v in atmo_hourly.items() if k.startswith(d_str) and v.get("gust") is not None]

            if not hs_vals and not day_winds and not day_temps:
                continue

            if hs_vals:
                if use_ww3:
                    cptec_days += 1
                else:
                    fallback_days += 1
            else:
                wave_source = "Somente Meteorologia"

            hs_max = round(max(hs_vals), 2) if hs_vals else None
            days_out[d_str] = {
                "date": d_str,
                "waveSource": wave_source,
                "hsMin": round(min(hs_vals), 2) if hs_vals else None,
                "hsMax": hs_max,
                "hsMean": round(sum(hs_vals) / len(hs_vals), 2) if hs_vals else None,
                "tpMean": round(sum(tp_vals) / len(tp_vals), 1) if tp_vals else None,
                "waveDirDom": mode_or_first(dir_vals),
                "agitation": classify_agitation(hs_max),
                "windMax": round(max(day_winds or wind_vals), 1) if (day_winds or wind_vals) else None,
                "gustMax": round(max(day_gusts or gust_vals), 1) if (day_gusts or gust_vals) else None,
                "windDirDom": mode_or_first(wdir_vals),
                "rainMm": round(sum(day_rains), 1) if day_rains else None,
                "tempMin": round(min(day_temps), 1) if day_temps else None,
                "tempMax": round(max(day_temps), 1) if day_temps else None,
                "slots": slots_list,
            }

        ww3_pt = ww3_coords.get(pid)
        ww3_lon = round(ww3_pt[0] - 360.0 if ww3_pt and ww3_pt[0] > 180.0 else (ww3_pt[0] if ww3_pt else port["lon"]), 3)
        ww3_lat = round(ww3_pt[1], 3) if ww3_pt else port["lat"]
        valid_dates = sorted(days_out.keys())

        print(
            f"  [OK] {port['shortName']}: {len(valid_dates)} dias ({valid_dates[0]} a {valid_dates[-1]}) | "
            f"CPTEC WW3={cptec_days}d | Lacuna Open-Meteo={fallback_days}d"
        )

        ports_out.append({
            "id": pid,
            "shortName": port["shortName"],
            "state": port["state"],
            "lat": port["lat"],
            "lon": port["lon"],
            "ww3Lat": ww3_lat,
            "ww3Lon": ww3_lon,
            "cptecCityId": port["cptecCityId"],
            "stats": {
                "totalDays": len(valid_dates),
                "cptecDays": cptec_days,
                "fallbackWaveDays": fallback_days,
                "minDate": valid_dates[0] if valid_dates else None,
                "maxDate": valid_dates[-1] if valid_dates else None,
            },
            "days": days_out,
        })

    payload = {
        "generatedAt": now_br.isoformat(timespec="seconds"),
        "year": year,
        "ww3RunsCount": ok_runs,
        "ports": ports_out,
    }
    write_outputs(data_dir, payload, year)
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description="Coletor meteo-oceanografico CPTEC/INPE para o SPAC.")
    parser.add_argument("--year", type=int, default=2026, help="Ano inicial da coleta (padrao: 2026)")
    parser.add_argument("--incremental", action="store_true", help="Atualiza apenas dias recentes via CPTEC/INPE")
    parser.add_argument("--days-back", type=int, default=7, help="Dias retroativos no modo incremental (padrao: 7)")
    args = parser.parse_args()

    script_path = Path(__file__).resolve()
    data_dir = script_path.parents[1] / "data"
    data_dir.mkdir(parents=True, exist_ok=True)

    if args.incremental:
        return run_incremental(data_dir, args.year, max(1, args.days_back))
    return run_full(data_dir, args.year)


if __name__ == "__main__":
    raise SystemExit(main())

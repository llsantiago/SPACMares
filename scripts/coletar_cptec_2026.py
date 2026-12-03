#!/usr/bin/env python3
"""Coletor reproduzivel de dados meteo-oceanograficos (2026+) para os portos do SPAC.

Fontes:
- Ondas oficiais CPTEC/INPE (WaveWatch III gl_0p25/tabelas):
  https://ftp.cptec.inpe.br/modelos/tempo/WWatch/gl_0p25/tabelas/<ANO>/
- Complemento horario de vento, rajadas, chuva e temperatura (e lacunas de ondas no FTP):
  Open-Meteo Archive / Forecast / Marine API (ERA5 / Global Wave)
"""

from __future__ import annotations

import csv
import datetime
import json
import math
import re
import sys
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
        "shortName": "Natal (COM3DN)",
        "state": "RN",
        "lat": -5.767,
        "lon": -35.202,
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
    sess.headers.update({"User-Agent": "SPAC-MeteoCollector/1.0"})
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


def discover_ww3_runs(sess: requests.Session, year: int) -> list[tuple[datetime.datetime, str]]:
    base = f"https://ftp.cptec.inpe.br/modelos/tempo/WWatch/gl_0p25/tabelas/{year}/"
    months = sorted(list_href_dirs(sess, base))
    runs: list[tuple[datetime.datetime, str]] = []
    for m_dir in months:
        m_num = int(m_dir.rstrip("/"))
        days = sorted(list_href_dirs(sess, base + m_dir))
        for d_dir in days:
            d_num = int(d_dir.rstrip("/"))
            run_dt_utc = datetime.datetime(year, m_num, d_num, 0, 0, tzinfo=datetime.timezone.utc)
            file_url = f"{base}{m_dir}{d_dir}00/ww3.br.tab"
            runs.append((run_dt_utc, file_url))
    return runs


def match_ww3_points(sample_text: str) -> dict[str, tuple[float, float]]:
    """Encontra as coordenadas (lon_raw, lat) mais proximas na grade WW3 para cada porto."""
    pts: set[tuple[float, float]] = set()
    for ln in sample_text.splitlines():
        parts = ln.split()
        if len(parts) == 10:
            try:
                lon_raw = float(parts[0])
                lat = float(parts[1])
                pts.add((lon_raw, lat))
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
    """Extrai registros horarios dos 3 portos de um arquivo ww3.br.tab."""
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


def fetch_ww3_2026(sess: requests.Session, year: int) -> tuple[dict[str, dict[str, dict[str, Any]]], dict[str, tuple[float, float]], int]:
    """Baixa e costura (best-track) as rodadas WW3 disponiveis no FTP do CPTEC."""
    runs = discover_ww3_runs(sess, year)
    if not runs:
        return {p["id"]: {} for p in PORTS_META}, {}, 0

    # Usa a rodada mais recente para identificar as coordenadas da grade costeira
    sample_resp = sess.get(runs[-1][1], timeout=25)
    sample_resp.raise_for_status()
    target_coords = match_ww3_points(sample_resp.text)

    # stitched[port_id][local_iso_hour] = (lead_h, payload)
    stitched: dict[str, dict[str, tuple[float, dict[str, Any]]]] = {p["id"]: {} for p in PORTS_META}

    def download_one(run_info: tuple[datetime.datetime, str]) -> tuple[datetime.datetime, str | None]:
        rdt, url = run_info
        try:
            resp = sess.get(url, timeout=25)
            if resp.status_code == 200:
                return rdt, resp.text
        except Exception:
            pass
        return rdt, None

    ok_runs = 0
    with ThreadPoolExecutor(max_workers=8) as pool:
        futures = [pool.submit(download_one, r) for r in runs]
        for fut in as_completed(futures):
            rdt, txt = fut.result()
            if not txt:
                continue
            ok_runs += 1
            recs = parse_ww3_tab(txt, rdt, target_coords)
            for pid, local_dt, lead_h, data in recs:
                if local_dt.year != year:
                    continue
                key = local_dt.strftime("%Y-%m-%d %H:%M")
                prev = stitched[pid].get(key)
                if prev is None or (0.0 <= lead_h < prev[0]):
                    stitched[pid][key] = (lead_h, data)

    clean: dict[str, dict[str, dict[str, Any]]] = {
        pid: {k: v[1] for k, v in mp.items()}
        for pid, mp in stitched.items()
    }
    return clean, target_coords, ok_runs


def fetch_open_meteo_for_port(
    sess: requests.Session,
    port: dict[str, Any],
    start_date: str,
    end_date_archive: str,
) -> tuple[dict[str, dict[str, Any]], dict[str, dict[str, Any]]]:
    """Busca clima/vento horario (Archive + Forecast) e ondas (Marine) para um porto."""
    lat, lon = port["lat"], port["lon"]
    atmo_hourly: dict[str, dict[str, Any]] = {}
    wave_hourly: dict[str, dict[str, Any]] = {}

    def ingest_atmo(payload: dict[str, Any]) -> None:
        h = payload.get("hourly") or {}
        times = h.get("time") or []
        temps = h.get("temperature_2m") or []
        rains = h.get("precipitation") or []
        winds = h.get("wind_speed_10m") or []
        gusts = h.get("wind_gusts_10m") or []
        wdirs = h.get("wind_direction_10m") or []
        for i, ts in enumerate(times):
            key = ts.replace("T", " ")
            wd = wdirs[i] if i < len(wdirs) else None
            atmo_hourly[key] = {
                "temp": round(temps[i], 1) if i < len(temps) and temps[i] is not None else None,
                "rain": round(rains[i], 2) if i < len(rains) and rains[i] is not None else 0.0,
                "wind": round(winds[i], 1) if i < len(winds) and winds[i] is not None else None,
                "gust": round(gusts[i], 1) if i < len(gusts) and gusts[i] is not None else None,
                "windDirDeg": round(wd % 360.0, 0) if wd is not None else None,
                "windDirComp": deg_to_compass(wd),
            }

    # 1. Archive ERA5 (2026-01-01 ate end_date_archive)
    arch_url = (
        "https://archive-api.open-meteo.com/v1/archive"
        f"?latitude={lat}&longitude={lon}"
        "&hourly=temperature_2m,precipitation,wind_speed_10m,wind_gusts_10m,wind_direction_10m"
        f"&timezone=America%2FRecife&start_date={start_date}&end_date={end_date_archive}"
    )
    r_arch = sess.get(arch_url, timeout=30)
    r_arch.raise_for_status()
    ingest_atmo(r_arch.json())

    # 2. Forecast recente + proximos dias para cobrir os ultimos 5 dias de atraso do ERA5
    fc_url = (
        "https://api.open-meteo.com/v1/forecast"
        f"?latitude={lat}&longitude={lon}"
        "&hourly=temperature_2m,precipitation,wind_speed_10m,wind_gusts_10m,wind_direction_10m"
        "&timezone=America%2FRecife&past_days=7&forecast_days=7"
    )
    r_fc = sess.get(fc_url, timeout=30)
    if r_fc.status_code == 200:
        fc_data = r_fc.json()
        # Só preenche chaves ausentes ou nulas no archive
        h = fc_data.get("hourly") or {}
        times = h.get("time") or []
        temps = h.get("temperature_2m") or []
        rains = h.get("precipitation") or []
        winds = h.get("wind_speed_10m") or []
        gusts = h.get("wind_gusts_10m") or []
        wdirs = h.get("wind_direction_10m") or []
        for i, ts in enumerate(times):
            key = ts.replace("T", " ")
            if key not in atmo_hourly or atmo_hourly[key].get("wind") is None:
                wd = wdirs[i] if i < len(wdirs) else None
                atmo_hourly[key] = {
                    "temp": round(temps[i], 1) if i < len(temps) and temps[i] is not None else None,
                    "rain": round(rains[i], 2) if i < len(rains) and rains[i] is not None else 0.0,
                    "wind": round(winds[i], 1) if i < len(winds) and winds[i] is not None else None,
                    "gust": round(gusts[i], 1) if i < len(gusts) and gusts[i] is not None else None,
                    "windDirDeg": round(wd % 360.0, 0) if wd is not None else None,
                    "windDirComp": deg_to_compass(wd),
                }

    # 3. Marine API (para preencher exclusivamente lacunas de onda do FTP CPTEC)
    mar_url = (
        "https://marine-api.open-meteo.com/v1/marine"
        f"?latitude={lat}&longitude={lon}"
        "&hourly=wave_height,wave_direction,wave_period"
        f"&timezone=America%2FRecife&start_date={start_date}&end_date={end_date_archive}"
    )
    r_mar = sess.get(mar_url, timeout=30)
    if r_mar.status_code == 200:
        mh = (r_mar.json().get("hourly") or {})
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


def mode_or_first(items: list[str]) -> str:
    clean = [x for x in items if x and x != "-"]
    if not clean:
        return "-"
    counts: dict[str, int] = {}
    for x in clean:
        counts[x] = counts.get(x, 0) + 1
    return max(counts.items(), key=lambda kv: kv[1])[0]


def main() -> int:
    year = int(sys.argv[1]) if len(sys.argv) > 1 else 2026
    script_path = Path(__file__).resolve()
    app_root = script_path.parents[1]
    data_dir = app_root / "data"
    data_dir.mkdir(parents=True, exist_ok=True)

    tz_br = datetime.timezone(datetime.timedelta(hours=-3))
    now_br = datetime.datetime.now(tz_br)
    today_str = now_br.strftime("%Y-%m-%d")
    yesterday_str = (now_br - datetime.timedelta(days=1)).strftime("%Y-%m-%d")
    start_date = f"{year}-01-01"
    end_archive = min(yesterday_str, f"{year}-12-31")

    sess = make_session()
    print(f"Coletando rodadas CPTEC/INPE WW3 ({year}) em ftp.cptec.inpe.br...")
    ww3_by_port, ww3_coords, ok_runs = fetch_ww3_2026(sess, year)
    print(f"  [OK] {ok_runs} rodadas ww3.br.tab processadas.")

    ports_out: list[dict[str, Any]] = []
    csv_rows: list[list[Any]] = []

    for port in PORTS_META:
        pid = port["id"]
        print(f"Coletando complemento meteorologico/lacunas para {port['shortName']}...")
        atmo_hourly, marine_hourly = fetch_open_meteo_for_port(sess, port, start_date, end_archive)

        ww3_map = ww3_by_port.get(pid, {})
        # Coletar todas as datas presentes entre start_date e o ultimo dia com dado WW3/atmo
        all_dates_set = {k[:10] for k in ww3_map.keys()} | {k[:10] for k in atmo_hourly.keys()}
        ordered_dates = sorted(d for d in all_dates_set if d.startswith(f"{year}-") and d <= f"{year}-12-31")

        days_out: dict[str, dict[str, Any]] = {}
        cptec_days = 0
        fallback_days = 0

        for d_str in ordered_dates:
            # Verifica se há dados WW3 neste dia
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
                if w is None and use_ww3:
                    w = ww3_map.get(ts_key)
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

            # Chuva e temperatura diarias agregadas em todas as 24 horas do dia
            day_rains = [
                v["rain"] for k, v in atmo_hourly.items()
                if k.startswith(d_str) and v.get("rain") is not None
            ]
            day_temps = [
                v["temp"] for k, v in atmo_hourly.items()
                if k.startswith(d_str) and v.get("temp") is not None
            ]
            day_winds = [
                v["wind"] for k, v in atmo_hourly.items()
                if k.startswith(d_str) and v.get("wind") is not None
            ]
            day_gusts = [
                v["gust"] for k, v in atmo_hourly.items()
                if k.startswith(d_str) and v.get("gust") is not None
            ]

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
            hs_min = round(min(hs_vals), 2) if hs_vals else None
            hs_mean = round(sum(hs_vals) / len(hs_vals), 2) if hs_vals else None
            tp_mean = round(sum(tp_vals) / len(tp_vals), 1) if tp_vals else None
            wind_max = round(max(day_winds or wind_vals), 1) if (day_winds or wind_vals) else None
            gust_max = round(max(day_gusts or gust_vals), 1) if (day_gusts or gust_vals) else None
            rain_sum = round(sum(day_rains), 1) if day_rains else None
            temp_min = round(min(day_temps), 1) if day_temps else None
            temp_max = round(max(day_temps), 1) if day_temps else None

            days_out[d_str] = {
                "date": d_str,
                "waveSource": wave_source,
                "hsMin": hs_min,
                "hsMax": hs_max,
                "hsMean": hs_mean,
                "tpMean": tp_mean,
                "waveDirDom": mode_or_first(dir_vals),
                "agitation": classify_agitation(hs_max),
                "windMax": wind_max,
                "gustMax": gust_max,
                "windDirDom": mode_or_first(wdir_vals),
                "rainMm": rain_sum,
                "tempMin": temp_min,
                "tempMax": temp_max,
                "slots": slots_list,
            }

            for s in slots_list:
                csv_rows.append([
                    d_str,
                    s["time"],
                    port["shortName"],
                    wave_source,
                    f"{s['hs']:.2f}" if s["hs"] is not None else "",
                    f"{s['tp']:.1f}" if s["tp"] is not None else "",
                    s["waveDir"],
                    s["agitation"],
                    f"{s['wind']:.1f}" if s["wind"] is not None else "",
                    f"{s['gust']:.1f}" if s["gust"] is not None else "",
                    s["windDir"],
                    f"{s['rain']:.2f}" if s["rain"] is not None else "",
                    f"{s['temp']:.1f}" if s["temp"] is not None else "",
                ])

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
        writer.writerows(csv_rows)

    print(f"Arquivos gerados:\n  - {json_path}\n  - {js_path}\n  - {csv_path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

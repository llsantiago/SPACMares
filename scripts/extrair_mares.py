#!/usr/bin/env python3
"""Extrator reproduzivel multi-ano de tabuas de mare oficiais da DHN / Marinha do Brasil (PDF -> JSON/JS)."""

from __future__ import annotations

import calendar
import datetime
import json
import re
import sys
from pathlib import Path
from typing import Any

import pdfplumber

MONTHS_PT = {
    "Janeiro": 1,
    "Fevereiro": 2,
    "Março": 3,
    "Abril": 4,
    "Maio": 5,
    "Junho": 6,
    "Julho": 7,
    "Agosto": 8,
    "Setembro": 9,
    "Outubro": 10,
    "Novembro": 11,
    "Dezembro": 12,
}

WEEKDAYS_PT = ["SEG", "TER", "QUA", "QUI", "SEX", "SÁB", "DOM"]

STATE_MAP = {
    "RIO GRANDE DO NORTE": "RN",
    "PERNAMBUCO": "PE",
    "PARAÍBA": "PB",
    "CEARÁ": "CE",
    "ALAGOAS": "AL",
    "SERGIPE": "SE",
    "BAHIA": "BA",
    "MARANHÃO": "MA",
    "PIAUÍ": "PI",
}


def slugify(text: str) -> str:
    """Converte texto para identificador ASCII seguro."""
    replacements = {
        "á": "a", "à": "a", "ã": "a", "â": "a",
        "é": "e", "ê": "e",
        "í": "i",
        "ó": "o", "ô": "o", "õ": "o",
        "ú": "u", "ü": "u",
        "ç": "c",
    }
    low = text.lower()
    for src, dst in replacements.items():
        low = low.replace(src, dst)
    low = re.sub(r"[^a-z0-9]+", "_", low).strip("_")
    return low


def percentile(sorted_values: list[float], pct: float) -> float:
    """Calcula percentil linear (0-100) em lista ordenada."""
    if not sorted_values:
        return 0.0
    if len(sorted_values) == 1:
        return sorted_values[0]
    pos = (len(sorted_values) - 1) * (pct / 100.0)
    lo = int(pos)
    hi = min(lo + 1, len(sorted_values) - 1)
    frac = pos - lo
    return sorted_values[lo] + (sorted_values[hi] - sorted_values[lo]) * frac


def infer_short_name_and_state(full_title: str) -> tuple[str, str]:
    """Deriva nome curto amigavel e sigla do estado a partir do titulo DHN."""
    upper = full_title.upper()
    state = ""
    m_state = re.search(r"\(ESTADO\s+D[EOA]\s+([^)]+)\)", upper)
    if m_state:
        raw_state = m_state.group(1).strip()
        state = STATE_MAP.get(raw_state, raw_state[:2])

    if "AREIA BRANCA" in upper:
        return "Areia Branca (Termisa)", state or "RN"
    if "NATAL" in upper:
        return "Natal (COM3DN)", state or "RN"
    if "RECIFE" in upper:
        return "Recife", state or "PE"

    clean = re.sub(r"\s*\([^)]*\)\s*", " ", full_title).strip()
    clean = re.sub(r"\s*-\s*\d{4}$", "", clean).strip()
    return clean.title(), state


def normalize_timezone(raw_tz: str) -> str:
    """Normaliza formatos de fuso da DHN (ex.: '+03.0 horas' e 'UTC -03.0 horas')."""
    txt = raw_tz.strip()
    if "03.0" in txt:
        return "UTC -03.0 horas"
    return txt or "UTC -03.0 horas"


def parse_header_metadata(page_text: str, pdf_filename: str) -> dict[str, Any]:
    """Extrai metadados oficiais do cabecalho da pagina 1."""
    lines = [ln.strip() for ln in page_text.splitlines() if ln.strip()]
    title_line = next((ln for ln in lines[:6] if re.search(r"\b20\d{2}\b", ln)), "")
    coord_line = next((ln for ln in lines[:8] if "Latitude" in ln), "")
    meta_line = next((ln for ln in lines[:8] if "Componentes" in ln), "")

    year_match = re.search(r"\b(20\d{2})\b", title_line)
    year = int(year_match.group(1)) if year_match else 2026
    full_name = re.sub(r"\s*-\s*20\d{2}$", "", title_line).strip()
    short_name, state = infer_short_name_and_state(full_name)

    lat_m = re.search(r"Latitude\s+(.+?)\s+Longitude", coord_line)
    lon_m = re.search(r"Longitude\s+(.+?)\s+Fuso", coord_line)
    tz_m = re.search(r"Fuso\s+(.+)$", coord_line)

    src_m = re.search(r"^(.+?)\s+(\d+)\s+Componentes", meta_line)
    nm_m = re.search(r"Nível Médio\s+(-?\d+(?:[.,]\d+)?)\s*m", meta_line)
    chart_m = re.search(r"Carta\s+([A-Za-z0-9-]+)", meta_line)

    port_id = slugify(short_name)
    if "areia_branca" in port_id:
        port_id = "areia_branca"
    elif "natal" in port_id:
        port_id = "natal"
    elif "recife" in port_id:
        port_id = "recife"

    mean_level = float(nm_m.group(1).replace(",", ".")) if nm_m else 0.0

    return {
        "id": port_id,
        "name": full_name,
        "shortName": short_name,
        "state": state,
        "year": year,
        "latitude": lat_m.group(1).strip() if lat_m else "",
        "longitude": lon_m.group(1).strip() if lon_m else "",
        "timezone": normalize_timezone(tz_m.group(1) if tz_m else ""),
        "source": src_m.group(1).strip() if src_m else "DHN",
        "components": int(src_m.group(2)) if src_m else 0,
        "meanLevel": mean_level,
        "chart": chart_m.group(1).strip() if chart_m else "",
        "sourcePdf": pdf_filename,
    }


def extract_year_from_pdf(pdf_path: Path) -> dict[str, Any]:
    """Extrai e valida um ano completo (um PDF DHN) para um porto."""
    with pdfplumber.open(pdf_path) as pdf:
        if not pdf.pages:
            raise ValueError(f"PDF vazio: {pdf_path}")

        meta = parse_header_metadata(pdf.pages[0].extract_text() or "", pdf_path.name)
        year = meta["year"]
        raw_days: dict[str, dict[str, Any]] = {}
        flat_events: list[dict[str, Any]] = []

        for page_idx, page in enumerate(pdf.pages):
            words = page.extract_words(x_tolerance=1, y_tolerance=1)
            footer_words = [w for w in words if w["text"] in ("DG6-63", "Original")]
            footer_top = min(w["top"] for w in footer_words) if footer_words else page.height - 20.0

            month_words = sorted(
                [w for w in words if w["text"] in MONTHS_PT],
                key=lambda w: w["x0"],
            )
            hora_words = sorted(
                [w for w in words if w["text"] == "HORA"],
                key=lambda w: w["x0"],
            )
            assert len(month_words) == 4, f"{pdf_path.name} p.{page_idx+1}: esperados 4 meses, obtidos {len(month_words)}"
            assert len(hora_words) == 8, f"{pdf_path.name} p.{page_idx+1}: esperadas 8 colunas HORA, obtidas {len(hora_words)}"

            header_bottom = max(w["bottom"] for w in hora_words)
            col_starts = [w["x0"] - 20.0 for w in hora_words]
            col_bounds = [
                (col_starts[i], col_starts[i + 1] if i < 7 else page.width)
                for i in range(8)
            ]

            data_words = [
                w for w in words
                if header_bottom + 1.0 < w["top"] < footer_top - 2.0
            ]

            for col_idx in range(8):
                x_min, x_max = col_bounds[col_idx]
                month_name = month_words[col_idx // 2]["text"]
                month_num = MONTHS_PT[month_name]
                is_second_half = (col_idx % 2 == 1)
                hora_x = hora_words[col_idx]["x0"]

                col_words = [w for w in data_words if x_min <= w["x0"] < x_max]
                day_words = sorted(
                    [w for w in col_words if w["x0"] < hora_x - 2.0 and re.fullmatch(r"\d{2}", w["text"])],
                    key=lambda w: w["top"],
                )
                wk_words = sorted(
                    [w for w in col_words if w["x0"] < hora_x - 2.0 and w["text"] in WEEKDAYS_PT],
                    key=lambda w: w["top"],
                )
                val_words = sorted(
                    [w for w in col_words if w["x0"] >= hora_x - 2.0],
                    key=lambda w: (round(w["top"], 1), w["x0"]),
                )

                days_in_month = calendar.monthrange(year, month_num)[1]
                expected_days = list(range(17, days_in_month + 1)) if is_second_half else list(range(1, 17))
                found_days = [int(w["text"]) for w in day_words]
                assert found_days == expected_days, (
                    f"{pdf_path.name} mes {month_num} quinzena {col_idx % 2 + 1}: "
                    f"esperado {expected_days}, obtido {found_days}"
                )

                for di, dw in enumerate(day_words):
                    day_num = int(dw["text"])
                    y0 = dw["top"] - 3.0
                    y1 = day_words[di + 1]["top"] - 3.0 if di + 1 < len(day_words) else footer_top - 2.0

                    wks = [w["text"] for w in wk_words if y0 <= w["top"] < y1]
                    expected_wk = WEEKDAYS_PT[datetime.date(year, month_num, day_num).weekday()]
                    assert wks == [expected_wk], (
                        f"{pdf_path.name} {year}-{month_num:02d}-{day_num:02d}: "
                        f"dia da semana esperado {expected_wk}, obtido {wks}"
                    )

                    dvals = [w for w in val_words if y0 <= w["top"] < y1]
                    rows: list[list[dict[str, Any]]] = []
                    for w in dvals:
                        if not rows or abs(w["top"] - rows[-1][0]["top"]) > 3.0:
                            rows.append([w])
                        else:
                            rows[-1].append(w)

                    assert 3 <= len(rows) <= 4, (
                        f"{pdf_path.name} {year}-{month_num:02d}-{day_num:02d}: "
                        f"quantidade invalida de eventos ({len(rows)})"
                    )

                    date_str = f"{year}-{month_num:02d}-{day_num:02d}"
                    day_events: list[dict[str, Any]] = []
                    prev_min = -1

                    for r in rows:
                        r_sorted = sorted(r, key=lambda w: w["x0"])
                        assert len(r_sorted) == 2, f"{pdf_path.name} {date_str}: linha invalida {r_sorted}"
                        hhmm = r_sorted[0]["text"]
                        alt_str = r_sorted[1]["text"]
                        assert re.fullmatch(r"\d{4}", hhmm), f"{pdf_path.name} {date_str}: hora invalida {hhmm}"
                        assert re.fullmatch(r"-?\d+[.,]\d{2}", alt_str), f"{pdf_path.name} {date_str}: altura invalida {alt_str}"

                        hh = int(hhmm[:2])
                        mm = int(hhmm[2:])
                        minutes = hh * 60 + mm
                        assert 0 <= hh <= 23 and 0 <= mm <= 59, f"{pdf_path.name} {date_str}: horario fora de faixa {hhmm}"
                        assert minutes > prev_min, f"{pdf_path.name} {date_str}: horario nao monotonico {hhmm}"
                        prev_min = minutes

                        height = float(alt_str.replace(",", "."))
                        ev = {
                            "date": date_str,
                            "time": f"{hh:02d}:{mm:02d}",
                            "minutes": minutes,
                            "height": round(height, 2),
                            "type": "",
                        }
                        day_events.append(ev)
                        flat_events.append(ev)

                    raw_days[date_str] = {
                        "date": date_str,
                        "weekday": expected_wk,
                        "events": day_events,
                    }

        expected_total_days = 366 if calendar.isleap(year) else 365
        assert len(raw_days) == expected_total_days, (
            f"{pdf_path.name}: esperados {expected_total_days} dias, obtidos {len(raw_days)}"
        )

        return {
            "meta": meta,
            "days": raw_days,
            "events": flat_events,
        }


def merge_port_years(records: list[dict[str, Any]]) -> dict[str, Any]:
    """Mescla varios anos de um mesmo porto e valida alternancia e intervalos continuos."""
    records.sort(key=lambda r: r["meta"]["year"])
    latest_meta = dict(records[-1]["meta"])
    years = [r["meta"]["year"] for r in records]
    source_pdfs = [r["meta"]["sourcePdf"] for r in records]

    merged_days: dict[str, dict[str, Any]] = {}
    flat_events: list[dict[str, Any]] = []
    for rec in records:
        merged_days.update(rec["days"])
        flat_events.extend(rec["events"])

    flat_events.sort(key=lambda e: (e["date"], e["minutes"]))
    diffs = [flat_events[i + 1]["height"] - flat_events[i]["height"] for i in range(len(flat_events) - 1)]
    for i in range(len(diffs) - 1):
        assert diffs[i] * diffs[i + 1] < 0, (
            f"{latest_meta['shortName']}: quebra de alternancia PM/BM em {flat_events[i+1]}"
        )

    for i, ev in enumerate(flat_events):
        if i == 0:
            ev["type"] = "PM" if flat_events[1]["height"] < ev["height"] else "BM"
        else:
            ev["type"] = "PM" if ev["height"] > flat_events[i - 1]["height"] else "BM"

        if i > 0:
            dt0 = datetime.datetime.strptime(f"{flat_events[i-1]['date']} {flat_events[i-1]['time']}", "%Y-%m-%d %H:%M")
            dt1 = datetime.datetime.strptime(f"{ev['date']} {ev['time']}", "%Y-%m-%d %H:%M")
            gap_h = (dt1 - dt0).total_seconds() / 3600.0
            assert 4.5 <= gap_h <= 8.5, (
                f"{latest_meta['shortName']}: intervalo incomum {gap_h:.2f}h entre {flat_events[i-1]} e {ev}"
            )

    daily_ranges: list[float] = []
    all_heights = [ev["height"] for ev in flat_events]
    ordered_dates = sorted(merged_days.keys())

    for d in ordered_dates:
        evs = merged_days[d]["events"]
        heights = [e["height"] for e in evs]
        h_min = min(heights)
        h_max = max(heights)
        h_range = round(h_max - h_min, 2)
        merged_days[d]["min"] = round(h_min, 2)
        merged_days[d]["max"] = round(h_max, 2)
        merged_days[d]["range"] = h_range
        daily_ranges.append(h_range)

    sorted_ranges = sorted(daily_ranges)
    neap_threshold = round(percentile(sorted_ranges, 25.0), 2)
    spring_threshold = round(percentile(sorted_ranges, 75.0), 2)

    for d in ordered_dates:
        rng = merged_days[d]["range"]
        if rng >= spring_threshold:
            merged_days[d]["regime"] = "sizigia"
        elif rng <= neap_threshold:
            merged_days[d]["regime"] = "quadratura"
        else:
            merged_days[d]["regime"] = "intermediaria"
        for e in merged_days[d]["events"]:
            e.pop("date", None)

    latest_meta["years"] = years
    latest_meta["minDate"] = ordered_dates[0]
    latest_meta["maxDate"] = ordered_dates[-1]
    latest_meta["sourcePdfs"] = source_pdfs
    latest_meta["stats"] = {
        "totalDays": len(ordered_dates),
        "totalEvents": len(flat_events),
        "minHeight": round(min(all_heights), 2),
        "maxHeight": round(max(all_heights), 2),
        "meanRange": round(sum(daily_ranges) / len(daily_ranges), 2),
        "neapThreshold": neap_threshold,
        "springThreshold": spring_threshold,
    }
    latest_meta["days"] = {d: merged_days[d] for d in ordered_dates}
    return latest_meta


def main() -> int:
    script_path = Path(__file__).resolve()
    app_root = script_path.parents[1]
    source_dir = Path(sys.argv[1]).resolve() if len(sys.argv) > 1 else script_path.parents[2]
    data_dir = app_root / "data"
    data_dir.mkdir(parents=True, exist_ok=True)

    pdf_files = sorted(source_dir.glob("*.pdf"))
    if not pdf_files:
        print(f"Nenhum PDF encontrado em: {source_dir}", file=sys.stderr)
        return 1

    grouped: dict[str, list[dict[str, Any]]] = {}
    for pdf_file in pdf_files:
        rec = extract_year_from_pdf(pdf_file)
        pid = rec["meta"]["id"]
        grouped.setdefault(pid, []).append(rec)
        print(f"  [PDF] {rec['meta']['shortName']} ({rec['meta']['year']}): {len(rec['days'])} dias, {len(rec['events'])} eventos")

    ports = []
    for pid in sorted(grouped.keys()):
        port_data = merge_port_years(grouped[pid])
        st = port_data["stats"]
        print(
            f"[OK] {port_data['shortName']} ({port_data['state']}) | anos={port_data['years']} | "
            f"dias={st['totalDays']} eventos={st['totalEvents']} | "
            f"faixa=[{st['minHeight']:.2f}, {st['maxHeight']:.2f}] m | "
            f"NM={port_data['meanLevel']:.2f} m | "
            f"quadratura<={st['neapThreshold']:.2f}m sizigia>={st['springThreshold']:.2f}m"
        )
        ports.append(port_data)

    all_years = sorted({y for p in ports for y in p["years"]})
    min_date = min(p["minDate"] for p in ports)
    max_date = max(p["maxDate"] for p in ports)

    payload = {
        "generatedAt": datetime.datetime.now(datetime.timezone(datetime.timedelta(hours=-3))).isoformat(timespec="seconds"),
        "years": all_years,
        "minDate": min_date,
        "maxDate": max_date,
        "ports": ports,
    }

    json_path = data_dir / "mares.json"
    js_path = data_dir / "mares.js"

    json_compact = json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
    json_path.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    js_path.write_text(f"/* Gerado automaticamente por extrair_mares.py */\nwindow.TIDE_DATA = {json_compact};\n", encoding="utf-8")

    print(f"Arquivos gerados ({min_date} a {max_date}):\n  - {json_path}\n  - {js_path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

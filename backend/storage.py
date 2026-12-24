"""SQLite local persistence for device history, activity logs, signal trends,
schedules, OUI vendor cache, and optional admin PIN hash.
"""

from __future__ import annotations

import hashlib
import hmac
import json
import secrets
import sqlite3
import threading
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

DB_PATH = Path(__file__).resolve().parent / "history.db"
_db_lock = threading.Lock()

MAX_ACTIVITY_ROWS = 1000
MAX_METRICS_ROWS = 240
MAX_SIGNAL_PER_MAC = 60


def _utc_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _connect() -> sqlite3.Connection:
    conn = sqlite3.connect(str(DB_PATH), timeout=10, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL;")
    return conn


def init_db() -> None:
    with _db_lock:
        conn = _connect()
        try:
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS devices (
                    mac TEXT PRIMARY KEY,
                    name TEXT NOT NULL,
                    hostname TEXT,
                    ip TEXT,
                    vendor TEXT,
                    brand TEXT,
                    brand_source TEXT,
                    band TEXT,
                    signal INTEGER,
                    status TEXT,
                    type TEXT,
                    is_randomized_mac INTEGER DEFAULT 0,
                    is_gateway INTEGER DEFAULT 0,
                    source TEXT,
                    first_seen TEXT NOT NULL,
                    last_seen TEXT NOT NULL,
                    trusted INTEGER DEFAULT 0,
                    nickname TEXT
                );

                CREATE TABLE IF NOT EXISTS activity_log (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    event_type TEXT NOT NULL,
                    title TEXT NOT NULL,
                    detail TEXT,
                    mac TEXT,
                    timestamp TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS metrics_history (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    timestamp TEXT NOT NULL,
                    total_count INTEGER NOT NULL,
                    online_count INTEGER NOT NULL,
                    blocked_count INTEGER NOT NULL
                );

                CREATE TABLE IF NOT EXISTS device_signal_history (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    mac TEXT NOT NULL,
                    timestamp TEXT NOT NULL,
                    signal INTEGER,
                    band TEXT
                );
                CREATE INDEX IF NOT EXISTS idx_sig_mac ON device_signal_history (mac, id);

                CREATE TABLE IF NOT EXISTS schedules (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    mac TEXT NOT NULL,
                    label TEXT,
                    kind TEXT NOT NULL,
                    resume_at TEXT,
                    start_hhmm TEXT,
                    end_hhmm TEXT,
                    enabled INTEGER DEFAULT 1,
                    last_applied_state TEXT,
                    created_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS settings (
                    key TEXT PRIMARY KEY,
                    value TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS oui_cache (
                    prefix TEXT PRIMARY KEY,
                    vendor TEXT,
                    updated_at TEXT NOT NULL
                );
                """
            )
            # Migrate older SQLite DBs created before activity_log.mac or devices.telemetry_json existed
            try:
                conn.execute("ALTER TABLE activity_log ADD COLUMN mac TEXT")
            except sqlite3.OperationalError:
                pass
            try:
                conn.execute("ALTER TABLE devices ADD COLUMN telemetry_json TEXT")
            except sqlite3.OperationalError:
                pass
            conn.execute("CREATE INDEX IF NOT EXISTS idx_act_mac ON activity_log (mac, id)")
            conn.commit()
        finally:
            conn.close()


# ── Persistent OUI cache ───────────────────────────────────────────────────────

def load_oui_cache() -> Dict[str, Optional[str]]:
    with _db_lock:
        conn = _connect()
        try:
            rows = conn.execute("SELECT prefix, vendor FROM oui_cache").fetchall()
            return {str(r["prefix"]): (str(r["vendor"]) if r["vendor"] else None) for r in rows}
        finally:
            conn.close()


def save_oui_cache_entry(prefix: str, vendor: Optional[str]) -> None:
    with _db_lock:
        conn = _connect()
        try:
            conn.execute(
                """
                INSERT INTO oui_cache (prefix, vendor, updated_at)
                VALUES (?, ?, ?)
                ON CONFLICT(prefix) DO UPDATE SET
                    vendor = excluded.vendor,
                    updated_at = excluded.updated_at
                """,
                (prefix.upper(), vendor or "", _utc_iso()),
            )
            conn.commit()
        finally:
            conn.close()


# ── Activity log ───────────────────────────────────────────────────────────────

def add_activity(
    event_type: str,
    title: str,
    detail: Optional[str] = None,
    timestamp: Optional[str] = None,
    mac: Optional[str] = None,
) -> Dict[str, Any]:
    ts = timestamp or _utc_iso()
    norm_mac = mac.strip().upper() if mac and mac.strip() else None
    with _db_lock:
        conn = _connect()
        try:
            cur = conn.execute(
                "INSERT INTO activity_log (event_type, title, detail, mac, timestamp) VALUES (?, ?, ?, ?, ?)",
                (event_type, title, detail, norm_mac, ts),
            )
            row_id = cur.lastrowid
            # Keep table bounded
            conn.execute(
                """
                DELETE FROM activity_log WHERE id NOT IN (
                    SELECT id FROM activity_log ORDER BY id DESC LIMIT ?
                )
                """,
                (MAX_ACTIVITY_ROWS,),
            )
            conn.commit()
            return {
                "id": str(row_id),
                "type": event_type,
                "title": title,
                "detail": detail,
                "mac": norm_mac,
                "deviceName": None,
                "timestamp": ts,
            }
        finally:
            conn.close()


def get_activities(
    limit: int = 200,
    mac: Optional[str] = None,
    event_type: Optional[str] = None,
) -> List[Dict[str, Any]]:
    clauses: List[str] = []
    params: List[Any] = []
    if mac:
        clauses.append("a.mac = ?")
        params.append(mac.strip().upper())
    if event_type and event_type != "all":
        clauses.append("a.event_type = ?")
        params.append(event_type.strip().lower())
    where_sql = f"WHERE {' AND '.join(clauses)}" if clauses else ""
    params.append(max(1, min(MAX_ACTIVITY_ROWS, int(limit))))

    with _db_lock:
        conn = _connect()
        try:
            rows = conn.execute(
                f"""
                SELECT a.id, a.event_type, a.title, a.detail, a.mac, a.timestamp,
                       COALESCE(NULLIF(d.nickname, ''), d.name) AS device_name
                FROM activity_log a
                LEFT JOIN devices d ON d.mac = a.mac
                {where_sql}
                ORDER BY a.id DESC
                LIMIT ?
                """,
                params,
            ).fetchall()
            return [
                {
                    "id": str(r["id"]),
                    "type": r["event_type"],
                    "title": r["title"],
                    "detail": r["detail"],
                    "mac": r["mac"],
                    "deviceName": r["device_name"],
                    "timestamp": r["timestamp"],
                }
                for r in rows
            ]
        finally:
            conn.close()


def clear_activities(mac: Optional[str] = None) -> int:
    with _db_lock:
        conn = _connect()
        try:
            if mac:
                cur = conn.execute("DELETE FROM activity_log WHERE mac = ?", (mac.strip().upper(),))
            else:
                cur = conn.execute("DELETE FROM activity_log")
            conn.commit()
            return int(cur.rowcount or 0)
        finally:
            conn.close()


_PLACEHOLDER_NAME_SET = {
    "", "unknown", "unknown vendor", "private / randomized mac", "broadcast / invalid",
    "yes", "no", "n/a", "--", "-", "none", "null",
}


def _is_placeholder_name(value: Optional[str]) -> bool:
    if not value:
        return True
    sl = str(value).strip().lower()
    return sl in _PLACEHOLDER_NAME_SET or sl.startswith(("device ", "blocked device"))


# ── Devices & History ──────────────────────────────────────────────────────────

_TELEMETRY_KEYS = (
    "linkRateMbps",
    "txRateMbps",
    "rxRateMbps",
    "txBytes",
    "rxBytes",
    "txPackets",
    "rxPackets",
    "connectedTime",
    "leaseRemaining",
    "wifiStandard",
)


def _row_to_device(row: sqlite3.Row) -> Dict[str, Any]:
    out: Dict[str, Any] = {
        "id": row["mac"],
        "mac": row["mac"],
        "name": row["name"],
        "hostname": row["hostname"],
        "ip": row["ip"] or "Unknown",
        "vendor": row["vendor"] or "Unknown Vendor",
        "brand": row["brand"] or "Unknown",
        "brandSource": row["brand_source"] or "unknown",
        "band": row["band"] or "Unknown",
        "signal": row["signal"],
        "status": row["status"] or "Offline",
        "type": row["type"] or "unknown",
        "isRandomizedMac": bool(row["is_randomized_mac"]),
        "isGateway": bool(row["is_gateway"]),
        "source": row["source"] or "arp",
        "firstSeen": row["first_seen"],
        "lastSeen": row["last_seen"],
        "trusted": bool(row["trusted"]),
        "nickname": row["nickname"] or None,
    }
    raw_tel = row["telemetry_json"] if "telemetry_json" in row.keys() else None
    if raw_tel:
        try:
            parsed = json.loads(raw_tel)
            if isinstance(parsed, dict):
                for k in _TELEMETRY_KEYS:
                    if parsed.get(k) is not None:
                        out[k] = parsed[k]
        except Exception:
            pass
    return out


def record_scan_snapshot(
    live_devices: List[Dict[str, Any]],
    scan_time: str,
    source: str,
) -> Tuple[List[Dict[str, Any]], List[str], List[Dict[str, Any]]]:
    """Persist live scan into SQLite, compute real join/leave/new diffs, and record metrics + RSSI.

    Returns: (enriched_live_devices, new_macs, offline_devices)
    """
    new_macs: List[str] = []
    with _db_lock:
        conn = _connect()
        try:
            existing_rows = conn.execute("SELECT * FROM devices").fetchall()
            existing_map: Dict[str, sqlite3.Row] = {str(r["mac"]).upper(): r for r in existing_rows}

            # Track previous scan's online MACs using last known metrics marker
            prev_online_row = conn.execute(
                "SELECT value FROM settings WHERE key = 'last_scan_macs'"
            ).fetchone()
            prev_online_set = (
                set(m.strip().upper() for m in str(prev_online_row["value"]).split(",") if m.strip())
                if prev_online_row
                else set()
            )
            has_baseline = prev_online_row is not None

            current_macs: set[str] = set()
            enriched: List[Dict[str, Any]] = []

            for dev in live_devices:
                mac = str(dev.get("mac") or "").upper()
                if not mac:
                    continue
                current_macs.add(mac)
                prev = existing_map.get(mac)
                is_new = prev is None
                first_seen = str(prev["first_seen"]) if prev else scan_time
                trusted = bool(prev["trusted"]) if prev else False
                nickname = (str(prev["nickname"]).strip() if prev and prev["nickname"] else None) or None

                # Preserve previously learned real hostname/name/brand/type when a sleeping device
                # briefly drops DNS PTR/mDNS and comes back as "Device 192.168.x.x" / "Unknown".
                cur_name = str(dev.get("name") or "").strip()
                cur_host = str(dev.get("hostname") or "").strip() or None
                cur_brand = str(dev.get("brand") or "Unknown").strip() or "Unknown"
                cur_brand_src = str(dev.get("brandSource") or "unknown").strip() or "unknown"
                cur_type = str(dev.get("type") or "unknown").strip() or "unknown"
                cur_vendor = str(dev.get("vendor") or "Unknown Vendor").strip() or "Unknown Vendor"

                prev_host = (str(prev["hostname"]).strip() if prev and prev["hostname"] else None) or None
                prev_name = (str(prev["name"]).strip() if prev and prev["name"] else None) or None
                prev_brand = (str(prev["brand"]).strip() if prev and prev["brand"] else None) or "Unknown"
                prev_brand_src = (str(prev["brand_source"]).strip() if prev and prev["brand_source"] else None) or "unknown"
                prev_type = (str(prev["type"]).strip() if prev and prev["type"] else None) or "unknown"
                prev_vendor = (str(prev["vendor"]).strip() if prev and prev["vendor"] else None) or "Unknown Vendor"

                resolved_host = cur_host if not _is_placeholder_name(cur_host) else (
                    prev_host if not _is_placeholder_name(prev_host) else None
                )
                if not _is_placeholder_name(cur_name):
                    resolved_name = cur_name
                elif resolved_host:
                    resolved_name = resolved_host
                elif prev_name and not _is_placeholder_name(prev_name):
                    resolved_name = prev_name
                else:
                    resolved_name = cur_name or mac

                if cur_brand != "Unknown":
                    resolved_brand, resolved_brand_src = cur_brand, cur_brand_src
                elif prev_brand != "Unknown":
                    resolved_brand, resolved_brand_src = prev_brand, prev_brand_src
                else:
                    resolved_brand, resolved_brand_src = "Unknown", "unknown"

                resolved_type = cur_type if cur_type != "unknown" else (prev_type if prev_type != "unknown" else "unknown")
                resolved_vendor = cur_vendor if not _is_placeholder_name(cur_vendor) else (
                    prev_vendor if not _is_placeholder_name(prev_vendor) else cur_vendor
                )

                label = nickname or resolved_name
                if is_new and has_baseline:
                    new_macs.append(mac)
                    conn.execute(
                        "INSERT INTO activity_log (event_type, title, detail, mac, timestamp) VALUES (?, ?, ?, ?, ?)",
                        (
                            "join",
                            f"New device joined: {label}",
                            f"{dev.get('ip')} • {dev.get('band') or 'Unknown'} • Brand: {resolved_brand}",
                            mac,
                            scan_time,
                        ),
                    )
                elif has_baseline and mac not in prev_online_set:
                    conn.execute(
                        "INSERT INTO activity_log (event_type, title, detail, mac, timestamp) VALUES (?, ?, ?, ?, ?)",
                        (
                            "join",
                            f"{label} reconnected",
                            f"{dev.get('ip')} • {dev.get('band') or 'Unknown'}",
                            mac,
                            scan_time,
                        ),
                    )
                elif not has_baseline:
                    conn.execute(
                        "INSERT INTO activity_log (event_type, title, detail, mac, timestamp) VALUES (?, ?, ?, ?, ?)",
                        (
                            "join",
                            f"{label} connected",
                            f"{dev.get('ip')} • {dev.get('band') or 'Unknown'} • Brand: {resolved_brand}",
                            mac,
                            scan_time,
                        ),
                    )
                elif prev is not None:
                    # Detect real per-device state changes while online
                    prev_band = str(prev["band"] or "Unknown")
                    new_band = str(dev.get("band") or "Unknown")
                    if prev_band != "Unknown" and new_band != "Unknown" and prev_band != new_band:
                        conn.execute(
                            "INSERT INTO activity_log (event_type, title, detail, mac, timestamp) VALUES (?, ?, ?, ?, ?)",
                            (
                                "change",
                                f"{label} switched band",
                                f"{prev_band} → {new_band} • {dev.get('ip')}",
                                mac,
                                scan_time,
                            ),
                        )

                    prev_ip = str(prev["ip"] or "Unknown")
                    new_ip = str(dev.get("ip") or "Unknown")
                    if (
                        prev_ip not in ("Unknown", "Blocked", "")
                        and new_ip not in ("Unknown", "Blocked", "")
                        and prev_ip != new_ip
                    ):
                        conn.execute(
                            "INSERT INTO activity_log (event_type, title, detail, mac, timestamp) VALUES (?, ?, ?, ?, ?)",
                            (
                                "change",
                                f"{label} changed IP",
                                f"{prev_ip} → {new_ip}",
                                mac,
                                scan_time,
                            ),
                        )

                    prev_status = str(prev["status"] or "Online")
                    new_status = str(dev.get("status") or "Online")
                    if prev_status != new_status and not (prev_status == "Offline" and new_status == "Online"):
                        conn.execute(
                            "INSERT INTO activity_log (event_type, title, detail, mac, timestamp) VALUES (?, ?, ?, ?, ?)",
                            (
                                "change",
                                f"{label} status: {new_status}",
                                f"{prev_status} → {new_status} • {new_ip}",
                                mac,
                                scan_time,
                            ),
                        )

                # Upsert device metadata (preserve trusted & nickname across scans)
                telemetry_obj = {k: dev.get(k) for k in _TELEMETRY_KEYS if dev.get(k) is not None}
                telemetry_json = json.dumps(telemetry_obj) if telemetry_obj else None

                conn.execute(
                    """
                    INSERT INTO devices (
                        mac, name, hostname, ip, vendor, brand, brand_source, band, signal,
                        status, type, is_randomized_mac, is_gateway, source, first_seen,
                        last_seen, trusted, nickname, telemetry_json
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    ON CONFLICT(mac) DO UPDATE SET
                        name = excluded.name,
                        hostname = COALESCE(excluded.hostname, devices.hostname),
                        ip = excluded.ip,
                        vendor = excluded.vendor,
                        brand = CASE WHEN excluded.brand != 'Unknown' THEN excluded.brand ELSE devices.brand END,
                        brand_source = CASE WHEN excluded.brand != 'Unknown' THEN excluded.brand_source ELSE devices.brand_source END,
                        band = CASE WHEN excluded.band != 'Unknown' THEN excluded.band ELSE devices.band END,
                        signal = excluded.signal,
                        status = excluded.status,
                        type = CASE WHEN excluded.type != 'unknown' THEN excluded.type ELSE devices.type END,
                        is_randomized_mac = excluded.is_randomized_mac,
                        is_gateway = excluded.is_gateway,
                        source = excluded.source,
                        last_seen = excluded.last_seen,
                        telemetry_json = COALESCE(excluded.telemetry_json, devices.telemetry_json)
                    """,
                    (
                        mac,
                        resolved_name,
                        resolved_host,
                        str(dev.get("ip") or "Unknown"),
                        resolved_vendor,
                        resolved_brand,
                        resolved_brand_src,
                        str(dev.get("band") or "Unknown"),
                        dev.get("signal"),
                        str(dev.get("status") or "Online"),
                        resolved_type,
                        1 if dev.get("isRandomizedMac") else 0,
                        1 if dev.get("isGateway") else 0,
                        str(dev.get("source") or source),
                        first_seen,
                        scan_time,
                        1 if trusted else 0,
                        nickname,
                        telemetry_json,
                    ),
                )

                # Record real RSSI signal reading if provided by router
                if dev.get("signal") is not None:
                    conn.execute(
                        "INSERT INTO device_signal_history (mac, timestamp, signal, band) VALUES (?, ?, ?, ?)",
                        (mac, scan_time, int(dev["signal"]), str(dev.get("band") or "Unknown")),
                    )
                    conn.execute(
                        """
                        DELETE FROM device_signal_history
                        WHERE mac = ? AND id NOT IN (
                            SELECT id FROM device_signal_history WHERE mac = ? ORDER BY id DESC LIMIT ?
                        )
                        """,
                        (mac, mac, MAX_SIGNAL_PER_MAC),
                    )

                item = dict(dev)
                item["name"] = resolved_name
                item["hostname"] = resolved_host
                item["vendor"] = resolved_vendor
                item["brand"] = resolved_brand
                item["brandSource"] = resolved_brand_src
                item["type"] = resolved_type
                item["firstSeen"] = first_seen
                item["lastSeen"] = scan_time
                item["trusted"] = trusted
                item["isNew"] = is_new and has_baseline
                if nickname:
                    item["nickname"] = nickname
                enriched.append(item)

            # Log leaves for previously online devices no longer present
            if has_baseline and current_macs:
                for left_mac in prev_online_set - current_macs:
                    prev_row = existing_map.get(left_mac)
                    if prev_row:
                        label = prev_row["nickname"] or prev_row["name"] or left_mac
                        conn.execute(
                            "INSERT INTO activity_log (event_type, title, detail, mac, timestamp) VALUES (?, ?, ?, ?, ?)",
                            (
                                "leave",
                                f"{label} disconnected",
                                f"{prev_row['ip'] or 'Unknown'} • {prev_row['band'] or 'Unknown'}",
                                left_mac,
                                scan_time,
                            ),
                        )

            # First baseline event
            if not has_baseline and current_macs:
                conn.execute(
                    "INSERT INTO activity_log (event_type, title, detail, mac, timestamp) VALUES (?, ?, ?, ?, ?)",
                    (
                        "system",
                        f"Initial scan recorded {len(current_macs)} device{'s' if len(current_macs) != 1 else ''}",
                        f"Source: {source}",
                        None,
                        scan_time,
                    ),
                )

            if current_macs or has_baseline:
                conn.execute(
                    """
                    INSERT INTO settings (key, value) VALUES ('last_scan_macs', ?)
                    ON CONFLICT(key) DO UPDATE SET value = excluded.value
                    """,
                    (",".join(sorted(current_macs)),),
                )

            # Record scan count metrics snapshot
            total_count = len(enriched)
            online_count = sum(1 for d in enriched if d.get("status") == "Online")
            blocked_count = sum(1 for d in enriched if d.get("status") in ("Blocked", "Paused"))
            conn.execute(
                "INSERT INTO metrics_history (timestamp, total_count, online_count, blocked_count) VALUES (?, ?, ?, ?)",
                (scan_time, total_count, online_count, blocked_count),
            )
            conn.execute(
                """
                DELETE FROM metrics_history WHERE id NOT IN (
                    SELECT id FROM metrics_history ORDER BY id DESC LIMIT ?
                )
                """,
                (MAX_METRICS_ROWS,),
            )

            # Trim activity log
            conn.execute(
                """
                DELETE FROM activity_log WHERE id NOT IN (
                    SELECT id FROM activity_log ORDER BY id DESC LIMIT ?
                )
                """,
                (MAX_ACTIVITY_ROWS,),
            )

            # Collect offline devices (previously seen, absent from latest scan)
            all_rows = conn.execute("SELECT * FROM devices ORDER BY last_seen DESC").fetchall()
            offline: List[Dict[str, Any]] = []
            for row in all_rows:
                mac = str(row["mac"]).upper()
                if mac not in current_macs:
                    d = _row_to_device(row)
                    if d["status"] == "Online":
                        d["status"] = "Offline"
                    offline.append(d)

            conn.commit()
            return enriched, new_macs, offline
        finally:
            conn.close()


def get_metrics_history(limit: int = 80) -> List[Dict[str, Any]]:
    with _db_lock:
        conn = _connect()
        try:
            rows = conn.execute(
                "SELECT timestamp, total_count, online_count, blocked_count FROM metrics_history ORDER BY id DESC LIMIT ?",
                (limit,),
            ).fetchall()
            return [
                {
                    "timestamp": r["timestamp"],
                    "total": int(r["total_count"]),
                    "online": int(r["online_count"]),
                    "blocked": int(r["blocked_count"]),
                }
                for r in reversed(rows)
            ]
        finally:
            conn.close()


def get_device_signal_history(mac: str) -> Dict[str, Any]:
    norm = mac.upper()
    with _db_lock:
        conn = _connect()
        try:
            dev_row = conn.execute("SELECT first_seen, last_seen, trusted, nickname FROM devices WHERE mac = ?", (norm,)).fetchone()
            sig_rows = conn.execute(
                "SELECT timestamp, signal, band FROM device_signal_history WHERE mac = ? ORDER BY id ASC",
                (norm,),
            ).fetchall()
            act_rows = conn.execute(
                """
                SELECT id, event_type, title, detail, mac, timestamp
                FROM activity_log
                WHERE mac = ?
                ORDER BY id DESC
                LIMIT 40
                """,
                (norm,),
            ).fetchall()
            return {
                "mac": norm,
                "firstSeen": dev_row["first_seen"] if dev_row else None,
                "lastSeen": dev_row["last_seen"] if dev_row else None,
                "trusted": bool(dev_row["trusted"]) if dev_row else False,
                "nickname": dev_row["nickname"] if dev_row else None,
                "samples": [
                    {"timestamp": r["timestamp"], "signal": r["signal"], "band": r["band"]}
                    for r in sig_rows
                ],
                "activities": [
                    {
                        "id": str(r["id"]),
                        "type": r["event_type"],
                        "title": r["title"],
                        "detail": r["detail"],
                        "mac": r["mac"],
                        "timestamp": r["timestamp"],
                    }
                    for r in act_rows
                ],
            }
        finally:
            conn.close()


def set_device_trusted(mac: str, trusted: bool) -> None:
    norm = mac.upper()
    now = _utc_iso()
    with _db_lock:
        conn = _connect()
        try:
            cur = conn.execute("UPDATE devices SET trusted = ? WHERE mac = ?", (1 if trusted else 0, norm))
            if cur.rowcount == 0:
                conn.execute(
                    "INSERT INTO devices (mac, name, first_seen, last_seen, trusted) VALUES (?, ?, ?, ?, ?)",
                    (norm, norm, now, now, 1 if trusted else 0),
                )
            conn.commit()
        finally:
            conn.close()


def set_device_nickname(mac: str, nickname: str) -> None:
    norm = mac.upper()
    trimmed = nickname.strip() or None
    now = _utc_iso()
    with _db_lock:
        conn = _connect()
        try:
            cur = conn.execute("UPDATE devices SET nickname = ? WHERE mac = ?", (trimmed, norm))
            if cur.rowcount == 0 and trimmed:
                conn.execute(
                    "INSERT INTO devices (mac, name, first_seen, last_seen, nickname) VALUES (?, ?, ?, ?, ?)",
                    (norm, trimmed, now, now, trimmed),
                )
            conn.commit()
        finally:
            conn.close()


def get_active_blocklist() -> List[Dict[str, Any]]:
    with _db_lock:
        conn = _connect()
        try:
            rows = conn.execute(
                "SELECT * FROM devices WHERE status IN ('Blocked', 'Paused') ORDER BY last_seen DESC"
            ).fetchall()
            return [_row_to_device(r) for r in rows]
        finally:
            conn.close()


def update_device_status(mac: str, status: str) -> None:
    with _db_lock:
        conn = _connect()
        try:
            conn.execute("UPDATE devices SET status = ? WHERE mac = ?", (status, mac.upper()))
            conn.commit()
        finally:
            conn.close()


# ── Timed Pauses & Daily Bedtime Schedules ─────────────────────────────────────

def _row_to_schedule(row: sqlite3.Row) -> Dict[str, Any]:
    return {
        "id": int(row["id"]),
        "mac": str(row["mac"]),
        "label": str(row["label"] or row["mac"]),
        "kind": str(row["kind"]),
        "resumeAt": row["resume_at"],
        "startHHMM": row["start_hhmm"],
        "endHHMM": row["end_hhmm"],
        "enabled": bool(row["enabled"]),
        "lastAppliedState": row["last_applied_state"],
        "createdAt": str(row["created_at"]),
    }


def list_schedules() -> List[Dict[str, Any]]:
    with _db_lock:
        conn = _connect()
        try:
            rows = conn.execute("SELECT * FROM schedules ORDER BY id DESC").fetchall()
            return [_row_to_schedule(r) for r in rows]
        finally:
            conn.close()


def add_schedule(
    mac: str,
    label: str,
    kind: str,
    resume_at: Optional[str] = None,
    start_hhmm: Optional[str] = None,
    end_hhmm: Optional[str] = None,
) -> Dict[str, Any]:
    norm = mac.upper()
    now = _utc_iso()
    with _db_lock:
        conn = _connect()
        try:
            # Replace existing timed_pause for the same MAC cleanly
            if kind == "timed_pause":
                conn.execute("DELETE FROM schedules WHERE mac = ? AND kind = 'timed_pause'", (norm,))
            cur = conn.execute(
                """
                INSERT INTO schedules (mac, label, kind, resume_at, start_hhmm, end_hhmm, enabled, last_applied_state, created_at)
                VALUES (?, ?, ?, ?, ?, ?, 1, NULL, ?)
                """,
                (norm, label or norm, kind, resume_at, start_hhmm, end_hhmm, now),
            )
            row = conn.execute("SELECT * FROM schedules WHERE id = ?", (cur.lastrowid,)).fetchone()
            conn.commit()
            return _row_to_schedule(row)
        finally:
            conn.close()


def update_schedule_state(schedule_id: int, last_state: Optional[str]) -> None:
    with _db_lock:
        conn = _connect()
        try:
            conn.execute(
                "UPDATE schedules SET last_applied_state = ? WHERE id = ?",
                (last_state, schedule_id),
            )
            conn.commit()
        finally:
            conn.close()


def delete_schedule(schedule_id: int) -> Optional[Dict[str, Any]]:
    with _db_lock:
        conn = _connect()
        try:
            row = conn.execute("SELECT * FROM schedules WHERE id = ?", (schedule_id,)).fetchone()
            if not row:
                return None
            conn.execute("DELETE FROM schedules WHERE id = ?", (schedule_id,))
            conn.commit()
            return _row_to_schedule(row)
        finally:
            conn.close()


# ── Backup / Restore (nicknames, trusted flags, daily schedules) ───────────────

def export_backup() -> Dict[str, Any]:
    with _db_lock:
        conn = _connect()
        try:
            dev_rows = conn.execute(
                "SELECT mac, nickname, trusted FROM devices WHERE nickname IS NOT NULL OR trusted = 1"
            ).fetchall()
            sched_rows = conn.execute(
                "SELECT mac, label, kind, start_hhmm, end_hhmm, enabled FROM schedules WHERE kind = 'daily'"
            ).fetchall()
            return {
                "version": 1,
                "exportedAt": _utc_iso(),
                "nicknames": {r["mac"]: r["nickname"] for r in dev_rows if r["nickname"]},
                "trustedMacs": [r["mac"] for r in dev_rows if r["trusted"]],
                "dailySchedules": [
                    {
                        "mac": r["mac"],
                        "label": r["label"],
                        "startHHMM": r["start_hhmm"],
                        "endHHMM": r["end_hhmm"],
                        "enabled": bool(r["enabled"]),
                    }
                    for r in sched_rows
                ],
            }
        finally:
            conn.close()


def import_backup(payload: Dict[str, Any]) -> Dict[str, int]:
    now = _utc_iso()
    nick_count = 0
    trust_count = 0
    sched_count = 0
    with _db_lock:
        conn = _connect()
        try:
            nicknames = payload.get("nicknames") or {}
            if isinstance(nicknames, dict):
                for mac_raw, nick_raw in nicknames.items():
                    mac = str(mac_raw).strip().upper()
                    nick = str(nick_raw).strip()
                    if not mac or not nick:
                        continue
                    cur = conn.execute("UPDATE devices SET nickname = ? WHERE mac = ?", (nick, mac))
                    if cur.rowcount == 0:
                        conn.execute(
                            "INSERT INTO devices (mac, name, first_seen, last_seen, nickname) VALUES (?, ?, ?, ?, ?)",
                            (mac, nick, now, now, nick),
                        )
                    nick_count += 1

            trusted_macs = payload.get("trustedMacs") or []
            if isinstance(trusted_macs, list):
                for mac_raw in trusted_macs:
                    mac = str(mac_raw).strip().upper()
                    if not mac:
                        continue
                    cur = conn.execute("UPDATE devices SET trusted = 1 WHERE mac = ?", (mac,))
                    if cur.rowcount == 0:
                        conn.execute(
                            "INSERT INTO devices (mac, name, first_seen, last_seen, trusted) VALUES (?, ?, ?, ?, 1)",
                            (mac, mac, now, now),
                        )
                    trust_count += 1

            daily_schedules = payload.get("dailySchedules") or []
            if isinstance(daily_schedules, list):
                for entry in daily_schedules:
                    if not isinstance(entry, dict):
                        continue
                    mac = str(entry.get("mac") or "").strip().upper()
                    start_hhmm = str(entry.get("startHHMM") or "").strip()
                    end_hhmm = str(entry.get("endHHMM") or "").strip()
                    if not mac or not start_hhmm or not end_hhmm:
                        continue
                    conn.execute(
                        """
                        INSERT INTO schedules (mac, label, kind, start_hhmm, end_hhmm, enabled, created_at)
                        VALUES (?, ?, 'daily', ?, ?, ?, ?)
                        """,
                        (
                            mac,
                            str(entry.get("label") or mac),
                            start_hhmm,
                            end_hhmm,
                            1 if entry.get("enabled", True) else 0,
                            now,
                        ),
                    )
                    sched_count += 1

            conn.commit()
            return {
                "nicknames": nick_count,
                "trusted": trust_count,
                "schedules": sched_count,
            }
        finally:
            conn.close()


def get_preferences() -> Dict[str, Any]:
    with _db_lock:
        conn = _connect()
        try:
            rows = conn.execute(
                "SELECT key, value FROM settings WHERE key IN ('pref_theme', 'pref_refresh_interval', 'pref_alerts_enabled')"
            ).fetchall()
            data = {str(r["key"]): str(r["value"]) for r in rows}
        finally:
            conn.close()

    theme = data.get("pref_theme", "dark")
    if theme not in ("dark", "light"):
        theme = "dark"
    try:
        refresh_interval = int(data.get("pref_refresh_interval", "15"))
    except ValueError:
        refresh_interval = 15
    if refresh_interval not in (0, 10, 15, 30, 60):
        refresh_interval = 15
    alerts_enabled = data.get("pref_alerts_enabled", "0") == "1"

    return {
        "theme": theme,
        "refreshInterval": refresh_interval,
        "alertsEnabled": alerts_enabled,
    }


def update_preferences(
    theme: Optional[str] = None,
    refresh_interval: Optional[int] = None,
    alerts_enabled: Optional[bool] = None,
) -> Dict[str, Any]:
    updates: List[Tuple[str, str]] = []
    if theme in ("dark", "light"):
        updates.append(("pref_theme", theme))
    if refresh_interval is not None and refresh_interval in (0, 10, 15, 30, 60):
        updates.append(("pref_refresh_interval", str(refresh_interval)))
    if alerts_enabled is not None:
        updates.append(("pref_alerts_enabled", "1" if alerts_enabled else "0"))

    if updates:
        with _db_lock:
            conn = _connect()
            try:
                for key, val in updates:
                    conn.execute(
                        """
                        INSERT INTO settings (key, value) VALUES (?, ?)
                        ON CONFLICT(key) DO UPDATE SET value = excluded.value
                        """,
                        (key, val),
                    )
                conn.commit()
            finally:
                conn.close()

    return get_preferences()


# ── Optional Admin PIN Lock (salted PBKDF2-HMAC-SHA256) ────────────────────────

def _hash_pin(pin: str, salt_hex: str) -> str:
    dk = hashlib.pbkdf2_hmac("sha256", pin.encode("utf-8"), bytes.fromhex(salt_hex), 100_000)
    return dk.hex()


def is_pin_enabled() -> bool:
    with _db_lock:
        conn = _connect()
        try:
            row = conn.execute("SELECT value FROM settings WHERE key = 'pin_hash'").fetchone()
            return bool(row and row["value"])
        finally:
            conn.close()


def set_pin(pin: Optional[str]) -> None:
    with _db_lock:
        conn = _connect()
        try:
            if not pin:
                conn.execute("DELETE FROM settings WHERE key = 'pin_hash'")
            else:
                salt = secrets.token_hex(16)
                digest = _hash_pin(pin, salt)
                conn.execute(
                    """
                    INSERT INTO settings (key, value) VALUES ('pin_hash', ?)
                    ON CONFLICT(key) DO UPDATE SET value = excluded.value
                    """,
                    (f"{salt}:{digest}",),
                )
            conn.commit()
        finally:
            conn.close()


def verify_pin(pin: str) -> bool:
    with _db_lock:
        conn = _connect()
        try:
            row = conn.execute("SELECT value FROM settings WHERE key = 'pin_hash'").fetchone()
            if not row or ":" not in str(row["value"]):
                return False
            salt, expected = str(row["value"]).split(":", 1)
            actual = _hash_pin(pin, salt)
            return hmac.compare_digest(actual, expected)
        finally:
            conn.close()

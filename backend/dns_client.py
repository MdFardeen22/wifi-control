"""Optional real DNS query-log client for AdGuard Home and Pi-hole (v6 & v5).

Strictly reads live queries from the user's configured local DNS server.
Credentials are kept strictly in backend RAM and never written to disk.
"""

from __future__ import annotations

from collections import Counter
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional
from urllib.parse import urlparse

import requests


@dataclass
class DnsConfig:
    provider: str = "none"  # "none" | "adguard" | "pihole"
    url: str = ""
    username: str = ""
    password: str = ""
    timeout: int = 5


def sanitize_dns_url(raw: str) -> str:
    val = (raw or "").strip().rstrip("/")
    if not val:
        return ""
    if "://" not in val:
        val = f"http://{val}"
    parsed = urlparse(val)
    if parsed.scheme not in ("http", "https") or not parsed.netloc:
        raise ValueError("Enter a valid http:// or https:// URL (e.g., http://192.168.1.5:3000).")
    return f"{parsed.scheme}://{parsed.netloc}{parsed.path}".rstrip("/")


def public_dns_config(cfg: DnsConfig) -> Dict[str, Any]:
    return {
        "provider": cfg.provider,
        "url": cfg.url,
        "username": cfg.username,
        "passwordConfigured": bool(cfg.password),
        "timeout": cfg.timeout,
    }


def _summarize_top_domains(queries: List[Dict[str, Any]], limit: int = 12) -> List[Dict[str, Any]]:
    counts: Counter[str] = Counter()
    blocked_counts: Counter[str] = Counter()
    for q in queries:
        dom = str(q.get("domain") or "").strip().lower().rstrip(".")
        if not dom:
            continue
        counts[dom] += 1
        if q.get("blocked"):
            blocked_counts[dom] += 1
    return [
        {"domain": dom, "count": cnt, "blockedCount": blocked_counts.get(dom, 0)}
        for dom, cnt in counts.most_common(limit)
    ]


def _fetch_adguard_queries(
    cfg: DnsConfig,
    limit: int,
    client_ip: Optional[str],
    search: Optional[str],
) -> List[Dict[str, Any]]:
    params: Dict[str, Any] = {"limit": max(1, min(500, limit))}
    if search:
        params["search"] = search.strip()
    elif client_ip:
        params["search"] = client_ip.strip()

    auth = (cfg.username, cfg.password) if (cfg.username or cfg.password) else None
    resp = requests.get(
        f"{cfg.url}/control/querylog",
        params=params,
        auth=auth,
        timeout=cfg.timeout,
    )
    if resp.status_code == 401:
        raise PermissionError("AdGuard Home rejected credentials (HTTP 401).")
    if resp.status_code == 403:
        raise PermissionError("AdGuard Home denied access (HTTP 403).")
    resp.raise_for_status()
    payload = resp.json()
    raw_items = payload.get("data") or []
    out: List[Dict[str, Any]] = []
    for idx, item in enumerate(raw_items):
        if not isinstance(item, dict):
            continue
        ip = str(item.get("client") or "").strip()
        if client_ip and ip != client_ip:
            continue
        q = item.get("question") or {}
        domain = str(q.get("name") or item.get("domain") or "").strip().rstrip(".")
        if not domain:
            continue
        reason = str(item.get("reason") or "")
        blocked = (
            "Filtered" in reason
            or "Block" in reason
            or reason.lower() in ("filteredblacklist", "filteredblockedservice", "filteredsafebrowsing", "filteredparental")
        )
        elapsed_raw = item.get("elapsedMs")
        try:
            elapsed_ms = round(float(elapsed_raw), 1) if elapsed_raw is not None else None
        except (TypeError, ValueError):
            elapsed_ms = None
        ts = str(item.get("time") or "")
        out.append(
            {
                "id": f"ag-{ts}-{ip}-{domain}-{idx}",
                "timestamp": ts,
                "clientIp": ip,
                "domain": domain,
                "type": str(q.get("type") or ""),
                "blocked": blocked,
                "status": "Blocked" if blocked else (str(item.get("status") or "Allowed")),
                "elapsedMs": elapsed_ms,
                "provider": "adguard",
            }
        )
    return out


def _normalize_pihole_ts(raw: Any) -> str:
    if isinstance(raw, (int, float)):
        try:
            return datetime.fromtimestamp(float(raw), tz=timezone.utc).isoformat()
        except Exception:
            return ""
    return str(raw or "")


def _fetch_pihole_queries(
    cfg: DnsConfig,
    limit: int,
    client_ip: Optional[str],
    search: Optional[str],
) -> List[Dict[str, Any]]:
    limit_clamped = max(1, min(500, limit))
    session = requests.Session()
    sid: Optional[str] = None
    try:
        # Try Pi-hole v6 API first
        if cfg.password:
            try:
                auth_resp = session.post(
                    f"{cfg.url}/api/auth",
                    json={"password": cfg.password},
                    timeout=cfg.timeout,
                )
                if auth_resp.status_code == 200:
                    sid = ((auth_resp.json() or {}).get("session") or {}).get("sid")
                elif auth_resp.status_code == 401:
                    raise PermissionError("Pi-hole v6 rejected password/app token (HTTP 401).")
            except PermissionError:
                raise
            except Exception:
                sid = None

        headers = {"X-FTL-SID": sid} if sid else {}
        v6_params: Dict[str, Any] = {"length": limit_clamped}
        if client_ip:
            v6_params["client_ip"] = client_ip
        if search:
            v6_params["domain"] = search
        v6_resp = session.get(f"{cfg.url}/api/queries", params=v6_params, headers=headers, timeout=cfg.timeout)
        if v6_resp.status_code == 200:
            queries = (v6_resp.json() or {}).get("queries") or []
            out: List[Dict[str, Any]] = []
            for idx, item in enumerate(queries):
                if not isinstance(item, dict):
                    continue
                client_obj = item.get("client")
                ip = str(client_obj.get("ip") if isinstance(client_obj, dict) else client_obj or "").strip()
                if client_ip and ip != client_ip:
                    continue
                domain = str(item.get("domain") or "").strip().rstrip(".")
                if not domain:
                    continue
                status_raw = str(item.get("status") or "").upper()
                blocked = any(tok in status_raw for tok in ("GRAVITY", "BLOCKED", "DENY", "REGEX"))
                ts = _normalize_pihole_ts(item.get("time"))
                out.append(
                    {
                        "id": f"ph6-{item.get('id', idx)}-{ts}",
                        "timestamp": ts,
                        "clientIp": ip,
                        "domain": domain,
                        "type": str(item.get("type") or ""),
                        "blocked": blocked,
                        "status": "Blocked" if blocked else "Allowed",
                        "elapsedMs": None,
                        "provider": "pihole",
                    }
                )
            return out
        if v6_resp.status_code == 401 and sid is None:
            raise PermissionError("Pi-hole requires authentication (set password / app token).")

        # Fallback: Pi-hole v5 legacy API (/admin/api.php?getAllQueries)
        v5_params: Dict[str, Any] = {"getAllQueries": limit_clamped}
        if cfg.password:
            v5_params["auth"] = cfg.password
        v5_resp = session.get(f"{cfg.url}/admin/api.php", params=v5_params, timeout=cfg.timeout)
        if v5_resp.status_code == 401:
            raise PermissionError("Pi-hole rejected API token (HTTP 401).")
        v5_resp.raise_for_status()
        payload = v5_resp.json()
        if isinstance(payload, list) and not payload:
            raise PermissionError("Pi-hole API returned empty response — verify API token.")
        rows = (payload or {}).get("data") if isinstance(payload, dict) else None
        if not isinstance(rows, list):
            raise RuntimeError("Unexpected response from Pi-hole API.")
        out_v5: List[Dict[str, Any]] = []
        search_l = search.strip().lower() if search else ""
        # Rows are [timestamp, type, domain, client, status, ...]
        for idx, row in enumerate(reversed(rows)):
            if not isinstance(row, list) or len(row) < 5:
                continue
            ts = _normalize_pihole_ts(row[0])
            qtype = str(row[1] or "")
            domain = str(row[2] or "").strip().rstrip(".")
            ip = str(row[3] or "").strip()
            status_code = str(row[4] or "")
            if client_ip and ip != client_ip:
                continue
            if search_l and search_l not in domain.lower() and search_l not in ip.lower():
                continue
            blocked = status_code in ("1", "4", "5", "6", "7", "8", "9", "10", "11")
            out_v5.append(
                {
                    "id": f"ph5-{ts}-{ip}-{domain}-{idx}",
                    "timestamp": ts,
                    "clientIp": ip,
                    "domain": domain,
                    "type": qtype,
                    "blocked": blocked,
                    "status": "Blocked" if blocked else "Allowed",
                    "elapsedMs": None,
                    "provider": "pihole",
                }
            )
            if len(out_v5) >= limit_clamped:
                break
        return out_v5
    finally:
        if sid:
            try:
                session.delete(f"{cfg.url}/api/auth", headers={"X-FTL-SID": sid}, timeout=2)
            except Exception:
                pass
        session.close()


def fetch_dns_queries(
    cfg: DnsConfig,
    limit: int = 120,
    client_ip: Optional[str] = None,
    search: Optional[str] = None,
) -> Dict[str, Any]:
    if cfg.provider == "none" or not cfg.url:
        return {
            "ok": True,
            "configured": False,
            "provider": "none",
            "queries": [],
            "topDomains": [],
            "message": "Configure AdGuard Home or Pi-hole in Settings → DNS to view per-device queried domains.",
        }

    if cfg.provider == "adguard":
        queries = _fetch_adguard_queries(cfg, limit=limit, client_ip=client_ip, search=search)
    elif cfg.provider == "pihole":
        queries = _fetch_pihole_queries(cfg, limit=limit, client_ip=client_ip, search=search)
    else:
        return {
            "ok": False,
            "configured": False,
            "provider": cfg.provider,
            "queries": [],
            "topDomains": [],
            "error": "Unsupported DNS provider.",
        }

    return {
        "ok": True,
        "configured": True,
        "provider": cfg.provider,
        "queries": queries,
        "topDomains": _summarize_top_domains(queries, limit=12),
        "count": len(queries),
    }

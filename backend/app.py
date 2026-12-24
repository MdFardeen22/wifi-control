"""Flask backend API for the Wi-Fi Admin Panel.

Endpoints:
  GET  /api/health         -> Backend status, last scan timestamp, capabilities
  GET  /api/config         -> Non-secret router settings (never exposes password)
  POST /api/config         -> Save router IP, login path, username, password in memory
  GET  /api/devices        -> Live devices from router (ARP fallback if needed)
  POST /api/devices/block  -> Hook to toggle MAC block/pause on the router
"""

from __future__ import annotations

import os
import re
import secrets
import statistics
import threading
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional

import requests
from dotenv import load_dotenv
from flask import Flask, jsonify, request
from flask_cors import CORS

import storage
from dns_client import (
    DnsConfig,
    fetch_dns_queries,
    public_dns_config,
    sanitize_dns_url,
)
from arp_scanner import (
    _resolve_hostnames,
    configure_oui_cache,
    infer_device_type,
    is_mac_lookup_installed,
    is_scapy_installed,
    is_valid_mac,
    normalize_mac,
    ping_host_stats,
    resolve_brand,
    run_arp_scan,
)
from router_scraper import (
    RouterConfig,
    extract_lockout_seconds_from_message,
    inspect_mac_filter_pages,
    inspect_wifi_settings_pages,
    is_playwright_installed,
    read_wifi_settings,
    reboot_router,
    sanitize_login_path,
    sanitize_router_ip,
    scrape_router_devices,
    toggle_mac_block_on_router,
    update_wifi_settings,
)

# Load backend/.env first, then optional project root .env
BASE_DIR = Path(__file__).resolve().parent
load_dotenv(BASE_DIR / ".env")
load_dotenv(BASE_DIR.parent / ".env")


def _bool_env(name: str, default: bool = True) -> bool:
    raw = os.getenv(name)
    if raw is None:
        return default
    return raw.strip().lower() in ("1", "true", "yes", "on")


def _int_env(name: str, default: int) -> int:
    raw = os.getenv(name)
    if raw is None:
        return default
    try:
        return int(raw.strip())
    except ValueError:
        return default


def _load_initial_config() -> RouterConfig:
    raw_ip = os.getenv("ROUTER_IP", "192.168.1.1")
    try:
        router_ip = sanitize_router_ip(raw_ip)
    except ValueError:
        router_ip = "192.168.1.1"
    try:
        login_path = sanitize_login_path(os.getenv("ROUTER_LOGIN_PATH", "/cgi-bin/login_advance.cgi"))
    except ValueError:
        login_path = "/cgi-bin/login_advance.cgi"
    return RouterConfig(
        router_ip=router_ip,
        login_path=login_path,
        username=os.getenv("ROUTER_USERNAME", "admin").strip(),
        password=os.getenv("ROUTER_PASSWORD", ""),
        subnet=os.getenv("ROUTER_SUBNET", "192.168.1.1/24").strip(),
        timeout=max(2, min(30, _int_env("ROUTER_TIMEOUT", 8))),
        playwright_enabled=_bool_env("ENABLE_PLAYWRIGHT_FALLBACK", True),
    )


def _utc_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


app = Flask(__name__)

# Enable CORS for Vite dev server and local origins
allowed_origins = [
    os.getenv("FRONTEND_ORIGIN", "http://localhost:5173"),
    "http://127.0.0.1:5173",
    "http://localhost:4173",
    "http://127.0.0.1:4173",
]
CORS(
    app,
    resources={r"/api/*": {"origins": allowed_origins}},
    allow_headers=["Content-Type", "X-Admin-Pin-Token"],
)

# Initialize local SQLite database & seed persistent OUI vendor cache
storage.init_db()
configure_oui_cache(storage.load_oui_cache(), storage.save_oui_cache_entry)

_state_lock = threading.Lock()
# Serialize router HTTP sessions so background polls never collide with access-control calls on mini_httpd
_router_lock = threading.Lock()
_speedtest_lock = threading.Lock()
_last_speedtest: Optional[Dict[str, Any]] = None
_speedtest_running = False
_pin_tokens: set[str] = set()
def _load_initial_dns_config() -> DnsConfig:
    provider = os.getenv("DNS_PROVIDER", "none").strip().lower()
    if provider not in ("none", "adguard", "pihole"):
        provider = "none"
    raw_url = os.getenv("DNS_URL", "").strip()
    try:
        clean_url = sanitize_dns_url(raw_url)
    except ValueError:
        clean_url = ""
    return DnsConfig(
        provider=provider,
        url=clean_url,
        username=os.getenv("DNS_USERNAME", "").strip(),
        password=os.getenv("DNS_PASSWORD", ""),
        timeout=max(2, min(15, _int_env("DNS_TIMEOUT", 5))),
    )


_config: RouterConfig = _load_initial_config()
_dns_config: DnsConfig = _load_initial_dns_config()
_state: Dict[str, Any] = {
    "lastScan": None,
    "lastSource": "none",
    "lastArpMethod": None,
    "lastDeviceCount": 0,
    "authStatus": "auth_required" if not _config.password else "unknown",
    "routerReachable": False,
    "lastMessage": "No scan performed yet.",
    "skipAutoLoginRetry": False,
    "lockoutUntilTs": 0.0,
}


def _lockout_remaining_sec() -> int:
    with _state_lock:
        until = float(_state.get("lockoutUntilTs") or 0.0)
    remaining = int(round(until - time.time()))
    return remaining if remaining > 0 else 0


def _update_lockout_from_message(message: str) -> None:
    secs = extract_lockout_seconds_from_message(message)
    if secs > 0:
        with _state_lock:
            _state["lockoutUntilTs"] = time.time() + secs


def _is_within_daily_window(now_hhmm: str, start_hhmm: str, end_hhmm: str) -> bool:
    if start_hhmm == end_hhmm:
        return False
    if start_hhmm < end_hhmm:
        return start_hhmm <= now_hhmm < end_hhmm
    # Overnight window (e.g., 23:00 -> 06:00)
    return now_hhmm >= start_hhmm or now_hhmm < end_hhmm


def _schedule_worker() -> None:
    """Background daemon that automatically resumes timed pauses and applies daily bedtime windows."""
    while True:
        time.sleep(20)
        try:
            schedules = storage.list_schedules()
            if not schedules:
                continue
            now_utc = datetime.now(timezone.utc)
            now_local_hhmm = datetime.now().strftime("%H:%M")
            cfg = _snapshot_config()

            for sched in schedules:
                if not sched.get("enabled"):
                    continue
                mac = str(sched["mac"])
                label = str(sched.get("label") or mac)
                kind = str(sched.get("kind"))

                if kind == "timed_pause" and sched.get("resumeAt"):
                    try:
                        resume_dt = datetime.fromisoformat(str(sched["resumeAt"]).replace("Z", "+00:00"))
                    except ValueError:
                        continue
                    if now_utc >= resume_dt:
                        with _router_lock:
                            res = toggle_mac_block_on_router(cfg, mac=mac, action="resume")
                        if res.get("appliedOnRouter"):
                            storage.update_device_status(mac, "Online")
                            storage.add_activity(
                                "action",
                                f"Timed pause ended: resumed {label}",
                                "Automatically removed from router Deny list",
                                mac=mac,
                            )
                        else:
                            storage.add_activity(
                                "warning",
                                f"Timed pause expired for {label}",
                                str(res.get("message") or "Manual router unblock may be required."),
                                mac=mac,
                            )
                        storage.delete_schedule(int(sched["id"]))

                elif kind == "daily" and sched.get("startHHMM") and sched.get("endHHMM"):
                    should_block = _is_within_daily_window(
                        now_local_hhmm,
                        str(sched["startHHMM"]),
                        str(sched["endHHMM"]),
                    )
                    desired = "blocked" if should_block else "allowed"
                    if sched.get("lastAppliedState") == desired:
                        continue
                    action = "block" if should_block else "unblock"
                    with _router_lock:
                        res = toggle_mac_block_on_router(cfg, mac=mac, action=action)
                    if res.get("appliedOnRouter"):
                        storage.update_device_status(mac, "Blocked" if should_block else "Online")
                        storage.update_schedule_state(int(sched["id"]), desired)
                        storage.add_activity(
                            "action",
                            f"Schedule applied ({action}): {label}",
                            f"Window {sched['startHHMM']}–{sched['endHHMM']}",
                            mac=mac,
                        )
        except Exception:
            continue


_scheduler_started = False


def _ensure_scheduler_started() -> None:
    global _scheduler_started
    if _scheduler_started:
        return
    if os.environ.get("WERKZEUG_RUN_MAIN") == "true" or not app.debug:
        _scheduler_started = True
        t = threading.Thread(target=_schedule_worker, name="wifi-scheduler", daemon=True)
        t.start()


_ensure_scheduler_started()


@app.before_request
def _enforce_optional_pin():
    if request.method == "OPTIONS" or not request.path.startswith("/api/"):
        return None
    if request.path in ("/api/health", "/api/auth/status", "/api/auth/verify"):
        return None
    if not storage.is_pin_enabled():
        return None
    token = request.headers.get("X-Admin-Pin-Token", "").strip()
    if token and token in _pin_tokens:
        return None
    return jsonify({"ok": False, "error": "PIN verification required.", "pinRequired": True}), 401


def _snapshot_config() -> RouterConfig:
    with _state_lock:
        return RouterConfig(
            router_ip=_config.router_ip,
            login_path=_config.login_path,
            username=_config.username,
            password=_config.password,
            subnet=_config.subnet,
            timeout=_config.timeout,
            playwright_enabled=_config.playwright_enabled,
        )


def _public_config(cfg: RouterConfig) -> Dict[str, Any]:
    return {
        "routerIp": cfg.router_ip,
        "loginPath": cfg.login_path,
        "username": cfg.username,
        "subnet": cfg.subnet,
        "timeout": cfg.timeout,
        "playwrightEnabled": cfg.playwright_enabled,
        "passwordConfigured": bool(cfg.password),
    }


@app.get("/api/health")
def get_health():
    cfg = _snapshot_config()
    with _state_lock:
        state_copy = dict(_state)
    return jsonify(
        {
            "status": "ok",
            "timestamp": _utc_iso(),
            "lastScan": state_copy["lastScan"],
            "lastSource": state_copy["lastSource"],
            "lastArpMethod": state_copy["lastArpMethod"],
            "lastDeviceCount": state_copy["lastDeviceCount"],
            "authStatus": state_copy["authStatus"],
            "routerReachable": state_copy["routerReachable"],
            "lastMessage": state_copy["lastMessage"],
            "credentialsConfigured": bool(cfg.username and cfg.password),
            "pinEnabled": storage.is_pin_enabled(),
            "lockoutCooldownSec": _lockout_remaining_sec(),
            "routerIp": cfg.router_ip,
            "loginPath": cfg.login_path,
            "subnet": cfg.subnet,
            "capabilities": {
                "scapyInstalled": is_scapy_installed(),
                "playwrightInstalled": is_playwright_installed(),
                "macLookupInstalled": is_mac_lookup_installed(),
            },
        }
    )


@app.get("/api/config")
def get_config():
    cfg = _snapshot_config()
    return jsonify(_public_config(cfg))


@app.post("/api/config")
def update_config():
    body = request.get_json(silent=True) or {}
    if not isinstance(body, dict):
        return jsonify({"error": "Invalid JSON body."}), 400

    with _state_lock:
        try:
            if "routerIp" in body and body["routerIp"] is not None:
                _config.router_ip = sanitize_router_ip(str(body["routerIp"]))
            if "loginPath" in body and body["loginPath"] is not None:
                _config.login_path = sanitize_login_path(str(body["loginPath"]))
            if "username" in body and body["username"] is not None:
                _config.username = str(body["username"]).strip()
            if body.get("clearPassword") is True:
                _config.password = ""
            elif "password" in body and body["password"] is not None:
                new_pwd = str(body["password"])
                if new_pwd != "":
                    _config.password = new_pwd
            if "subnet" in body and body["subnet"] is not None:
                candidate_subnet = str(body["subnet"]).strip()
                if candidate_subnet:
                    import ipaddress

                    ipaddress.ip_network(candidate_subnet, strict=False)
                    _config.subnet = candidate_subnet
            if "timeout" in body and body["timeout"] is not None:
                _config.timeout = max(2, min(30, int(body["timeout"])))
            if "playwrightEnabled" in body:
                _config.playwright_enabled = bool(body["playwrightEnabled"])
        except (ValueError, TypeError) as exc:
            return jsonify({"error": str(exc)}), 400

        cfg_copy = RouterConfig(
            router_ip=_config.router_ip,
            login_path=_config.login_path,
            username=_config.username,
            password=_config.password,
            subnet=_config.subnet,
            timeout=_config.timeout,
            playwright_enabled=_config.playwright_enabled,
        )
        _state["authStatus"] = "auth_required" if not cfg_copy.password else "unknown"
        _state["skipAutoLoginRetry"] = False

    test_result: Optional[Dict[str, Any]] = None
    if body.get("testConnection") is True:
        with _router_lock:
            scrape = scrape_router_devices(cfg_copy)
        with _state_lock:
            _state["authStatus"] = scrape.auth_status
            _state["routerReachable"] = scrape.router_reachable
            _state["lastMessage"] = scrape.message
            _state["skipAutoLoginRetry"] = scrape.auth_status == "auth_required"
        test_result = {
            "authStatus": scrape.auth_status,
            "routerReachable": scrape.router_reachable,
            "method": scrape.method,
            "deviceCount": len(scrape.devices),
            "message": scrape.message,
            "warnings": scrape.warnings,
        }

    return jsonify(
        {
            "ok": True,
            "storage": "memory",
            "message": "Router configuration saved in memory for this session (passwords are never persisted or committed).",
            "config": _public_config(cfg_copy),
            "testResult": test_result,
        }
    )


@app.get("/api/devices")
def get_devices():
    cfg = _snapshot_config()
    scan_time = _utc_iso()
    manual = request.args.get("manual", "0").strip().lower() in ("1", "true", "yes")

    with _state_lock:
        skip_retry = bool(_state.get("skipAutoLoginRetry"))
        prev_msg = str(_state.get("lastMessage") or "")
        prev_reachable = bool(_state.get("routerReachable"))

    if skip_retry and not manual and cfg.username and cfg.password:
        from router_scraper import RouterScrapeResult

        router_result = RouterScrapeResult(
            auth_status="auth_required",
            router_reachable=prev_reachable,
            method="skipped",
            message=prev_msg
            or "Paused automatic router login retries to prevent lockout. Update credentials in Settings or click Scan Now.",
        )
    else:
        with _router_lock:
            router_result = scrape_router_devices(cfg)
        with _state_lock:
            _state["skipAutoLoginRetry"] = (
                bool(cfg.username and cfg.password)
                and router_result.auth_status == "auth_required"
            )
        _update_lockout_from_message(router_result.message)
    warnings = list(router_result.warnings)

    gateway_host = cfg.router_ip.split(":", 1)[0]
    if router_result.devices:
        # Enrich router station-list entries (which may omit IP/hostname) with live ARP data by MAC
        arp_enrichment = run_arp_scan(subnet=cfg.subnet, timeout=2, gateway_ip=gateway_host)
        arp_by_mac = {
            str(d["mac"]).upper(): d for d in arp_enrichment.devices if d.get("mac")
        }
        seen_router_macs = set()
        for dev in router_result.devices:
            mac_key = str(dev.get("mac") or "").upper()
            seen_router_macs.add(mac_key)
            arp_match = arp_by_mac.get(mac_key)
            if arp_match:
                if dev.get("ip") in (None, "", "Unknown") and arp_match.get("ip"):
                    dev["ip"] = arp_match["ip"]
                existing_host = str(dev.get("hostname") or "").strip().lower()
                if (not existing_host or existing_host in ("yes", "no", "unknown")) and arp_match.get("hostname"):
                    dev["hostname"] = arp_match["hostname"]
                    dev["name"] = arp_match["hostname"]
                elif not dev.get("hostname") and arp_match.get("name"):
                    dev["name"] = arp_match["name"]
                if dev.get("vendor") in (None, "", "Unknown Vendor", "Private / Randomized MAC") and arp_match.get("vendor") not in (None, "", "Unknown Vendor", "Private / Randomized MAC"):
                    dev["vendor"] = arp_match["vendor"]
                final_host = dev.get("hostname") or None
                final_vendor = str(dev.get("vendor") or "Unknown Vendor")
                resolved_brand, resolved_src = resolve_brand(mac_key, final_host, final_vendor)
                if resolved_brand != "Unknown":
                    dev["brand"] = resolved_brand
                    dev["brandSource"] = resolved_src
                elif dev.get("brand") in (None, "", "Unknown") and arp_match.get("brand") not in (None, "", "Unknown"):
                    dev["brand"] = arp_match["brand"]
                    dev["brandSource"] = arp_match.get("brandSource", "hostname")
                dev["type"] = infer_device_type(
                    final_host or str(dev.get("name") or ""),
                    f"{final_vendor} {dev.get('brand') or ''}",
                )
            dev["isGateway"] = str(dev.get("ip")) == gateway_host
            dev["lastSeen"] = scan_time

        # Include any additional live ARP hosts (e.g., wired LAN devices or gateway) not in WLAN station list
        for mac_key, arp_dev in arp_by_mac.items():
            if mac_key not in seen_router_macs:
                arp_copy = dict(arp_dev)
                arp_copy["isGateway"] = str(arp_copy.get("ip")) == gateway_host
                arp_copy["lastSeen"] = scan_time
                router_result.devices.append(arp_copy)

        # Direct PTR/mDNS/NetBIOS fallback for any router device still missing a hostname
        missing_ips = [
            str(d["ip"])
            for d in router_result.devices
            if not d.get("hostname")
            and str(d.get("ip") or "") not in ("", "Unknown", "Blocked", gateway_host)
            and str(d.get("ip") or "").count(".") == 3
        ]
        if missing_ips:
            resolved_hosts = _resolve_hostnames(missing_ips, gateway_ip=gateway_host)
            for dev in router_result.devices:
                if dev.get("hostname"):
                    continue
                host = resolved_hosts.get(str(dev.get("ip") or ""))
                if host:
                    dev["hostname"] = host
                    dev["name"] = host
                    vendor_str = str(dev.get("vendor") or "Unknown Vendor")
                    brand, brand_src = resolve_brand(str(dev.get("mac") or ""), host, vendor_str)
                    if brand != "Unknown":
                        dev["brand"] = brand
                        dev["brandSource"] = brand_src
                    dev["type"] = infer_device_type(host, f"{vendor_str} {dev.get('brand') or ''}")

        router_result.devices.sort(
            key=lambda d: (
                0 if str(d.get("ip", "")).count(".") == 3 else 1,
                tuple(int(p) for p in str(d.get("ip", "")).split(".") if p.isdigit()),
            )
        )

        enriched_devices, new_macs, offline_devices = storage.record_scan_snapshot(
            router_result.devices, scan_time=scan_time, source="router"
        )
        with _state_lock:
            _state.update(
                {
                    "lastScan": scan_time,
                    "lastSource": "router",
                    "lastArpMethod": arp_enrichment.method if arp_by_mac else None,
                    "lastDeviceCount": len(enriched_devices),
                    "authStatus": router_result.auth_status,
                    "routerReachable": router_result.router_reachable,
                    "lastMessage": router_result.message,
                }
            )
        return jsonify(
            {
                "devices": enriched_devices,
                "offlineDevices": offline_devices,
                "newDeviceMacs": new_macs,
                "metricsHistory": storage.get_metrics_history(limit=60),
                "activeBlocklist": storage.get_active_blocklist(),
                "lockoutCooldownSec": _lockout_remaining_sec(),
                "source": "router",
                "scraperMethod": router_result.method,
                "arpMethod": None,
                "authStatus": router_result.auth_status,
                "routerReachable": router_result.router_reachable,
                "routerMessage": router_result.message,
                "routerInfo": {
                    "ip": cfg.router_ip,
                    "loginPath": cfg.login_path,
                    "subnet": cfg.subnet,
                    "model": router_result.router_info.get("model"),
                    "firmware": router_result.router_info.get("firmware"),
                    "ssid": router_result.router_info.get("ssid"),
                    "uptime": router_result.router_info.get("uptime"),
                },
                "lastScan": scan_time,
                "warnings": warnings,
                "error": None,
            }
        )

    # Fallback to local subnet ARP scan when router scraping fails or returns no clients
    arp_result = run_arp_scan(subnet=cfg.subnet, timeout=3, gateway_ip=gateway_host)
    warnings.extend(arp_result.warnings)

    if arp_result.devices:
        for dev in arp_result.devices:
            dev["isGateway"] = str(dev.get("ip")) == gateway_host
            dev["lastSeen"] = scan_time
        enriched_devices, new_macs, offline_devices = storage.record_scan_snapshot(
            arp_result.devices, scan_time=scan_time, source="arp"
        )
        with _state_lock:
            _state.update(
                {
                    "lastScan": scan_time,
                    "lastSource": "arp",
                    "lastArpMethod": arp_result.method,
                    "lastDeviceCount": len(enriched_devices),
                    "authStatus": router_result.auth_status,
                    "routerReachable": router_result.router_reachable,
                    "lastMessage": router_result.message,
                }
            )
        return jsonify(
            {
                "devices": enriched_devices,
                "offlineDevices": offline_devices,
                "newDeviceMacs": new_macs,
                "metricsHistory": storage.get_metrics_history(limit=60),
                "activeBlocklist": storage.get_active_blocklist(),
                "lockoutCooldownSec": _lockout_remaining_sec(),
                "source": "arp",
                "scraperMethod": router_result.method,
                "arpMethod": arp_result.method,
                "authStatus": router_result.auth_status,
                "routerReachable": router_result.router_reachable,
                "routerMessage": router_result.message,
                "routerInfo": {
                    "ip": cfg.router_ip,
                    "loginPath": cfg.login_path,
                    "subnet": cfg.subnet,
                    "model": router_result.router_info.get("model"),
                    "firmware": router_result.router_info.get("firmware"),
                    "ssid": router_result.router_info.get("ssid"),
                    "uptime": router_result.router_info.get("uptime"),
                },
                "lastScan": scan_time,
                "warnings": warnings,
                "error": None,
            }
        )

    # Both router scrape and ARP fallback produced zero devices — report honestly
    combined_error = router_result.message
    if arp_result.error:
        combined_error = f"{combined_error} ARP fallback: {arp_result.error}"

    with _state_lock:
        _state.update(
            {
                "lastScan": scan_time,
                "lastSource": "none",
                "lastArpMethod": arp_result.method,
                "lastDeviceCount": 0,
                "authStatus": router_result.auth_status,
                "routerReachable": router_result.router_reachable,
                "lastMessage": combined_error,
            }
        )

    return jsonify(
        {
            "devices": [],
            "source": "none",
            "scraperMethod": router_result.method,
            "arpMethod": arp_result.method,
            "authStatus": router_result.auth_status,
            "routerReachable": router_result.router_reachable,
            "routerMessage": router_result.message,
            "routerInfo": {
                "ip": cfg.router_ip,
                "loginPath": cfg.login_path,
                "subnet": cfg.subnet,
                "model": router_result.router_info.get("model"),
                "firmware": router_result.router_info.get("firmware"),
                "ssid": router_result.router_info.get("ssid"),
                "uptime": router_result.router_info.get("uptime"),
            },
            "lastScan": scan_time,
            "warnings": warnings,
            "error": combined_error,
        }
    )


@app.get("/api/router/mac-forms")
def get_mac_forms():
    """Read-only diagnostic endpoint to inspect exact AOT5222ZY MAC filter form schemas."""
    cfg = _snapshot_config()
    with _router_lock:
        result = inspect_mac_filter_pages(cfg)
    return jsonify(result), (200 if result.get("ok") else 400)


@app.get("/api/router/wifi-forms")
def get_wifi_forms():
    """Read-only diagnostic endpoint to inspect wireless settings CGI forms (passwords masked)."""
    cfg = _snapshot_config()
    with _router_lock:
        result = inspect_wifi_settings_pages(cfg)
    return jsonify(result), (200 if result.get("ok") else 400)


@app.get("/api/router/wifi")
def get_wifi_settings():
    """Read live Wi-Fi SSID, password (when exposed by firmware), and update capability."""
    cfg = _snapshot_config()
    with _router_lock:
        result = read_wifi_settings(cfg)
    return jsonify(result), (200 if result.get("routerReachable") or result.get("ok") else 400)


@app.post("/api/router/wifi")
def post_wifi_settings():
    """Update Wi-Fi SSID and/or WPA password on detected router forms (never logs password)."""
    body = request.get_json(silent=True) or {}
    if not isinstance(body, dict):
        return jsonify({"ok": False, "error": "Invalid JSON body."}), 400

    raw_ssid = body.get("ssid")
    raw_password = body.get("password")
    new_ssid = str(raw_ssid).strip() if raw_ssid is not None and str(raw_ssid).strip() else None
    new_password = str(raw_password) if raw_password is not None and str(raw_password) != "" else None
    target_band = str(body.get("band") or "all").strip()
    if target_band not in ("all", "2.4GHz", "5GHz"):
        return jsonify({"ok": False, "error": "Invalid band. Use all, 2.4GHz, or 5GHz."}), 400

    cfg = _snapshot_config()
    with _router_lock:
        result = update_wifi_settings(
            cfg,
            new_ssid=new_ssid,
            new_password=new_password,
            target_band=target_band,
        )

    if result.get("appliedOnRouter"):
        changed_parts = []
        if new_ssid:
            changed_parts.append(f'name to "{new_ssid}"')
        if new_password:
            changed_parts.append("password")
        storage.add_activity(
            "action",
            f"Updated Wi-Fi {' and '.join(changed_parts)}",
            f"Band: {target_band}",
        )
        status_code = 200
    elif result.get("requiresManualFields"):
        status_code = 501
    else:
        status_code = 400 if "must be" in str(result.get("message") or "") or "Provide a new" in str(result.get("message") or "") else 502
    return jsonify(result), status_code


@app.post("/api/devices/block")
def block_device():
    body = request.get_json(silent=True) or {}
    if not isinstance(body, dict):
        return jsonify({"ok": False, "error": "Invalid JSON body."}), 400

    raw_mac = str(body.get("mac") or "").strip()
    if not raw_mac or not is_valid_mac(raw_mac):
        return jsonify({"ok": False, "error": "Valid MAC address is required (e.g., AA:BB:CC:DD:EE:FF)."}), 400

    mac = normalize_mac(raw_mac)
    action = str(body.get("action") or ("block" if body.get("blocked", True) else "unblock")).strip().lower()
    if action not in ("block", "unblock", "pause", "resume"):
        return jsonify({"ok": False, "error": "Invalid action. Use block, unblock, pause, or resume."}), 400

    cfg = _snapshot_config()
    with _router_lock:
        result = toggle_mac_block_on_router(cfg, mac=mac, action=action)
    if result.get("appliedOnRouter"):
        new_status = "Blocked" if action == "block" else ("Paused" if action == "pause" else "Online")
        storage.update_device_status(mac, new_status)
        storage.add_activity("action", f"Applied '{action}' on router", mac, mac=mac)
        status_code = 200
    elif result.get("requiresManualFields"):
        status_code = 501
    else:
        status_code = 502
    return jsonify(result), status_code


# ── New Persistence, Ping, Bulk, Schedules, Backup, Reboot & PIN Routes ───────

@app.get("/api/history")
def get_history():
    raw_mac = str(request.args.get("mac") or "").strip()
    mac_filter = normalize_mac(raw_mac) if raw_mac and is_valid_mac(raw_mac) else None
    event_type = str(request.args.get("type") or "").strip().lower() or None
    try:
        limit = max(1, min(1000, int(request.args.get("limit", 300))))
    except ValueError:
        limit = 300
    return jsonify(
        {
            "activities": storage.get_activities(limit=limit, mac=mac_filter, event_type=event_type),
            "metricsHistory": storage.get_metrics_history(limit=80),
            "activeBlocklist": storage.get_active_blocklist(),
        }
    )


@app.delete("/api/history/activity")
def delete_activity_history():
    raw_mac = str(request.args.get("mac") or "").strip()
    mac_filter = normalize_mac(raw_mac) if raw_mac and is_valid_mac(raw_mac) else None
    removed = storage.clear_activities(mac=mac_filter)
    return jsonify({"ok": True, "removed": removed})


@app.get("/api/devices/<path:mac>/history")
def get_device_history(mac: str):
    if not is_valid_mac(mac):
        return jsonify({"ok": False, "error": "Invalid MAC address."}), 400
    return jsonify(storage.get_device_signal_history(normalize_mac(mac)))


@app.post("/api/devices/trust")
def toggle_device_trust():
    body = request.get_json(silent=True) or {}
    raw_mac = str(body.get("mac") or "").strip()
    if not raw_mac or not is_valid_mac(raw_mac):
        return jsonify({"ok": False, "error": "Valid MAC address is required."}), 400
    mac = normalize_mac(raw_mac)
    trusted = bool(body.get("trusted", True))
    storage.set_device_trusted(mac, trusted)
    storage.add_activity("action", f"Marked device as {'trusted' if trusted else 'untrusted'}", mac, mac=mac)
    return jsonify({"ok": True, "mac": mac, "trusted": trusted})


@app.post("/api/devices/nickname")
def update_device_nickname():
    body = request.get_json(silent=True) or {}
    raw_mac = str(body.get("mac") or "").strip()
    if not raw_mac or not is_valid_mac(raw_mac):
        return jsonify({"ok": False, "error": "Valid MAC address is required."}), 400
    mac = normalize_mac(raw_mac)
    nickname = str(body.get("nickname") or "").strip()
    storage.set_device_nickname(mac, nickname)
    storage.add_activity(
        "action",
        f'Renamed device to "{nickname}"' if nickname else "Cleared custom device nickname",
        mac,
        mac=mac,
    )
    return jsonify({"ok": True, "mac": mac, "nickname": nickname or None})


def _snapshot_dns_config() -> DnsConfig:
    with _state_lock:
        return DnsConfig(
            provider=_dns_config.provider,
            url=_dns_config.url,
            username=_dns_config.username,
            password=_dns_config.password,
            timeout=_dns_config.timeout,
        )


@app.get("/api/dns/config")
def get_dns_config():
    return jsonify(public_dns_config(_snapshot_dns_config()))


@app.post("/api/dns/config")
def update_dns_config():
    body = request.get_json(silent=True) or {}
    if not isinstance(body, dict):
        return jsonify({"ok": False, "error": "Invalid JSON body."}), 400

    provider = str(body.get("provider") or "none").strip().lower()
    if provider not in ("none", "adguard", "pihole"):
        return jsonify({"ok": False, "error": "Provider must be none, adguard, or pihole."}), 400

    raw_url = str(body.get("url") or "").strip()
    try:
        clean_url = sanitize_dns_url(raw_url) if provider != "none" else ""
    except ValueError as exc:
        return jsonify({"ok": False, "error": str(exc)}), 400
    if provider != "none" and not clean_url:
        return jsonify({"ok": False, "error": "Server URL is required for AdGuard Home or Pi-hole."}), 400

    username = str(body.get("username") or "").strip()
    clear_pw = bool(body.get("clearPassword", False))
    test_conn = bool(body.get("testConnection", False))
    try:
        timeout_val = max(2, min(15, int(body.get("timeout", 5))))
    except (TypeError, ValueError):
        timeout_val = 5

    with _state_lock:
        _dns_config.provider = provider
        _dns_config.url = clean_url
        _dns_config.username = username
        _dns_config.timeout = timeout_val
        if clear_pw:
            _dns_config.password = ""
        elif "password" in body and body.get("password") not in (None, ""):
            _dns_config.password = str(body["password"])
        snap = DnsConfig(
            provider=_dns_config.provider,
            url=_dns_config.url,
            username=_dns_config.username,
            password=_dns_config.password,
            timeout=_dns_config.timeout,
        )

    test_result: Optional[Dict[str, Any]] = None
    if test_conn and snap.provider != "none":
        try:
            res = fetch_dns_queries(snap, limit=10)
            test_result = {
                "ok": True,
                "message": f"Connected to {snap.provider.title()} ({res.get('count', 0)} recent queries read).",
            }
        except Exception as exc:
            test_result = {"ok": False, "message": str(exc) or "Could not reach DNS server."}

    return jsonify(
        {
            "ok": True,
            "config": public_dns_config(snap),
            "testResult": test_result,
            "message": "DNS integration updated in RAM." if snap.provider != "none" else "DNS integration disabled.",
        }
    )


@app.get("/api/dns/queries")
def get_dns_queries():
    cfg = _snapshot_dns_config()
    client_ip = str(request.args.get("client") or "").strip() or None
    search = str(request.args.get("search") or "").strip() or None
    try:
        limit = max(1, min(500, int(request.args.get("limit", 120))))
    except ValueError:
        limit = 120

    try:
        res = fetch_dns_queries(cfg, limit=limit, client_ip=client_ip, search=search)
        return jsonify(res)
    except PermissionError as exc:
        return jsonify({"ok": False, "configured": True, "provider": cfg.provider, "queries": [], "topDomains": [], "error": str(exc)}), 401
    except requests.RequestException:
        return jsonify({"ok": False, "configured": True, "provider": cfg.provider, "queries": [], "topDomains": [], "error": f"Could not reach {cfg.provider.title()} at {cfg.url}."}), 502
    except Exception as exc:
        return jsonify({"ok": False, "configured": True, "provider": cfg.provider, "queries": [], "topDomains": [], "error": str(exc) or "DNS query fetch failed."}), 502


@app.get("/api/speedtest")
def get_speedtest_status():
    with _state_lock:
        result = _last_speedtest
        running = _speedtest_running
    return jsonify({"ok": True, "result": result, "running": running})


def _measure_internet_speed() -> Dict[str, Any]:
    """Measure real download/upload Mbps and latency via Cloudflare's public speed endpoint."""
    session = requests.Session()
    session.headers.update({"User-Agent": "WifiAdminLocal/1.0", "Cache-Control": "no-cache"})
    base = "https://speed.cloudflare.com"
    try:
        # 1. Latency (warm TLS on 1st request, keep lowest RTT of 3)
        ping_samples: List[float] = []
        for _ in range(3):
            t0 = time.perf_counter()
            r = session.get(f"{base}/__down?bytes=0", timeout=3.5)
            elapsed_ms = (time.perf_counter() - t0) * 1000.0
            if r.ok:
                ping_samples.append(elapsed_ms)
        ping_ms = round(min(ping_samples)) if ping_samples else None

        # 2. Download (up to 8 MB, capped at ~3.5s after first byte so slow links finish quickly)
        dl_mbps: Optional[float] = None
        dl_bytes = 0
        dl_started: Optional[float] = None
        with session.get(f"{base}/__down?bytes=8000000", stream=True, timeout=6.0) as resp:
            resp.raise_for_status()
            for chunk in resp.iter_content(chunk_size=65536):
                if not chunk:
                    continue
                if dl_started is None:
                    dl_started = time.perf_counter()
                dl_bytes += len(chunk)
                if dl_bytes >= 524288 and (time.perf_counter() - dl_started) >= 3.5:
                    break
        if dl_started is not None and dl_bytes >= 16384:
            dl_elapsed = max(0.001, time.perf_counter() - dl_started)
            dl_mbps = round((dl_bytes * 8) / (dl_elapsed * 1_000_000), 1)

        # 3. Upload (1.5 MB over warm TLS connection; optional if blocked/slow)
        ul_mbps: Optional[float] = None
        try:
            payload = b"\x00" * 1_500_000
            t0 = time.perf_counter()
            up_resp = session.post(
                f"{base}/__up",
                data=payload,
                headers={"Content-Type": "application/octet-stream"},
                timeout=6.0,
            )
            ul_elapsed = max(0.001, time.perf_counter() - t0)
            if up_resp.ok:
                ul_mbps = round((len(payload) * 8) / (ul_elapsed * 1_000_000), 1)
        except Exception:
            ul_mbps = None

        if dl_mbps is None and ping_ms is None:
            raise RuntimeError("Could not measure internet speed.")

        # Skip the cold TLS handshake sample (index 0) when we have warm RTT samples
        if len(ping_samples) >= 3:
            ping_ms = round(statistics.median(ping_samples[1:]))

        return {
            "ok": True,
            "downloadMbps": dl_mbps,
            "uploadMbps": ul_mbps,
            "pingMs": ping_ms,
            "server": "Cloudflare",
            "measuredAt": _utc_iso(),
        }
    finally:
        session.close()


@app.post("/api/speedtest")
def run_speedtest():
    global _last_speedtest, _speedtest_running
    if not _speedtest_lock.acquire(blocking=False):
        with _state_lock:
            return jsonify({"ok": False, "running": True, "result": _last_speedtest, "error": "Speed test already running."}), 409

    with _state_lock:
        _speedtest_running = True
    try:
        result = _measure_internet_speed()
        with _state_lock:
            _last_speedtest = result
        return jsonify({"ok": True, "result": result, "running": False})
    except requests.RequestException:
        return jsonify({"ok": False, "running": False, "error": "No internet connection or speed server unreachable."}), 502
    except Exception as exc:
        return jsonify({"ok": False, "running": False, "error": str(exc) or "Speed test failed."}), 502
    finally:
        with _state_lock:
            _speedtest_running = False
        _speedtest_lock.release()


@app.get("/api/devices/ping")
def ping_device():
    ip = str(request.args.get("ip") or "").strip()
    try:
        count = int(request.args.get("count", 3))
    except ValueError:
        count = 3
    res = ping_host_stats(ip, count=count)
    return jsonify(res), (200 if res.get("ok") else 400)


@app.post("/api/devices/bulk")
def bulk_devices_action():
    body = request.get_json(silent=True) or {}
    raw_macs = body.get("macs") or []
    action = str(body.get("action") or "").strip().lower()
    if not isinstance(raw_macs, list) or not raw_macs:
        return jsonify({"ok": False, "error": "Provide a non-empty list of MAC addresses."}), 400
    if action not in ("block", "unblock", "pause", "resume"):
        return jsonify({"ok": False, "error": "Invalid bulk action."}), 400

    valid_macs = [normalize_mac(str(m)) for m in raw_macs if is_valid_mac(str(m))]
    if not valid_macs:
        return jsonify({"ok": False, "error": "No valid MAC addresses provided."}), 400

    cfg = _snapshot_config()
    results: List[Dict[str, Any]] = []
    applied_count = 0
    with _router_lock:
        for mac in valid_macs:
            res = toggle_mac_block_on_router(cfg, mac=mac, action=action)
            if res.get("appliedOnRouter"):
                applied_count += 1
                new_status = "Blocked" if action == "block" else ("Paused" if action == "pause" else "Online")
                storage.update_device_status(mac, new_status)
            results.append({"mac": mac, "appliedOnRouter": bool(res.get("appliedOnRouter")), "message": res.get("message")})

    storage.add_activity(
        "action" if applied_count else "warning",
        f"Bulk {action}: {applied_count}/{len(valid_macs)} applied",
        ", ".join(valid_macs[:4]) + ("…" if len(valid_macs) > 4 else ""),
    )
    return jsonify({"ok": applied_count > 0, "appliedCount": applied_count, "total": len(valid_macs), "results": results})


@app.get("/api/schedules")
def get_schedules():
    return jsonify({"schedules": storage.list_schedules()})


@app.post("/api/schedules")
def create_schedule():
    body = request.get_json(silent=True) or {}
    raw_mac = str(body.get("mac") or "").strip()
    if not raw_mac or not is_valid_mac(raw_mac):
        return jsonify({"ok": False, "error": "Valid MAC address is required."}), 400
    mac = normalize_mac(raw_mac)
    label = str(body.get("label") or mac).strip()
    kind = str(body.get("kind") or "timed_pause").strip().lower()

    if kind == "timed_pause":
        try:
            duration_min = max(1, min(1440, int(body.get("durationMinutes", 60))))
        except (TypeError, ValueError):
            return jsonify({"ok": False, "error": "Invalid durationMinutes."}), 400

        cfg = _snapshot_config()
        with _router_lock:
            res = toggle_mac_block_on_router(cfg, mac=mac, action="pause")
        resume_at = (datetime.now(timezone.utc) + timedelta(minutes=duration_min)).isoformat()
        if not res.get("appliedOnRouter"):
            return jsonify(
                {
                    "ok": False,
                    "appliedOnRouter": False,
                    "message": res.get("message") or "Could not apply pause on router — schedule not saved.",
                }
            ), 502
        storage.update_device_status(mac, "Paused")
        sched = storage.add_schedule(mac=mac, label=label, kind="timed_pause", resume_at=resume_at)
        storage.add_activity(
            "action",
            f"Paused {label} for {duration_min}m",
            f"Auto-resume at {resume_at[:16]} UTC",
            mac=mac,
        )
        return jsonify({"ok": True, "appliedOnRouter": True, "schedule": sched})

    if kind == "daily":
        start_hhmm = str(body.get("startHHMM") or "").strip()
        end_hhmm = str(body.get("endHHMM") or "").strip()
        hhmm_re = re.compile(r"^([01]\d|2[0-3]):[0-5]\d$")
        if not hhmm_re.match(start_hhmm) or not hhmm_re.match(end_hhmm) or start_hhmm == end_hhmm:
            return jsonify({"ok": False, "error": "Provide distinct startHHMM and endHHMM in 24h HH:MM format."}), 400
        sched = storage.add_schedule(mac=mac, label=label, kind="daily", start_hhmm=start_hhmm, end_hhmm=end_hhmm)
        storage.add_activity(
            "system",
            f"Added daily schedule for {label}",
            f"Blocked {start_hhmm}–{end_hhmm}",
            mac=mac,
        )
        return jsonify({"ok": True, "schedule": sched})

    return jsonify({"ok": False, "error": "Unsupported schedule kind."}), 400


@app.delete("/api/schedules/<int:schedule_id>")
def remove_schedule(schedule_id: int):
    removed = storage.delete_schedule(schedule_id)
    if not removed:
        return jsonify({"ok": False, "error": "Schedule not found."}), 404
    storage.add_activity("system", f"Removed schedule for {removed['label']}", removed["mac"], mac=removed["mac"])
    return jsonify({"ok": True, "removed": removed})


@app.post("/api/router/reboot")
def trigger_router_reboot():
    cfg = _snapshot_config()
    with _router_lock:
        result = reboot_router(cfg)
    storage.add_activity(
        "action" if result.get("appliedOnRouter") else "warning",
        "Router reboot requested" if result.get("appliedOnRouter") else "Router reboot not automated",
        str(result.get("message") or ""),
    )
    return jsonify(result), (200 if result.get("appliedOnRouter") else 501)


@app.get("/api/backup")
def get_backup():
    return jsonify(storage.export_backup())


@app.post("/api/backup")
def post_backup():
    body = request.get_json(silent=True)
    if not isinstance(body, dict):
        return jsonify({"ok": False, "error": "Invalid JSON backup payload."}), 400
    counts = storage.import_backup(body)
    storage.add_activity(
        "system",
        "Restored backup settings",
        f"{counts['nicknames']} nicknames • {counts['trusted']} trusted • {counts['schedules']} schedules",
    )
    return jsonify({"ok": True, "restored": counts})


@app.get("/api/preferences")
def get_preferences():
    return jsonify(storage.get_preferences())


@app.post("/api/preferences")
def save_preferences():
    body = request.get_json(silent=True) or {}
    if not isinstance(body, dict):
        return jsonify({"ok": False, "error": "Invalid JSON body."}), 400

    theme: Optional[str] = None
    if "theme" in body:
        t = str(body["theme"]).strip().lower()
        if t not in ("dark", "light"):
            return jsonify({"ok": False, "error": "theme must be 'dark' or 'light'."}), 400
        theme = t

    refresh_interval: Optional[int] = None
    if "refreshInterval" in body:
        try:
            ri = int(body["refreshInterval"])
        except (TypeError, ValueError):
            return jsonify({"ok": False, "error": "Invalid refreshInterval."}), 400
        if ri not in (0, 10, 15, 30, 60):
            return jsonify({"ok": False, "error": "refreshInterval must be 0, 10, 15, 30, or 60."}), 400
        refresh_interval = ri

    alerts_enabled: Optional[bool] = None
    if "alertsEnabled" in body:
        alerts_enabled = bool(body["alertsEnabled"])

    prefs = storage.update_preferences(
        theme=theme,
        refresh_interval=refresh_interval,
        alerts_enabled=alerts_enabled,
    )
    return jsonify({"ok": True, **prefs})


@app.get("/api/auth/status")
def auth_status():
    enabled = storage.is_pin_enabled()
    token = request.headers.get("X-Admin-Pin-Token", "").strip()
    unlocked = (not enabled) or (bool(token) and token in _pin_tokens)
    return jsonify({"pinEnabled": enabled, "unlocked": unlocked})


@app.post("/api/auth/pin")
def update_pin():
    body = request.get_json(silent=True) or {}
    new_pin = str(body.get("pin") or "").strip()
    if not new_pin:
        storage.set_pin(None)
        _pin_tokens.clear()
        return jsonify({"ok": True, "pinEnabled": False, "token": None})
    if len(new_pin) < 4 or len(new_pin) > 12:
        return jsonify({"ok": False, "error": "PIN must be 4 to 12 characters."}), 400
    storage.set_pin(new_pin)
    token = secrets.token_hex(24)
    _pin_tokens.clear()
    _pin_tokens.add(token)
    return jsonify({"ok": True, "pinEnabled": True, "token": token})


@app.post("/api/auth/verify")
def verify_admin_pin():
    body = request.get_json(silent=True) or {}
    pin = str(body.get("pin") or "").strip()
    if not storage.is_pin_enabled():
        return jsonify({"ok": True, "unlocked": True, "token": None})
    if not storage.verify_pin(pin):
        return jsonify({"ok": False, "error": "Incorrect PIN."}), 401
    token = secrets.token_hex(24)
    _pin_tokens.add(token)
    return jsonify({"ok": True, "unlocked": True, "token": token})


if __name__ == "__main__":
    host = os.getenv("BACKEND_HOST", "127.0.0.1")
    port = _int_env("BACKEND_PORT", 5000)
    print(f"Wi-Fi Admin Panel Backend starting on http://{host}:{port}")
    app.run(host=host, port=port, debug=False)

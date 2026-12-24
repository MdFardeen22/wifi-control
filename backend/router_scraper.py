"""Router web admin scraper (Requests + optional Playwright fallback).

Supports the Zyxel/MitraStar `/cgi-bin/login_advance.cgi` MD5 challenge-response
authentication flow as well as standard HTML form logins and SPA/JS-rendered pages.
Never fabricates or mocks device rows, bands, or RSSI values.
"""

from __future__ import annotations

import hashlib
import importlib.util
import ipaddress
import json
import re
from dataclasses import dataclass, field
from typing import Any, Dict, List, Optional, Tuple
from urllib.parse import quote, urljoin

import requests
from bs4 import BeautifulSoup

from arp_scanner import (
    infer_device_type,
    is_randomized_mac,
    is_valid_mac,
    lookup_vendor,
    normalize_mac,
    resolve_brand,
)

MAC_RE = re.compile(r"\b(?:[0-9a-fA-F]{2}[:-]){5}[0-9a-fA-F]{2}\b")
IPV4_RE = re.compile(r"\b(?:\d{1,3}\.){3}\d{1,3}\b")
RSSI_RE = re.compile(r"(-\d{2,3})\s*dBm", re.IGNORECASE)
SID_PATTERNS = [
    re.compile(r"""var\s+sid\s*=\s*['"]([A-Za-z0-9_\-:]+)['"]""", re.IGNORECASE),
    re.compile(r"""name=['"]LoginSidValue['"][^>]*value=['"]([A-Za-z0-9_\-:]+)['"]""", re.IGNORECASE),
    re.compile(r"""LoginSidValue\s*[:=]\s*['"]([A-Za-z0-9_\-:]+)['"]""", re.IGNORECASE),
    re.compile(r"""sid\s*=\s*['"]([0-9a-fA-F]{6,64})['"]""", re.IGNORECASE),
]

AUTH_FAILURE_HINTS = (
    "invalid password",
    "invalid username",
    "wrong password",
    "incorrect password",
    "login failed",
    "authentication failed",
    "password is incorrect",
    "loginerror",
    "bad password",
    "please login",
    "session expired",
)

# Common post-login device/status pages across supported router firmware variants
# (Zyxel AOT5221ZY/AOT5222ZY, MitraStar, Sercomm, Nokia, GX, ZTE).
# Note: Zyxel's actual CGI binary names contain the typo "staionInfo".
CANDIDATE_DEVICE_PATHS = [
    "/cgi-bin/wlan_staionInfo.cgi",
    "/cgi-bin/wlan_staionInfo_list.cgi",
    "/cgi-bin/wlan_staionInfo_list1.cgi",
    "/cgi-bin/wlan_staionInfo_list2.cgi",
    "/cgi-bin/wlan_staionInfo_list3.cgi",
    "/cgi-bin/wlan5_staionInfo.cgi",
    "/cgi-bin/wlan5_staionInfo_list.cgi",
    "/cgi-bin/wlan5_staionInfo_list1.cgi",
    "/cgi-bin/wlan5_staionInfo_list2.cgi",
    "/cgi-bin/wlan5_staionInfo_list3.cgi",
    "/cgi-bin/indexmain.cgi",
    "/cgi-bin/pages/connectionStatus/dhcpTable",
    "/cgi-bin/pages/systemMonitoring/wlanStatus",
    "/cgi-bin/pages/systemMonitoring/lanStatus",
    "/cgi-bin/pages/network/homeNetworking/lanSetup/dhcpLease",
    "/cgi-bin/pages/network/homeNetworking/wireless/associatedDevices",
    "/cgi-bin/device_list.cgi",
    "/cgi-bin/dhcp_clients.cgi",
    "/cgi-bin/wlan_clients.cgi",
    "/cgi-bin/wl_clients.cgi",
    "/cgi-bin/status_deviceinfo.asp",
    "/cgi-bin/home_networking.cgi",
    "/cgi-bin/network_map.cgi",
    "/cgi-bin/main_status.cgi",
    "/cgi-bin/status.cgi",
    "/cgi-bin/tabFW.cgi",
    "/cgi-bin/rpSys.html",
    "/cgi-bin/lan_status.cgi",
    "/cgi-bin/wlan_sta_info.cgi",
    "/cgi-bin/wlan_sta_info_5g.cgi",
    "/api/devices",
    "/api/v1/devices",
    "/cgi-bin/luci/admin/network/dhcp",
]

CANDIDATE_MAC_FILTER_PATHS = [
    "/cgi-bin/wlan_MACAuthentication.cgi",
    "/cgi-bin/wlan_mac_address_list.cgi",
    "/cgi-bin/wlan5_MACAuthentication.cgi",
    "/cgi-bin/wlan5_mac_address_list.cgi",
    "/cgi-bin/pages/network/wireless/macFilter",
    "/cgi-bin/pages/network/homeNetworking/wireless/macFilter",
    "/cgi-bin/pages/security/macFilter",
    "/cgi-bin/wlan_macfilter.cgi",
    "/cgi-bin/macfilter.cgi",
    "/cgi-bin/parental_control.cgi",
    "/cgi-bin/acl.cgi",
]


def is_playwright_installed() -> bool:
    return importlib.util.find_spec("playwright") is not None


def sanitize_router_ip(raw_ip: str) -> str:
    """Validate router host to reduce accidental malformed URLs or SSRF risks."""
    cleaned = raw_ip.strip()
    cleaned = re.sub(r"^https?://", "", cleaned, flags=re.IGNORECASE)
    cleaned = cleaned.split("/", 1)[0].strip()
    if not cleaned:
        raise ValueError("Router IP cannot be empty.")

    # Allow IPv4 (with optional :port) or simple local hostname (with optional :port)
    host_part = cleaned
    port_part: Optional[str] = None
    if ":" in cleaned and cleaned.count(":") == 1:
        host_part, port_part = cleaned.split(":", 1)
        if not port_part.isdigit() or not (1 <= int(port_part) <= 65535):
            raise ValueError(f"Invalid router port: {port_part}")

    try:
        ipaddress.IPv4Address(host_part)
        return f"{host_part}:{port_part}" if port_part else host_part
    except ipaddress.AddressValueError:
        if re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9.\-]{0,252}", host_part):
            return f"{host_part}:{port_part}" if port_part else host_part
        raise ValueError(f"Invalid router IP or hostname: {raw_ip}")


def sanitize_login_path(raw_path: str) -> str:
    path = raw_path.strip() or "/cgi-bin/login_advance.cgi"
    if not path.startswith("/"):
        path = "/" + path
    if ".." in path or "\n" in path or "\r" in path:
        raise ValueError("Invalid login path.")
    return path


@dataclass
class RouterConfig:
    router_ip: str = "192.168.1.1"
    login_path: str = "/cgi-bin/login_advance.cgi"
    username: str = "admin"
    password: str = ""
    subnet: str = "192.168.1.1/24"
    timeout: int = 8
    playwright_enabled: bool = True

    @property
    def base_url(self) -> str:
        return f"http://{self.router_ip}"

    @property
    def login_url(self) -> str:
        return urljoin(self.base_url + "/", self.login_path.lstrip("/"))


@dataclass
class RouterScrapeResult:
    devices: List[Dict[str, Any]] = field(default_factory=list)
    auth_status: str = "auth_required"  # "authenticated" | "auth_required" | "unreachable" | "error"
    router_reachable: bool = False
    method: str = "none"  # "requests" | "playwright" | "none"
    message: str = ""
    router_info: Dict[str, Optional[str]] = field(default_factory=dict)
    warnings: List[str] = field(default_factory=list)
    blocked_macs: List[str] = field(default_factory=list)


def _extract_sid(html: str) -> Optional[str]:
    for pattern in SID_PATTERNS:
        match = pattern.search(html)
        if match:
            return match.group(1).strip()
    return None


def _is_valid_ipv4(value: str) -> bool:
    try:
        ip = ipaddress.IPv4Address(value)
        return not (ip.is_multicast or ip.is_unspecified) and value != "255.255.255.255"
    except ipaddress.AddressValueError:
        return False


def _detect_band(context_text: str) -> str:
    lower = context_text.lower()
    if any(tok in lower for tok in ("wlan5", "5ghz", "5 ghz", "5g_", "_5g", "5g ", "ra0_5", "wl1", "wifi5", "802.11ac", "802.11ax", "channel 36", "channel 40", "channel 44", "channel 48", "channel 149", "channel 153", "channel 157", "channel 161")):
        return "5GHz"
    if any(tok in lower for tok in ("wlan_staion", "wlan0", "2.4ghz", "2.4 ghz", "2.4g", "2g4", "wl0", "802.11b", "802.11g", "802.11n")):
        return "2.4GHz"
    if any(tok in lower for tok in ("lan", "ethernet", "wired", "eth0", "eth1", "eth2", "eth3", "eth4", "rj45")):
        return "LAN"
    return "Unknown"


# Exact AOT5221ZY / AOT5222ZY dual-band MAC Authentication endpoints (verified from live HTML/JS)
_MAC_AUTH_BANDS = [
    {
        "band": "2.4GHz",
        "auth_path": "/cgi-bin/wlan_MACAuthentication.cgi",
        "list_path": "/cgi-bin/wlan_mac_address_list.cgi",
        "include_empty_on_del": True,
    },
    {
        "band": "5GHz",
        "auth_path": "/cgi-bin/wlan5_MACAuthentication.cgi",
        "list_path": "/cgi-bin/wlan5_mac_address_list.cgi",
        "include_empty_on_del": False,
    },
]

# Cache discovered working device endpoints per router host to avoid hammering 404 CGI paths
_working_device_paths_cache: Dict[str, List[str]] = {}


def _read_band_mac_filter_state(
    session: requests.Session,
    config: RouterConfig,
    band_cfg: Dict[str, Any],
    ssid_idx: str = "0",
    router_info_out: Optional[Dict[str, Optional[str]]] = None,
) -> Tuple[Optional[str], Dict[str, str]]:
    """Read current FltMacMode<idx> ('0'=Disable, '1'=Deny, '2'=Allow) and MAC list.

    Returns (mode, {NORMALIZED_MAC: exact_router_mac_string}).
    When router_info_out is provided, fills missing metadata (such as primary SSID)
    from the already-fetched auth page with zero extra HTTP requests.
    """
    authed_referer = urljoin(config.base_url + "/", "cgi-bin/indexmain.cgi")
    auth_url = urljoin(config.base_url + "/", band_cfg["auth_path"].lstrip("/"))
    mode: Optional[str] = None
    try:
        resp = session.get(
            auth_url,
            headers={"Referer": authed_referer},
            timeout=min(config.timeout, 5),
        )
        if resp.status_code == 200 and resp.text:
            if router_info_out is not None and not all(
                router_info_out.get(k) for k in ("model", "firmware", "ssid", "uptime")
            ):
                extracted = _extract_router_info(resp.text, ssid_idx=ssid_idx)
                for k, v in extracted.items():
                    if v and not router_info_out.get(k):
                        router_info_out[k] = v
            m = re.search(
                rf'name=["\']FltMacMode{re.escape(ssid_idx)}["\'][^>]*value=["\'](\d+)["\']',
                resp.text,
                re.IGNORECASE,
            )
            if not m:
                m = re.search(
                    rf'value=["\'](\d+)["\'][^>]*name=["\']FltMacMode{re.escape(ssid_idx)}["\']',
                    resp.text,
                    re.IGNORECASE,
                )
            if m:
                mode = m.group(1)
    except Exception:
        return None, {}

    if mode is None:
        return None, {}

    list_url = urljoin(
        config.base_url + "/",
        f"{band_cfg['list_path'].lstrip('/')}?flitermode={mode}",
    )
    entries: Dict[str, str] = {}
    try:
        list_resp = session.get(
            list_url,
            headers={"Referer": auth_url},
            timeout=min(config.timeout, 5),
        )
        if list_resp.status_code == 200 and list_resp.text:
            soup = BeautifulSoup(list_resp.text, "html.parser")
            for tr in soup.find_all("tr"):
                txt = tr.get_text(" ", strip=True)
                mm = MAC_RE.search(txt)
                if mm:
                    raw_mac = mm.group(0).strip()
                    norm = normalize_mac(raw_mac)
                    if is_valid_mac(norm) and norm not in ("00:00:00:00:00:00", "FF:FF:FF:FF:FF:FF"):
                        entries[norm] = raw_mac
    except Exception:
        pass

    return mode, entries


def _read_all_blocked_macs(
    session: requests.Session,
    config: RouterConfig,
    ssid_idx: str = "0",
    router_info_out: Optional[Dict[str, Optional[str]]] = None,
) -> Dict[str, List[str]]:
    """Return {NORMALIZED_MAC: ['2.4GHz', '5GHz']} for MACs actively blocked in Deny mode (mode=='1')."""
    blocked: Dict[str, List[str]] = {}
    for band_cfg in _MAC_AUTH_BANDS:
        mode, entries = _read_band_mac_filter_state(
            session,
            config,
            band_cfg,
            ssid_idx=ssid_idx,
            router_info_out=router_info_out,
        )
        if mode == "1":
            for norm in entries.keys():
                blocked.setdefault(norm, []).append(str(band_cfg["band"]))
    return blocked


def _discover_cgi_links(html: str, keyword_pattern: str) -> List[str]:
    """Extract real /cgi-bin/*.cgi paths referenced inside authenticated HTML/JS."""
    matches = re.findall(r"""(?:/cgi-bin/)?[A-Za-z0-9_\-]+\.cgi""", html)
    kw_re = re.compile(keyword_pattern, re.IGNORECASE)
    found: List[str] = []
    seen: set[str] = set()
    for raw in matches:
        if not kw_re.search(raw):
            continue
        path = raw if raw.startswith("/cgi-bin/") else f"/cgi-bin/{raw}"
        if path not in seen and "login" not in path.lower() and "logout" not in path.lower():
            seen.add(path)
            found.append(path)
    return found


_NON_HOSTNAME_TOKENS = {
    "yes", "no", "true", "false", "y", "n", "on", "off",
    "lan", "wlan", "wifi", "wi-fi", "5ghz", "2.4ghz", "ethernet", "wireless",
    "dhcp", "static", "auto", "manual", "none", "unknown", "active", "inactive",
    "online", "offline", "blocked", "connected", "disconnected", "associated",
    "enabled", "disabled", "enable", "disable", "open", "shared", "wep",
    "wpa", "wpa2", "wpa3", "wpa/wpa2", "wpa2/wpa3", "aes", "tkip", "ccmp",
    "psm", "sta", "ap", "up", "down", "na", "n/a", "null", "success", "fail",
}


def _extract_rssi(text: str, allow_bare: bool = False) -> Optional[int]:
    match = RSSI_RE.search(text)
    if match:
        val = int(match.group(1))
        if -110 <= val <= -10:
            return val
    if allow_bare:
        # Match standalone negative integer (e.g. "-54" or "| -67 |") on station-info tables
        bare = re.search(r"(?:^|[\s|,;])(-\d{2,3})(?:$|[\s|,;])", text)
        if bare:
            val = int(bare.group(1))
            if -100 <= val <= -15:
                return val
    return None


def _clean_ssid_candidate(raw: Optional[str]) -> Optional[str]:
    if not raw:
        return None
    val = " ".join(raw.strip().split())
    if not val or len(val) > 32:
        return None
    if val.lower() in {
        "0", "1", "2", "3", "yes", "no", "none", "null", "n/a", "--", "-",
        "unknown", "enable", "enabled", "disable", "disabled", "auto", "index", "idx", "name",
    }:
        return None
    return val


def _extract_router_info(html: str, ssid_idx: str = "0") -> Dict[str, Optional[str]]:
    info: Dict[str, Optional[str]] = {
        "model": None,
        "firmware": None,
        "ssid": None,
        "uptime": None,
    }
    soup = BeautifulSoup(html, "html.parser")

    # 1. Zyxel / AOT5222ZY primary SSID dropdown (<select id="wlSsidIdx" name="wlSsidIdx">)
    ssid_select = soup.find("select", attrs={"name": re.compile(r"^wl\d*_?ssididx$", re.IGNORECASE)})
    if ssid_select is None:
        ssid_select = soup.find("select", attrs={"id": re.compile(r"^wl\d*_?ssididx$", re.IGNORECASE)})
    if ssid_select is not None:
        options = ssid_select.find_all("option")
        chosen: Optional[str] = None
        for opt in options:
            if str(opt.get("value") or "").strip() == str(ssid_idx):
                chosen = _clean_ssid_candidate(opt.get_text(" ", strip=True))
                if chosen:
                    break
        if not chosen:
            for opt in options:
                if opt.has_attr("selected"):
                    chosen = _clean_ssid_candidate(opt.get_text(" ", strip=True))
                    if chosen:
                        break
        if not chosen and options:
            chosen = _clean_ssid_candidate(options[0].get_text(" ", strip=True))
        if chosen:
            info["ssid"] = chosen

    # 2. Form input holding SSID value (<input name="wlSsid" value="...">)
    if not info["ssid"]:
        ssid_input = soup.find("input", attrs={"name": re.compile(r"^wl\d*_?ssid$", re.IGNORECASE)})
        if ssid_input is not None:
            info["ssid"] = _clean_ssid_candidate(ssid_input.get("value"))

    # 3. JavaScript assignment (var wlSsid = "MyWiFi")
    if not info["ssid"]:
        js_match = re.search(
            r"""\b(?:var\s+)?(?:wl\d*_?ssid|current_?ssid|ssid_?name)\s*[:=]\s*['"]([^'"]{1,32})['"]""",
            html,
            re.IGNORECASE,
        )
        if js_match:
            info["ssid"] = _clean_ssid_candidate(js_match.group(1))

    patterns = {
        "model": [
            re.compile(r"(?:Model(?:\s+Name)?|Product\s+Name)\s*[:=]\s*([A-Za-z0-9][A-Za-z0-9\-_]{2,32})", re.IGNORECASE),
        ],
        "firmware": [
            re.compile(r"(?:Firmware(?:\s+Version)?|Software\s+Version)\s*[:=]\s*([A-Za-z0-9][A-Za-z0-9.\-_]{2,40})", re.IGNORECASE),
        ],
        "ssid": [
            re.compile(r"\b(?:Primary\s+)?SSID(?:\s+Name)?\s*[:=]\s*([^\r\n]{1,32})", re.IGNORECASE),
        ],
        "uptime": [
            re.compile(r"(?:System\s+Up\s*time|Uptime)\s*[:=]\s*(\d+\s*(?:d|days?)[, ]+\d+\s*(?:h|hours?)[^\r\n]{0,20})", re.IGNORECASE),
        ],
    }
    text = soup.get_text("\n", strip=True)
    for key, regex_list in patterns.items():
        if info.get(key):
            continue
        for regex in regex_list:
            m = regex.search(text)
            if m:
                val = _clean_ssid_candidate(m.group(1)) if key == "ssid" else m.group(1).strip()
                if val and len(val) <= 60:
                    info[key] = val
                    break
    return info


_RATE_UNIT_RE = re.compile(r"(\d+(?:\.\d+)?)\s*(gbps|mbps|kbps|g|m|k)?\b", re.IGNORECASE)
_BYTE_UNIT_RE = re.compile(r"(\d+(?:\.\d+)?)\s*(tb|gb|mb|kb|bytes?|b)\b", re.IGNORECASE)
_WIFI_STD_RE = re.compile(r"\b(802\.11(?:ax|ac|n|g|b|a)|wi-?fi\s*[4567]|11(?:ax|ac|n|g|b|a))\b", re.IGNORECASE)
_DURATION_RE = re.compile(r"(?:\d+\s*d(?:ays?)?[,\s]+)?\d{1,3}:\d{2}(?::\d{2})?|\d+\s*(?:d|h|m|s)\b(?:\s*\d+\s*(?:h|m|s)\b){0,3}", re.IGNORECASE)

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


def _parse_rate_mbps(raw: str) -> Optional[float]:
    m = _RATE_UNIT_RE.search(raw.strip())
    if not m:
        return None
    try:
        val = float(m.group(1))
    except ValueError:
        return None
    unit = (m.group(2) or "mbps").lower()
    if unit in ("gbps", "g"):
        val *= 1000.0
    elif unit in ("kbps", "k"):
        val /= 1000.0
    if val <= 0 or val > 20000:
        return None
    return round(val, 1)


def _parse_byte_count(raw: str, assume_bytes_if_plain: bool = False) -> Optional[int]:
    s = raw.strip().replace(",", "")
    if not s or s in ("--", "-", "N/A"):
        return None
    m = _BYTE_UNIT_RE.fullmatch(s)
    if m:
        val = float(m.group(1))
        unit = m.group(2).lower()
        mult = {
            "b": 1,
            "byte": 1,
            "bytes": 1,
            "kb": 1024,
            "mb": 1024 ** 2,
            "gb": 1024 ** 3,
            "tb": 1024 ** 4,
        }.get(unit, 1)
        return int(val * mult)
    if assume_bytes_if_plain and re.fullmatch(r"\d+", s):
        return int(s)
    return None


def _parse_int_count(raw: str) -> Optional[int]:
    s = raw.strip().replace(",", "")
    if re.fullmatch(r"\d+", s):
        return int(s)
    return None


def _parse_wifi_standard(raw: str) -> Optional[str]:
    m = _WIFI_STD_RE.search(raw)
    if not m:
        return None
    tok = m.group(1).lower().replace(" ", "")
    mapping = {
        "11ax": "802.11ax",
        "11ac": "802.11ac",
        "11n": "802.11n",
        "11g": "802.11g",
        "11b": "802.11b",
        "11a": "802.11a",
        "wifi4": "Wi-Fi 4",
        "wifi5": "Wi-Fi 5",
        "wifi6": "Wi-Fi 6",
        "wifi7": "Wi-Fi 7",
    }
    return mapping.get(tok, m.group(1))


def _table_header_labels(table: Any) -> List[str]:
    """Return lowercase column header strings for an HTML table when present."""
    if not table:
        return []
    thead = table.find("thead")
    header_tr = thead.find("tr") if thead else None
    if header_tr is None:
        first_tr = table.find("tr")
        if first_tr is not None and not MAC_RE.search(first_tr.get_text(" ", strip=True)):
            header_tr = first_tr
    if header_tr is None:
        return []
    return [c.get_text(" ", strip=True).lower() for c in header_tr.find_all(["th", "td"])]


def _extract_row_telemetry(cells: List[str], headers: List[str], row_text: str) -> Dict[str, Any]:
    """Extract real per-device rate, bytes, packets, uptime, lease, and Wi-Fi standard."""
    out: Dict[str, Any] = {}
    if headers and len(headers) == len(cells):
        for hdr, val in zip(headers, cells):
            v = val.strip()
            if not v or v in ("--", "-", "N/A", "Unknown"):
                continue
            if any(k in hdr for k in ("tx rate", "txrate", "tx speed", "send rate", "uplink rate")):
                rate = _parse_rate_mbps(v)
                if rate is not None:
                    out.setdefault("txRateMbps", rate)
            elif any(k in hdr for k in ("rx rate", "rxrate", "rx speed", "recv rate", "downlink rate")):
                rate = _parse_rate_mbps(v)
                if rate is not None:
                    out.setdefault("rxRateMbps", rate)
            elif any(k in hdr for k in ("link rate", "phy rate", "speed", "data rate", "max rate", "rate")):
                rate = _parse_rate_mbps(v)
                if rate is not None:
                    out.setdefault("linkRateMbps", rate)
            elif any(k in hdr for k in ("tx byte", "txbyte", "bytes sent", "sent byte", "upload", "tx oct")):
                b = _parse_byte_count(v, assume_bytes_if_plain=True)
                if b is not None:
                    out.setdefault("txBytes", b)
            elif any(k in hdr for k in ("rx byte", "rxbyte", "bytes recv", "bytes received", "download", "rx oct")):
                b = _parse_byte_count(v, assume_bytes_if_plain=True)
                if b is not None:
                    out.setdefault("rxBytes", b)
            elif any(k in hdr for k in ("tx packet", "tx pkt", "txpacket", "pkts sent")):
                p = _parse_int_count(v)
                if p is not None:
                    out.setdefault("txPackets", p)
            elif any(k in hdr for k in ("rx packet", "rx pkt", "rxpacket", "pkts recv")):
                p = _parse_int_count(v)
                if p is not None:
                    out.setdefault("rxPackets", p)
            elif any(k in hdr for k in ("lease", "expire", "remaining")):
                if len(v) <= 40:
                    out.setdefault("leaseRemaining", v)
            elif any(k in hdr for k in ("uptime", "connect time", "connected", "assoc", "duration")):
                if len(v) <= 40 and not MAC_RE.search(v) and not IPV4_RE.fullmatch(v):
                    out.setdefault("connectedTime", v)
            elif any(k in hdr for k in ("mode", "standard", "protocol", "wireless", "phy")):
                std = _parse_wifi_standard(v)
                if std:
                    out.setdefault("wifiStandard", std)

    if "wifiStandard" not in out:
        std = _parse_wifi_standard(row_text)
        if std:
            out["wifiStandard"] = std
    if "linkRateMbps" not in out and "txRateMbps" not in out and "rxRateMbps" not in out:
        m = re.search(r"(\d+(?:\.\d+)?)\s*(mbps|gbps)\b", row_text, re.IGNORECASE)
        if m:
            rate = _parse_rate_mbps(m.group(0))
            if rate is not None:
                out["linkRateMbps"] = rate
    if "connectedTime" not in out and any(k in " ".join(headers) for k in ("time", "duration")):
        m = _DURATION_RE.search(row_text)
        if m:
            out["connectedTime"] = m.group(0).strip()
    return out


def _extract_json_telemetry(node: Dict[str, Any]) -> Dict[str, Any]:
    out: Dict[str, Any] = {}
    for k, v in node.items():
        if isinstance(v, (dict, list)) or v is None:
            continue
        kl = k.lower()
        vs = str(v).strip()
        if not vs or vs in ("--", "-", "N/A"):
            continue
        if any(tok in kl for tok in ("txrate", "tx_rate", "txspeed", "tx_speed")):
            rate = _parse_rate_mbps(vs)
            if rate is not None:
                out["txRateMbps"] = rate
        elif any(tok in kl for tok in ("rxrate", "rx_rate", "rxspeed", "rx_speed")):
            rate = _parse_rate_mbps(vs)
            if rate is not None:
                out["rxRateMbps"] = rate
        elif any(tok in kl for tok in ("linkrate", "link_rate", "phyrate", "phy_rate", "datarate", "speed")):
            rate = _parse_rate_mbps(vs)
            if rate is not None:
                out.setdefault("linkRateMbps", rate)
        elif any(tok in kl for tok in ("txbyte", "tx_byte", "sentbyte", "bytes_sent", "uploadbyte")):
            b = _parse_byte_count(vs, assume_bytes_if_plain=True)
            if b is not None:
                out["txBytes"] = b
        elif any(tok in kl for tok in ("rxbyte", "rx_byte", "recvbyte", "bytes_recv", "downloadbyte")):
            b = _parse_byte_count(vs, assume_bytes_if_plain=True)
            if b is not None:
                out["rxBytes"] = b
        elif any(tok in kl for tok in ("txpkt", "tx_pkt", "txpacket", "tx_packet")):
            p = _parse_int_count(vs)
            if p is not None:
                out["txPackets"] = p
        elif any(tok in kl for tok in ("rxpkt", "rx_pkt", "rxpacket", "rx_packet")):
            p = _parse_int_count(vs)
            if p is not None:
                out["rxPackets"] = p
        elif any(tok in kl for tok in ("lease", "expire")):
            if len(vs) <= 40:
                out["leaseRemaining"] = vs
        elif any(tok in kl for tok in ("uptime", "connectedtime", "connected_time", "assoc_time", "duration")):
            if len(vs) <= 40:
                out["connectedTime"] = vs
        elif any(tok in kl for tok in ("standard", "phymode", "wirelessmode", "wifi_mode")):
            std = _parse_wifi_standard(vs)
            if std:
                out["wifiStandard"] = std
    return out


def _parse_json_devices(data: Any, page_hint: str = "") -> List[Dict[str, Any]]:
    """Recursively pull real device entries from any JSON list/object containing MAC+IP or MAC."""
    results: List[Dict[str, Any]] = []

    def walk(node: Any) -> None:
        if isinstance(node, list):
            for item in node:
                walk(item)
        elif isinstance(node, dict):
            mac_val = None
            ip_val = None
            name_val = None
            band_hint = page_hint
            rssi_val: Optional[int] = None
            blocked = False

            for k, v in node.items():
                kl = k.lower()
                if isinstance(v, (dict, list)):
                    walk(v)
                    continue
                if v is None:
                    continue
                vs = str(v).strip()
                if not mac_val and ("mac" in kl or "bssid" in kl or "hwaddr" in kl) and MAC_RE.fullmatch(vs):
                    mac_val = normalize_mac(vs)
                elif not ip_val and ("ip" in kl or "addr" in kl) and _is_valid_ipv4(vs):
                    ip_val = vs
                elif not name_val and any(n in kl for n in ("host", "name", "alias", "device")):
                    if vs and vs not in ("--", "Unknown", "*"):
                        name_val = vs
                elif any(b in kl for b in ("band", "interface", "radio", "conn", "ssid", "iface", "type", "mode")):
                    band_hint += f" {vs}"
                elif any(s in kl for s in ("rssi", "signal", "strength")):
                    parsed_rssi = _extract_rssi(vs)
                    if parsed_rssi is not None:
                        rssi_val = parsed_rssi
                    elif re.fullmatch(r"-\d{2,3}", vs):
                        num = int(vs)
                        if -110 <= num <= -10:
                            rssi_val = num
                elif "block" in kl or "deny" in kl:
                    blocked = vs.lower() in ("1", "true", "yes", "blocked")

            if mac_val and is_valid_mac(mac_val):
                vendor = lookup_vendor(mac_val)
                brand, brand_source = resolve_brand(mac_val, name_val, vendor)
                display = name_val or (
                    vendor if vendor not in ("Unknown Vendor", "Private / Randomized MAC") else f"Device {ip_val or mac_val}"
                )
                entry: Dict[str, Any] = {
                    "id": mac_val,
                    "name": display,
                    "hostname": name_val,
                    "ip": ip_val or "Unknown",
                    "mac": mac_val,
                    "vendor": vendor,
                    "brand": brand,
                    "brandSource": brand_source,
                    "band": _detect_band(band_hint),
                    "signal": rssi_val,
                    "status": "Blocked" if blocked else "Online",
                    "type": infer_device_type(name_val, f"{vendor} {brand}"),
                    "isRandomizedMac": is_randomized_mac(mac_val),
                    "source": "router",
                    "lastSeen": None,
                }
                entry.update(_extract_json_telemetry(node))
                results.append(entry)

    walk(data)
    return results


def _parse_html_devices(html: str, page_hint: str = "") -> List[Dict[str, Any]]:
    """Parse real client rows from router HTML tables and inline script literals."""
    soup = BeautifulSoup(html, "html.parser")
    devices: List[Dict[str, Any]] = []

    # 1. Inspect HTML tables (cache column headers per table for telemetry extraction)
    table_headers_cache: Dict[int, List[str]] = {}
    for tr in soup.find_all("tr"):
        row_text = tr.get_text(" | ", strip=True)
        mac_match = MAC_RE.search(row_text)
        if not mac_match:
            continue
        mac = normalize_mac(mac_match.group(0))
        if not is_valid_mac(mac) or mac in ("00:00:00:00:00:00", "FF:FF:FF:FF:FF:FF"):
            continue

        cells = [td.get_text(" ", strip=True) for td in tr.find_all(["td", "th"])]
        ip_val = "Unknown"
        for candidate in IPV4_RE.findall(row_text):
            if _is_valid_ipv4(candidate) and not candidate.startswith("255."):
                ip_val = candidate
                break

        hostname: Optional[str] = None
        for cell in cells:
            c = cell.strip()
            if not c or c in ("--", "-", "N/A"):
                continue
            if MAC_RE.search(c) or IPV4_RE.fullmatch(c):
                continue
            if re.fullmatch(r"[\d.\-+%/: ]+", c) or re.fullmatch(r"-\d+\s*dBm", c, re.IGNORECASE):
                continue
            if re.fullmatch(r"\d+\s*(?:ms|s|m|h|d|mbps|kbps|ghz|mhz)", c, re.IGNORECASE):
                continue
            if len(c) <= 48 and re.search(r"[A-Za-z]", c):
                cl = c.lower()
                if cl not in _NON_HOSTNAME_TOKENS and not cl.startswith(("802.11", "wlan", "airtel_")):
                    hostname = c
                    break

        table_parent = tr.find_parent("table")
        heading_ctx = page_hint
        headers: List[str] = []
        if table_parent:
            tid = id(table_parent)
            if tid not in table_headers_cache:
                table_headers_cache[tid] = _table_header_labels(table_parent)
            headers = table_headers_cache[tid]
            prev_heading = table_parent.find_previous(["h1", "h2", "h3", "h4", "legend", "caption", "div"])
            if prev_heading:
                heading_ctx += " " + prev_heading.get_text(" ", strip=True)[:120]

        band = _detect_band(row_text + " " + heading_ctx)
        is_station_page = "staion" in page_hint.lower() or "station" in page_hint.lower()
        rssi = _extract_rssi(row_text, allow_bare=is_station_page)
        if rssi is None and is_station_page:
            for cell in cells:
                candidate = _extract_rssi(cell.strip(), allow_bare=True)
                if candidate is not None:
                    rssi = candidate
                    break
        is_blocked = bool(re.search(r"\b(blocked|denied|blacklisted)\b", row_text, re.IGNORECASE))
        vendor = lookup_vendor(mac)
        brand, brand_source = resolve_brand(mac, hostname, vendor)
        display_name = hostname or (
            vendor if vendor not in ("Unknown Vendor", "Private / Randomized MAC") else f"Device {ip_val}"
        )

        entry: Dict[str, Any] = {
            "id": mac,
            "name": display_name,
            "hostname": hostname,
            "ip": ip_val,
            "mac": mac,
            "vendor": vendor,
            "brand": brand,
            "brandSource": brand_source,
            "band": band,
            "signal": rssi,
            "status": "Blocked" if is_blocked else "Online",
            "type": infer_device_type(hostname, f"{vendor} {brand}"),
            "isRandomizedMac": is_randomized_mac(mac),
            "source": "router",
            "lastSeen": None,
        }
        entry.update(_extract_row_telemetry(cells, headers, row_text))
        devices.append(entry)

    # 2. Fallback: scan inline script lines that pair a MAC with an optional IPv4 or RSSI
    if not devices:
        for script in soup.find_all("script"):
            content = script.string or ""
            if not content or not MAC_RE.search(content):
                continue
            for line in content.splitlines():
                mac_match = MAC_RE.search(line)
                if not mac_match:
                    continue
                ip_match = IPV4_RE.search(line)
                rssi = _extract_rssi(line)
                # Require either an IPv4 address OR an RSSI/station hint to avoid grabbing BSSID literals blindly
                is_station_ctx = "staion" in page_hint.lower() or "station" in page_hint.lower()
                if not ip_match and rssi is None and not is_station_ctx:
                    continue
                ip_val = "Unknown"
                if ip_match and _is_valid_ipv4(ip_match.group(0)):
                    ip_val = ip_match.group(0)
                mac = normalize_mac(mac_match.group(0))
                if not is_valid_mac(mac) or mac in ("00:00:00:00:00:00", "FF:FF:FF:FF:FF:FF"):
                    continue
                vendor = lookup_vendor(mac)
                brand, brand_source = resolve_brand(mac, None, vendor)
                devices.append(
                    {
                        "id": mac,
                        "name": vendor if vendor not in ("Unknown Vendor", "Private / Randomized MAC") else f"Device {ip_val if ip_val != 'Unknown' else mac}",
                        "hostname": None,
                        "ip": ip_val,
                        "mac": mac,
                        "vendor": vendor,
                        "brand": brand,
                        "brandSource": brand_source,
                        "band": _detect_band(line + " " + page_hint),
                        "signal": rssi,
                        "status": "Online",
                        "type": infer_device_type(None, f"{vendor} {brand}"),
                        "isRandomizedMac": is_randomized_mac(mac),
                        "source": "router",
                        "lastSeen": None,
                    }
                )

    return devices


def _merge_devices(buckets: List[List[Dict[str, Any]]]) -> List[Dict[str, Any]]:
    """Deduplicate by MAC, preferring richer fields (hostname, IP, band, signal)."""
    merged: Dict[str, Dict[str, Any]] = {}
    for bucket in buckets:
        for dev in bucket:
            mac = normalize_mac(str(dev["mac"]))
            if mac not in merged:
                merged[mac] = dict(dev)
                merged[mac]["mac"] = mac
                merged[mac]["id"] = mac
                continue
            existing = merged[mac]
            if (existing.get("ip") in (None, "", "Unknown")) and dev.get("ip") not in (None, "", "Unknown"):
                existing["ip"] = dev["ip"]
            if not existing.get("hostname") and dev.get("hostname"):
                existing["hostname"] = dev["hostname"]
                existing["name"] = dev["hostname"]
            elif (
                str(existing.get("hostname") or "").strip().lower() in ("yes", "no", "unknown", "n/a", "--", "-")
                and dev.get("hostname")
            ):
                existing["hostname"] = dev["hostname"]
                existing["name"] = dev["hostname"]
            elif (
                str(existing.get("name") or "").strip().lower().startswith(("device ", "blocked device"))
                and dev.get("name")
                and not str(dev.get("name") or "").strip().lower().startswith(("device ", "blocked device"))
            ):
                existing["name"] = dev["name"]
            if existing.get("vendor") in (None, "", "Unknown Vendor", "Private / Randomized MAC") and dev.get("vendor") not in (None, "", "Unknown Vendor", "Private / Randomized MAC"):
                existing["vendor"] = dev["vendor"]
            # Re-resolve brand and device type whenever hostname or vendor is enriched
            final_host = existing.get("hostname") or None
            final_vendor = str(existing.get("vendor") or "Unknown Vendor")
            brand, brand_source = resolve_brand(mac, final_host, final_vendor)
            if brand != "Unknown":
                existing["brand"] = brand
                existing["brandSource"] = brand_source
            elif dev.get("brand") not in (None, "", "Unknown"):
                existing["brand"] = dev["brand"]
                existing["brandSource"] = dev.get("brandSource", "hostname")
            existing["type"] = infer_device_type(
                final_host or str(existing.get("name") or ""),
                f"{final_vendor} {existing.get('brand') or ''}",
            )
            if existing.get("band") == "Unknown" and dev.get("band") not in (None, "Unknown"):
                existing["band"] = dev["band"]
            if existing.get("signal") is None and dev.get("signal") is not None:
                existing["signal"] = dev["signal"]
            for tk in _TELEMETRY_KEYS:
                val = dev.get(tk)
                if val is None or val == "":
                    continue
                if existing.get(tk) is None or existing.get(tk) == "":
                    existing[tk] = val
                elif tk in ("txBytes", "rxBytes", "txPackets", "rxPackets"):
                    try:
                        if int(val) > int(existing[tk]):
                            existing[tk] = val
                    except (TypeError, ValueError):
                        pass
            if dev.get("status") == "Blocked":
                existing["status"] = "Blocked"
    result = list(merged.values())
    result.sort(
        key=lambda d: (
            0 if str(d.get("ip", "")).count(".") == 3 else 1,
            tuple(int(p) for p in str(d.get("ip", "")).split(".") if p.isdigit()),
        )
    )
    return result


def _encode_uri_component_lower(value: str) -> str:
    """Match JS encodeURIComponent(value).replace(/%[0-9A-F]{2}/g, m => m.toLowerCase())."""
    encoded = quote(value, safe="-_.!~*'()")
    return re.sub(r"%[0-9A-F]{2}", lambda m: m.group(0).lower(), encoded)


def _detect_lockout_seconds(html: str) -> Optional[int]:
    """Detect AOT5222ZY / Zyxel 3-attempt lockout timer to avoid extending lockout."""
    lower = html.lower()
    if "authorization failed after trying" not in lower:
        return None
    # Check whether the page actually shows the lockout block (display:block)
    if re.search(r'id=["\']login_fail["\'][^>]*style=["\']display\s*:\s*block', lower) or re.search(
        r'getelementbyid\(["\']login_fail["\']\)\.style\.display\s*=\s*["\']block', lower
    ):
        t2 = re.search(r'var\s+Time2\s*=\s*["\'](\d+)["\']', html)
        locked = re.search(r'var\s+locked_time\s*=\s*["\'](\d+)["\']', html)
        now = re.search(r'var\s+Now_time\s*=\s*["\'](\d+)["\']', html)
        if t2 and locked and now:
            remaining = int(t2.group(1)) - (int(now.group(1)) - int(locked.group(1)))
            if remaining > 0:
                return remaining
        return 300
    return None


def _login_with_requests(
    session: requests.Session, config: RouterConfig
) -> Tuple[bool, bool, str, Optional[str]]:
    """Attempt router login.

    Returns (reachable, authenticated, message, landing_html).
    """
    try:
        resp = session.get(config.login_url, timeout=config.timeout, allow_redirects=True)
    except requests.exceptions.ConnectTimeout:
        return False, False, f"Connection to {config.router_ip} timed out after {config.timeout}s.", None
    except requests.exceptions.ConnectionError:
        return False, False, f"Router {config.router_ip} is unreachable on this network.", None
    except Exception as exc:
        return False, False, f"Error reaching {config.login_url}: {exc}", None

    if resp.status_code == 401:
        try:
            auth_resp = session.get(
                config.login_url,
                auth=(config.username, config.password),
                timeout=config.timeout,
            )
            if auth_resp.status_code == 200:
                return True, True, "Authenticated via HTTP Basic Auth.", auth_resp.text
            return True, False, "Router rejected HTTP Basic Auth credentials.", None
        except Exception as exc:
            return True, False, f"HTTP Basic Auth failed: {exc}", None

    if resp.status_code >= 500:
        return True, False, f"Router returned HTTP {resp.status_code} at {config.login_path}.", None

    login_html = resp.text or ""

    # Respect router 3-attempt lockout immediately without sending another POST
    lockout_secs = _detect_lockout_seconds(login_html)
    if lockout_secs is not None:
        return (
            True,
            False,
            f"Router login is temporarily locked after 3 failed attempts. Wait ~{lockout_secs}s before retrying.",
            None,
        )

    sid = _extract_sid(login_html)

    # Strategy 1: Zyxel / AOT5222ZY `login_advance.cgi` MD5 challenge-response
    if sid:
        encoded_pwd = _encode_uri_component_lower(config.password)
        digest = hashlib.md5(f"{encoded_pwd}:{sid}".encode("utf-8")).hexdigest()
        # Match exact field order and hidden inputs of the AOT5222ZY HTML form
        payload: Any = [
            ("Loginuser", config.username),
            ("fake_username", ""),
            ("fake_pass", ""),
            ("LoginPasswordValue", digest),
            ("submitValue", "1"),
            ("LoginSidValue", sid),
            ("Prestige_Login", "Login"),
        ]
        post_url = config.login_url
    else:
        # Strategy 2: Inspect actual HTML form fields
        soup = BeautifulSoup(login_html, "html.parser")
        form = soup.find("form")
        if form is None:
            return True, False, f"No login form found at {config.login_url} (may require Playwright).", login_html
        action = form.get("action") or config.login_path
        post_url = urljoin(config.login_url, str(action))
        payload = {}
        user_field: Optional[str] = None
        pass_field: Optional[str] = None
        for inp in form.find_all("input"):
            name = inp.get("name")
            if not name:
                continue
            itype = (inp.get("type") or "text").lower()
            if itype == "hidden":
                payload[name] = inp.get("value") or ""
            elif itype == "password" and pass_field is None:
                pass_field = name
            elif itype in ("text", "email") and user_field is None:
                user_field = name
        if user_field:
            payload[user_field] = config.username
        if pass_field:
            payload[pass_field] = config.password
        if not user_field and not pass_field:
            payload["Loginuser"] = config.username
            payload["LoginPasswordValue"] = config.password

    try:
        login_resp = session.post(
            post_url,
            data=payload,
            headers={
                "Referer": config.login_url,
                "Origin": config.base_url,
                "Content-Type": "application/x-www-form-urlencoded",
            },
            timeout=config.timeout,
            allow_redirects=True,
        )
    except Exception as exc:
        return True, False, f"Failed to submit login form to {post_url}: {exc}", None

    resp_text = login_resp.text or ""
    body_lower = resp_text.lower()
    lockout_after = _detect_lockout_seconds(resp_text)
    if lockout_after is not None:
        return (
            True,
            False,
            f"Router login locked after 3 failed attempts. Wait ~{lockout_after}s and verify the password.",
            None,
        )

    if re.search(r'var\s+is_sid_different_ret\s*=\s*["\']1["\']', resp_text):
        return (
            True,
            False,
            "Router reported SID mismatch (another tab or session may have refreshed the login page). Retry once.",
            None,
        )

    login_ret_fail = bool(re.search(r'var\s+login_ret\s*=\s*["\']([1-9]\d*)["\']', resp_text))
    redirected_to_main = (
        "indexmain.cgi" in login_resp.url.lower()
        or bool(re.search(r"location\.href\s*=\s*['\"]/cgi-bin/indexmain\.cgi", body_lower))
        or bool(re.search(r"location\.replace\(['\"]/cgi-bin/indexmain\.cgi", body_lower))
    )
    has_session_cookie = len(session.cookies.keys()) > 0
    # Note: AOT5222ZY's login page embeds error strings in hidden JS/labels even on valid pages,
    # so only treat failure hints as authoritative when NOT redirected to indexmain.cgi.
    looks_like_failure = login_ret_fail or (
        not redirected_to_main and any(hint in body_lower for hint in AUTH_FAILURE_HINTS)
    )
    still_on_login_form = (
        not redirected_to_main
        and ("loginpasswordvalue" in body_lower or ('type="password"' in body_lower and "login" in body_lower))
    )

    if login_resp.status_code == 200 and (redirected_to_main or has_session_cookie or not still_on_login_form) and not looks_like_failure:
        return True, True, "Authenticated with router via HTTP session.", resp_text

    if login_resp.status_code == 403:
        return True, False, "Router returned 403 Forbidden (Origin/Referer check blocked the request).", None

    if login_ret_fail:
        return True, False, "Router rejected the username/password (login_ret != 0). Check the sticker password carefully.", None

    if looks_like_failure or still_on_login_form:
        return (
            True,
            False,
            f"Router stayed on login page (HTTP {login_resp.status_code}, cookies={len(session.cookies.keys())}, sid_found={bool(sid)}). Verify username/password.",
            None,
        )

    return True, False, f"Router login returned ambiguous response (HTTP {login_resp.status_code}).", resp_text


def _scrape_with_playwright(config: RouterConfig) -> RouterScrapeResult:
    """Headless Chromium fallback for JS-rendered router UIs (optional dependency)."""
    if not is_playwright_installed():
        return RouterScrapeResult(
            auth_status="auth_required",
            router_reachable=True,
            method="none",
            warnings=["Playwright is not installed; skipping headless browser fallback."],
        )

    try:
        from playwright.sync_api import sync_playwright  # type: ignore
    except Exception as exc:
        return RouterScrapeResult(
            auth_status="error",
            router_reachable=True,
            method="none",
            warnings=[f"Playwright import failed: {exc}"],
        )

    captured_buckets: List[List[Dict[str, Any]]] = []
    router_info: Dict[str, Optional[str]] = {}
    warnings: List[str] = []

    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True)
            context = browser.new_context(ignore_https_errors=True)
            page = context.new_page()
            page.set_default_timeout(config.timeout * 1000)

            def handle_response(response: Any) -> None:
                try:
                    ctype = (response.headers or {}).get("content-type", "")
                    if "json" in ctype.lower():
                        payload = response.json()
                        parsed = _parse_json_devices(payload, page_hint=response.url)
                        if parsed:
                            captured_buckets.append(parsed)
                except Exception:
                    return

            page.on("response", handle_response)
            page.goto(config.login_url, wait_until="domcontentloaded")

            # Try filling username/password fields
            user_input = page.locator(
                'input[name="Loginuser"], input[type="text"], input[name*="user" i]'
            ).first
            pass_input = page.locator('input[type="password"]').first

            if pass_input.count() == 0:
                browser.close()
                return RouterScrapeResult(
                    auth_status="error",
                    router_reachable=True,
                    method="playwright",
                    message="Playwright loaded the login page, but no password input was detected.",
                )

            if user_input.count() > 0:
                user_input.fill(config.username)
            pass_input.fill(config.password)
            pass_input.press("Enter")
            page.wait_for_timeout(2000)

            # Collect HTML across main page and iframes
            for frame in page.frames:
                try:
                    html = frame.content()
                    if not all(router_info.get(k) for k in ("model", "firmware", "ssid", "uptime")):
                        candidate_info = _extract_router_info(html)
                        for k, v in candidate_info.items():
                            if v and not router_info.get(k):
                                router_info[k] = v
                    parsed = _parse_html_devices(html, page_hint=frame.url)
                    if parsed:
                        captured_buckets.append(parsed)
                except Exception:
                    continue

            body_text = (page.content() or "").lower()
            still_login = page.locator('input[type="password"]').count() > 0
            browser.close()

            devices = _merge_devices(captured_buckets)
            if devices:
                return RouterScrapeResult(
                    devices=devices,
                    auth_status="authenticated",
                    router_reachable=True,
                    method="playwright",
                    message=f"Scraped {len(devices)} device(s) from router via Playwright.",
                    router_info=router_info,
                    warnings=warnings,
                )

            if still_login or any(hint in body_text for hint in AUTH_FAILURE_HINTS):
                return RouterScrapeResult(
                    auth_status="auth_required",
                    router_reachable=True,
                    method="playwright",
                    message="Router rejected login credentials in headless browser.",
                )

            return RouterScrapeResult(
                auth_status="authenticated",
                router_reachable=True,
                method="playwright",
                message="Logged in via Playwright, but no connected-device table matched on the landing page.",
                warnings=[
                    "This router firmware model may hide connected devices under a custom iframe/menu path."
                ],
                router_info=router_info,
            )
    except Exception as exc:
        return RouterScrapeResult(
            auth_status="error",
            router_reachable=True,
            method="playwright",
            message=f"Playwright scraper failed: {exc}",
            warnings=[str(exc)],
        )


def scrape_router_devices(config: RouterConfig) -> RouterScrapeResult:
    """Authenticate against the router and extract real connected clients."""
    if not config.username or not config.password:
        return RouterScrapeResult(
            auth_status="auth_required",
            router_reachable=False,
            method="none",
            message="Router username/password not configured. Open Settings or set ROUTER_USERNAME & ROUTER_PASSWORD in backend/.env.",
        )

    session = requests.Session()
    # Also avoid reusing stale HTTP/1.0 keep-alive sockets on mini_httpd during device scraping
    session.headers.update(
        {
            "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131.0 Safari/537.36",
            "Accept": "text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8",
            "Referer": config.login_url,
            "Origin": config.base_url,
            "Connection": "close",
        }
    )

    reachable, authenticated, login_msg, landing_html = _login_with_requests(session, config)
    if not reachable:
        return RouterScrapeResult(
            auth_status="unreachable",
            router_reachable=False,
            method="none",
            message=login_msg,
        )

    if not authenticated:
        if "locked" in login_msg.lower():
            return RouterScrapeResult(
                auth_status="auth_required",
                router_reachable=True,
                method="requests",
                message=login_msg,
            )
        if config.playwright_enabled and is_playwright_installed():
            pw_result = _scrape_with_playwright(config)
            if pw_result.devices or pw_result.auth_status == "authenticated":
                return pw_result
        return RouterScrapeResult(
            auth_status="auth_required",
            router_reachable=True,
            method="requests",
            message=login_msg,
        )

    buckets: List[List[Dict[str, Any]]] = []
    router_info: Dict[str, Optional[str]] = {}
    warnings: List[str] = []

    if landing_html:
        router_info = _extract_router_info(landing_html)
        landing_devices = _parse_html_devices(landing_html, page_hint=config.login_url)
        if landing_devices:
            buckets.append(landing_devices)

    # Probe working cached paths first (fast path ~1s on AOT5222ZY), else probe candidate paths
    authed_referer = urljoin(config.base_url + "/", "cgi-bin/indexmain.cgi")
    cached_paths = _working_device_paths_cache.get(config.router_ip)
    paths_to_probe = list(cached_paths) if cached_paths else list(CANDIDATE_DEVICE_PATHS)
    seen_paths = set(paths_to_probe)
    hit_paths: List[str] = []

    if not cached_paths and landing_html:
        for extra in _discover_cgi_links(
            landing_html, r"(staion|station|dhcp|client|host|device|lan_status|netmap)"
        ):
            if extra not in seen_paths:
                seen_paths.add(extra)
                paths_to_probe.append(extra)

    for path in paths_to_probe:
        url = urljoin(config.base_url + "/", path.lstrip("/"))
        try:
            resp = session.get(
                url,
                headers={"Referer": authed_referer},
                timeout=min(config.timeout, 4),
                allow_redirects=True,
            )
        except Exception:
            continue
        if resp.status_code != 200 or not resp.text:
            continue

        # Dynamically follow any station/dhcp CGI links inside overview pages on cold discovery
        if not cached_paths and path in ("/cgi-bin/indexmain.cgi", "/cgi-bin/wlan_staionInfo.cgi", "/cgi-bin/wlan5_staionInfo.cgi"):
            for extra in _discover_cgi_links(
                resp.text, r"(staion|station|dhcp|client|host|device|lan_status|netmap)"
            ):
                if extra not in seen_paths and len(paths_to_probe) < 55:
                    seen_paths.add(extra)
                    paths_to_probe.append(extra)

        content_type = resp.headers.get("content-type", "").lower()
        if "json" in content_type:
            try:
                parsed_json = _parse_json_devices(resp.json(), page_hint=path)
                if parsed_json:
                    buckets.append(parsed_json)
                    hit_paths.append(path)
                    continue
            except Exception:
                pass

        if not all(router_info.get(k) for k in ("model", "firmware", "ssid", "uptime")):
            candidate_info = _extract_router_info(resp.text)
            for k, v in candidate_info.items():
                if v and not router_info.get(k):
                    router_info[k] = v

        parsed_html = _parse_html_devices(resp.text, page_hint=path)
        if parsed_html:
            buckets.append(parsed_html)
            hit_paths.append(path)

    # Also sync live blocked MACs from AOT5222ZY Deny-list (wlFltMacMode == '1')
    # and extract primary SSID from the already-fetched MAC auth page.
    blocked_map = _read_all_blocked_macs(session, config, ssid_idx="0", router_info_out=router_info)
    blocked_macs = sorted(blocked_map.keys())
    if hit_paths:
        # Always retain both primary AOT5222ZY station list endpoints in the fast cache
        fast_set = list(dict.fromkeys([
            "/cgi-bin/wlan_staionInfo_list.cgi",
            "/cgi-bin/wlan5_staionInfo_list.cgi",
            *hit_paths,
        ]))
        _working_device_paths_cache[config.router_ip] = fast_set

    devices = _merge_devices(buckets)
    seen_macs = {str(d["mac"]).upper() for d in devices}
    for dev in devices:
        mac_key = str(dev["mac"]).upper()
        if mac_key in blocked_map:
            dev["status"] = "Blocked"
    for mac_key, band_list in blocked_map.items():
        if mac_key not in seen_macs:
            vendor = lookup_vendor(mac_key)
            brand, brand_source = resolve_brand(mac_key, None, vendor)
            band_label = band_list[0] if len(band_list) == 1 else "Unknown"
            devices.append(
                {
                    "id": mac_key,
                    "name": f"Blocked Device ({mac_key[-5:]})",
                    "hostname": None,
                    "ip": "Blocked",
                    "mac": mac_key,
                    "vendor": vendor,
                    "brand": brand,
                    "brandSource": brand_source,
                    "band": band_label,
                    "signal": None,
                    "status": "Blocked",
                    "type": infer_device_type(None, f"{vendor} {brand}"),
                    "isRandomizedMac": is_randomized_mac(mac_key),
                    "source": "router",
                    "lastSeen": None,
                }
            )

    if devices:
        return RouterScrapeResult(
            devices=devices,
            auth_status="authenticated",
            router_reachable=True,
            method="requests",
            message=f"Fetched {len(devices)} device(s) directly from router {config.router_ip}.",
            router_info=router_info,
            warnings=warnings,
            blocked_macs=blocked_macs,
        )

    # Authenticated (or form unrecognized) — try Playwright for JS-rendered frames
    if config.playwright_enabled and is_playwright_installed():
        pw_result = _scrape_with_playwright(config)
        if pw_result.devices:
            return pw_result
        warnings.extend(pw_result.warnings)

    warnings.append(
        "Authenticated with the router, but no recognized connected-device table was found on the standard CGI paths."
    )
    return RouterScrapeResult(
        devices=[],
        auth_status="authenticated",
        router_reachable=True,
        method="requests",
        message="Router login succeeded, but this firmware model returned no parseable client list.",
        router_info=router_info,
        warnings=warnings,
    )


def inspect_mac_filter_pages(config: RouterConfig) -> Dict[str, Any]:
    """Read-only inspection of AOT5222ZY MAC-filter & station-list HTML (zero mutations)."""
    if not config.username or not config.password:
        return {"ok": False, "error": "Router credentials not configured."}

    session = requests.Session()
    session.headers.update(
        {
            "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131.0 Safari/537.36",
            "Referer": config.login_url,
            "Origin": config.base_url,
            "Connection": "close",
        }
    )
    reachable, authenticated, login_msg, _ = _login_with_requests(session, config)
    if not reachable or not authenticated:
        return {"ok": False, "error": login_msg}

    authed_referer = urljoin(config.base_url + "/", "cgi-bin/indexmain.cgi")
    pages_to_read = [
        "/cgi-bin/wlan_MACAuthentication.cgi",
        "/cgi-bin/wlan5_MACAuthentication.cgi",
        "/cgi-bin/wlan_mac_address_list.cgi?ssididx=0",
        "/cgi-bin/wlan5_mac_address_list.cgi?ssididx=0",
        "/cgi-bin/wlan_macfilter_add.cgi?ssididx=0",
        "/cgi-bin/wlan5_macfilter_add.cgi?ssididx=0",
    ]
    seen = set(pages_to_read)
    results: Dict[str, Any] = {}

    for path in list(pages_to_read):
        url = urljoin(config.base_url + "/", path.lstrip("/"))
        try:
            resp = session.get(url, headers={"Referer": authed_referer}, timeout=min(config.timeout, 5))
        except Exception as exc:
            results[path] = {"error": str(exc)}
            continue
        html = resp.text or ""
        if resp.status_code != 200 or not html:
            results[path] = {"status": resp.status_code, "length": len(html)}
            continue

        # Follow any referenced mac/filter CGI links inside the MAC auth pages
        if "macauth" in path.lower() or "mac_address" in path.lower():
            for extra in _discover_cgi_links(html, r"(mac|filter|auth|acl|del|add)"):
                if extra not in seen and len(pages_to_read) < 16:
                    seen.add(extra)
                    pages_to_read.append(extra)

        soup = BeautifulSoup(html, "html.parser")
        forms_info = []
        for form in soup.find_all("form"):
            controls = []
            for el in form.find_all(["input", "select", "button"]):
                item: Dict[str, Any] = {
                    "tag": el.name,
                    "name": el.get("name"),
                    "id": el.get("id"),
                    "type": el.get("type"),
                    "value": el.get("value"),
                    "checked": el.has_attr("checked"),
                }
                if el.name == "select":
                    item["options"] = [
                        {
                            "value": opt.get("value"),
                            "text": opt.get_text(" ", strip=True),
                            "selected": opt.has_attr("selected"),
                        }
                        for opt in el.find_all("option")
                    ]
                controls.append(item)
            forms_info.append(
                {
                    "action": form.get("action"),
                    "method": form.get("method"),
                    "onSubmit": form.get("onsubmit"),
                    "controls": controls,
                }
            )

        # Keep full script contents (no secrets/cookies) so we can read exact submit/delete JS handlers
        scripts = [
            (s.string or "")[:25000]
            for s in soup.find_all("script")
            if (s.string or "").strip()
        ]
        # For station list pages, also include table text rows
        tables = [
            [[c.get_text(" ", strip=True) for c in tr.find_all(["th", "td"])] for tr in t.find_all("tr")]
            for t in soup.find_all("table")
        ]
        results[path] = {
            "status": resp.status_code,
            "forms": forms_info,
            "scripts": scripts,
            "tables": tables[:6],
            "raw_links": _discover_cgi_links(html, r"(mac|filter|auth|acl|del|add|staion|dhcp)"),
        }

    # Fetch any newly discovered linked pages too
    for path in pages_to_read:
        if path in results:
            continue
        url = urljoin(config.base_url + "/", path.lstrip("/"))
        try:
            resp = session.get(url, headers={"Referer": authed_referer}, timeout=min(config.timeout, 5))
        except Exception as exc:
            results[path] = {"error": str(exc)}
            continue
        html = resp.text or ""
        soup = BeautifulSoup(html, "html.parser")
        forms_info = []
        for form in soup.find_all("form"):
            controls = []
            for el in form.find_all(["input", "select", "button"]):
                controls.append(
                    {
                        "tag": el.name,
                        "name": el.get("name"),
                        "id": el.get("id"),
                        "type": el.get("type"),
                        "value": el.get("value"),
                        "checked": el.has_attr("checked"),
                    }
                )
            forms_info.append(
                {
                    "action": form.get("action"),
                    "method": form.get("method"),
                    "controls": controls,
                }
            )
        results[path] = {
            "status": resp.status_code,
            "forms": forms_info,
            "scripts": [(s.string or "")[:25000] for s in soup.find_all("script") if (s.string or "").strip()],
        }

    return {"ok": True, "pages": results}


def toggle_mac_block_on_router(
    config: RouterConfig, mac: str, action: str
) -> Dict[str, Any]:
    """Toggle real MAC Deny-list block/unblock/pause/resume on AOT5222ZY (both 2.4GHz & 5GHz).

    Uses the exact verified form payloads captured from wlan_MACAuthentication.cgi
    and wlan5_MACAuthentication.cgi:
      - FltMacMode0 == '0': Disable
      - FltMacMode0 == '1': Deny (Blacklist / Block)
      - FltMacMode0 == '2': Allow (Whitelist — safety abort, never overwritten!)
      - wlanWEPFlag == '1': Apply wlFltMacMode
      - wlanWEPFlag == '3': Add MACAddr to filter list
      - wlanWEPFlag == '4': Delete delMAC from filter list
    """
    norm_mac = normalize_mac(mac)
    if not is_valid_mac(norm_mac) or norm_mac in ("00:00:00:00:00:00", "FF:FF:FF:FF:FF:FF"):
        return {
            "ok": False,
            "appliedOnRouter": False,
            "requiresManualFields": False,
            "mac": norm_mac,
            "action": action,
            "message": f"Invalid MAC address format: {mac}",
        }

    if not config.username or not config.password:
        return {
            "ok": False,
            "appliedOnRouter": False,
            "requiresManualFields": True,
            "mac": norm_mac,
            "action": action,
            "message": "Router credentials are not configured. Enter your router username and password in Settings first.",
        }

    is_blocking = action in ("block", "pause")
    ssid_idx = "0"
    session = requests.Session()
    session.headers.update(
        {
            "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131.0 Safari/537.36",
            "Referer": config.login_url,
            "Origin": config.base_url,
            "Connection": "close",
        }
    )

    reachable, authenticated, login_msg, _ = _login_with_requests(session, config)
    if not reachable:
        return {
            "ok": False,
            "appliedOnRouter": False,
            "requiresManualFields": False,
            "mac": norm_mac,
            "action": action,
            "message": f"Cannot apply {action} on router: {login_msg}",
        }
    if not authenticated:
        return {
            "ok": False,
            "appliedOnRouter": False,
            "requiresManualFields": False,
            "mac": norm_mac,
            "action": action,
            "message": f"Router authentication required before toggling MAC filter: {login_msg}",
        }

    # Inspect both bands first so we NEVER overwrite Allow-list (mode == '2')
    band_states: List[Tuple[Dict[str, Any], Optional[str], Dict[str, str]]] = []
    for band_cfg in _MAC_AUTH_BANDS:
        mode, entries = _read_band_mac_filter_state(session, config, band_cfg, ssid_idx=ssid_idx)
        if mode == "2":
            return {
                "ok": False,
                "appliedOnRouter": False,
                "requiresManualFields": False,
                "mac": norm_mac,
                "action": action,
                "message": (
                    f"Safety abort: {band_cfg['band']} is currently in Allow-list (whitelist) mode "
                    "(FltMacMode0=2). Switch it to Disable or Deny in the router UI before using dashboard blocking."
                ),
            }
        band_states.append((band_cfg, mode, entries))

    supported_states = [(cfg_b, m, ent) for cfg_b, m, ent in band_states if m is not None]
    if not supported_states:
        detected_forms: List[Dict[str, Any]] = []
        authed_referer = urljoin(config.base_url + "/", "cgi-bin/indexmain.cgi")
        for path in CANDIDATE_MAC_FILTER_PATHS:
            url = urljoin(config.base_url + "/", path.lstrip("/"))
            try:
                resp = session.get(url, headers={"Referer": authed_referer}, timeout=min(config.timeout, 4))
            except Exception:
                continue
            if resp.status_code != 200 or not resp.text:
                continue
            soup = BeautifulSoup(resp.text, "html.parser")
            for form in soup.find_all("form"):
                fields = [str(i.get("name")) for i in form.find_all(["input", "select"]) if i.get("name")]
                if fields:
                    detected_forms.append(
                        {
                            "page": path,
                            "action": str(form.get("action") or path),
                            "method": str(form.get("method") or "POST").upper(),
                            "fields": fields[:20],
                        }
                    )
        return {
            "ok": False,
            "appliedOnRouter": False,
            "requiresManualFields": True,
            "mac": norm_mac,
            "action": action,
            "detectedForms": detected_forms,
            "message": (
                f"Authenticated with {config.router_ip}, but could not read AOT5222ZY FltMacMode state. "
                "Please retry in a moment."
            ),
        }

    band_results: List[Dict[str, Any]] = []
    any_verified = False

    for band_cfg, current_mode, current_entries in supported_states:
        band_name = str(band_cfg["band"])
        auth_url = urljoin(config.base_url + "/", band_cfg["auth_path"].lstrip("/"))
        post_headers = {
            "Referer": auth_url,
            "Origin": config.base_url,
            "Content-Type": "application/x-www-form-urlencoded",
        }

        try:
            if is_blocking:
                # 1. Switch mode from Disable ('0') to Deny ('1') first if needed
                if current_mode != "1":
                    session.post(
                        auth_url,
                        data={
                            "saveflag": "1",
                            "wlFltMacMode": "1",
                            "wlSsidIdx": ssid_idx,
                            "wlanWEPFlag": "1",
                            "disableWPS": "1",
                        },
                        headers=post_headers,
                        timeout=config.timeout,
                    )
                # 2. Add MAC to Deny list if not already present
                if norm_mac not in current_entries:
                    session.post(
                        auth_url,
                        data={
                            "saveflag": "1",
                            "wlanWEPFlag": "3",
                            "MACAddr": norm_mac,
                            "wlSsidIdx": ssid_idx,
                        },
                        headers=post_headers,
                        timeout=config.timeout,
                    )
                # 3. Re-read router state to verify the change took effect
                verify_mode, verify_entries = _read_band_mac_filter_state(
                    session, config, band_cfg, ssid_idx=ssid_idx
                )
                ok_band = verify_mode == "1" and norm_mac in verify_entries
                if ok_band:
                    any_verified = True
                band_results.append(
                    {
                        "band": band_name,
                        "mode": verify_mode,
                        "verified": ok_band,
                        "blockedCount": len(verify_entries),
                    }
                )
            else:
                # Unblock / Resume: remove MAC if present
                if norm_mac in current_entries:
                    del_payload: Dict[str, str] = {
                        "saveflag": "1",
                        "delMAC": current_entries[norm_mac],
                        "wlanWEPFlag": "4",
                        "wlSsidIdx": ssid_idx,
                        "disableWPS": "1",
                    }
                    if band_cfg.get("include_empty_on_del"):
                        del_payload["empty"] = ""
                    session.post(
                        auth_url,
                        data=del_payload,
                        headers=post_headers,
                        timeout=config.timeout,
                    )
                verify_mode, verify_entries = _read_band_mac_filter_state(
                    session, config, band_cfg, ssid_idx=ssid_idx
                )
                # Auto-disable Deny filter when the list is completely empty
                if verify_mode == "1" and len(verify_entries) == 0:
                    session.post(
                        auth_url,
                        data={
                            "saveflag": "1",
                            "wlFltMacMode": "0",
                            "wlSsidIdx": ssid_idx,
                            "wlanWEPFlag": "1",
                            "disableWPS": "1",
                        },
                        headers=post_headers,
                        timeout=config.timeout,
                    )
                    verify_mode, verify_entries = _read_band_mac_filter_state(
                        session, config, band_cfg, ssid_idx=ssid_idx
                    )
                ok_band = norm_mac not in verify_entries
                if ok_band:
                    any_verified = True
                band_results.append(
                    {
                        "band": band_name,
                        "mode": verify_mode,
                        "verified": ok_band,
                        "blockedCount": len(verify_entries),
                    }
                )
        except Exception as exc:
            band_results.append(
                {
                    "band": band_name,
                    "verified": False,
                    "error": str(exc),
                }
            )

    all_verified = all(bool(r.get("verified")) for r in band_results)
    summary_parts = [
        f"{r['band']}: {'OK' if r.get('verified') else 'Failed'} (mode={r.get('mode')}, blocked={r.get('blockedCount', '?')})"
        for r in band_results
    ]
    verb = "blocked on" if is_blocking else "unblocked on"
    return {
        "ok": any_verified,
        "appliedOnRouter": any_verified,
        "requiresManualFields": False,
        "mac": norm_mac,
        "action": action,
        "bands": band_results,
        "message": (
            f"{norm_mac} {verb} router ({'; '.join(summary_parts)})."
            if all_verified
            else f"Partial/unverified update for {norm_mac} ({'; '.join(summary_parts)})."
        ),
    }


def extract_lockout_seconds_from_message(message: str) -> int:
    """Parse remaining lockout seconds from a router status message (0 if none)."""
    if not message:
        return 0
    m = re.search(r"(\d{1,4})\s*(?:s|sec|second)", message, re.IGNORECASE)
    if m and "lock" in message.lower():
        return int(m.group(1))
    return 0


def reboot_router(config: RouterConfig) -> Dict[str, Any]:
    """Best-effort router reboot after authentication; never fakes success."""
    if not config.password:
        return {
            "ok": False,
            "appliedOnRouter": False,
            "message": "Router credentials are not configured. Set them in Settings first.",
        }
    session, auth_url, msg, _ = _login_with_requests(config)
    if session is None:
        return {
            "ok": False,
            "appliedOnRouter": False,
            "message": msg or "Router login failed — reboot was not sent.",
        }
    try:
        candidates = ["/cgi-bin/tools_system.asp", "/cgi-bin/reboot.cgi", "/cgi-bin/sys_reboot.cgi"]
        for path in candidates:
            url = urljoin(config.base_url + "/", path.lstrip("/"))
            try:
                resp = session.get(url, timeout=config.timeout)
                if resp.status_code != 200:
                    continue
                soup = BeautifulSoup(resp.text, "html.parser")
                for form in soup.find_all("form"):
                    action = form.get("action") or path
                    payload: Dict[str, str] = {}
                    has_reboot = False
                    for inp in form.find_all("input"):
                        name = inp.get("name")
                        if not name:
                            continue
                        val = inp.get("value") or ""
                        if "reboot" in name.lower() or "restart" in name.lower() or "reboot" in val.lower():
                            has_reboot = True
                        payload[name] = val
                    if has_reboot:
                        target = urljoin(url, action)
                        post_resp = session.post(target, data=payload, timeout=config.timeout)
                        if post_resp.status_code in (200, 302):
                            return {
                                "ok": True,
                                "appliedOnRouter": True,
                                "message": f"Reboot command submitted via {path}. The router may take 60–90 seconds to come back online.",
                            }
            except Exception:
                continue
        return {
            "ok": False,
            "appliedOnRouter": False,
            "message": "Authenticated with router, but no supported reboot form was detected on this firmware. Reboot manually from the router web UI.",
        }
    finally:
        session.close()


# ── Wi-Fi SSID & Password Inspection / Reading / Updating ──────────────────────

CANDIDATE_WLAN_SETTINGS_PATHS = [
    "/cgi-bin/wlan_General.cgi",
    "/cgi-bin/wlan_basic.cgi",
    "/cgi-bin/wlan_setting.cgi",
    "/cgi-bin/wlan_security.cgi",
    "/cgi-bin/wlan_ssid.cgi",
    "/cgi-bin/wlan_config.cgi",
    "/cgi-bin/wlan_general.cgi",
    "/cgi-bin/wlan5_General.cgi",
    "/cgi-bin/wlan5_basic.cgi",
    "/cgi-bin/wlan5_setting.cgi",
    "/cgi-bin/wlan5_security.cgi",
    "/cgi-bin/wlan5_ssid.cgi",
    "/cgi-bin/wlan5_config.cgi",
    "/cgi-bin/wlan5_general.cgi",
    "/cgi-bin/wl_basic.asp",
    "/cgi-bin/wifi_settings.cgi",
    "/cgi-bin/pages/network/homeNetworking/wireless/general",
]

_SSID_INPUT_RE = re.compile(
    r"(?:^|_|\b)(?:wl\d*_?ssid\d*|wlan\d*_?ssid\d*|ssid_?name|wifi_?name|wireless_?name)(?:$|_|\b)",
    re.IGNORECASE,
)
_SSID_EXCLUDE_RE = re.compile(
    r"(ssididx|idx|index|hidden|hide|broadcast|enable|isolate|mac|guest|count|max|list|table)",
    re.IGNORECASE,
)
_PSK_INPUT_RE = re.compile(
    r"(wpapsk|wpa_?psk|psk_?key|pre_?shared|passphrase|wifi_?pass|wlan_?pass|wl\d*_?psk|security_?key|wl\d*_?wpa_?key)",
    re.IGNORECASE,
)
_PSK_EXCLUDE_RE = re.compile(
    r"(rekey|interval|index|idx|len|length|mode|type|enable|disable|mac|login|admin|confirm|check|format|algo|cipher)",
    re.IGNORECASE,
)
_SECURITY_FIELD_RE = re.compile(r"(authmode|secmode|security|wpa_?mode|encrypt|wl\d*_?auth)", re.IGNORECASE)


def _infer_wlan_band(path: str, html: str = "") -> str:
    low_path = path.lower()
    if "wlan5" in low_path or "5g" in low_path or "5ghz" in low_path:
        return "5GHz"
    if "wlan_" in low_path or "2.4" in low_path or "24g" in low_path or "2g" in low_path:
        return "2.4GHz"
    low_html = html[:2000].lower()
    if "5ghz" in low_html or "5 ghz" in low_html:
        return "5GHz"
    if "2.4ghz" in low_html or "2.4 ghz" in low_html:
        return "2.4GHz"
    return "Primary"


def _extract_form_payload(form: Any) -> Dict[str, str]:
    """Snapshot all active inputs/selects inside a BeautifulSoup <form> without mutating defaults."""
    payload: Dict[str, str] = {}
    for el in form.find_all(["input", "select", "textarea"]):
        name = el.get("name")
        if not name:
            continue
        if el.name == "input":
            itype = (el.get("type") or "text").lower()
            if itype in ("button", "reset", "submit", "image", "file"):
                continue
            if itype in ("checkbox", "radio"):
                if el.has_attr("checked"):
                    payload[name] = str(el.get("value") or "on")
                continue
            payload[name] = str(el.get("value") or "")
        elif el.name == "select":
            selected_opt = el.find("option", attrs={"selected": True})
            if selected_opt is None:
                selected_opt = el.find("option")
            if selected_opt is not None:
                payload[name] = str(selected_opt.get("value") or selected_opt.get_text(strip=True))
        elif el.name == "textarea":
            payload[name] = el.get_text() or ""
    return payload


def _parse_wifi_settings_page(html: str, page_path: str, ssid_idx: str = "0") -> Optional[Dict[str, Any]]:
    """Inspect one wireless CGI HTML page for real SSID, password, security mode, and update form."""
    if not html:
        return None
    soup = BeautifulSoup(html, "html.parser")
    band = _infer_wlan_band(page_path, html)

    ssid_value: Optional[str] = None
    password_value: Optional[str] = None
    security_value: Optional[str] = None
    best_form: Optional[Dict[str, Any]] = None

    for form in soup.find_all("form"):
        ssid_field: Optional[str] = None
        ssid_val: Optional[str] = None
        psk_field: Optional[str] = None
        psk_val: Optional[str] = None
        sec_val: Optional[str] = None

        for el in form.find_all(["input", "select"]):
            name = str(el.get("name") or "")
            el_id = str(el.get("id") or "")
            ident = f"{name} {el_id}".strip()
            if not name:
                continue

            if el.name == "input":
                itype = (el.get("type") or "text").lower()
                if itype == "hidden":
                    continue
                val = str(el.get("value") or "")
                if (
                    ssid_field is None
                    and itype in ("text", "search")
                    and _SSID_INPUT_RE.search(ident)
                    and not _SSID_EXCLUDE_RE.search(ident)
                ):
                    ssid_field = name
                    ssid_val = val.strip() or None
                elif (
                    psk_field is None
                    and itype in ("password", "text")
                    and _PSK_INPUT_RE.search(ident)
                    and not _PSK_EXCLUDE_RE.search(ident)
                ):
                    psk_field = name
                    psk_val = val if val else None
            elif el.name == "select" and sec_val is None and _SECURITY_FIELD_RE.search(ident):
                sel_opt = el.find("option", attrs={"selected": True}) or el.find("option")
                if sel_opt is not None:
                    sec_val = sel_opt.get_text(" ", strip=True) or sel_opt.get("value")

        if ssid_field or psk_field:
            if ssid_val and not ssid_value:
                ssid_value = ssid_val
            if psk_val and not password_value:
                password_value = psk_val
            if sec_val and not security_value:
                security_value = str(sec_val)
            score = (2 if ssid_field else 0) + (2 if psk_field else 0) + (1 if ssid_val else 0)
            if best_form is None or score > best_form["_score"]:
                best_form = {
                    "_score": score,
                    "action": str(form.get("action") or page_path),
                    "method": str(form.get("method") or "POST").upper(),
                    "ssidField": ssid_field,
                    "passwordField": psk_field,
                    "payload": _extract_form_payload(form),
                    "fields": [
                        str(el.get("name"))
                        for el in form.find_all(["input", "select"])
                        if el.get("name")
                    ],
                }

    # JS fallback (read-only) if the router populates SSID/PSK via script vars
    if not ssid_value:
        info = _extract_router_info(html, ssid_idx=ssid_idx)
        ssid_value = info.get("ssid")
    if password_value is None:
        js_psk = re.search(
            r"""\b(?:var\s+)?(?:wl\d*_?wpa_?psk|pre_?shared_?key|passphrase)\s*[:=]\s*['"]([^'"]{1,64})['"]""",
            html,
            re.IGNORECASE,
        )
        if js_psk:
            password_value = js_psk.group(1)

    if not ssid_value and password_value is None and best_form is None:
        return None

    clean_form = None
    if best_form:
        clean_form = {k: v for k, v in best_form.items() if k != "_score"}

    return {
        "band": band,
        "page": page_path,
        "ssid": ssid_value,
        "password": password_value,
        "passwordReadable": password_value is not None,
        "security": security_value,
        "canUpdate": bool(clean_form and (clean_form.get("ssidField") or clean_form.get("passwordField"))),
        "form": clean_form,
    }


def _discover_wlan_settings_paths(session: requests.Session, config: RouterConfig) -> List[str]:
    paths: List[str] = list(CANDIDATE_WLAN_SETTINGS_PATHS)
    seen = set(paths)
    authed_referer = urljoin(config.base_url + "/", "cgi-bin/indexmain.cgi")
    seed_pages = [
        "/cgi-bin/indexmain.cgi",
        "/cgi-bin/wlan_MACAuthentication.cgi",
        "/cgi-bin/wlan5_MACAuthentication.cgi",
    ]
    exclude_re = re.compile(r"(macauth|macfilter|mac_address|staion|station|delete|login|logout|wps)", re.IGNORECASE)
    for seed in seed_pages:
        try:
            resp = session.get(
                urljoin(config.base_url + "/", seed.lstrip("/")),
                headers={"Referer": authed_referer},
                timeout=min(config.timeout, 4),
            )
            if resp.status_code == 200 and resp.text:
                for extra in _discover_cgi_links(resp.text, r"(wlan|wifi|wireless|ssid|security|general|basic)"):
                    if extra not in seen and not exclude_re.search(extra) and len(paths) < 40:
                        seen.add(extra)
                        paths.append(extra)
        except Exception:
            continue
    return paths


def inspect_wifi_settings_pages(config: RouterConfig) -> Dict[str, Any]:
    """Read-only diagnostic endpoint for wireless settings CGI forms (masks password values)."""
    if not config.username or not config.password:
        return {"ok": False, "error": "Router credentials not configured."}

    session = requests.Session()
    session.headers.update(
        {
            "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131.0 Safari/537.36",
            "Referer": config.login_url,
            "Origin": config.base_url,
            "Connection": "close",
        }
    )
    reachable, authenticated, login_msg, _ = _login_with_requests(session, config)
    if not reachable or not authenticated:
        return {"ok": False, "error": login_msg}

    authed_referer = urljoin(config.base_url + "/", "cgi-bin/indexmain.cgi")
    paths = _discover_wlan_settings_paths(session, config)
    pages: Dict[str, Any] = {}
    for path in paths:
        url = urljoin(config.base_url + "/", path.lstrip("/"))
        try:
            resp = session.get(url, headers={"Referer": authed_referer}, timeout=min(config.timeout, 4))
        except Exception:
            continue
        if resp.status_code != 200 or not resp.text:
            continue
        soup = BeautifulSoup(resp.text, "html.parser")
        forms = soup.find_all("form")
        if not forms:
            continue
        parsed_forms = []
        for form in forms:
            controls = []
            for el in form.find_all(["input", "select", "button"]):
                name = str(el.get("name") or "")
                itype = str(el.get("type") or "").lower()
                raw_val = el.get("value")
                is_secret = itype == "password" or bool(_PSK_INPUT_RE.search(f"{name} {el.get('id') or ''}"))
                item: Dict[str, Any] = {
                    "tag": el.name,
                    "name": el.get("name"),
                    "id": el.get("id"),
                    "type": el.get("type"),
                    "value": ("(set)" if raw_val else "(empty)") if is_secret else raw_val,
                    "checked": el.has_attr("checked"),
                }
                if el.name == "select":
                    item["options"] = [
                        {
                            "value": opt.get("value"),
                            "text": opt.get_text(" ", strip=True),
                            "selected": opt.has_attr("selected"),
                        }
                        for opt in el.find_all("option")[:12]
                    ]
                controls.append(item)
            parsed_forms.append(
                {
                    "action": form.get("action"),
                    "method": form.get("method"),
                    "onSubmit": form.get("onsubmit"),
                    "controls": controls,
                }
            )
        pages[path] = {
            "status": resp.status_code,
            "forms": parsed_forms,
            "links": _discover_cgi_links(resp.text, r"(wlan|wifi|wireless|ssid|security|general|basic)"),
        }
    return {"ok": True, "pages": pages, "probedCount": len(paths)}


def _collect_wifi_band_entries(
    session: requests.Session, config: RouterConfig
) -> Tuple[List[Dict[str, Any]], List[str]]:
    authed_referer = urljoin(config.base_url + "/", "cgi-bin/indexmain.cgi")
    paths = _discover_wlan_settings_paths(session, config)
    by_band: Dict[str, Dict[str, Any]] = {}
    warnings: List[str] = []

    for path in paths:
        url = urljoin(config.base_url + "/", path.lstrip("/"))
        try:
            resp = session.get(url, headers={"Referer": authed_referer}, timeout=min(config.timeout, 4))
        except Exception:
            continue
        if resp.status_code != 200 or not resp.text:
            continue
        parsed = _parse_wifi_settings_page(resp.text, path, ssid_idx="0")
        if not parsed:
            continue
        band = str(parsed["band"])
        existing = by_band.get(band)
        if existing is None:
            by_band[band] = parsed
        else:
            # Prefer a form exposing both SSID and password over a partial page
            def _score(entry: Dict[str, Any]) -> int:
                f = entry.get("form") or {}
                return (
                    (2 if f.get("ssidField") else 0)
                    + (3 if f.get("passwordField") else 0)
                    + (1 if entry.get("ssid") else 0)
                    + (1 if entry.get("passwordReadable") else 0)
                )
            if _score(parsed) > _score(existing):
                by_band[band] = parsed

    # Fallback: read primary SSID from MAC auth dropdowns if wireless settings pages didn't expose it
    for band_cfg in _MAC_AUTH_BANDS:
        band = str(band_cfg["band"])
        if band in by_band and by_band[band].get("ssid"):
            continue
        info_out: Dict[str, Optional[str]] = {}
        try:
            _read_band_mac_filter_state(session, config, band_cfg, ssid_idx="0", router_info_out=info_out)
        except Exception:
            pass
        ssid = info_out.get("ssid")
        if ssid:
            if band in by_band:
                by_band[band]["ssid"] = ssid
            else:
                by_band[band] = {
                    "band": band,
                    "page": str(band_cfg["auth_path"]),
                    "ssid": ssid,
                    "password": None,
                    "passwordReadable": False,
                    "security": None,
                    "canUpdate": False,
                    "form": None,
                }

    entries = [by_band[k] for k in ("2.4GHz", "5GHz", "Primary") if k in by_band]
    if not entries:
        warnings.append("No wireless settings pages matched on this router firmware.")
    return entries, warnings


def read_wifi_settings(config: RouterConfig) -> Dict[str, Any]:
    """Read live Wi-Fi SSID, password (when exposed by router), and update capability."""
    if not config.username or not config.password:
        return {
            "ok": False,
            "authStatus": "auth_required",
            "routerReachable": False,
            "bands": [],
            "warnings": [],
            "message": "Enter router credentials in Settings first to read Wi-Fi name and password.",
        }

    session = requests.Session()
    session.headers.update(
        {
            "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131.0 Safari/537.36",
            "Referer": config.login_url,
            "Origin": config.base_url,
            "Connection": "close",
        }
    )
    reachable, authenticated, login_msg, _ = _login_with_requests(session, config)
    if not reachable or not authenticated:
        return {
            "ok": False,
            "authStatus": "auth_required" if reachable else "unreachable",
            "routerReachable": reachable,
            "bands": [],
            "warnings": [],
            "message": login_msg,
        }

    entries, warnings = _collect_wifi_band_entries(session, config)
    public_bands: List[Dict[str, Any]] = []
    for entry in entries:
        f = entry.get("form")
        public_bands.append(
            {
                "band": entry["band"],
                "page": entry["page"],
                "ssid": entry["ssid"],
                "password": entry["password"],
                "passwordReadable": bool(entry["passwordReadable"]),
                "security": entry["security"],
                "canUpdate": bool(entry["canUpdate"]),
                "hasSsidField": bool(f and f.get("ssidField")),
                "hasPasswordField": bool(f and f.get("passwordField")),
                "formAction": f.get("action") if f else None,
            }
        )

    any_readable_pw = any(b["passwordReadable"] for b in public_bands)
    any_updatable = any(b["canUpdate"] for b in public_bands)
    if not public_bands:
        msg = "Authenticated with router, but no Wi-Fi settings page could be read."
    elif any_readable_pw and any_updatable:
        msg = f"Loaded Wi-Fi settings for {len(public_bands)} band(s)."
    elif not any_readable_pw:
        msg = "Loaded Wi-Fi name from router. Password was not exposed on the detected pages — check /api/router/wifi-forms if your firmware hides it."
    else:
        msg = "Loaded Wi-Fi settings (read-only on this firmware)."

    return {
        "ok": bool(public_bands),
        "authStatus": "authenticated",
        "routerReachable": True,
        "bands": public_bands,
        "warnings": warnings,
        "message": msg,
    }


def update_wifi_settings(
    config: RouterConfig,
    new_ssid: Optional[str] = None,
    new_password: Optional[str] = None,
    target_band: str = "all",
) -> Dict[str, Any]:
    """Safely update Wi-Fi SSID and/or WPA password on detected router forms and verify.

    Never fabricates success or sends guessed payloads when form fields are absent.
    Never logs or returns plaintext passwords in messages.
    """
    ssid_clean = new_ssid.strip() if new_ssid is not None and new_ssid.strip() else None
    pw_clean = new_password if new_password else None

    if not ssid_clean and not pw_clean:
        return {"ok": False, "appliedOnRouter": False, "requiresManualFields": False, "message": "Provide a new Wi-Fi name or password."}
    if ssid_clean is not None and not (1 <= len(ssid_clean.encode("utf-8")) <= 32):
        return {"ok": False, "appliedOnRouter": False, "requiresManualFields": False, "message": "Wi-Fi name (SSID) must be 1 to 32 bytes."}
    if pw_clean is not None:
        if not (8 <= len(pw_clean) <= 63):
            return {"ok": False, "appliedOnRouter": False, "requiresManualFields": False, "message": "Wi-Fi password must be 8 to 63 characters (WPA2/WPA3)."}
        if any(ord(ch) < 32 or ord(ch) > 126 for ch in pw_clean):
            return {"ok": False, "appliedOnRouter": False, "requiresManualFields": False, "message": "Wi-Fi password must contain printable ASCII characters only."}

    if not config.username or not config.password:
        return {"ok": False, "appliedOnRouter": False, "requiresManualFields": False, "message": "Router credentials are not configured."}

    session = requests.Session()
    session.headers.update(
        {
            "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131.0 Safari/537.36",
            "Referer": config.login_url,
            "Origin": config.base_url,
            "Connection": "close",
        }
    )
    reachable, authenticated, login_msg, _ = _login_with_requests(session, config)
    if not reachable or not authenticated:
        return {"ok": False, "appliedOnRouter": False, "requiresManualFields": False, "message": login_msg}

    entries, _ = _collect_wifi_band_entries(session, config)
    if target_band in ("2.4GHz", "5GHz"):
        targets = [e for e in entries if e["band"] == target_band]
    else:
        targets = entries

    updatable_targets = []
    for e in targets:
        f = e.get("form")
        if not f:
            continue
        if ssid_clean is not None and not f.get("ssidField"):
            continue
        if pw_clean is not None and not f.get("passwordField"):
            continue
        updatable_targets.append(e)

    if not updatable_targets:
        return {
            "ok": False,
            "appliedOnRouter": False,
            "requiresManualFields": True,
            "message": (
                "No writable Wi-Fi settings form matching the requested fields was detected on this firmware. "
                "Inspect /api/router/wifi-forms or update directly in the router admin page."
            ),
            "bands": [],
        }

    results: List[Dict[str, Any]] = []
    any_verified = False
    for entry in updatable_targets:
        band = str(entry["band"])
        page_path = str(entry["page"])
        page_url = urljoin(config.base_url + "/", page_path.lstrip("/"))
        form = entry["form"]
        action_url = urljoin(page_url, str(form["action"]))
        payload = dict(form["payload"])
        if ssid_clean is not None and form.get("ssidField"):
            payload[str(form["ssidField"])] = ssid_clean
        if pw_clean is not None and form.get("passwordField"):
            payload[str(form["passwordField"])] = pw_clean

        try:
            method = str(form.get("method") or "POST").upper()
            if method == "GET":
                resp = session.get(action_url, params=payload, headers={"Referer": page_url}, timeout=config.timeout)
            else:
                resp = session.post(
                    action_url,
                    data=payload,
                    headers={"Referer": page_url, "Origin": config.base_url},
                    timeout=config.timeout,
                    allow_redirects=True,
                )
            if resp.status_code not in (200, 302, 303):
                results.append({"band": band, "verified": False, "error": f"HTTP {resp.status_code}"})
                continue

            # Re-read the router page to confirm the change actually persisted
            verify_resp = session.get(page_url, headers={"Referer": page_url}, timeout=min(config.timeout, 5))
            verified = False
            if verify_resp.status_code == 200 and verify_resp.text:
                after = _parse_wifi_settings_page(verify_resp.text, page_path, ssid_idx="0")
                if after:
                    ssid_ok = ssid_clean is None or (after.get("ssid") == ssid_clean)
                    pw_ok = pw_clean is None or (
                        (not after.get("passwordReadable")) or after.get("password") == pw_clean
                    )
                    verified = ssid_ok and pw_ok
            if verified:
                any_verified = True
            results.append({"band": band, "page": page_path, "verified": verified})
        except Exception as exc:
            results.append({"band": band, "page": page_path, "verified": False, "error": str(exc)})

    all_ok = bool(results) and all(bool(r.get("verified")) for r in results)
    summary = ", ".join(
        f"{r['band']}: {'updated' if r.get('verified') else 'unverified'}"
        for r in results
    )
    return {
        "ok": any_verified,
        "appliedOnRouter": any_verified,
        "requiresManualFields": False,
        "bands": results,
        "message": (
            f"Wi-Fi settings updated ({summary}). Connected devices may reconnect."
            if all_ok
            else f"Wi-Fi update submitted ({summary}). Verify in the router UI if a band did not confirm."
        ),
    }

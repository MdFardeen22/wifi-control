"""Local subnet ARP discovery and MAC vendor resolution (real data only)."""

from __future__ import annotations

import importlib.util
import ipaddress
import platform
import random
import re
import socket
import struct
import subprocess
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from typing import Dict, List, Optional, Tuple

import requests

try:
    from mac_vendor_lookup import MacLookup  # type: ignore
except ImportError:
    MacLookup = None  # type: ignore

MAC_PATTERN = re.compile(r"(?:[0-9a-fA-F]{1,2}[:-]){5}[0-9a-fA-F]{1,2}")
IP_PATTERN = re.compile(r"\b(?:\d{1,3}\.){3}\d{1,3}\b")

_mac_lookup_instance: Optional[object] = None
_mac_lookup_failed = False
_oui_http_cache: Dict[str, Optional[str]] = {}
_oui_persist_cb = None  # type: ignore[var-annotated]


def configure_oui_cache(initial: Dict[str, Optional[str]], persist_cb: object = None) -> None:
    """Seed persistent OUI cache from SQLite and register write-through callback."""
    global _oui_persist_cb
    _oui_http_cache.update(initial)
    _oui_persist_cb = persist_cb

# Known hostname token -> canonical brand mapping (used strictly on real hostnames)
_HOSTNAME_BRAND_RULES: List[Tuple[Tuple[str, ...], str]] = [
    (("iphone", "ipad", "ipod", "macbook", "imac", "mac-mini", "macmini", "macstudio", "appletv", "apple-tv", "applewatch", "airpods", "homepod", "apple"), "Apple"),
    (("realme", "narzo"), "Realme"),
    (("redmi", "xiaomi", "poco", "mi-phone", "mi-tv", "mi-box", "mi11", "mi12", "mi13", "mi14", "mi15"), "Xiaomi"),
    (("oneplus", "nord-", "nord2", "nord3", "nord4"), "OnePlus"),
    (("samsung", "galaxy", "tizen"), "Samsung"),
    (("pixel", "chromecast", "google-home", "nest-"), "Google"),
    (("oppo",), "Oppo"),
    (("vivo", "iqoo"), "Vivo"),
    (("nothing-phone", "nothing", "cmf-phone", "cmf-"), "Nothing"),
    (("motorola", "moto-g", "moto-e", "moto-", "edge-"), "Motorola"),
    (("infinix",), "Infinix"),
    (("tecno",), "TECNO"),
    (("itel",), "itel"),
    (("lava-",), "Lava"),
    (("lenovo", "thinkpad", "ideapad", "legion"), "Lenovo"),
    (("dell", "inspiron", "xps", "latitude"), "Dell"),
    (("asus", "zenbook", "vivobook", "rog-"), "ASUS"),
    (("acer", "nitro-", "predator"), "Acer"),
    (("hp-", "elitebook", "pavilion", "envy-", "spectre"), "HP"),
    (("playstation", "ps5", "ps4", "bravia", "sony"), "Sony"),
    (("xbox", "surface", "microsoft"), "Microsoft"),
    (("firetv", "fire-tv", "firestick", "kindle", "echo-", "alexa"), "Amazon"),
    (("nokia",), "Nokia"),
    (("zyxel",), "Zyxel"),
    (("sercomm",), "Sercomm"),
    (("mitrastar",), "MitraStar"),
    (("huawei", "honor"), "Huawei"),
    (("zte",), "ZTE"),
    (("tp-link", "tplink", "archer", "deco-", "tapo"), "TP-Link"),
    (("netgear", "orbi"), "Netgear"),
    (("d-link", "dlink"), "D-Link"),
    (("lgwebos", "lg-tv", "webos"), "LG"),
    (("raspberrypi", "raspberry"), "Raspberry Pi"),
    (("espressif", "esp32", "esp8266"), "Espressif"),
    (("epson",), "Epson"),
    (("canon",), "Canon"),
    (("brother",), "Brother"),
    (("roku",), "Roku"),
    (("ring-",), "Ring"),
    (("wyze",), "Wyze"),
    (("tuya",), "Tuya"),
]

# Standard OEM model-code prefixes reported as DHCP/mDNS hostnames by phones/tablets
_HOSTNAME_MODEL_REGEX_BRANDS: List[Tuple[re.Pattern[str], str, str]] = [
    (re.compile(r"^v2\d{3}[a-z]?$", re.IGNORECASE), "Vivo", "phone"),
    (re.compile(r"^i2\d{3}[a-z]?$", re.IGNORECASE), "Vivo", "phone"),
    (re.compile(r"^sm-[a-z]\d{3}", re.IGNORECASE), "Samsung", "phone"),
    (re.compile(r"^cph\d{4}[a-z]?$", re.IGNORECASE), "Oppo", "phone"),
    (re.compile(r"^rmx\d{4}[a-z]?$", re.IGNORECASE), "Realme", "phone"),
    (re.compile(r"^rmp\d{4}[a-z]?$", re.IGNORECASE), "Realme", "phone"),
    (re.compile(r"^2[2-6]\d{2}[a-z0-9]{3,6}[a-z]?$", re.IGNORECASE), "Xiaomi", "phone"),
    (re.compile(r"^m2\d{3}[a-z0-9]{2,5}$", re.IGNORECASE), "Xiaomi", "phone"),
    (re.compile(r"^moto[-_ ]?[ge]\d", re.IGNORECASE), "Motorola", "phone"),
    (re.compile(r"^xt\d{4}", re.IGNORECASE), "Motorola", "phone"),
    (re.compile(r"^pixel[-_ ]?\d", re.IGNORECASE), "Google", "phone"),
    (re.compile(r"^a(?:0\d{2}|142)$", re.IGNORECASE), "Nothing", "phone"),
]

# Clean legal suffixes from full IEEE OUI organization strings for crisp brand display
_LEGAL_SUFFIX_RE = re.compile(
    r",?\s*\b(incorporated|inc\.?|corporation|corp\.?|company|co\.?,?\s*ltd\.?|ltd\.?|limited|llc|gmbh|s\.a\.|s\.p\.a\.|pte\.?|pvt\.?|holdings?|technologies|technology|communications?|electronics?|semiconductor|telecommunications?|telecom|group|international)\b\.?",
    re.IGNORECASE,
)


def is_scapy_installed() -> bool:
    return importlib.util.find_spec("scapy") is not None


def is_mac_lookup_installed() -> bool:
    return MacLookup is not None


def normalize_mac(mac: str) -> str:
    """Normalize MAC addresses (including macOS shortened octets like 0:a:1b:...) to XX:XX:XX:XX:XX:XX."""
    parts = re.split(r"[:-]", mac.strip())
    if len(parts) != 6:
        return mac.strip().upper()
    return ":".join(part.zfill(2).upper() for part in parts)


def is_valid_mac(mac: str) -> bool:
    return bool(re.fullmatch(r"([0-9A-F]{2}:){5}[0-9A-F]{2}", normalize_mac(mac)))


def is_randomized_mac(mac: str) -> bool:
    """Check IEEE 802 locally-administered address bit (common for iOS/Android private Wi-Fi)."""
    norm = normalize_mac(mac)
    try:
        first_octet = int(norm.split(":")[0], 16)
    except (ValueError, IndexError):
        return False
    # Exclude broadcast FF:FF:FF:FF:FF:FF and multicast addresses
    if norm == "FF:FF:FF:FF:FF:FF" or (first_octet & 0x01) != 0:
        return False
    return (first_octet & 0x02) != 0


def _get_mac_lookup() -> Optional[object]:
    global _mac_lookup_instance, _mac_lookup_failed
    if _mac_lookup_failed or MacLookup is None:
        return None
    if _mac_lookup_instance is None:
        try:
            _mac_lookup_instance = MacLookup()
        except Exception:
            _mac_lookup_failed = True
            return None
    return _mac_lookup_instance


def _lookup_oui_online(mac: str) -> Optional[str]:
    """Query public IEEE OUI registry once per OUI prefix (SQLite + RAM cached)."""
    prefix = ":".join(normalize_mac(mac).split(":")[:3])
    if prefix in _oui_http_cache:
        return _oui_http_cache[prefix]
    try:
        resp = requests.get(
            f"https://api.macvendors.com/{normalize_mac(mac)}",
            timeout=2.5,
            headers={"User-Agent": "WifiAdminLocal/1.0"},
        )
        if resp.status_code == 200:
            vendor = resp.text.strip()
            if vendor and "not found" not in vendor.lower() and "errors" not in vendor.lower():
                _oui_http_cache[prefix] = vendor
                if callable(_oui_persist_cb):
                    try:
                        _oui_persist_cb(prefix, vendor)
                    except Exception:
                        pass
                return vendor
        if resp.status_code == 404:
            _oui_http_cache[prefix] = None
            if callable(_oui_persist_cb):
                try:
                    _oui_persist_cb(prefix, None)
                except Exception:
                    pass
            return None
    except Exception:
        return None
    return None


def _short_brand_from_vendor(vendor: str) -> str:
    """Turn a legal IEEE OUI organization string into a concise brand name."""
    cleaned = _LEGAL_SUFFIX_RE.sub("", vendor).strip(" ,.-")
    # Preserve concise well-known names; otherwise keep first cleaned phrase
    if not cleaned:
        return vendor.strip()
    return cleaned.split(",")[0].strip()


def resolve_brand(mac: str, hostname: Optional[str], vendor: str) -> Tuple[str, str]:
    """Return (brand, brand_source) where brand_source is 'oui' | 'hostname' | 'unknown'."""
    if vendor not in ("Unknown Vendor", "Private / Randomized MAC", "Broadcast / Invalid", ""):
        return _short_brand_from_vendor(vendor), "oui"

    if hostname:
        lower = hostname.lower().strip()
        for tokens, brand in _HOSTNAME_BRAND_RULES:
            if any(tok in lower for tok in tokens):
                return brand, "hostname"
        for pattern, brand, _ in _HOSTNAME_MODEL_REGEX_BRANDS:
            if pattern.search(lower):
                return brand, "hostname"

    return "Unknown", "unknown"


def lookup_vendor(mac: str) -> str:
    """Resolve hardware vendor from OUI database (local first, cached online fallback)."""
    norm = normalize_mac(mac)
    if norm in ("FF:FF:FF:FF:FF:FF", "00:00:00:00:00:00"):
        return "Broadcast / Invalid"

    if is_randomized_mac(norm):
        return "Private / Randomized MAC"

    lookup = _get_mac_lookup()
    if lookup is not None:
        try:
            vendor = lookup.lookup(norm)  # type: ignore[attr-defined]
            if vendor and isinstance(vendor, str):
                return vendor.strip()
        except Exception:
            pass

    online_vendor = _lookup_oui_online(norm)
    if online_vendor:
        return online_vendor

    return "Unknown Vendor"


def infer_device_type(name: Optional[str], vendor: Optional[str]) -> str:
    """Classify icon category from real hostname/vendor text."""
    raw_name = (name or "").strip()
    if raw_name:
        for pattern, _, dtype in _HOSTNAME_MODEL_REGEX_BRANDS:
            if pattern.search(raw_name):
                return dtype
    text = f"{raw_name} {vendor or ''}".lower()
    if any(k in text for k in ("iphone", "android", "pixel", "oneplus", "galaxy", "redmi", "xiaomi", "oppo", "vivo", "realme", "nothing", "phone", "mobile")):
        return "phone"
    if any(k in text for k in ("macbook", "laptop", "thinkpad", "dell", "lenovo", "hp ", "asus", "acer", "desktop", "imac", "intel", "windows", "pc", "ubuntu")):
        return "laptop"
    if any(k in text for k in ("bravia", "smarttv", "tv", "roku", "firetv", "fire stick", "chromecast", "appletv", "lgwebos", "samsung tv", "tizen")):
        return "tv"
    if any(k in text for k in ("playstation", "ps4", "ps5", "xbox", "nintendo", "switch")):
        return "console"
    if any(k in text for k in ("echo", "alexa", "nest", "homepod", "tuya", "esp", "iot", "plug", "bulb", "camera", "ring", "wyze", "printer", "epson", "canon")):
        return "iot"
    if any(k in text for k in ("router", "gateway", "zyxel", "nokia", "huawei", "zte", "sercomm", "mitrastar", "airtel", "tp-link", "netgear")):
        return "router"
    return "unknown"


def _read_dns_name(packet: bytes, offset: int) -> Tuple[Optional[str], int]:
    """Decode an RFC 1035 DNS name (with compression pointer support and loop guard)."""
    labels: List[str] = []
    pos = offset
    next_offset = offset
    jumped = False
    jumps = 0
    packet_len = len(packet)

    while pos < packet_len:
        length = packet[pos]
        if length == 0:
            if not jumped:
                next_offset = pos + 1
            break
        if (length & 0xC0) == 0xC0:
            if pos + 1 >= packet_len or jumps >= 10:
                return None, packet_len
            pointer = ((length & 0x3F) << 8) | packet[pos + 1]
            if not jumped:
                next_offset = pos + 2
            pos = pointer
            jumped = True
            jumps += 1
            continue
        pos += 1
        if pos + length > packet_len:
            return None, packet_len
        labels.append(packet[pos : pos + length].decode("utf-8", errors="ignore"))
        pos += length
        if not jumped:
            next_offset = pos

    name = ".".join(part for part in labels if part).strip().rstrip(".")
    return (name or None), next_offset


def _reverse_dns_ptr_via_gateway(ip: str, gateway_ip: str, timeout: float = 0.6) -> Optional[str]:
    """Send a direct UDP DNS PTR query to the local router (recovers single-label iOS names dropped by mDNSResponder)."""
    try:
        ip_obj = ipaddress.IPv4Address(ip)
        gw_obj = ipaddress.IPv4Address(gateway_ip)
    except ValueError:
        return None

    tx_id = random.randint(0, 65535)
    header = struct.pack("!HHHHHH", tx_id, 0x0100, 1, 0, 0, 0)
    labels = list(reversed(str(ip_obj).split("."))) + ["in-addr", "arpa"]
    qname = b"".join(bytes([len(part)]) + part.encode("ascii") for part in labels) + b"\x00"
    question = qname + struct.pack("!HH", 12, 1)  # PTR, IN
    query = header + question

    sock: Optional[socket.socket] = None
    try:
        sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        sock.settimeout(timeout)
        sock.sendto(query, (str(gw_obj), 53))
        response, _ = sock.recvfrom(1500)
    except Exception:
        return None
    finally:
        if sock is not None:
            sock.close()

    if len(response) < 12:
        return None
    resp_id, flags, qdcount, ancount, _, _ = struct.unpack("!HHHHHH", response[:12])
    if resp_id != tx_id or (flags & 0x000F) != 0 or ancount == 0:
        return None

    offset = 12
    for _ in range(qdcount):
        _, offset = _read_dns_name(response, offset)
        offset += 4
        if offset > len(response):
            return None

    for _ in range(ancount):
        _, offset = _read_dns_name(response, offset)
        if offset + 10 > len(response):
            return None
        atype, _aclass, _ttl, rdlength = struct.unpack("!HHIH", response[offset : offset + 10])
        offset += 10
        rdata_end = offset + rdlength
        if rdata_end > len(response):
            return None
        if atype == 12:  # PTR
            ptr_name, _ = _read_dns_name(response, offset)
            if ptr_name and ptr_name != str(ip_obj):
                return ptr_name
        offset = rdata_end
    return None


def _default_gateway_ip(subnet: str, gateway_ip: Optional[str] = None) -> Optional[str]:
    if gateway_ip:
        candidate = gateway_ip.split(":", 1)[0].strip()
        try:
            ipaddress.IPv4Address(candidate)
            return candidate
        except ValueError:
            pass
    try:
        network = _parse_network(subnet)
        first_host = next(network.hosts(), None)
        return str(first_host) if first_host is not None else None
    except Exception:
        return None


def _reverse_mdns_ptr(ip: str, timeout: float = 0.45) -> Optional[str]:
    """Send a multicast mDNS PTR query (224.0.0.251:5353) to recover Bonjour names (.local)."""
    try:
        ip_obj = ipaddress.IPv4Address(ip)
    except ValueError:
        return None

    tx_id = 0
    header = struct.pack("!HHHHHH", tx_id, 0x0000, 1, 0, 0, 0)
    labels = list(reversed(str(ip_obj).split("."))) + ["in-addr", "arpa"]
    qname = b"".join(bytes([len(part)]) + part.encode("ascii") for part in labels) + b"\x00"
    question = qname + struct.pack("!HH", 12, 1)  # PTR, IN
    query = header + question

    sock: Optional[socket.socket] = None
    try:
        sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM, socket.IPPROTO_UDP)
        sock.settimeout(timeout)
        sock.sendto(query, ("224.0.0.251", 5353))
        response, _ = sock.recvfrom(1500)
    except Exception:
        return None
    finally:
        if sock is not None:
            sock.close()

    if len(response) < 12:
        return None
    _, _, qdcount, ancount, _, _ = struct.unpack("!HHHHHH", response[:12])
    if ancount == 0:
        return None

    offset = 12
    for _ in range(qdcount):
        _, offset = _read_dns_name(response, offset)
        offset += 4
        if offset > len(response):
            return None

    for _ in range(ancount):
        _, offset = _read_dns_name(response, offset)
        if offset + 10 > len(response):
            return None
        atype, _aclass, _ttl, rdlength = struct.unpack("!HHIH", response[offset : offset + 10])
        offset += 10
        rdata_end = offset + rdlength
        if rdata_end > len(response):
            return None
        if atype == 12:
            ptr_name, _ = _read_dns_name(response, offset)
            if ptr_name and ptr_name != str(ip_obj):
                return ptr_name.removesuffix(".local")
        offset = rdata_end
    return None


def _netbios_node_name(ip: str, timeout: float = 0.35) -> Optional[str]:
    """Query UDP NetBIOS NBSTAT (port 137) to recover Windows/TV/printer names on the LAN."""
    try:
        ipaddress.IPv4Address(ip)
    except ValueError:
        return None
    tx_id = random.randint(0, 65535)
    query = struct.pack("!HHHHHH", tx_id, 0x0000, 1, 0, 0, 0)
    # Wildcard NetBIOS name "*" padded to 16 bytes, encoded as 32 half-byte ASCII chars
    query += b"\x20CKAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA\x00"
    query += struct.pack("!HH", 0x0021, 0x0001)  # NBSTAT, IN
    sock: Optional[socket.socket] = None
    try:
        sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        sock.settimeout(timeout)
        sock.sendto(query, (ip, 137))
        resp, _ = sock.recvfrom(1500)
    except Exception:
        return None
    finally:
        if sock is not None:
            sock.close()
    if len(resp) < 57:
        return None
    try:
        num_names = resp[56]
        pos = 57
        for _ in range(num_names):
            if pos + 18 > len(resp):
                break
            raw_name = resp[pos : pos + 15].decode("ascii", errors="ignore").strip()
            suffix = resp[pos + 15]
            flags = struct.unpack("!H", resp[pos + 16 : pos + 18])[0]
            pos += 18
            is_group = bool(flags & 0x8000)
            if not is_group and suffix in (0x00, 0x20) and raw_name and not raw_name.startswith("__"):
                return raw_name
    except Exception:
        return None
    return None


def _resolve_hostnames(ips: List[str], gateway_ip: Optional[str] = None) -> Dict[str, Optional[str]]:
    """Resolve PTR/mDNS/NetBIOS hostnames concurrently."""
    if not ips:
        return {}

    def lookup(ip: str) -> Tuple[str, Optional[str]]:
        try:
            host, _, _ = socket.gethostbyaddr(ip)
            cleaned = host.strip().rstrip(".")
            if cleaned and cleaned != ip:
                return ip, cleaned
        except Exception:
            pass
        if gateway_ip and ip != gateway_ip:
            ptr_host = _reverse_dns_ptr_via_gateway(ip, gateway_ip, timeout=0.6)
            if ptr_host:
                return ip, ptr_host
        mdns_host = _reverse_mdns_ptr(ip, timeout=0.4)
        if mdns_host:
            return ip, mdns_host
        nb_host = _netbios_node_name(ip, timeout=0.35)
        if nb_host:
            return ip, nb_host
        return ip, None

    results: Dict[str, Optional[str]] = {}
    executor = ThreadPoolExecutor(max_workers=min(16, len(ips)))
    try:
        futures = {executor.submit(lookup, ip): ip for ip in ips}
        for future, ip in futures.items():
            try:
                _, host = future.result(timeout=1.6)
                results[ip] = host
            except Exception:
                results[ip] = None
    finally:
        executor.shutdown(wait=False, cancel_futures=True)
    return results


def ping_host_stats(ip: str, count: int = 3) -> Dict[str, object]:
    """Run a real ICMP ping probe against a validated IPv4 host and parse RTT/loss."""
    try:
        ip_obj = ipaddress.IPv4Address(ip.strip())
    except ValueError:
        return {"ok": False, "ip": ip, "reachable": False, "error": "Invalid IPv4 address."}

    safe_count = max(1, min(6, int(count)))
    ip_str = str(ip_obj)
    system_name = platform.system().lower()
    if system_name == "windows":
        cmd = ["ping", "-n", str(safe_count), "-w", "1000", ip_str]
    elif system_name == "darwin":
        cmd = ["ping", "-c", str(safe_count), "-W", "1000", ip_str]
    else:
        cmd = ["ping", "-c", str(safe_count), "-W", "1", ip_str]

    try:
        proc = subprocess.run(
            cmd,
            capture_output=True,
            text=True,
            timeout=max(4, safe_count * 2 + 2),
            check=False,
        )
    except Exception as exc:
        return {"ok": False, "ip": ip_str, "reachable": False, "error": str(exc)}

    out = (proc.stdout or "") + "\n" + (proc.stderr or "")
    samples = [float(m) for m in re.findall(r"time[=<]\s*([\d.]+)\s*ms", out, re.IGNORECASE)]
    loss_match = re.search(r"([\d.]+)\s*%\s*packet loss", out, re.IGNORECASE)
    win_loss_match = re.search(r"\((\d+)%\s*loss\)", out, re.IGNORECASE)
    loss_pct: Optional[float] = None
    if loss_match:
        loss_pct = float(loss_match.group(1))
    elif win_loss_match:
        loss_pct = float(win_loss_match.group(1))

    min_ms = round(min(samples), 2) if samples else None
    max_ms = round(max(samples), 2) if samples else None
    avg_ms = round(sum(samples) / len(samples), 2) if samples else None
    reachable = bool(samples) or (loss_pct is not None and loss_pct < 100.0)

    return {
        "ok": True,
        "ip": ip_str,
        "reachable": reachable,
        "sent": safe_count,
        "received": len(samples),
        "packetLossPct": loss_pct if loss_pct is not None else (0.0 if reachable else 100.0),
        "minMs": min_ms,
        "avgMs": avg_ms,
        "maxMs": max_ms,
        "samplesMs": [round(s, 2) for s in samples],
    }


@dataclass
class ArpScanResult:
    devices: List[Dict[str, object]]
    method: str  # "scapy" | "os_arp_cache" | "unavailable"
    warnings: List[str]
    error: Optional[str] = None


def _parse_network(subnet: str) -> ipaddress.IPv4Network:
    return ipaddress.ip_network(subnet, strict=False)


def _scan_with_scapy(subnet: str, timeout: int = 3, gateway_ip: Optional[str] = None) -> Tuple[List[Dict[str, object]], Optional[str]]:
    if not is_scapy_installed():
        return [], "Scapy is not installed (run: pip install scapy)."

    try:
        from scapy.all import ARP, Ether, srp  # type: ignore
    except Exception as exc:
        return [], f"Failed to import scapy: {exc}"

    try:
        packet = Ether(dst="ff:ff:ff:ff:ff:ff") / ARP(pdst=subnet)
        answered, _ = srp(packet, timeout=timeout, verbose=False)
    except PermissionError:
        return [], "Scapy ARP scan requires root/Administrator privileges (run backend with sudo)."
    except OSError as exc:
        return [], f"Scapy ARP scan could not open raw socket: {exc}"
    except Exception as exc:
        return [], f"Scapy ARP scan failed: {exc}"

    seen: set[str] = set()
    devices: List[Dict[str, object]] = []
    for _, received in answered:
        ip = str(received.psrc).strip()
        mac = normalize_mac(str(received.hwsrc))
        if not mac or mac in seen or mac == "FF:FF:FF:FF:FF:FF":
            continue
        seen.add(mac)
        vendor = lookup_vendor(mac)
        brand, brand_source = resolve_brand(mac, None, vendor)
        devices.append(
            {
                "id": mac,
                "name": vendor if vendor not in ("Unknown Vendor", "Private / Randomized MAC") else f"Device {ip}",
                "hostname": None,
                "ip": ip,
                "mac": mac,
                "vendor": vendor,
                "brand": brand,
                "brandSource": brand_source,
                "band": "Unknown",
                "signal": None,
                "status": "Online",
                "type": infer_device_type(None, vendor),
                "isRandomizedMac": is_randomized_mac(mac),
                "source": "arp",
                "lastSeen": None,
            }
        )

    hostnames = _resolve_hostnames(
        [str(d["ip"]) for d in devices],
        gateway_ip=_default_gateway_ip(subnet, gateway_ip),
    )
    for dev in devices:
        hostname = hostnames.get(str(dev["ip"]))
        if hostname:
            dev["hostname"] = hostname
            dev["name"] = hostname
            brand, brand_source = resolve_brand(str(dev["mac"]), hostname, str(dev["vendor"]))
            dev["brand"] = brand
            dev["brandSource"] = brand_source
            dev["type"] = infer_device_type(hostname, f"{dev['vendor']} {brand}")

    devices.sort(key=lambda d: tuple(int(p) for p in str(d["ip"]).split(".") if p.isdigit()))
    return devices, None


def _ping_host(ip_str: str, system_name: str) -> None:
    """Send a single fast ping probe so the OS kernel resolves the host's ARP entry."""
    if system_name == "windows":
        cmd = ["ping", "-n", "1", "-w", "300", ip_str]
    elif system_name == "darwin":
        # On macOS, -W is wait time in milliseconds
        cmd = ["ping", "-c", "1", "-W", "300", ip_str]
    else:
        # On Linux, -W is timeout in seconds
        cmd = ["ping", "-c", "1", "-W", "1", ip_str]
    try:
        subprocess.run(
            cmd,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            timeout=1.5,
            check=False,
        )
    except Exception:
        pass


def _populate_arp_via_ping_sweep(network: ipaddress.IPv4Network) -> Optional[str]:
    """Parallel ping sweep across small subnets (<= /24) without requiring root."""
    hosts = list(network.hosts())
    if not hosts:
        return None
    # Guard against accidentally sweeping huge networks (e.g., /16 or /8)
    if len(hosts) > 256:
        return f"Skipped active ping sweep for large subnet ({len(hosts)} hosts; use /24)."

    system_name = platform.system().lower()
    try:
        with ThreadPoolExecutor(max_workers=64) as pool:
            list(pool.map(lambda ip: _ping_host(str(ip), system_name), hosts))
    except Exception as exc:
        return f"Active ping sweep could not complete: {exc}"
    return None


def _get_local_interface_device(network: ipaddress.IPv4Network) -> Optional[Dict[str, object]]:
    """Include this local computer when its active interface IP is in the scanned subnet."""
    local_ip: Optional[str] = None
    sock: Optional[socket.socket] = None
    try:
        sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        sock.connect((str(next(network.hosts())), 80))
        local_ip = sock.getsockname()[0]
    except Exception:
        return None
    finally:
        if sock is not None:
            sock.close()

    if not local_ip:
        return None
    try:
        if ipaddress.IPv4Address(local_ip) not in network:
            return None
    except ipaddress.AddressValueError:
        return None

    mac: Optional[str] = None
    try:
        proc = subprocess.run(
            ["ifconfig"],
            capture_output=True,
            text=True,
            timeout=3,
            check=False,
        )
        blocks = re.split(r"\n(?=[A-Za-z0-9]+:)", proc.stdout or "")
        for block in blocks:
            if f"inet {local_ip} " in block:
                m = re.search(r"\bether\s+((?:[0-9a-fA-F]{1,2}:){5}[0-9a-fA-F]{1,2})\b", block)
                if m:
                    mac = normalize_mac(m.group(1))
                    break
    except Exception:
        pass

    if not mac:
        return None

    hostname = socket.gethostname() or None
    vendor = lookup_vendor(mac)
    brand, brand_source = resolve_brand(mac, hostname, vendor)
    return {
        "id": mac,
        "name": f"{hostname} (This Device)" if hostname else f"This Device ({local_ip})",
        "hostname": hostname,
        "ip": local_ip,
        "mac": mac,
        "vendor": vendor,
        "brand": brand,
        "brandSource": brand_source,
        "band": "Unknown",
        "signal": None,
        "status": "Online",
        "type": infer_device_type(hostname, f"{vendor} {brand}"),
        "isRandomizedMac": is_randomized_mac(mac),
        "source": "arp",
        "lastSeen": None,
    }


def _scan_os_arp_cache(subnet: str, active_sweep: bool = True, gateway_ip: Optional[str] = None) -> Tuple[List[Dict[str, object]], Optional[str]]:
    """Read live entries from the operating system's ARP neighbor table (no root needed)."""
    try:
        network = _parse_network(subnet)
    except ValueError as exc:
        return [], f"Invalid subnet '{subnet}': {exc}"

    sweep_warning: Optional[str] = None
    if active_sweep:
        sweep_warning = _populate_arp_via_ping_sweep(network)

    # Use numeric output (-an) on macOS/Linux to skip slow DNS lookups for 200+ incomplete entries
    cmd = ["arp", "-a"] if platform.system().lower() == "windows" else ["arp", "-an"]
    try:
        proc = subprocess.run(
            cmd,
            capture_output=True,
            text=True,
            timeout=5,
            check=False,
        )
    except FileNotFoundError:
        return [], f"OS command 'arp' not found on {platform.system()}."
    except Exception as exc:
        return [], f"Failed to read OS ARP table: {exc}"

    output = (proc.stdout or "") + "\n" + (proc.stderr or "")
    if not output.strip():
        return [], "OS ARP table returned empty output."

    seen: set[str] = set()
    devices: List[Dict[str, object]] = []
    for raw_line in output.splitlines():
        line = raw_line.strip()
        if not line or "incomplete" in line.lower() or "ff:ff:ff:ff:ff:ff" in line.lower():
            continue

        ip_match = IP_PATTERN.search(line)
        mac_match = MAC_PATTERN.search(line)
        if not ip_match or not mac_match:
            continue

        ip_str = ip_match.group(0)
        try:
            ip_obj = ipaddress.IPv4Address(ip_str)
        except ipaddress.AddressValueError:
            continue
        if ip_obj not in network or ip_obj.is_multicast:
            continue

        mac = normalize_mac(mac_match.group(0))
        if mac in seen or mac in ("FF:FF:FF:FF:FF:FF", "00:00:00:00:00:00"):
            continue
        seen.add(mac)

        # macOS arp -an format: "? (192.168.1.1) at aa:bb:cc:dd:ee:ff on en0 ..."
        hostname: Optional[str] = None
        paren_idx = line.find("(")
        if paren_idx > 0:
            candidate = line[:paren_idx].strip()
            if candidate and candidate != "?" and candidate != ip_str:
                hostname = candidate

        vendor = lookup_vendor(mac)
        brand, brand_source = resolve_brand(mac, hostname, vendor)
        display_name = hostname or (vendor if vendor not in ("Unknown Vendor", "Private / Randomized MAC") else f"Device {ip_str}")
        devices.append(
            {
                "id": mac,
                "name": display_name,
                "hostname": hostname,
                "ip": ip_str,
                "mac": mac,
                "vendor": vendor,
                "brand": brand,
                "brandSource": brand_source,
                "band": "Unknown",
                "signal": None,
                "status": "Online",
                "type": infer_device_type(hostname, f"{vendor} {brand}"),
                "isRandomizedMac": is_randomized_mac(mac),
                "source": "arp",
                "lastSeen": None,
            }
        )

    missing_host_ips = [str(d["ip"]) for d in devices if not d["hostname"]]
    if missing_host_ips:
        resolved = _resolve_hostnames(
            missing_host_ips,
            gateway_ip=_default_gateway_ip(subnet, gateway_ip),
        )
        for dev in devices:
            if not dev["hostname"]:
                host = resolved.get(str(dev["ip"]))
                if host:
                    dev["hostname"] = host
                    dev["name"] = host
                    brand, brand_source = resolve_brand(str(dev["mac"]), host, str(dev["vendor"]))
                    dev["brand"] = brand
                    dev["brandSource"] = brand_source
                    dev["type"] = infer_device_type(host, f"{dev['vendor']} {brand}")

    local_dev = _get_local_interface_device(network)
    if local_dev and str(local_dev["mac"]) not in seen:
        devices.append(local_dev)

    devices.sort(key=lambda d: tuple(int(p) for p in str(d["ip"]).split(".") if p.isdigit()))
    if not devices:
        return [], f"No active hosts in {subnet} found in the OS ARP cache."
    return devices, sweep_warning


def run_arp_scan(subnet: str = "192.168.1.1/24", timeout: int = 3, gateway_ip: Optional[str] = None) -> ArpScanResult:
    """Try active Scapy ARP sweep first, then fall back to the OS kernel ARP cache."""
    warnings: List[str] = []
    try:
        _parse_network(subnet)
    except ValueError as exc:
        return ArpScanResult(devices=[], method="unavailable", warnings=[], error=f"Invalid subnet '{subnet}': {exc}")

    resolved_gw = _default_gateway_ip(subnet, gateway_ip)
    scapy_devices, scapy_err = _scan_with_scapy(subnet, timeout=timeout, gateway_ip=resolved_gw)
    if scapy_devices:
        return ArpScanResult(devices=scapy_devices, method="scapy", warnings=warnings)
    if scapy_err:
        warnings.append(scapy_err)

    os_devices, os_err = _scan_os_arp_cache(subnet, active_sweep=True, gateway_ip=resolved_gw)
    if os_devices:
        if os_err:
            warnings.append(os_err)
        warnings.append(
            "Using active ping sweep + live OS ARP neighbor table (band & Wi-Fi signal strength require router login)."
        )
        return ArpScanResult(devices=os_devices, method="ping_arp_sweep", warnings=warnings)
    if os_err:
        warnings.append(os_err)

    return ArpScanResult(
        devices=[],
        method="unavailable",
        warnings=warnings,
        error="Neither Scapy ARP sweep nor OS ARP cache discovered active devices on the subnet.",
    )

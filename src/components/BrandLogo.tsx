import {
  siAcer,
  siAirtel,
  siAmd,
  siApple,
  siAsus,
  siBose,
  siBroadcom,
  siCisco,
  siDell,
  siEpson,
  siEspressif,
  siFortinet,
  siGoogle,
  siHonor,
  siHp,
  siHuawei,
  siIntel,
  siJbl,
  siJio,
  siLenovo,
  siLg,
  siLinksys,
  siMediatek,
  siMeta,
  siMikrotik,
  siMotorola,
  siMsi,
  siNetgear,
  siNokia,
  siNvidia,
  siOculus,
  siOneplus,
  siOppo,
  siPanasonic,
  siPhilipshue,
  siPlaystation,
  siQualcomm,
  siRaspberrypi,
  siRepublicofgamers,
  siRing,
  siRoku,
  siSamsung,
  siSharp,
  siSonos,
  siSony,
  siSynology,
  siTesla,
  siTplink,
  siUbiquiti,
  siVivo,
  siWyze,
  siXiaomi,
  type SimpleIcon,
} from 'simple-icons';

interface BrandRule {
  match: RegExp;
  icon: SimpleIcon;
}

const BRAND_RULES: BrandRule[] = [
  { match: /\b(apple|iphone|ipad|ipod|macbook|imac|homepod|airpods)\b/i, icon: siApple },
  { match: /\b(samsung|galaxy|tizen)\b/i, icon: siSamsung },
  { match: /\b(xiaomi|redmi|poco|mi[-_ ]?(?:tv|box|phone|1[1-5]))\b/i, icon: siXiaomi },
  { match: /\boneplus\b/i, icon: siOneplus },
  { match: /\b(google|pixel|chromecast|nest)\b/i, icon: siGoogle },
  { match: /\boppo\b/i, icon: siOppo },
  { match: /\b(vivo|iqoo)\b/i, icon: siVivo },
  { match: /\b(motorola|moto)\b/i, icon: siMotorola },
  { match: /\b(lenovo|thinkpad|ideapad|legion)\b/i, icon: siLenovo },
  { match: /\b(dell|alienware|inspiron|latitude|xps)\b/i, icon: siDell },
  { match: /\b(republic of gamers|\brog\b)/i, icon: siRepublicofgamers },
  { match: /\b(asus|asustek|zenbook|vivobook)\b/i, icon: siAsus },
  { match: /\bacer\b/i, icon: siAcer },
  { match: /\b(hp|hewlett[- ]?packard|elitebook|pavilion|spectre)\b/i, icon: siHp },
  { match: /\b(playstation|ps[345])\b/i, icon: siPlaystation },
  { match: /\bsony\b/i, icon: siSony },
  { match: /\bnokia\b/i, icon: siNokia },
  { match: /\bhonor\b/i, icon: siHonor },
  { match: /\bhuawei\b/i, icon: siHuawei },
  { match: /\b(tp[- ]?link|tplink|tapo|deco|archer)\b/i, icon: siTplink },
  { match: /\b(netgear|orbi)\b/i, icon: siNetgear },
  { match: /\b(linksys)\b/i, icon: siLinksys },
  { match: /\b(lg|lgwebos|webos)\b/i, icon: siLg },
  { match: /\braspberry\s*pi\b/i, icon: siRaspberrypi },
  { match: /\b(espressif|esp32|esp8266)\b/i, icon: siEspressif },
  { match: /\bepson\b/i, icon: siEpson },
  { match: /\broku\b/i, icon: siRoku },
  { match: /\bring\b/i, icon: siRing },
  { match: /\bwyze\b/i, icon: siWyze },
  { match: /\bintel\b/i, icon: siIntel },
  { match: /\bbroadcom\b/i, icon: siBroadcom },
  { match: /\bqualcomm\b/i, icon: siQualcomm },
  { match: /\bmediatek\b/i, icon: siMediatek },
  { match: /\b(ubiquiti|unifi)\b/i, icon: siUbiquiti },
  { match: /\bcisco\b/i, icon: siCisco },
  { match: /\bsynology\b/i, icon: siSynology },
  { match: /\bmikrotik\b/i, icon: siMikrotik },
  { match: /\bfortinet\b/i, icon: siFortinet },
  { match: /\bbose\b/i, icon: siBose },
  { match: /\bjbl\b/i, icon: siJbl },
  { match: /\bpanasonic\b/i, icon: siPanasonic },
  { match: /\bsharp\b/i, icon: siSharp },
  { match: /\bairtel\b/i, icon: siAirtel },
  { match: /\bjio\b/i, icon: siJio },
  { match: /\boculus\b/i, icon: siOculus },
  { match: /\bmeta\b/i, icon: siMeta },
  { match: /\btesla\b/i, icon: siTesla },
  { match: /\bsonos\b/i, icon: siSonos },
  { match: /\bnvidia\b/i, icon: siNvidia },
  { match: /\bamd\b/i, icon: siAmd },
  { match: /\bmsi\b/i, icon: siMsi },
  { match: /\bphilips\s*hue\b/i, icon: siPhilipshue },
];

const IGNORED_VALUES = new Set([
  '',
  '—',
  '-',
  'unknown',
  'unknown vendor',
  'private / randomized mac',
  'private mac',
  'broadcast / invalid',
]);

function findBrandIcon(brand?: string | null, vendor?: string | null): SimpleIcon | null {
  const candidates = [brand, vendor];
  for (const raw of candidates) {
    if (!raw) continue;
    const trimmed = raw.trim();
    if (!trimmed || IGNORED_VALUES.has(trimmed.toLowerCase())) continue;
    for (const rule of BRAND_RULES) {
      if (rule.match.test(trimmed)) return rule.icon;
    }
  }
  return null;
}

interface BrandLogoProps {
  brand?: string | null;
  vendor?: string | null;
  size?: number;
  className?: string;
}

export function BrandLogo({ brand, vendor, size = 14, className = '' }: BrandLogoProps) {
  const icon = findBrandIcon(brand, vendor);

  if (icon) {
    return (
      <svg
        role="img"
        aria-label={icon.title}
        viewBox="0 0 24 24"
        width={size}
        height={size}
        fill="currentColor"
        className={`shrink-0 ${className}`}
      >
        <path d={icon.path} />
      </svg>
    );
  }

  const label = (brand && !IGNORED_VALUES.has(brand.trim().toLowerCase()) ? brand : '') ||
    (vendor && !IGNORED_VALUES.has(vendor.trim().toLowerCase()) ? vendor : '');

  if (!label) return null;

  const initial = label.trim().charAt(0).toUpperCase();
  if (!/[A-Z0-9]/.test(initial)) return null;

  return (
    <span
      aria-hidden="true"
      style={{ width: size, height: size, fontSize: Math.max(8, Math.round(size * 0.6)) }}
      className={`inline-flex items-center justify-center rounded-[4px] bg-black/[0.06] dark:bg-white/[0.1] text-[#333333] dark:text-[#e5e5e7] font-semibold leading-none shrink-0 select-none ${className}`}
    >
      {initial}
    </span>
  );
}
